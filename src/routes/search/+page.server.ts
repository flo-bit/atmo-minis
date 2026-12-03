import { index } from '#lib/server/contrail/runtime.js';
import { cachedRead } from '#lib/server/edge-cache.js';
import { viewerDid } from '#lib/server/repo.js';
import { listCategories, listTiles } from '#lib/server/tiles.js';
import { category as cleanCategory } from '#lib/tile.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, fetch }) => {
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
	const category = cleanCategory(url.searchParams.get('category')) ?? '';
	const at = await index();
	const [categories, list] = await Promise.all([
		cachedRead('categories', 600, () => listCategories(at)),
		q || category
			? listTiles(
					at,
					{
						sort: 'popular',
						limit: 24,
						search: q || undefined,
						category: category || undefined,
						signedIn: !!viewerDid()
					},
					{ fetch }
				)
			: undefined
	]);
	return { pageTitle: q ? `“${q}”` : 'Search', noindex: true, q, category, categories, list };
};
