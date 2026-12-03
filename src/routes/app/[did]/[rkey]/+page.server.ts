import { error, redirect } from '@sveltejs/kit';
import { actorDid } from '#lib/server/actors.js';
import { readerChoices } from '#lib/server/choices.js';
import { mayPost } from '#lib/server/post.js';
import { index } from '#lib/server/contrail/runtime.js';
import { viewerDid } from '#lib/server/repo.js';
import { authorView, getTile, listInstalls } from '#lib/server/tiles.js';
import { DID, RKEY, tilePath, tileUri } from '#lib/site.js';
import type { TileDetail } from '#lib/tile.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, fetch, url }) => {
	if (!RKEY.test(params.rkey)) error(404, 'Not found');
	// The address names the account by DID: a handle can change hands, a DID cannot.
	if (!DID.test(params.did))
		redirect(307, `${tilePath(await actorDid(params.did, fetch), params.rkey)}${url.search}`);
	const viewer = viewerDid();
	const at = await index();
	const found = await getTile(at, params.did, params.rkey, {
		fetch,
		signedIn: !!viewer,
		choices: await readerChoices(viewer)
	});
	if (!found || found.verdict.action === 'hide') error(404, 'Not found');
	// Nothing of a mini-app is shown, and it does not run, before its author's labels are known.
	if (found.verdict.action === 'cover')
		error(503, 'This mini-app cannot be shown right now. Try again in a moment.');
	const { author, verdict } = found;
	const warning = verdict.action === 'warn' ? verdict.warning : undefined;
	const mine = viewer === params.did;
	// Adult content for a reader who has it switched off (everyone, for now): covered with no
	// "Show", and nothing of it is sent. Its author still sees their own.
	const locked = verdict.action === 'warn' && !verdict.override && !mine;
	const tile: TileDetail = locked
		? {
				...pick(found.tile, ['uri', 'cid', 'did', 'rkey', 'installs']),
				name: '',
				categories: [],
				screenshots: [],
				files: 0,
				bytes: 0
			}
		: found.tile;
	const installed = viewer
		? (await listInstalls(at, viewer, tileUri(params.did, params.rkey))).length > 0
		: false;
	return {
		pageTitle: warning ? 'Mini-app' : tile.name,
		// A labelled mini-app has no words or picture of its own in a link preview.
		pageDescription: warning ? undefined : tile.description,
		ogImage: warning ? undefined : tile.preview,
		ogImageAlt: warning ? undefined : (tile.screenshots[0]?.label ?? tile.name),
		noindex: !!warning,
		tile,
		// Covered: who, and nothing a label could be about (no avatar, no display name).
		author: warning
			? {
					did: author.did,
					...(author.state === 'known' && author.handle ? { handle: author.handle } : {})
				}
			: authorView(author),
		warning,
		locked,
		installed,
		mine,
		// Posted to Bluesky from here only when nothing covers it, for the author too.
		postable: !!viewer && mayPost(verdict)
	};
};

const pick = <T extends object, K extends keyof T>(from: T, keys: K[]) =>
	Object.fromEntries(keys.map((key) => [key, from[key]])) as Pick<T, K>;
