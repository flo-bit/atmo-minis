import { env } from 'cloudflare:workers';
import { ingest } from '#lib/server/contrail/runtime.js';
import type { RequestHandler } from './$types';

const encoder = new TextEncoder();

/** Constant-time string equality via SHA-256 digests so secret length never leaks. */
async function matchesSecret(provided: string | null, expected: string): Promise<boolean> {
	if (!provided) return false;
	const [a, b] = await Promise.all([
		crypto.subtle.digest('SHA-256', encoder.encode(provided)),
		crypto.subtle.digest('SHA-256', encoder.encode(expected))
	]);
	const left = new Uint8Array(a);
	const right = new Uint8Array(b);
	let diff = 0;
	for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
	return diff === 0;
}

export const POST: RequestHandler = async ({ request }) => {
	const secret = (env as Env & { CRON_SECRET?: string }).CRON_SECRET;
	if (!secret || !(await matchesSecret(request.headers.get('X-Cron-Secret'), secret)))
		return new Response('Unauthorized', { status: 401 });
	if (!env.DB) return new Response('Index unavailable', { status: 503 });
	try {
		await ingest(env.DB);
		return new Response('OK');
	} catch (cause) {
		console.error('[index] Ingestion failed', cause);
		return new Response('Ingestion failed', { status: 503 });
	}
};
