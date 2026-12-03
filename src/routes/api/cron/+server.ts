import { env } from 'cloudflare:workers';
import { pruneD1Sessions } from '@svelte-atproto/oauth/server/stores/cloudflare';
import { capIndexNow, ingest, rankTrendingNow } from '#lib/server/contrail/runtime.js';
import type { RequestHandler } from './$types';

// The minute cron (`contrail append-scheduled` patches the built Worker's `scheduled()` to post
// here). It runs no sign-in (`hooks.server.ts`): ingestion needs none.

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

/** Once a day, in the cycle at 03:00 UTC. A cycle that is missed leaves it for the next day. */
const pruneDue = (now: Date) => now.getUTCHours() === 3 && now.getUTCMinutes() === 0;
/** Every ten minutes: it passes over every mini-app once. Trending is ranked after it. */
const capDue = (now: Date) => now.getUTCMinutes() % 10 === 5;

export const POST: RequestHandler = async ({ request }) => {
	const secret = (env as Env & { CRON_SECRET?: string }).CRON_SECRET;
	if (!secret || !(await matchesSecret(request.headers.get('X-Cron-Secret'), secret)))
		return new Response('Unauthorized', { status: 401 });
	if (!env.DB) return new Response('Index unavailable', { status: 503 });
	const started = new Date();
	let ingested = true;
	try {
		await ingest(env.DB);
	} catch (cause) {
		console.error('[index] Ingestion failed', cause);
		ingested = false;
	}
	// One account's flood of records, and what the operator's lists keep out (`cap.ts`).
	if (capDue(started)) {
		try {
			await capIndexNow(env.DB);
		} catch (cause) {
			console.error('[index] Capping failed', cause);
		}
	}
	// The last week's installs, ranked into a small table that Trending reads (`trending.ts`):
	// after the cap, and on any run while nothing is ranked yet (one row read).
	try {
		await rankTrendingNow(env.DB, capDue(started));
	} catch (cause) {
		console.error('[index] Ranking Trending failed', cause);
	}
	// Sessions nobody used for 400 days, and logins that were never finished.
	if (pruneDue(started) && env.OAUTH_DB) {
		try {
			const pruned = await pruneD1Sessions(env.OAUTH_DB);
			console.info(`[sessions] Pruned ${pruned}`);
		} catch (cause) {
			console.error('[sessions] Pruning failed', cause);
		}
	}
	return ingested ? new Response('OK') : new Response('Ingestion failed', { status: 503 });
};
