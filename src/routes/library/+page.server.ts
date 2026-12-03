import { error } from '@sveltejs/kit';
import { readerChoices } from '#lib/server/choices.js';
import { index } from '#lib/server/contrail/runtime.js';
import { readerLimited } from '#lib/server/rate-limit.js';
import { viewerDid } from '#lib/server/repo.js';
import { library } from '#lib/server/tiles.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ fetch }) => {
	const did = viewerDid();
	if (did && (await readerLimited(did))) error(429, 'Too many at once. Try again in a minute.');
	return {
		pageTitle: 'Library',
		noindex: true,
		apps: did ? await library(await index(), did, { fetch, choices: await readerChoices(did) }) : []
	};
};
