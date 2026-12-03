/** Seconds an answer that is missing something is kept, at the edge only. */
export const INCOMPLETE_TTL = 10;

/** Kept `ttl` seconds when complete, briefly when an author could not be checked. */
export const listTtl =
	(ttl: number) => (value: { incomplete?: boolean } | { incomplete?: boolean }[]) =>
		(Array.isArray(value) ? value : [value]).some((list) => list.incomplete) ? INCOMPLETE_TTL : ttl;

/**
 * Read-through cache on Cloudflare's Cache API (`caches.default`), for what is the same for
 * every reader. It is shared by the workers of a data center and outlives each of them. Where
 * there is none (tests, some local runs), `load` simply runs every time.
 *
 * Entries last `ttl` seconds, which may depend on what was loaded: an answer that is missing
 * something (an author could not be checked) is kept only a few seconds, to spare the database
 * while Bluesky's API is down, and 0 keeps nothing. A cache that cannot be read or written never
 * fails the read.
 */
export async function cachedRead<T>(
	key: string,
	ttl: number | ((value: T) => number),
	load: () => T | Promise<T>
): Promise<T> {
	const cache =
		typeof caches !== 'undefined' && 'default' in caches
			? (caches as unknown as { default: Cache }).default
			: undefined;
	if (!cache) return load();
	// The host only gives the key the form of an address.
	const request = new Request(`https://edge-cache.internal/${encodeURIComponent(key)}`);
	const hit = await cache.match(request).catch(() => undefined);
	if (hit) {
		try {
			return (await hit.json()) as T;
		} catch {
			// Unreadable: loaded again, and replaced.
		}
	}
	const value = await load();
	const ttlSeconds = typeof ttl === 'number' ? ttl : ttl(value);
	if (value != null && ttlSeconds > 0)
		await cache
			.put(
				request,
				new Response(JSON.stringify(value), {
					headers: { 'content-type': 'application/json', 'cache-control': `max-age=${ttlSeconds}` }
				})
			)
			.catch(() => {});
	return value;
}
