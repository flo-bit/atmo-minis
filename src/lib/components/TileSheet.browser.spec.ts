import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const nav = vi.hoisted(() => ({ goto: vi.fn(async () => {}), replaceState: vi.fn() }));
vi.mock('../apps.remote.js', () => ({
	installedUris: vi.fn(async () => []),
	setInstalled: vi.fn(),
	postTile: vi.fn()
}));
// `$app/state` is the same stand-in: what it has besides stays.
vi.mock('$app/navigation', async (original) => ({ ...(await original<object>()), ...nav }));

import TileSheet from './TileSheet.svelte';
import { page as app } from '$app/state';

const did = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
const href = `/app/${did}/3aaa`;
const data = (more: Record<string, unknown> = {}) =>
	({
		tile: {
			uri: `at://${did}/ing.dasl.masl/3aaa`,
			cid: null,
			did,
			rkey: '3aaa',
			name: 'Paper Aces',
			description: 'Fly a paper plane through waves of doodled enemies.',
			categories: [],
			installs: 3,
			bytes: 886 * 1024,
			files: 4,
			screenshots: []
		},
		author: { did, handle: 'someone.test' },
		installed: false,
		postable: false,
		mine: false,
		...more
	}) as never;

beforeEach(() => {
	app.data = {};
	nav.goto.mockClear();
});

describe('a mini-app’s sheet', () => {
	it('shows what there is to know before playing, and Open leads to its page in the sheet’s place', async () => {
		render(TileSheet, { data: data() });
		const sheet = page.getByRole('dialog', { name: 'Paper Aces' });
		await expect
			.element(sheet.getByText('Fly a paper plane through waves of doodled enemies.'))
			.toBeVisible();
		await expect.element(sheet.getByText('886 KB')).toBeVisible();
		await expect
			.element(sheet.getByRole('link', { name: '@someone.test' }))
			.toHaveAttribute('href', '/profile/someone.test');
		await expect.element(sheet.getByRole('button', { name: 'Install' })).toBeVisible();
		await expect.element(sheet.getByRole('button', { name: 'Copy link' })).toBeVisible();
		// Posting is for a signed-in account, and a mini-app nothing covers.
		await expect.element(sheet.getByRole('button', { name: 'Post' })).not.toBeInTheDocument();

		const open = sheet.getByRole('link', { name: 'Open' });
		await expect.element(open).toHaveAttribute('href', href);
		await open.click();
		expect(nav.goto).toHaveBeenCalledExactlyOnceWith(href, { replaceState: true });
	});

	it('offers Uninstall for what is installed, and Post to an account that may post it', async () => {
		app.data = { viewer: { did: 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb', canPost: true } };
		render(TileSheet, { data: data({ installed: true, postable: true }) });
		const sheet = page.getByRole('dialog', { name: 'Paper Aces' });
		await expect.element(sheet.getByRole('button', { name: 'Uninstall' })).toBeVisible();
		await expect.element(sheet.getByRole('button', { name: 'Post' })).toBeVisible();
	});

	it('closing it goes back to the list', async () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		render(TileSheet, { data: data() });
		await page.getByRole('button', { name: 'Close dialog' }).click();
		expect(back).toHaveBeenCalledOnce();
		back.mockRestore();
	});
});
