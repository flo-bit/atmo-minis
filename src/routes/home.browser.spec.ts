import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { Shown } from '#lib/tile.js';

const more = vi.hoisted(() => vi.fn());
vi.mock('#lib/apps.remote.js', () => ({
	moreTiles: more,
	uncover: vi.fn(),
	postTile: vi.fn(),
	installedUris: vi.fn(async () => []),
	setInstalled: vi.fn()
}));

import Home from './+page.svelte';

const card = (name: string): Shown => ({
	uri: `at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/ing.dasl.masl/3${name.toLowerCase()}`,
	cid: null,
	did: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa',
	rkey: `3${name.toLowerCase()}`,
	name,
	categories: [],
	installs: 0,
	bytes: 0,
	author: { did: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa', handle: 'someone.test' }
});
const data = (trending: Shown[]) =>
	({
		trending: { tiles: trending, cursor: 'c1' },
		top: { tiles: [card('Toppy')] },
		fresh: { tiles: [card('Newly')] }
	}) as never;

describe('Home', () => {
	it('shows Trending, Top and New, in that order; no Popular', async () => {
		render(Home, { data: data([card('Rising')]), params: {} } as never);
		const headings = page.getByRole('heading', { level: 2 });
		await expect.element(headings.first()).toHaveTextContent('Trending');
		expect(headings.all().map((h) => h.element().textContent)).toEqual(['Trending', 'Top', 'New']);
		await expect.element(page.getByText('Popular')).not.toBeInTheDocument();
		await expect.element(page.getByText('Rising')).toBeVisible();

		// Show more continues Trending in its own order.
		more.mockResolvedValueOnce({ tiles: [card('Later')] });
		await page.getByRole('button', { name: 'Show more' }).click();
		await expect.element(page.getByText('Later')).toBeVisible();
		expect(more).toHaveBeenLastCalledWith(
			expect.objectContaining({ sort: 'trending', cursor: 'c1' })
		);
	});

	it('offers the categories, and shows one as the mini-apps picked for it alone', async () => {
		render(Home, { data: data([card('Rising')]), params: {} } as never);
		const chips = page.getByRole('list', { name: 'Categories' }).getByRole('link');
		await expect.element(chips.first()).toHaveAttribute('aria-current', 'true');
		expect(chips.all().map((chip) => chip.element().textContent?.trim())).toEqual([
			'All',
			'Games',
			'Entertainment',
			'Music and art',
			'Tools',
			'Learn'
		]);
		await expect
			.element(page.getByRole('link', { name: 'Games' }))
			.toHaveAttribute('href', '/?category=games');

		render(Home, {
			data: { category: 'games', picked: { tiles: [card('Picked')] } },
			params: {}
		} as never);
		await expect.element(page.getByText('Picked')).toBeVisible();
		await expect
			.element(page.getByRole('link', { name: 'Games' }).last())
			.toHaveAttribute('aria-current', 'true');
	});

	it('leaves Trending out while nothing was installed lately', async () => {
		render(Home, { data: data([]), params: {} } as never);
		await expect.element(page.getByRole('heading', { name: 'Top' })).toBeVisible();
		await expect.element(page.getByRole('heading', { name: 'Trending' })).not.toBeInTheDocument();
	});
});
