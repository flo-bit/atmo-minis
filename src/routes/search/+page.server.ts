import { error } from '@sveltejs/kit';
import { categories as loadCategories, usedCategory } from '#lib/server/categories.js';
import { index } from '#lib/server/contrail/runtime.js';
import { cachedRead } from '#lib/server/edge-cache.js';
import { pageLimited } from '#lib/server/rate-limit.js';
import { viewerDid } from '#lib/server/repo.js';
import { listTiles } from '#lib/server/tiles.js';
import { category as cleanCategory } from '#lib/tile.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, fetch, getClientAddress }) => {
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
	const category = cleanCategory(url.searchParams.get('category')) ?? '';
	const at = await index();
	const categories = await loadCategories(at);
	if (!q && !category) return { pageTitle: 'Search', noindex: true, q, category, categories };
	// Each new word is a query of its own that no cache has seen.
	if (await pageLimited(getClientAddress()))
		error(429, 'Too many searches at once. Try again in a minute.');
	const pageTitle = q ? `“${q}”` : 'Search';
	if (category && !(await usedCategory(at, category)))
		return { pageTitle, noindex: true, q, category, categories, list: { tiles: [] } };
	const signedIn = !!viewerDid();
	const read = () =>
		listTiles(
			at,
			{
				sort: 'popular',
				limit: 24,
				search: q || undefined,
				category: category || undefined,
				signedIn
			},
			{ fetch }
		);
	// The same for every signed-out reader, so kept for a minute, as Home is; never when
	// something is missing from it, and never what a signed-in reader may see.
	const list = signedIn
		? await read()
		: await cachedRead(`search:${q.toLowerCase()}\n${category}`, 60, read, (l) => !l.incomplete);
	return { pageTitle, noindex: true, q, category, categories, list };
};
