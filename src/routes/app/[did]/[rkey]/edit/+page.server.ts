import { error } from '@sveltejs/kit';
import type { Existing } from '#lib/components/PublishForm.svelte';
import { viewer, viewerDid } from '#lib/server/repo.js';
import { RKEY, TILE } from '#lib/site.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }) => {
	// Only its author changes a mini-app, and only from the record as their account has it now.
	if (!RKEY.test(params.rkey) || viewerDid() !== params.did) error(404, 'Not found');
	const repo = viewer();
	const record = await repo.get(TILE, params.rkey);
	const tile = record?.value.tile as Existing['tile'] | undefined;
	if (!tile || typeof tile !== 'object' || !tile.resources) error(404, 'Not found');
	return {
		pageTitle: `Edit ${typeof tile.name === 'string' ? tile.name : 'mini-app'}`,
		noindex: true,
		canPublish: await repo.can('publish'),
		existing: { did: repo.did, rkey: params.rkey, tile } satisfies Existing
	};
};
