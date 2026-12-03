import { error } from '@sveltejs/kit';
import { verdict } from '#lib/moderation.js';
import { actorDid } from '#lib/server/actors.js';
import { loadAuthor } from '#lib/server/authors.js';
import { index } from '#lib/server/contrail/runtime.js';
import { cachedRead } from '#lib/server/edge-cache.js';
import { pageLimited } from '#lib/server/rate-limit.js';
import { viewerDid } from '#lib/server/repo.js';
import { authorView, listTiles } from '#lib/server/tiles.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, fetch, getClientAddress }) => {
	// An account with thousands of records costs its page a pass over them all.
	if (await pageLimited(getClientAddress())) error(429, 'Too many at once. Try again in a minute.');
	const did = await actorDid(params.actor, fetch);
	const viewer = viewerDid();
	const author = await loadAuthor(did, { fetch });
	const decision = verdict(author, [], { signedIn: !!viewer });
	// Nothing of an account is shown before its labels are known.
	if (decision.action === 'cover')
		error(503, 'This account cannot be shown right now. Try again in a moment.');
	if (decision.action === 'hide' || author.state !== 'known') error(404, 'Not found');
	const read = async () =>
		listTiles(await index(), { sort: 'new', limit: 24, did, signedIn: !!viewer }, { fetch });
	// The same for every signed-out reader, so kept for a minute, as Home is.
	const list =
		decision.action !== 'allow'
			? { tiles: [] }
			: viewer
				? await read()
				: await cachedRead(`author:${did}`, 60, read, (l) => !l.incomplete);
	const profile = authorView(author);
	return {
		pageTitle: profile.displayName || (profile.handle ? `@${profile.handle}` : 'Account'),
		pageDescription: `Mini-apps by ${profile.handle ? `@${profile.handle}` : did}.`,
		noindex: decision.action !== 'allow' || !list.tiles.length,
		profile,
		warning: decision.action === 'warn' ? decision.warning : undefined,
		mine: viewer === did,
		list
	};
};
