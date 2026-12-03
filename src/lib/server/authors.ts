import { countsForContent, coversPicture, splitAccountLabels, type Author } from '../moderation.js';
import { DID } from '../site.js';

// Who published a mini-app, and the labels on that account: from Bluesky's public API, which
// carries the labels of Bluesky's moderation service. Asked for in batches, kept for five
// minutes. A lookup that fails says nothing about the account: it is `unknown`, never clean.

const APPVIEW = 'https://public.api.bsky.app';
const BATCH = 25;
const TTL_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 5_000;

type Fetch = typeof fetch;
const held = new Map<string, { author: Author; at: number }>();

const edgeCache = () =>
	typeof caches !== 'undefined' && 'default' in caches
		? (caches as unknown as { default: Cache }).default
		: undefined;
const cacheKey = (did: string) =>
	new Request(`https://edge-cache.internal/author/${encodeURIComponent(did)}`);

async function fromEdge(did: string): Promise<Author | undefined> {
	const hit = await edgeCache()
		?.match(cacheKey(did))
		.catch(() => undefined);
	if (!hit) return undefined;
	try {
		const author = (await hit.json()) as Author;
		return author.did === did && author.state !== 'unknown' ? author : undefined;
	} catch {
		return undefined;
	}
}

function keep(author: Author, edge = true) {
	if (author.state === 'unknown') return;
	if (held.size > 5000) held.clear();
	held.set(author.did, { author, at: Date.now() });
	if (!edge) return;
	void edgeCache()
		?.put(
			cacheKey(author.did),
			new Response(JSON.stringify(author), {
				headers: { 'content-type': 'application/json', 'cache-control': `max-age=${TTL_MS / 1000}` }
			})
		)
		.catch(() => {});
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

async function ask(dids: string[], fetcher: Fetch): Promise<Map<string, Author>> {
	const url = new URL('/xrpc/app.bsky.actor.getProfiles', APPVIEW);
	for (const did of dids) url.searchParams.append('actors', did);
	const found = new Map<string, Author>();
	let profiles: unknown;
	try {
		const response = await fetcher(url, {
			signal: AbortSignal.timeout(TIMEOUT_MS),
			headers: { accept: 'application/json' }
		});
		if (!response.ok) throw new Error(`Profiles: ${response.status}`);
		profiles = ((await response.json()) as { profiles?: unknown }).profiles;
		if (!Array.isArray(profiles)) throw new Error('Profiles: not a list');
	} catch {
		for (const did of dids) found.set(did, { did, state: 'unknown' });
		return found;
	}
	for (const profile of profiles as Record<string, unknown>[]) {
		const did = text(profile?.did);
		const handle = text(profile?.handle);
		if (!did || !dids.includes(did)) continue;
		// A label list that is not a list is not "no labels".
		if (profile.labels !== undefined && !Array.isArray(profile.labels)) continue;
		const labels = splitAccountLabels(profile.labels, did);
		// An avatar or a name a label covers (on the account, or on the profile record) is not
		// shown at all: the handle names the account.
		const covered = [...labels.account, ...labels.profile].some(coversPicture);
		const displayName = covered ? undefined : text(profile.displayName)?.slice(0, 100);
		const avatar = covered ? undefined : text(profile.avatar);
		const createdAt = text(profile.createdAt);
		found.set(did, {
			did,
			state: 'known',
			...(handle && handle !== 'handle.invalid' ? { handle } : {}),
			...(displayName ? { displayName } : {}),
			...(avatar?.startsWith('https://cdn.bsky.app/') ? { avatar } : {}),
			...(createdAt && Number.isFinite(Date.parse(createdAt)) ? { createdAt } : {}),
			labels: [...new Set([...labels.account, ...labels.profile.filter(countsForContent)])]
		});
	}
	// The API leaves out accounts it does not show: taken down, suspended, deactivated, deleted.
	for (const did of dids) if (!found.has(did)) found.set(did, { did, state: 'gone' });
	return found;
}

/** Requests to Bluesky's API at once: a Worker holds six connections open at a time. */
const CONCURRENCY = 6;

/**
 * Every DID gets an answer. At most `maxRequests` requests are made (25 accounts each), six at
 * a time; what is left over is `unknown`, and so covered, until a later request has looked it
 * up. `edge: false` leaves the Cache API out (a match and a put for each account, and a Worker
 * may make 1,000 such calls a request): for the cron's lookups of many accounts at once.
 */
export async function loadAuthors(
	dids: readonly string[],
	{
		fetch: fetcher = fetch,
		maxRequests = 4,
		edge = true
	}: { fetch?: Fetch; maxRequests?: number; edge?: boolean } = {}
): Promise<Map<string, Author>> {
	const result = new Map<string, Author>();
	const missing: string[] = [];
	const now = Date.now();
	for (const did of new Set(dids)) {
		if (!DID.test(did)) {
			result.set(did, { did, state: 'gone' });
			continue;
		}
		const cached = held.get(did);
		if (cached && now - cached.at < TTL_MS) result.set(did, cached.author);
		else missing.push(did);
	}
	// Only the accounts that could still be asked for are looked for at the edge.
	if (edge)
		await Promise.all(
			missing.slice(0, maxRequests * BATCH).map(async (did) => {
				const author = await fromEdge(did);
				if (author) {
					result.set(did, author);
					held.set(did, { author, at: now });
				}
			})
		);
	const wanted = missing.filter((did) => !result.has(did));
	const batches: string[][] = [];
	for (let i = 0; i < wanted.length; i += BATCH) batches.push(wanted.slice(i, i + BATCH));
	for (const batch of batches.slice(maxRequests))
		for (const did of batch) result.set(did, { did, state: 'unknown' });
	const asked = batches.slice(0, maxRequests);
	let next = 0;
	await Promise.all(
		Array.from({ length: Math.min(CONCURRENCY, asked.length) }, async () => {
			while (next < asked.length) {
				const answers = await ask(asked[next++], fetcher);
				for (const [did, author] of answers) {
					result.set(did, author);
					keep(author, edge);
				}
			}
		})
	);
	return result;
}

export async function loadAuthor(did: string, options?: { fetch?: Fetch }): Promise<Author> {
	return (await loadAuthors([did], options)).get(did) ?? { did, state: 'unknown' };
}

/** For tests. */
export function forgetAuthors() {
	held.clear();
}

/** Development only: an account that exists nowhere else (`server/mock.ts`). */
export function pinAuthor(author: Author) {
	held.set(author.did, { author, at: Number.MAX_SAFE_INTEGER });
}
