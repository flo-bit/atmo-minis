import { category as clean } from '../tile.js';
import { cachedRead } from './edge-cache.js';
import { listCategories, type Index } from './tiles.js';

export type Categories = {
	/** The search page's filter: used by at least two authors, the ten most used. */
	shown: string[];
	/** Every category a listed mini-app has (the 100 most used): the only ones lists take. */
	all: string[];
};

/** Kept ten minutes: reading them takes a pass over the whole index. */
export function categories(at: Index): Promise<Categories> {
	return cachedRead('categories:2', 600, async () => {
		const used = await listCategories(at, 100);
		return {
			shown: used
				.filter((c) => c.authors >= 2)
				.slice(0, 10)
				.map((c) => c.name),
			all: used.map((c) => c.name)
		};
	});
}

/**
 * A category a list may be filtered by, cleaned, or null when nobody uses it. A list filtered by
 * a word nobody uses passes over the whole index to find nothing, and every new word would miss
 * every cache: such a list is empty without a query.
 */
export async function usedCategory(
	at: Index,
	value: unknown,
	known: (at: Index) => Promise<Categories> = categories
): Promise<string | null> {
	const name = clean(value);
	if (!name) return null;
	return (await known(at)).all.includes(name) ? name : null;
}
