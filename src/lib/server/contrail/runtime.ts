import { Contrail, getServingSourcePosition, MAX_NOTIFY_URIS } from '@atmo-dev/contrail';
import { error } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import config, { createAppIndexes, moderatorDids } from '../../contrail.config.js';
import { loadAuthors } from '../authors.js';
import { capIndex } from './cap.js';
import { rankTrending, trendingEmpty } from './trending.js';

let contrail: Contrail | undefined;
const initialized = new WeakMap<D1Database, Promise<void>>();

/** Made on first use, when the Worker's variables can be read. */
function made(): Contrail {
	if (contrail) return contrail;
	const moderators = moderatorDids((env as { MODERATOR_DIDS?: string }).MODERATOR_DIDS);
	return (contrail = new Contrail({ ...config, moderation: { moderators, reports: false } }));
}

export async function initIndex(db: D1Database) {
	const contrail = made();
	let ready = initialized.get(db);
	if (!ready) {
		ready = (async () => {
			await contrail.init(db);
			await createAppIndexes(db);
		})().catch((cause) => {
			initialized.delete(db);
			throw cause;
		});
		initialized.set(db, ready);
	}
	await ready;
	return contrail;
}

export async function index() {
	const db = env.DB;
	if (!db) error(503, 'The index is unavailable');
	return { db, contrail: await initIndex(db) };
}

/** Writes to an account are authoritative. If telling the index fails, ingestion catches up. */
export async function notify(uris: string | string[]) {
	try {
		const { contrail, db } = await index();
		const list = Array.isArray(uris) ? uris : [uris];
		for (let i = 0; i < list.length; i += MAX_NOTIFY_URIS) {
			const result = await contrail.notify(list.slice(i, i + MAX_NOTIFY_URIS), db);
			if (result.errors?.length) console.warn('[index] Some record updates were deferred');
		}
	} catch (cause) {
		console.error('[index] Immediate update failed', cause);
	}
}

/**
 * One scheduled cycle. The two collections carry a few commits an hour, so a cycle is nearly
 * always empty; the budget is atmo.blog's, which drains a burst of thousands in a few minutes
 * (at Contrail's default of 250 a cycle, one such burst left that index hours behind).
 */
export const INGEST_BUDGET = { maxDrainMs: 20_000, maxCandidates: 3_000 } as const;

export async function ingest(db: D1Database) {
	const index = await initIndex(db);
	// An empty database must get its starting position from an Alluvium bootstrap: starting at
	// the live head silently skips every record published before.
	if (!(await getServingSourcePosition(db))) throw new Error('Backfill the index first');
	await index.ingest(INGEST_BUDGET, db);
}

/** What one account can add to the index (`cap.ts`), and the operator's own lists. */
export async function capIndexNow(db: D1Database) {
	const index = await initIndex(db);
	return capIndex(db, index.config);
}

/**
 * Trending (`trending.ts`), ranked from the last week's installs: when `due`, or while nothing
 * is ranked (right after a deploy, or a dev server's first cron call).
 */
export async function rankTrendingNow(db: D1Database, due = true) {
	await initIndex(db);
	if (!due && !(await trendingEmpty(db))) return { ranked: 0, changed: false };
	return rankTrending(db, {
		// Up to 200 installing accounts a run (8 requests); any beyond weigh as new accounts do.
		installers: (dids) => loadAuthors(dids, { maxRequests: 8 })
	});
}
