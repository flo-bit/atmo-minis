import { index } from '#lib/server/contrail/runtime.js';
import { cachedRead } from '#lib/server/edge-cache.js';
import { viewerDid } from '#lib/server/repo.js';
import { listTiles } from '#lib/server/tiles.js';
import type { PageServerLoad } from './$types';

const PAGE = 12;

export const load: PageServerLoad = async ({ fetch }) => {
	const signedIn = !!viewerDid();
	const read = async () => {
		const at = await index();
		const [popular, fresh] = await Promise.all([
			listTiles(at, { sort: 'popular', limit: PAGE, signedIn }, { fetch }),
			listTiles(at, { sort: 'new', limit: PAGE, signedIn }, { fetch })
		]);
		return { popular, fresh };
	};
	// The same for every signed-out reader, so kept for a minute; never when something is
	// missing from it, and never what a signed-in reader may see.
	const lists = signedIn
		? await read()
		: await cachedRead('home', 60, read, (l) => !l.popular.incomplete && !l.fresh.incomplete);
	return { pageDescription: 'Mini-apps for your Atmosphere account.', ...lists };
};
