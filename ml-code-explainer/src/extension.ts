import * as vscode from 'vscode';
import { AnimeViewProvider } from './providers/animeViewProvider';
import { MLHoverProvider }   from './providers/hoverProvider';

export function activate(context: vscode.ExtensionContext): void {
    // Sidebar — Yuna's animated portrait
    const animeProvider = new AnimeViewProvider(context.extensionUri);
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(AnimeViewProvider.viewType, animeProvider)
    );

    // Hover — explain Python/Jupyter lines inline
    const hoverProvider = new MLHoverProvider(context, animeProvider);
    context.subscriptions.push(
        vscode.languages.registerHoverProvider(
            [{ language: 'python' }, { language: 'jupyter' }],
            hoverProvider
        )
    );

    // Alt+E — full voiced explanation of selected code (or current line)
    context.subscriptions.push(
        vscode.commands.registerCommand('mlExplainer.explainSelection', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showWarningMessage('Open a Python file first.');
                return;
            }
            await hoverProvider.explainSelection(editor);
        })
    );

    // Check whether Ollama is reachable
    context.subscriptions.push(
        vscode.commands.registerCommand('mlExplainer.checkLocalStatus', () =>
            hoverProvider.checkLocalStatus()
        )
    );

    console.log('[MLExplainer] activated');
}

export function deactivate(): void {}
