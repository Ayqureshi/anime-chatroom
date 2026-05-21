import * as vscode from 'vscode';
import * as path   from 'path';

function getNonce(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    return Array.from({ length: 32 }, () =>
        chars[Math.floor(Math.random() * chars.length)]
    ).join('');
}

export class AnimeViewProvider implements vscode.WebviewViewProvider {
    static readonly viewType = 'mlExplainer.view';

    private _view: vscode.WebviewView | null = null;
    private _busy = false;

    // Parent of this extension folder → anime-chatroom root → portrait lives there
    private readonly _projectRoot: string;

    constructor(private readonly _extensionUri: vscode.Uri) {
        this._projectRoot = path.dirname(_extensionUri.fsPath);
    }

    resolveWebviewView(webviewView: vscode.WebviewView): void {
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
            if (msg.type === 'log')   console.log('[MLPanel]', msg.text);
            if (msg.type === 'ready') console.log('[MLPanel] webview ready');
        });
    }

    get busy(): boolean { return this._busy; }

    // Post an already-assembled message (used internally and by hoverProvider for streaming)
    post(msg: object): void {
        this._view?.webview.postMessage(msg);
    }

    // Streams explanation text word-by-word for a typewriter feel, then optionally plays TTS
    async explain(text: string, emotion: string, audioUrl?: string): Promise<void> {
        if (!this._view) {
            vscode.window.showWarningMessage(
                'Open the ML Explainer panel first (Explorer sidebar → Yuna).'
            );
            return;
        }
        if (this._busy) return;
        this._busy = true;

        this._view.webview.postMessage({ type: 'startExplain' });

        // Typewriter — chunk by word so the speech-bubble fills naturally
        const words = text.split(' ');
        for (const word of words) {
            this._view.webview.postMessage({ type: 'chunk', text: word + ' ' });
            await new Promise(r => setTimeout(r, 18));
        }

        if (audioUrl) {
            this._view.webview.postMessage({ type: 'speak', audioUrl, emotion });
        }

        this._busy = false;
    }

    showStatus(text: string): void {
        this._view?.webview.postMessage({ type: 'status', text });
    }

    showError(text: string): void {
        this._busy = false;
        this._view?.webview.postMessage({ type: 'error', text });
    }

    private _buildHtml(webview: vscode.Webview): string {
        const nonce = getNonce();

        const portraitUri = webview.asWebviewUri(
            vscode.Uri.file(
                path.join(this._projectRoot, 'frontend', 'models', 'yuna', 'portrait2.png')
            )
        );
        const panelJsUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, 'webview', 'panel.js')
        );
        const styleUri = webview.asWebviewUri(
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
           connect-src http://127.0.0.1:* https:;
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
      <span class="dot" id="dot"></span>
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
