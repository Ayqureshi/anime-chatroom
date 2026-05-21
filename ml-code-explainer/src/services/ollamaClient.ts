import * as vscode from 'vscode';
import { BuiltPrompt } from './promptBuilder';

const OLLAMA_BASE = 'http://localhost:11434';

// Lightweight ping to /api/tags — resolves quickly when Ollama is up
export async function isOllamaAvailable(): Promise<boolean> {
    try {
        const res = await fetch(`${OLLAMA_BASE}/api/tags`, {
            signal: AbortSignal.timeout(1500),
        });
        return res.ok;
    } catch {
        return false;
    }
}

export async function callOllama(
    promptJson : string,
    config     : vscode.WorkspaceConfiguration,
    token?     : vscode.CancellationToken
): Promise<string> {
    const { system, user } = JSON.parse(promptJson) as BuiltPrompt;
    const model = config.get<string>('ollamaModel', 'qwen2.5-coder');

    const controller = new AbortController();
    token?.onCancellationRequested(() => controller.abort());

    const res = await fetch(`${OLLAMA_BASE}/api/generate`, {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({
            model,
            system,
            prompt : user,
            stream : false,
            options: {
                temperature: 0.3,
                num_predict: 220,
                stop       : ['\n\n', '```'],
            },
        }),
        signal: controller.signal,
    });

    if (!res.ok) {
        throw new Error(`Ollama ${res.status}: ${await res.text()}`);
    }

    const data = await res.json() as { response?: string };
    const text = data.response?.trim() ?? '';
    if (!text) throw new Error('Ollama returned an empty response');
    return text;
}
