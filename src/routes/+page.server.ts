import { error } from '@sveltejs/kit';
import { choicesKey } from '#lib/moderation.js';
import { readerChoices } from '#lib/server/choices.js';
import { index } from '#lib/server/contrail/runtime.js';
import { cachedRead, listTtl } from '#lib/server/edge-cache.js';
import { readerLimited } from '#lib/server/rate-limit.js';
import { viewerDid } from '#lib/server/repo.js';
import { listPicked, listTiles } from '#lib/server/tiles.js';
import { pickOf } from '#lib/picks.js';
import type { PageServerLoad } from './$types';

const PAGE = 12;

export const load: PageServerLoad = async ({ fetch, url }) => {
	const viewer = viewerDid();
	const signedIn = !!viewer;
	if (viewer && (await readerLimited(viewer)))
		error(429, 'Too many at once. Try again in a minute.');
	const choices = await readerChoices(viewer);
	const signedInKey = signedIn ? `:signed-in:${choicesKey(choices)}` : '';
	// A category: the mini-apps picked for it, and nothing else. Kept as the lists below are.
	const pick = pickOf(url.searchParams.get('category'));
	if (pick) {
		const picked = await cachedRead(`home:pick:${pick.id}${signedInKey}`, listTtl(60), async () =>
			listPicked(await index(), pick.uris, { signedIn, choices }, { fetch })
		);
		return { pageTitle: pick.name, category: pick.id, picked };
	}
	const read = async () => {
		const at = await index();
		const [trending, top, fresh] = await Promise.all([
			listTiles(at, { sort: 'trending', limit: PAGE, signedIn, choices, icons: true }, { fetch }),
			listTiles(at, { sort: 'popular', limit: PAGE, signedIn, choices, icons: true }, { fetch }),
			listTiles(at, { sort: 'new', limit: PAGE, signedIn, choices, icons: true }, { fetch })
		]);
		return { trending, top, fresh };
	};
	// The same for every signed-out reader, and for every signed-in reader with the same label
	// settings (today everyone's are Bluesky's defaults): kept a minute, ten seconds when an author
	// could not be checked. Signed in, accounts that ask for signed-in readers only are listed.
	// `3`: only mini-apps with an icon, each with its colour and size.
	const key = `home:3${signedInKey}`;
	const lists = await cachedRead(key, (l) => listTtl(60)([l.trending, l.top, l.fresh]), read);
	return {
		pageDescription: 'Mini-apps for your Atmosphere account.',
		category: undefined,
		picked: undefined,
		...lists
	};
};
