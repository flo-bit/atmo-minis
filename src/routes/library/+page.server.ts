import { readerChoices } from '#lib/server/choices.js';
import { index } from '#lib/server/contrail/runtime.js';
import { viewerDid } from '#lib/server/repo.js';
import { library } from '#lib/server/tiles.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ fetch }) => {
	const did = viewerDid();
	return {
		pageTitle: 'Library',
		noindex: true,
		apps: did ? await library(await index(), did, { fetch, choices: await readerChoices(did) }) : []
	};
};
