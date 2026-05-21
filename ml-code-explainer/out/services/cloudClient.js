"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.callCloud = callCloud;
async function callCloud(promptJson, config, token) {
    const endpoint = config.get('cloudEndpoint', '');
    if (!endpoint)
        throw new Error('No cloudEndpoint configured in settings.');
    const { system, user } = JSON.parse(promptJson);
    const controller = new AbortController();
    token?.onCancellationRequested(() => controller.abort());
    const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            system,
            prompt: user,
            // Pass through so your Worker can route / log by source
            source: 'ml-code-explainer-vscode',
        }),
        signal: controller.signal,
    });
    if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Cloud ${res.status}: ${body}`);
    }
    const data = await res.json();
    if (data.error)
        throw new Error(`Worker error: ${data.error}`);
    const text = (data.response ?? data.text ?? data.content ?? '').trim();
    if (!text)
        throw new Error('Cloud returned an empty response');
    return text;
}
//# sourceMappingURL=cloudClient.js.map