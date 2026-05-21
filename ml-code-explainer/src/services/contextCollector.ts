import * as vscode from 'vscode';

export interface CodeContext {
    line           : string;
    lineNumber     : number;
    surroundingCode: string;
    filePath       : string;
    language       : string;
    functionName   : string | null;
    className      : string | null;
    imports        : string[];
}

export function collectContext(
    document: vscode.TextDocument,
    position: vscode.Position
): CodeContext {
    const config   = vscode.workspace.getConfiguration('mlCodeExplainer');
    const maxLines = config.get<number>('maxContextLines', 20);

    const lineText = document.lineAt(position.line).text;
    const lo       = Math.max(0, position.line - maxLines);
    const hi       = Math.min(document.lineCount - 1, position.line + maxLines);

    // Build a code window with the target line marked >>>
    const lines: string[] = [];
    for (let i = lo; i <= hi; i++) {
        const prefix = i === position.line ? '>>>' : '   ';
        lines.push(`${prefix} ${String(i + 1).padStart(4)} ${document.lineAt(i).text}`);
    }

    const fullText = document.getText();

    return {
        line           : lineText.trim(),
        lineNumber     : position.line + 1,
        surroundingCode: lines.join('\n'),
        filePath       : vscode.workspace.asRelativePath(document.uri),
        language       : document.languageId,
        functionName   : findEnclosingFunction(document, position),
        className      : findEnclosingClass(document, position),
        imports        : extractImports(fullText),
    };
}

// Scans upward from the current line for the nearest def
function findEnclosingFunction(
    document: vscode.TextDocument,
    pos     : vscode.Position
): string | null {
    for (let i = pos.line; i >= 0; i--) {
        const m = document.lineAt(i).text.match(/^\s*(?:async\s+)?def\s+(\w+)/);
        if (m) return m[1];
    }
    return null;
}

// Scans upward for the nearest class definition
function findEnclosingClass(
    document: vscode.TextDocument,
    pos     : vscode.Position
): string | null {
    for (let i = pos.line; i >= 0; i--) {
        const m = document.lineAt(i).text.match(/^\s*class\s+(\w+)/);
        if (m) return m[1];
    }
    return null;
}

// Collects all import/from-import lines from the file (capped at 30)
function extractImports(text: string): string[] {
    const re      = /^(?:import\s+[\w.,\s*()]+|from\s+[\w.]+\s+import\s+[\w.,\s*()]+)/gm;
    const results : string[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        results.push(m[0].trim());
        if (results.length >= 30) break;
    }
    return results;
}
