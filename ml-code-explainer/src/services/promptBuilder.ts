import { CodeContext } from './contextCollector';
import { MLContext }   from './mlDetector';

export type PromptMode = 'hover' | 'full';

export interface BuiltPrompt {
    system: string;
    user  : string;
}

export function buildPrompt(
    codeCtx : CodeContext,
    mlCtx   : MLContext,
    mode    : PromptMode
): string {
    const { surroundingCode, filePath, functionName, className, imports } = codeCtx;
    const { libraries, category, issues } = mlCtx;

    const libList   = libraries.map(l => l.name).join(', ') || 'none detected';
    const funcPart  = functionName ? `inside def \`${functionName}\`` : '';
    const classPart = className    ? `in class \`${className}\``       : '';
    const location  = [funcPart, classPart].filter(Boolean).join(', ');

    // ── System prompt — character + task ───────────────────────────────────────
    let system =
        `You are Yuna, a sharp and slightly tsundere anime assistant who specialises in Python and ML code. `;

    if (mode === 'hover') {
        system +=
            `Give exactly one concise sentence explaining what the highlighted line does. ` +
            `No markdown, no code blocks, no bullet points. Be blunt and direct.`;
    } else {
        system +=
            `Explain what the highlighted code does (marked with >>>) in 2–4 sentences. ` +
            `Mention how it fits into the ${category} stage of the pipeline` +
            (location ? ` (${location})` : '') + `. ` +
            (issues.length > 0
                ? `Flag these potential issues: ${issues.join('; ')}. `
                : '') +
            `Speak naturally as if out loud to the programmer. No headers, no bullet points.`;
    }

    // ── User message — file context ────────────────────────────────────────────
    let user =
        `File: ${filePath}\n` +
        `ML libraries in scope: ${libList}\n`;

    if (location) user += `Code location: ${location}\n`;

    if (imports.length > 0) {
        user += `\nImports:\n${imports.slice(0, 15).join('\n')}\n`;
    }

    user +=
        `\nCode (>>> marks the target line):\n` +
        `\`\`\`python\n${surroundingCode}\n\`\`\``;

    // Serialise as JSON so both Ollama and cloud clients can parse it uniformly
    const prompt: BuiltPrompt = { system, user };
    return JSON.stringify(prompt);
}
