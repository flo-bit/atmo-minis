import { error } from '@sveltejs/kit';
import { choicesKey } from '#lib/moderation.js';
import { readerChoices } from '#lib/server/choices.js';
import { index } from '#lib/server/contrail/runtime.js';
import { cachedRead, listTtl } from '#lib/server/edge-cache.js';
import { readerLimited } from '#lib/server/rate-limit.js';
import { viewerDid } from '#lib/server/repo.js';
import { listTiles } from '#lib/server/tiles.js';
import type { PageServerLoad } from './$types';

const PAGE = 12;

export const load: PageServerLoad = async ({ fetch }) => {
	const viewer = viewerDid();
	const signedIn = !!viewer;
	if (viewer && (await readerLimited(viewer)))
		error(429, 'Too many at once. Try again in a minute.');
	const choices = await readerChoices(viewer);
	const read = async () => {
		const at = await index();
		const [popular, fresh] = await Promise.all([
			listTiles(at, { sort: 'popular', limit: PAGE, signedIn, choices }, { fetch }),
			listTiles(at, { sort: 'new', limit: PAGE, signedIn, choices }, { fetch })
		]);
		return { popular, fresh };
	};
	// The same for every signed-out reader, and for every signed-in reader with the same label
	// settings (today everyone's are Bluesky's defaults): kept a minute, ten seconds when an author
	// could not be checked. Signed in, accounts that ask for signed-in readers only are listed.
	const key = signedIn ? `home:signed-in:${choicesKey(choices)}` : 'home';
	const lists = await cachedRead(key, (l) => listTtl(60)([l.popular, l.fresh]), read);
	return { pageDescription: 'Mini-apps for your Atmosphere account.', ...lists };
};
