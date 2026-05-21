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
exports.collectContext = collectContext;
const vscode = __importStar(require("vscode"));
function collectContext(document, position) {
    const config = vscode.workspace.getConfiguration('mlCodeExplainer');
    const maxLines = config.get('maxContextLines', 20);
    const lineText = document.lineAt(position.line).text;
    const lo = Math.max(0, position.line - maxLines);
    const hi = Math.min(document.lineCount - 1, position.line + maxLines);
    // Build a code window with the target line marked >>>
    const lines = [];
    for (let i = lo; i <= hi; i++) {
        const prefix = i === position.line ? '>>>' : '   ';
        lines.push(`${prefix} ${String(i + 1).padStart(4)} ${document.lineAt(i).text}`);
    }
    const fullText = document.getText();
    return {
        line: lineText.trim(),
        lineNumber: position.line + 1,
        surroundingCode: lines.join('\n'),
        filePath: vscode.workspace.asRelativePath(document.uri),
        language: document.languageId,
        functionName: findEnclosingFunction(document, position),
        className: findEnclosingClass(document, position),
        imports: extractImports(fullText),
    };
}
// Scans upward from the current line for the nearest def
function findEnclosingFunction(document, pos) {
    for (let i = pos.line; i >= 0; i--) {
        const m = document.lineAt(i).text.match(/^\s*(?:async\s+)?def\s+(\w+)/);
        if (m)
            return m[1];
    }
    return null;
}
// Scans upward for the nearest class definition
function findEnclosingClass(document, pos) {
    for (let i = pos.line; i >= 0; i--) {
        const m = document.lineAt(i).text.match(/^\s*class\s+(\w+)/);
        if (m)
            return m[1];
    }
    return null;
}
// Collects all import/from-import lines from the file (capped at 30)
function extractImports(text) {
    const re = /^(?:import\s+[\w.,\s*()]+|from\s+[\w.]+\s+import\s+[\w.,\s*()]+)/gm;
    const results = [];
    let m;
    while ((m = re.exec(text)) !== null) {
        results.push(m[0].trim());
        if (results.length >= 30)
            break;
    }
    return results;
}
//# sourceMappingURL=contextCollector.js.map