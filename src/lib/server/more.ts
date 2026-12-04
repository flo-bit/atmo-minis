import { error } from '@sveltejs/kit';
import type { LabelChoices } from '../moderation.js';
import { usedCategory, type Categories } from './categories.js';
import { pageLimited } from './rate-limit.js';
import { listTiles, type Deps, type Index, type Sort } from './tiles.js';

export type More = {
	sort: Sort;
	cursor: string;
	did?: string;
	search?: string;
	category?: string;
};

/**
 * More of a list, for "Show more": the same rules as the page it continues. Limited for each
 * client address, as search is, and a category nobody uses lists nothing without a query.
 */
export async function moreTiles(
	at: Index,
	input: More,
	{ address, signedIn, choices }: { address: string; signedIn: boolean; choices?: LabelChoices },
	deps: Deps & { categories?: (at: Index) => Promise<Categories> } = {}
) {
	if (await pageLimited(address)) error(429, 'Too many at once. Try again in a minute.');
	const category = input.category
		? await usedCategory(at, input.category, deps.categories)
		: undefined;
	if (category === null) return { tiles: [] };
	// Home's lists are the ones with nothing to narrow them, and they go on as they began.
	const icons = !input.did && !input.search && !category;
	return listTiles(at, { ...input, category, limit: 24, signedIn, choices, icons }, deps);
}
