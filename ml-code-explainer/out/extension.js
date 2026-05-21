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
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const animeViewProvider_1 = require("./providers/animeViewProvider");
const hoverProvider_1 = require("./providers/hoverProvider");
function activate(context) {
    // Sidebar — Yuna's animated portrait
    const animeProvider = new animeViewProvider_1.AnimeViewProvider(context.extensionUri);
    context.subscriptions.push(vscode.window.registerWebviewViewProvider(animeViewProvider_1.AnimeViewProvider.viewType, animeProvider));
    // Hover — explain Python/Jupyter lines inline
    const hoverProvider = new hoverProvider_1.MLHoverProvider(context, animeProvider);
    context.subscriptions.push(vscode.languages.registerHoverProvider([{ language: 'python' }, { language: 'jupyter' }], hoverProvider));
    // Alt+E — full voiced explanation of selected code (or current line)
    context.subscriptions.push(vscode.commands.registerCommand('mlExplainer.explainSelection', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showWarningMessage('Open a Python file first.');
            return;
        }
        await hoverProvider.explainSelection(editor);
    }));
    // Check whether Ollama is reachable
    context.subscriptions.push(vscode.commands.registerCommand('mlExplainer.checkLocalStatus', () => hoverProvider.checkLocalStatus()));
    console.log('[MLExplainer] activated');
}
function deactivate() { }
//# sourceMappingURL=extension.js.map