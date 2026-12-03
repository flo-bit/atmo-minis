import { error } from '@sveltejs/kit';
import { DID } from '../site.js';
import { cachedRead } from './edge-cache.js';

const HANDLE =
	/^(?=.{3,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * The DID an address names: itself, or the account a handle belongs to (asked of Bluesky's
 * API, which only answers for handles the account confirms). 404 when there is none.
 */
export async function actorDid(actor: string, fetcher: typeof fetch = fetch): Promise<string> {
	let decoded: string;
	try {
		decoded = decodeURIComponent(actor);
	} catch {
		error(404, 'Not found');
	}
	if (DID.test(decoded)) return decoded;
	const handle = decoded.replace(/^@/, '').toLowerCase();
	if (!HANDLE.test(handle)) error(404, 'Not found');
	const did = await cachedRead(`handle/${handle}`, 300, async () => {
		const url = new URL('https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle');
		url.searchParams.set('handle', handle);
		let response: Response;
		try {
			response = await fetcher(url, { signal: AbortSignal.timeout(5_000) });
		} catch {
			error(502, 'Could not look up this account');
		}
		if (response.status === 400 || response.status === 404) return '';
		if (!response.ok) error(502, 'Could not look up this account');
		const found = ((await response.json()) as { did?: unknown }).did;
		return typeof found === 'string' && DID.test(found) ? found : '';
	});
	if (!did) error(404, 'Not found');
	return did;
}
