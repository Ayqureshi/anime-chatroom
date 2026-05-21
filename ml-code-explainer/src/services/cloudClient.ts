import * as vscode from 'vscode';
import { BuiltPrompt } from './promptBuilder';

// Expected response shape from your Cloudflare Worker
interface WorkerResponse {
    response?: string;
    text?    : string;
    content? : string;
    error?   : string;
}

export async function callCloud(
    promptJson : string,
    config     : vscode.WorkspaceConfiguration,
    token?     : vscode.CancellationToken
): Promise<string> {
    const endpoint = config.get<string>('cloudEndpoint', '');
    if (!endpoint) throw new Error('No cloudEndpoint configured in settings.');

    const { system, user } = JSON.parse(promptJson) as BuiltPrompt;

    const controller = new AbortController();
    token?.onCancellationRequested(() => controller.abort());

    const res = await fetch(endpoint, {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({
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

    const data = await res.json() as WorkerResponse;
    if (data.error) throw new Error(`Worker error: ${data.error}`);

    const text = (data.response ?? data.text ?? data.content ?? '').trim();
    if (!text) throw new Error('Cloud returned an empty response');
    return text;
}
