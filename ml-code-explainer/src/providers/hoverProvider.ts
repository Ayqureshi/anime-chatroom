import * as vscode from 'vscode';
import { AnimeViewProvider }            from './animeViewProvider';
import { collectContext }               from '../services/contextCollector';
import { detectMLContext }              from '../services/mlDetector';
import { buildPrompt }                  from '../services/promptBuilder';
import { callOllama, isOllamaAvailable } from '../services/ollamaClient';
import { callCloud }                    from '../services/cloudClient';

// Explanation cache — avoids re-calling the LLM for the same line
const explainCache = new Map<string, string>();
const MAX_CACHE = 150;

function cacheSet(key: string, val: string): void {
    if (explainCache.size >= MAX_CACHE) {
        const oldest = explainCache.keys().next().value;
        if (oldest !== undefined) explainCache.delete(oldest);
    }
    explainCache.set(key, val);
}

// Ollama reachability with a 30-second TTL so we aren't pinging on every hover
let ollamaCheck: { available: boolean; ts: number } | null = null;

async function ollamaAvailable(): Promise<boolean> {
    const now = Date.now();
    if (ollamaCheck && now - ollamaCheck.ts < 30_000) return ollamaCheck.available;
    const available = await isOllamaAvailable();
    ollamaCheck = { available, ts: now };
    return available;
}

// Global state key for cloud consent so the user only decides once per install
const CLOUD_CONSENT_KEY = 'mlExplainer.cloudConsent';

export class MLHoverProvider implements vscode.HoverProvider {
    constructor(
        private readonly _ctx: vscode.ExtensionContext,
        private readonly _anime: AnimeViewProvider
    ) {}

    async provideHover(
        document : vscode.TextDocument,
        position : vscode.Position,
        token    : vscode.CancellationToken
    ): Promise<vscode.Hover | null> {
        const rawLine = document.lineAt(position.line).text;
        const line    = rawLine.trim();

        // Skip trivial lines
        if (!line || line.length < 8) return null;
        if (/^(#|import\s|from\s|"""|''')/.test(line)) return null;

        const cacheKey = `${document.fileName}:${line}`;
        const cached   = explainCache.get(cacheKey);

        if (cached) {
            return this._buildHover(cached, 'cached');
        }

        if (token.isCancellationRequested) return null;

        const config  = vscode.workspace.getConfiguration('mlCodeExplainer');
        const mode    = config.get<string>('mode', 'auto');
        const codeCtx = collectContext(document, position);
        const mlCtx   = detectMLContext(codeCtx);
        const prompt  = buildPrompt(codeCtx, mlCtx, 'hover');

        let explanation: string | null = null;
        let source: 'local' | 'cloud' | 'cached' = 'local';

        try {
            // ── Try local Ollama first ──────────────────────────────────────────
            if (mode === 'local' || mode === 'auto') {
                if (await ollamaAvailable()) {
                    explanation = await callOllama(prompt, config, token);
                    source = 'local';
                }
            }

            // ── Cloud fallback ─────────────────────────────────────────────────
            if (!explanation && (mode === 'cloud' || mode === 'auto')) {
                const endpoint = config.get<string>('cloudEndpoint', '');
                if (endpoint) {
                    const allowed = await this._askCloudPermission();
                    if (allowed && !token.isCancellationRequested) {
                        explanation = await callCloud(prompt, config, token);
                        source = 'cloud';
                    }
                }
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            console.warn('[MLExplainer] hover error:', msg);
        }

        if (!explanation || token.isCancellationRequested) return null;

        cacheSet(cacheKey, explanation);

        // Animate Yuna in the sidebar without blocking the hover popup
        if (!this._anime.busy) {
            this._anime
                .explain(explanation, mlCtx.emotion)
                .catch(() => {});
        }

        return this._buildHover(explanation, source, mlCtx.category, mlCtx.issues);
    }

    // Called by Alt+E — full voiced explanation
    async explainSelection(editor: vscode.TextEditor): Promise<void> {
        const selection = editor.selection;
        const selectedText = editor.document.getText(selection).trim();
        const code = selectedText || editor.document.lineAt(selection.active.line).text.trim();

        if (!code || code.length < 4) {
            vscode.window.showWarningMessage('Select some code or place the cursor on a line.');
            return;
        }

        this._anime.showStatus('Analyzing…');

        const config  = vscode.workspace.getConfiguration('mlCodeExplainer');
        const mode    = config.get<string>('mode', 'auto');
        const codeCtx = collectContext(editor.document, selection.active);
        const mlCtx   = detectMLContext(codeCtx);
        const prompt  = buildPrompt(codeCtx, mlCtx, 'full');

        let explanation: string | null = null;

        try {
            if (mode === 'local' || mode === 'auto') {
                if (await ollamaAvailable()) {
                    explanation = await callOllama(prompt, config);
                }
            }
            if (!explanation && (mode === 'cloud' || mode === 'auto')) {
                const endpoint = config.get<string>('cloudEndpoint', '');
                if (endpoint && (await this._askCloudPermission())) {
                    explanation = await callCloud(prompt, config);
                }
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this._anime.showError(`Error: ${msg}`);
            return;
        }

        if (explanation) {
            await this._anime.explain(explanation, mlCtx.emotion);
        } else {
            this._anime.showError(
                'No model available. Start Ollama or set a cloud endpoint in settings.'
            );
        }
    }

    async checkLocalStatus(): Promise<void> {
        ollamaCheck = null; // force re-check
        const available = await ollamaAvailable();
        const config    = vscode.workspace.getConfiguration('mlCodeExplainer');
        const model     = config.get<string>('ollamaModel', 'qwen2.5-coder');

        if (available) {
            vscode.window.showInformationMessage(`✓ Ollama is running — model: ${model}`);
            this._anime.showStatus(`Local model ready: ${model}`);
        } else {
            const action = await vscode.window.showWarningMessage(
                'Ollama is not running. Start it with: ollama serve',
                'Open Settings'
            );
            if (action === 'Open Settings') {
                vscode.commands.executeCommand(
                    'workbench.action.openSettings', 'mlCodeExplainer'
                );
            }
            this._anime.showStatus('Local model offline — cloud fallback available if configured');
        }
    }

    // Asks once; stores the answer in globalState so repeated hovers don't re-prompt
    private async _askCloudPermission(): Promise<boolean> {
        const stored = this._ctx.globalState.get<string>(CLOUD_CONSENT_KEY);
        if (stored === 'always') return true;
        if (stored === 'never')  return false;

        const answer = await vscode.window.showWarningMessage(
            'Ollama is not running. Send this code to the cloud for an explanation?',
            { modal: false },
            'Yes', 'Always allow', 'Never'
        );

        if (answer === 'Always allow') {
            await this._ctx.globalState.update(CLOUD_CONSENT_KEY, 'always');
            return true;
        }
        if (answer === 'Never') {
            await this._ctx.globalState.update(CLOUD_CONSENT_KEY, 'never');
            return false;
        }
        return answer === 'Yes';
    }

    private _buildHover(
        text     : string,
        source   : 'local' | 'cloud' | 'cached',
        category?: string,
        issues?  : string[]
    ): vscode.Hover {
        const md = new vscode.MarkdownString('', true);
        md.isTrusted = true;
        md.supportHtml = false;

        md.appendMarkdown(`$(hubot) **Yuna:** *${text.replace(/[*_`]/g, '')}*\n\n`);

        // Issue warnings
        if (issues && issues.length > 0) {
            for (const issue of issues) {
                md.appendMarkdown(`> ⚠️ ${issue}\n\n`);
            }
        }

        // Metadata badges
        const badges: string[] = [];
        if (source === 'local')  badges.push('🖥 Ollama · local');
        if (source === 'cloud')  badges.push('☁️ cloud');
        if (source === 'cached') badges.push('⚡ cached');
        if (category && category !== 'general') badges.push(`📊 ${category}`);
        if (badges.length) md.appendMarkdown(`*${badges.join(' · ')}*\n\n`);

        md.appendMarkdown(
            `[Full explanation *(Alt+E)*](command:mlExplainer.explainSelection)` +
            `  ·  [Model status](command:mlExplainer.checkLocalStatus)`
        );

        return new vscode.Hover(md);
    }
}
