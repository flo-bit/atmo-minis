import { env } from 'cloudflare:workers';
import { limitKey } from './limit-key.js';

type Binding = 'API_LIMIT' | 'UPLOAD_LIMIT';

/**
 * Whether `key` has used up its requests for now (`ratelimits` in `wrangler.jsonc`, counted per
 * Cloudflare location). Without the binding (tests, Vite dev) nothing is limited, and a limiter
 * that fails does not take the site down.
 */
export async function overLimit(binding: Binding, key: string): Promise<boolean> {
	const limiter = (env as Partial<Record<Binding, RateLimit>>)[binding];
	if (!limiter) return false;
	try {
		return !(await limiter.limit({ key })).success;
	} catch {
		return false;
	}
}

/**
 * Pages that read the index for whatever a reader typed (search, "Show more"): 60 a minute for
 * each client address, in the API's namespace under keys of their own, so that neither uses up
 * the other.
 */
export const pageLimited = (address: string) => overLimit('API_LIMIT', `page:${limitKey(address)}`);

/**
 * Pages a signed-in reader loads that read the index on every view (Home, the library): 60 a
 * minute for each account, whatever address it comes from.
 */
export const readerLimited = (did: string) => overLimit('API_LIMIT', `reader:${did}`);
