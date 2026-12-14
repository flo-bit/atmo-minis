import { error } from '@sveltejs/kit';
import type { Existing } from '#lib/components/PublishForm.svelte';
import { checkedProtocols, PublishError } from '#lib/publish/protocols.js';
import { publicReadsEnabled } from '#lib/public-reads.js';
import { viewer, viewerDid } from '#lib/server/repo.js';
import { CID, RKEY, TILE } from '#lib/site.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }) => {
	// Only its author changes a mini-app, and only from the record as their account has it now.
	if (!RKEY.test(params.rkey) || viewerDid() !== params.did) error(404, 'Not found');
	const repo = viewer();
	const record = await repo.get(TILE, params.rkey);
	const tile = record?.value.tile as Existing['tile'] | undefined;
	if (!tile || typeof tile !== 'object' || !tile.resources) error(404, 'Not found');
	if (!record?.cid || !CID.test(record.cid))
		error(502, 'Could not verify this version. Reload to try again.');
	try {
		if (checkedProtocols(tile.protocols)?.atproto && !publicReadsEnabled)
			error(422, 'Editing mini-apps that read public data is disabled.');
	} catch (cause) {
		if (cause instanceof PublishError) error(422, cause.message);
		throw cause;
	}
	return {
		pageTitle: `Edit ${typeof tile.name === 'string' ? tile.name : 'mini-app'}`,
		noindex: true,
		canPublish: await repo.can('publish'),
		existing: { did: repo.did, rkey: params.rkey, recordCid: record.cid, tile } satisfies Existing
	};
};
