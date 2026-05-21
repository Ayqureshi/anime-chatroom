// Anime Code Assistant — VS Code Extension
// Runs alongside the existing anime-chatroom servers (LM Studio :1234, TTS :9000)

const vscode = require('vscode');
const path   = require('path');
const fs     = require('fs');

const CONFIG = {
    lmStudio : 'http://127.0.0.1:1234',
    tts      : 'http://127.0.0.1:9000',
};

// Characters available in the project (lowercase folder names)
const CHARACTERS = {
    Yuna: { folder: 'yuna', portrait: 'portrait2.png' },
    Sora: { folder: 'sora', portrait: 'portrait.jpg' },
    Mika: { folder: 'mika', portrait: 'portrait.jpg' },
};

// ── AnimeViewProvider ─────────────────────────────────────────────────────────

class AnimeViewProvider {
    static viewType = 'animeAssistant.view';

    constructor(extensionUri) {
        this._extensionUri = extensionUri;
        this._view = null;
        this._busy = false;
        // Root of the anime-chatroom project (parent of this extension folder)
        this._projectRoot = path.dirname(extensionUri.fsPath);
    }

    resolveWebviewView(webviewView) {
        this._view = webviewView;

        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                this._extensionUri,
                vscode.Uri.file(this._projectRoot),
            ],
        };

        webviewView.webview.html = this._buildHtml(webviewView.webview);

        webviewView.webview.onDidReceiveMessage(msg => {
            if (msg.type === 'log') console.log('[AnimePanel]', msg.text);
        });
    }

    // Called by commands/hover to trigger a voiced explanation
    async explain(code, fileContext, repoContext = null) {
        if (!this._view) {
            vscode.window.showWarningMessage('Open the Anime Assistant panel first (activity bar).');
            return;
        }
        if (this._busy) return;
        this._busy = true;
        this._view.webview.postMessage({ type: 'startExplain' });

        try {
            const systemPrompt = this._systemPrompt(!!repoContext);
            const userMsg      = this._userMessage(code, fileContext, repoContext);

            let fullText = '';
            await streamLMStudio(systemPrompt, userMsg, (chunk) => {
                fullText += chunk;
                this._view.webview.postMessage({ type: 'chunk', text: chunk });
            });

            const emotion  = codeEmotion(code);
            const audioUrl = await fetchTTS(fullText, emotion);

            this._view.webview.postMessage({ type: 'speak', audioUrl, emotion });
        } catch (err) {
            console.error('[AnimeAssistant]', err);
            this._view.webview.postMessage({
                type: 'error',
                text: `Hmph. Something broke: ${err.message}`,
            });
        } finally {
            this._busy = false;
        }
    }

    _systemPrompt(withRepo) {
        const base =
            `You are Yuna, a tsundere anime assistant who explains code. ` +
            `Be direct and slightly snarky but helpful. Max 3 sentences. ` +
            `No markdown, no bullet points — speak naturally as if out loud.`;
        return withRepo
            ? base + ` Also mention how this fits into the overall project.`
            : base;
    }

    _userMessage(code, ctx, repoCtx) {
        let msg =
            `Explain what this line does:\n${code}\n\n` +
            `File: ${ctx.filePath} (${ctx.language})\n` +
            `Surrounding code:\n${ctx.surroundingCode}`;
        if (repoCtx) msg += `\n\nRelated files in the project:\n${repoCtx}`;
        return msg;
    }

    _buildHtml(webview) {
        const nonce = getNonce();

        // Portrait image — falls back gracefully if not found
        const portraitUri = webview.asWebviewUri(
            vscode.Uri.file(
                path.join(this._projectRoot, 'frontend', 'models', 'yuna', 'portrait2.png')
            )
        );

        const panelJsUri  = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, 'webview', 'panel.js')
        );
        const styleUri    = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, 'webview', 'style.css')
        );

        return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy"
  content="default-src 'none';
           img-src ${webview.cspSource} data: blob:;
           media-src * blob: http://127.0.0.1:*;
           connect-src http://127.0.0.1:*;
           style-src ${webview.cspSource} 'unsafe-inline';
           script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${styleUri}">
</head>
<body>
<div class="panel">
  <div class="stage" id="stage">
    <canvas id="portraitCanvas"></canvas>
    <div class="bubble-wrap" id="bubbleWrap" style="display:none">
      <div class="bubble" id="bubble"></div>
    </div>
  </div>
</div>
<script nonce="${nonce}">
  window.PORTRAIT_URI = '${portraitUri}';
  window.TTS_BASE     = 'http://127.0.0.1:9000';
  const vscode = acquireVsCodeApi();
  window._vscode = vscode;
</script>
<script nonce="${nonce}" src="${panelJsUri}"></script>
</body>
</html>`;
    }
}

// ── LM Studio streaming ───────────────────────────────────────────────────────

async function streamLMStudio(system, user, onChunk) {
    const res = await fetch(`${CONFIG.lmStudio}/v1/chat/completions`, {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({
            model      : 'local-model',
            messages   : [
                { role: 'system', content: system },
                { role: 'user',   content: user   },
            ],
            stream     : true,
            max_tokens : 180,
            temperature: 0.75,
        }),
    });

    if (!res.ok) throw new Error(`LM Studio ${res.status}: ${await res.text()}`);

    const reader  = res.body.getReader();
    const decoder = new TextDecoder();
    let   buf     = '';

    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const raw = line.slice(6).trim();
            if (raw === '[DONE]') return;
            try {
                const delta = JSON.parse(raw).choices?.[0]?.delta?.content;
                if (delta) onChunk(delta);
            } catch (_) {}
        }
    }
}

// ── TTS ───────────────────────────────────────────────────────────────────────

async function fetchTTS(text, emotion) {
    const res = await fetch(`${CONFIG.tts}/speak`, {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({
            text,
            character : 'Yuna',
            session_id: 'vscode',
            emotion,
        }),
    });
    const data = await res.json();
    return data.audio_url ?? null;
}

// ── Repo / file context helpers ───────────────────────────────────────────────

async function gatherFileContext(document, position) {
    const lineText = document.lineAt(position.line).text;
    const lo = Math.max(0, position.line - 18);
    const hi = Math.min(document.lineCount - 1, position.line + 18);
    const lines = [];
    for (let i = lo; i <= hi; i++) {
        const prefix = i === position.line ? '>>>' : '   ';
        lines.push(`${prefix} ${String(i + 1).padStart(4)} ${document.lineAt(i).text}`);
    }
    return {
        filePath      : vscode.workspace.asRelativePath(document.uri),
        language      : document.languageId,
        line          : lineText,
        surroundingCode: lines.join('\n'),
    };
}

async function gatherRepoContext(document, lineText) {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders) return null;

    const basename = path.basename(document.fileName, path.extname(document.fileName));
    const codeGlob = '**/*.{js,ts,jsx,tsx,py,go,rs,java,cs,cpp,c,vue,rb,swift}';
    const exclude  = '**/{node_modules,venv,.git,dist,build,__pycache__}/**';

    const files = await vscode.workspace.findFiles(codeGlob, exclude, 60);
    const relevant = [];
    const tokens   = lineText.trim().split(/\W+/).filter(t => t.length > 4);

    for (const uri of files) {
        if (uri.fsPath === document.fileName) continue;
        try {
            const text = fs.readFileSync(uri.fsPath, 'utf8');
            const head = text.slice(0, 3000);
            const matches = text.includes(basename) || tokens.some(t => head.includes(t));
            if (matches) {
                const rel = vscode.workspace.asRelativePath(uri);
                relevant.push(`// ${rel}\n${text.split('\n').slice(0, 20).join('\n')}`);
                if (relevant.length >= 4) break;
            }
        } catch (_) {}
    }

    if (!relevant.length) {
        // Fallback: list sibling files as structural context
        const dir = path.dirname(document.fileName);
        try {
            const siblings = fs.readdirSync(dir)
                .filter(f => /\.(js|ts|py|go|rs|java|cs)$/.test(f))
                .slice(0, 6)
                .map(f => `  - ${f}`)
                .join('\n');
            return `Files in the same directory:\n${siblings}`;
        } catch (_) { return null; }
    }

    return relevant.join('\n\n---\n\n');
}

function codeEmotion(line) {
    if (/error|catch|throw|fail|panic|except/i.test(line))  return 'Angry';
    if (/async|await|promise|callback|then|yield/i.test(line)) return 'Flustered';
    if (/\/\/|#\s|"""|\/\*/i.test(line))                    return 'Soft';
    return 'Neutral';
}

// ── Hover cache ───────────────────────────────────────────────────────────────

const hoverCache = new Map();

async function quickHoverExplain(line, language) {
    const key = line.trim();
    if (!key || key.length < 6) return null;
    if (hoverCache.has(key)) return hoverCache.get(key);

    try {
        const res = await fetch(`${CONFIG.lmStudio}/v1/chat/completions`, {
            method : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body   : JSON.stringify({
                model      : 'local-model',
                messages   : [
                    { role: 'system', content: 'Explain the following line of code in one plain sentence. No code formatting. Be brief.' },
                    { role: 'user',   content: `${language}: ${key}` },
                ],
                stream     : false,
                max_tokens : 70,
                temperature: 0.2,
            }),
            signal: AbortSignal.timeout(5000),
        });
        const data = await res.json();
        const text = data.choices?.[0]?.message?.content?.trim() ?? null;
        if (text) {
            hoverCache.set(key, text);
            if (hoverCache.size > 120) hoverCache.delete(hoverCache.keys().next().value);
        }
        return text;
    } catch (_) {
        return null;
    }
}

// ── Utilities ─────────────────────────────────────────────────────────────────

function getNonce() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    return Array.from({ length: 32 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

// ── Activation ────────────────────────────────────────────────────────────────

function activate(context) {
    const provider = new AnimeViewProvider(context.extensionUri);

    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(AnimeViewProvider.viewType, provider)
    );

    // Alt+Y — explain current line with file context
    context.subscriptions.push(
        vscode.commands.registerCommand('animeAssistant.explain', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) return;
            const ctx = await gatherFileContext(editor.document, editor.selection.active);
            await provider.explain(ctx.line, ctx, null);
        })
    );

    // Alt+Shift+Y — explain with full repo context
    context.subscriptions.push(
        vscode.commands.registerCommand('animeAssistant.explainRepo', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) return;
            const ctx     = await gatherFileContext(editor.document, editor.selection.active);
            const repoCxt = await gatherRepoContext(editor.document, ctx.line);
            await provider.explain(ctx.line, ctx, repoCxt);
        })
    );

    // Hover provider — instant 1-sentence tooltip over any code line
    context.subscriptions.push(
        vscode.languages.registerHoverProvider('*', {
            async provideHover(document, position, token) {
                const line = document.lineAt(position.line).text.trim();
                // Skip blank lines, comments-only, imports
                if (!line || line.length < 8) return null;
                if (/^(\/\/|#|\/\*|\*|import\s|from\s|use\s|require\s*\()/.test(line)) return null;

                const explanation = await quickHoverExplain(line, document.languageId);
                if (!explanation || token.isCancellationRequested) return null;

                const md = new vscode.MarkdownString();
                md.isTrusted = true;
                md.appendMarkdown(`$(hubot) **Yuna:** *${explanation.replace(/[*_`]/g, '')}*\n\n`);
                md.appendMarkdown(`[\`Alt+Y\` — speak it](command:animeAssistant.explain)  ·  [\`Alt+Shift+Y\` — repo context](command:animeAssistant.explainRepo)`);
                return new vscode.Hover(md);
            },
        })
    );

    console.log('[AnimeAssistant] Extension activated');
}

function deactivate() {}

module.exports = { activate, deactivate };
