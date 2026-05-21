"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.AnimeViewProvider = void 0;
const vscode = __importStar(require("vscode"));
const path = __importStar(require("path"));
function getNonce() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    return Array.from({ length: 32 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}
class AnimeViewProvider {
    constructor(_extensionUri) {
        this._extensionUri = _extensionUri;
        this._view = null;
        this._busy = false;
        this._projectRoot = path.dirname(_extensionUri.fsPath);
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
            if (msg.type === 'log')
                console.log('[MLPanel]', msg.text);
            if (msg.type === 'ready')
                console.log('[MLPanel] webview ready');
        });
    }
    get busy() { return this._busy; }
    // Post an already-assembled message (used internally and by hoverProvider for streaming)
    post(msg) {
        this._view?.webview.postMessage(msg);
    }
    // Streams explanation text word-by-word for a typewriter feel, then optionally plays TTS
    async explain(text, emotion, audioUrl) {
        if (!this._view) {
            vscode.window.showWarningMessage('Open the ML Explainer panel first (Explorer sidebar → Yuna).');
            return;
        }
        if (this._busy)
            return;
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
    showStatus(text) {
        this._view?.webview.postMessage({ type: 'status', text });
    }
    showError(text) {
        this._busy = false;
        this._view?.webview.postMessage({ type: 'error', text });
    }
    _buildHtml(webview) {
        const nonce = getNonce();
        const portraitUri = webview.asWebviewUri(vscode.Uri.file(path.join(this._projectRoot, 'frontend', 'models', 'yuna', 'portrait2.png')));
        const panelJsUri = webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, 'webview', 'panel.js'));
        const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, 'webview', 'style.css'));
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
exports.AnimeViewProvider = AnimeViewProvider;
AnimeViewProvider.viewType = 'mlExplainer.view';
//# sourceMappingURL=animeViewProvider.js.map