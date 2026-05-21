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
exports.MLHoverProvider = void 0;
const vscode = __importStar(require("vscode"));
const contextCollector_1 = require("../services/contextCollector");
const mlDetector_1 = require("../services/mlDetector");
const promptBuilder_1 = require("../services/promptBuilder");
const ollamaClient_1 = require("../services/ollamaClient");
const cloudClient_1 = require("../services/cloudClient");
// Explanation cache — avoids re-calling the LLM for the same line
const explainCache = new Map();
const MAX_CACHE = 150;
function cacheSet(key, val) {
    if (explainCache.size >= MAX_CACHE) {
        const oldest = explainCache.keys().next().value;
        if (oldest !== undefined)
            explainCache.delete(oldest);
    }
    explainCache.set(key, val);
}
// Ollama reachability with a 30-second TTL so we aren't pinging on every hover
let ollamaCheck = null;
async function ollamaAvailable() {
    const now = Date.now();
    if (ollamaCheck && now - ollamaCheck.ts < 30000)
        return ollamaCheck.available;
    const available = await (0, ollamaClient_1.isOllamaAvailable)();
    ollamaCheck = { available, ts: now };
    return available;
}
// Global state key for cloud consent so the user only decides once per install
const CLOUD_CONSENT_KEY = 'mlExplainer.cloudConsent';
class MLHoverProvider {
    constructor(_ctx, _anime) {
        this._ctx = _ctx;
        this._anime = _anime;
    }
    async provideHover(document, position, token) {
        const rawLine = document.lineAt(position.line).text;
        const line = rawLine.trim();
        // Skip trivial lines
        if (!line || line.length < 8)
            return null;
        if (/^(#|import\s|from\s|"""|''')/.test(line))
            return null;
        const cacheKey = `${document.fileName}:${line}`;
        const cached = explainCache.get(cacheKey);
        if (cached) {
            return this._buildHover(cached, 'cached');
        }
        if (token.isCancellationRequested)
            return null;
        const config = vscode.workspace.getConfiguration('mlCodeExplainer');
        const mode = config.get('mode', 'auto');
        const codeCtx = (0, contextCollector_1.collectContext)(document, position);
        const mlCtx = (0, mlDetector_1.detectMLContext)(codeCtx);
        const prompt = (0, promptBuilder_1.buildPrompt)(codeCtx, mlCtx, 'hover');
        let explanation = null;
        let source = 'local';
        try {
            // ── Try local Ollama first ──────────────────────────────────────────
            if (mode === 'local' || mode === 'auto') {
                if (await ollamaAvailable()) {
                    explanation = await (0, ollamaClient_1.callOllama)(prompt, config, token);
                    source = 'local';
                }
            }
            // ── Cloud fallback ─────────────────────────────────────────────────
            if (!explanation && (mode === 'cloud' || mode === 'auto')) {
                const endpoint = config.get('cloudEndpoint', '');
                if (endpoint) {
                    const allowed = await this._askCloudPermission();
                    if (allowed && !token.isCancellationRequested) {
                        explanation = await (0, cloudClient_1.callCloud)(prompt, config, token);
                        source = 'cloud';
                    }
                }
            }
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            console.warn('[MLExplainer] hover error:', msg);
        }
        if (!explanation || token.isCancellationRequested)
            return null;
        cacheSet(cacheKey, explanation);
        // Animate Yuna in the sidebar without blocking the hover popup
        if (!this._anime.busy) {
            this._anime
                .explain(explanation, mlCtx.emotion)
                .catch(() => { });
        }
        return this._buildHover(explanation, source, mlCtx.category, mlCtx.issues);
    }
    // Called by Alt+E — full voiced explanation
    async explainSelection(editor) {
        const selection = editor.selection;
        const selectedText = editor.document.getText(selection).trim();
        const code = selectedText || editor.document.lineAt(selection.active.line).text.trim();
        if (!code || code.length < 4) {
            vscode.window.showWarningMessage('Select some code or place the cursor on a line.');
            return;
        }
        this._anime.showStatus('Analyzing…');
        const config = vscode.workspace.getConfiguration('mlCodeExplainer');
        const mode = config.get('mode', 'auto');
        const codeCtx = (0, contextCollector_1.collectContext)(editor.document, selection.active);
        const mlCtx = (0, mlDetector_1.detectMLContext)(codeCtx);
        const prompt = (0, promptBuilder_1.buildPrompt)(codeCtx, mlCtx, 'full');
        let explanation = null;
        try {
            if (mode === 'local' || mode === 'auto') {
                if (await ollamaAvailable()) {
                    explanation = await (0, ollamaClient_1.callOllama)(prompt, config);
                }
            }
            if (!explanation && (mode === 'cloud' || mode === 'auto')) {
                const endpoint = config.get('cloudEndpoint', '');
                if (endpoint && (await this._askCloudPermission())) {
                    explanation = await (0, cloudClient_1.callCloud)(prompt, config);
                }
            }
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this._anime.showError(`Error: ${msg}`);
            return;
        }
        if (explanation) {
            await this._anime.explain(explanation, mlCtx.emotion);
        }
        else {
            this._anime.showError('No model available. Start Ollama or set a cloud endpoint in settings.');
        }
    }
    async checkLocalStatus() {
        ollamaCheck = null; // force re-check
        const available = await ollamaAvailable();
        const config = vscode.workspace.getConfiguration('mlCodeExplainer');
        const model = config.get('ollamaModel', 'qwen2.5-coder');
        if (available) {
            vscode.window.showInformationMessage(`✓ Ollama is running — model: ${model}`);
            this._anime.showStatus(`Local model ready: ${model}`);
        }
        else {
            const action = await vscode.window.showWarningMessage('Ollama is not running. Start it with: ollama serve', 'Open Settings');
            if (action === 'Open Settings') {
                vscode.commands.executeCommand('workbench.action.openSettings', 'mlCodeExplainer');
            }
            this._anime.showStatus('Local model offline — cloud fallback available if configured');
        }
    }
    // Asks once; stores the answer in globalState so repeated hovers don't re-prompt
    async _askCloudPermission() {
        const stored = this._ctx.globalState.get(CLOUD_CONSENT_KEY);
        if (stored === 'always')
            return true;
        if (stored === 'never')
            return false;
        const answer = await vscode.window.showWarningMessage('Ollama is not running. Send this code to the cloud for an explanation?', { modal: false }, 'Yes', 'Always allow', 'Never');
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
    _buildHover(text, source, category, issues) {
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
        const badges = [];
        if (source === 'local')
            badges.push('🖥 Ollama · local');
        if (source === 'cloud')
            badges.push('☁️ cloud');
        if (source === 'cached')
            badges.push('⚡ cached');
        if (category && category !== 'general')
            badges.push(`📊 ${category}`);
        if (badges.length)
            md.appendMarkdown(`*${badges.join(' · ')}*\n\n`);
        md.appendMarkdown(`[Full explanation *(Alt+E)*](command:mlExplainer.explainSelection)` +
            `  ·  [Model status](command:mlExplainer.checkLocalStatus)`);
        return new vscode.Hover(md);
    }
}
exports.MLHoverProvider = MLHoverProvider;
//# sourceMappingURL=hoverProvider.js.map