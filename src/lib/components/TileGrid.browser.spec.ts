import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { Shown } from '../tile.js';

const more = vi.hoisted(() => vi.fn());
vi.mock('../apps.remote.js', () => ({
	moreTiles: more,
	uncover: vi.fn(),
	postTile: vi.fn(),
	installedUris: vi.fn(async () => []),
	setInstalled: vi.fn()
}));

import TileGrid from './TileGrid.svelte';

const card = (n: number): Shown => ({
	uri: `at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/ing.dasl.masl/3a${n}`,
	cid: null,
	did: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa',
	rkey: `3a${n}`,
	name: `App ${n}`,
	categories: [],
	installs: 0,
	bytes: 0,
	author: { did: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa', handle: 'someone.test' }
});

describe('Show more', () => {
	it('adds the next page under the first, and again', async () => {
		more
			.mockResolvedValueOnce({ tiles: [card(3), card(4)], cursor: 'c2' })
			.mockResolvedValueOnce({ tiles: [card(4), card(5)] });
		render(TileGrid, { list: { tiles: [card(1), card(2)], cursor: 'c1' }, sort: 'new' });
		await expect.element(page.getByText('App 2')).toBeVisible();

		await page.getByRole('button', { name: 'Show more' }).click();
		await expect.element(page.getByText('App 4')).toBeVisible();
		expect(more).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'new', cursor: 'c1' }));

		await page.getByRole('button', { name: 'Show more' }).click();
		await expect.element(page.getByText('App 5')).toBeVisible();
		expect(more).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'c2' }));
		// Each card once, and no more to load.
		expect(page.getByRole('listitem').all()).toHaveLength(5);
		await expect.element(page.getByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
	});
});

describe('another list while Show more is on its way', () => {
	it('drops the late answer instead of adding it to the new list', async () => {
		let answer: (value: unknown) => void = () => {};
		more.mockReset().mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
		const grid = await render(TileGrid, {
			list: { tiles: [card(1)], cursor: 'c1' },
			sort: 'new',
			category: 'games'
		});
		await page.getByRole('button', { name: 'Show more' }).click();
		await grid.rerender({ list: { tiles: [card(7)], cursor: 't1' }, category: 'tools' });
		await expect.element(page.getByText('App 7')).toBeVisible();
		answer({ tiles: [card(2)], cursor: 'c2' });
		await new Promise((resolve) => setTimeout(resolve, 50));
		await expect.element(page.getByText('App 2')).not.toBeInTheDocument();
		expect(page.getByRole('listitem').all()).toHaveLength(1);
		// The new list's own "Show more" is ready.
		await expect.element(page.getByRole('button', { name: 'Show more' })).toBeEnabled();
	});
});
