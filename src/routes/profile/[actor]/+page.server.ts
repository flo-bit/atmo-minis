import { error } from '@sveltejs/kit';
import { isAccountHidden } from '@atmo-dev/contrail';
import { verdict } from '#lib/moderation.js';
import { actorDid } from '#lib/server/actors.js';
import { loadAuthor } from '#lib/server/authors.js';
import { readerChoices } from '#lib/server/choices.js';
import { index } from '#lib/server/contrail/runtime.js';
import { cachedRead, listTtl } from '#lib/server/edge-cache.js';
import { pageLimited } from '#lib/server/rate-limit.js';
import { viewerDid } from '#lib/server/repo.js';
import { authorView, listTiles, type AuthorView } from '#lib/server/tiles.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, fetch, getClientAddress }) => {
	// An account with thousands of records costs its page a pass over them all.
	if (await pageLimited(getClientAddress())) error(429, 'Too many at once. Try again in a minute.');
	const did = await actorDid(params.actor, fetch);
	const viewer = viewerDid();
	const signedIn = !!viewer;
	const choices = await readerChoices(viewer);
	const author = await loadAuthor(did, { fetch });
	const page = verdict(author, [], { signedIn, context: 'page', choices });
	// Nothing of an account is shown before its labels are known.
	if (page.action === 'cover')
		error(503, 'This account cannot be shown right now. Try again in a moment.');
	if (page.action === 'hide' || author.state !== 'known') error(404, 'Not found');
	const at = await index();
	// Taken down here (a moderator's action, `docs/moderation.md`): as if it were not there.
	if (await isAccountHidden(at.db, did)) error(404, 'Not found');
	// A label that covers the account covers each of its mini-apps on the list; one that keeps
	// them off lists keeps them off this one too.
	const listedHere = verdict(author, [], { signedIn, context: 'list', choices }).action !== 'hide';
	const read = () => listTiles(at, { sort: 'new', limit: 24, did, signedIn, choices }, { fetch });
	// The same for every signed-out reader, so kept for a minute, as Home is.
	const list = !listedHere
		? { tiles: [] }
		: viewer
			? await read()
			: await cachedRead(`author:${did}`, listTtl(60), read);
	const warning = page.action === 'warn' ? page.warning : undefined;
	// A label covers the account: its avatar is not sent either.
	const shown = authorView(author);
	const profile: AuthorView = warning ? { ...shown, avatar: undefined } : shown;
	return {
		pageTitle: profile.displayName || (profile.handle ? `@${profile.handle}` : 'Account'),
		pageDescription: `Mini-apps by ${profile.handle ? `@${profile.handle}` : did}.`,
		noindex: page.action !== 'allow' || !list.tiles.length,
		profile,
		// The avatar is covered too; the reason is said only where nothing is listed.
		covered: !!warning,
		unlisted: listedHere ? undefined : warning,
		mine: viewer === did,
		list
	};
};
