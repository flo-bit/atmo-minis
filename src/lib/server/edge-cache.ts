/**
 * Read-through cache on Cloudflare's Cache API (`caches.default`), for what is the same for
 * every reader. It is shared by the workers of a data center and outlives each of them. Where
 * there is none (tests, some local runs), `load` simply runs every time.
 *
 * Entries last `ttlSeconds`. A cache that cannot be read or written never fails the read.
 */
export async function cachedRead<T>(
	key: string,
	ttlSeconds: number,
	load: () => T | Promise<T>,
	/** Whether a loaded value may be kept; one that is missing something is loaded again. */
	keep: (value: T) => boolean = () => true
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
	if (value != null && keep(value))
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
