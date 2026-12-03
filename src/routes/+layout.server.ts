import { loadAuthor } from '#lib/server/authors.js';
import { viewer as signedIn, viewerDid } from '#lib/server/repo.js';
import type { LayoutServerLoad } from './$types';

export type Viewer = {
	did: string;
	handle?: string;
	displayName?: string;
	avatar?: string;
	/** Whether the session may post to Bluesky: its switch was on at sign-in. */
	canPost: boolean;
};

export const load: LayoutServerLoad = async ({ fetch }) => {
	const did = viewerDid();
	if (!did) return { viewer: null };
	// The session stands even when the account's profile cannot be read right now. A permission
	// that cannot be checked right now is not one.
	const [author, canPost] = await Promise.all([
		loadAuthor(did, { fetch }).catch(() => undefined),
		signedIn()
			.can('post')
			.catch(() => false)
	]);
	const viewer: Viewer =
		author?.state === 'known'
			? {
					did,
					handle: author.handle,
					displayName: author.displayName,
					avatar: author.avatar,
					canPost
				}
			: { did, canPost };
	return { viewer };
};
