import { readerChoices } from '#lib/server/choices.js';
import { index } from '#lib/server/contrail/runtime.js';
import { cachedRead, listTtl } from '#lib/server/edge-cache.js';
import { viewerDid } from '#lib/server/repo.js';
import { listTiles } from '#lib/server/tiles.js';
import type { PageServerLoad } from './$types';

const PAGE = 12;

export const load: PageServerLoad = async ({ fetch }) => {
	const viewer = viewerDid();
	const signedIn = !!viewer;
	const choices = await readerChoices(viewer);
	const read = async () => {
		const at = await index();
		const [popular, fresh] = await Promise.all([
			listTiles(at, { sort: 'popular', limit: PAGE, signedIn, choices }, { fetch }),
			listTiles(at, { sort: 'new', limit: PAGE, signedIn, choices }, { fetch })
		]);
		return { popular, fresh };
	};
	// The same for every signed-out reader, so kept for a minute (ten seconds when an author could
	// not be checked), and never what a signed-in reader may see.
	const lists = signedIn
		? await read()
		: await cachedRead('home', (l) => listTtl(60)([l.popular, l.fresh]), read);
	return { pageDescription: 'Mini-apps for your Atmosphere account.', ...lists };
};
