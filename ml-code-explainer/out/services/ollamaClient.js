"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isOllamaAvailable = isOllamaAvailable;
exports.callOllama = callOllama;
const OLLAMA_BASE = 'http://localhost:11434';
// Lightweight ping to /api/tags — resolves quickly when Ollama is up
async function isOllamaAvailable() {
    try {
        const res = await fetch(`${OLLAMA_BASE}/api/tags`, {
            signal: AbortSignal.timeout(1500),
        });
        return res.ok;
    }
    catch {
        return false;
    }
}
async function callOllama(promptJson, config, token) {
    const { system, user } = JSON.parse(promptJson);
    const model = config.get('ollamaModel', 'qwen2.5-coder');
    const controller = new AbortController();
    token?.onCancellationRequested(() => controller.abort());
    const res = await fetch(`${OLLAMA_BASE}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model,
            system,
            prompt: user,
            stream: false,
            options: {
                temperature: 0.3,
                num_predict: 220,
                stop: ['\n\n', '```'],
            },
        }),
        signal: controller.signal,
    });
    if (!res.ok) {
        throw new Error(`Ollama ${res.status}: ${await res.text()}`);
    }
    const data = await res.json();
    const text = data.response?.trim() ?? '';
    if (!text)
        throw new Error('Ollama returned an empty response');
    return text;
}
//# sourceMappingURL=ollamaClient.js.map