import { loadAuthor } from '#lib/server/authors.js';
import { viewerDid } from '#lib/server/repo.js';
import type { LayoutServerLoad } from './$types';

export type Viewer = { did: string; handle?: string; displayName?: string; avatar?: string };

export const load: LayoutServerLoad = async ({ fetch }) => {
	const did = viewerDid();
	if (!did) return { viewer: null };
	// The session stands even when the account's profile cannot be read right now.
	const author = await loadAuthor(did, { fetch }).catch(() => undefined);
	const viewer: Viewer =
		author?.state === 'known'
			? {
					did,
					handle: author.handle,
					displayName: author.displayName,
					avatar: author.avatar
				}
			: { did };
	return { viewer };
};
