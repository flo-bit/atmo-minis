import { error } from '@sveltejs/kit';
import { categories as loadCategories, usedCategory } from '#lib/server/categories.js';
import { readerChoices } from '#lib/server/choices.js';
import { index } from '#lib/server/contrail/runtime.js';
import { cachedRead, listTtl } from '#lib/server/edge-cache.js';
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
	const viewer = viewerDid();
	const signedIn = !!viewer;
	const choices = await readerChoices(viewer);
	const read = () =>
		listTiles(
			at,
			{
				sort: 'popular',
				limit: 24,
				search: q || undefined,
				category: category || undefined,
				signedIn,
				choices
			},
			{ fetch }
		);
	// The same for every signed-out reader, so kept as Home is.
	const list = signedIn
		? await read()
		: await cachedRead(`search:${q.toLowerCase()}\n${category}`, listTtl(60), read);
	return { pageTitle, noindex: true, q, category, categories, list };
};
