import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { Shown } from '../tile.js';

const remote = vi.hoisted(() => ({
	installedUris: vi.fn(async (): Promise<string[]> => []),
	setInstalled: vi.fn(async () => ({ installed: true }))
}));
const nav = vi.hoisted(() => ({
	goto: vi.fn(async () => {}),
	preloadData: vi.fn(async (): Promise<unknown> => ({ type: 'redirect', location: '/' }))
}));
vi.mock('../apps.remote.js', () => ({ ...remote, uncover: vi.fn(), moreTiles: vi.fn() }));
// `$app/state` is the same stand-in: what it has besides stays.
vi.mock('$app/navigation', async (original) => ({ ...(await original<object>()), ...nav }));

import { ui } from '../ui.svelte.js';
import { loadInstalls } from '../installs.svelte.js';
import TileCard from './TileCard.svelte';
import { page as app } from '$app/state';

const did = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
const card = (rkey: string, more: Partial<Shown> = {}): Shown => ({
	uri: `at://${did}/ing.dasl.masl/${rkey}`,
	cid: null,
	did,
	rkey,
	name: `App ${rkey}`,
	description: 'Fly a paper plane.',
	categories: [],
	installs: 3,
	bytes: 2048,
	author: { did, handle: 'someone.test' },
	...more
});
const href = (rkey: string) => `/app/${did}/${rkey}`;

beforeEach(() => {
	app.data = {};
	ui.login = false;
	for (const mock of [...Object.values(remote), ...Object.values(nav)]) mock.mockClear();
});

describe('a card', () => {
	it('says what the mini-app says of itself, and stands its icon on its own colour without a screenshot', async () => {
		const { container } = await render(TileCard, { tile: card('3aaa', { colour: '#123456' }) });
		await expect.element(page.getByText('Fly a paper plane.')).toBeVisible();
		await expect.element(page.getByRole('link')).toHaveAttribute('href', href('3aaa'));
		expect(container.querySelector<HTMLElement>('a > span')?.style.backgroundColor).toBe(
			'rgb(18, 52, 86)'
		);
	});

	it('opens the sheet over the list, made of what the page loads', async () => {
		const data = { tile: card('3aab'), installed: false };
		nav.preloadData.mockResolvedValueOnce({ type: 'loaded', status: 200, data });
		render(TileCard, { tile: card('3aab') });
		await page.getByRole('link').click();
		await vi.waitFor(() => expect(nav.goto).toHaveBeenCalled());
		expect(nav.preloadData).toHaveBeenCalledExactlyOnceWith(href('3aab'));
		expect(nav.goto).toHaveBeenCalledExactlyOnceWith(href('3aab'), {
			shallow: true,
			state: { preview: data }
		});
	});

	it('goes to the page instead for what the page would cover, or could not load', async () => {
		for (const answer of [
			{ type: 'loaded', status: 200, data: { warning: 'Spam' } },
			{ type: 'loaded', status: 503, data: {} },
			{ type: 'redirect', location: '/' }
		]) {
			nav.goto.mockClear();
			nav.preloadData.mockResolvedValueOnce(answer);
			const shown = await render(TileCard, { tile: card('3aac') });
			await page.getByRole('link').click();
			await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledExactlyOnceWith(href('3aac')));
			await shown.unmount();
		}
	});

	it('signed out, Install asks to sign in and writes nothing', async () => {
		render(TileCard, { tile: card('3aad') });
		await page.getByRole('button', { name: 'Install App 3aad' }).click();
		expect(ui.login).toBe(true);
		expect(remote.setInstalled).not.toHaveBeenCalled();
	});

	it('signed in, Install installs and leaves a mark; what is installed already has the mark', async () => {
		app.data = { viewer: { did: 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb' } };
		remote.installedUris.mockResolvedValueOnce([card('3aaf').uri]);
		loadInstalls('did:plc:bbbbbbbbbbbbbbbbbbbbbbbb');
		const first = await render(TileCard, { tile: card('3aae') });
		await page.getByRole('button', { name: 'Install App 3aae' }).click();
		await expect.element(page.getByText('Installed')).toBeVisible();
		expect(remote.setInstalled).toHaveBeenCalledExactlyOnceWith({
			uri: card('3aae').uri,
			on: true
		});
		// No way to uninstall by a slip of the thumb.
		await expect.element(page.getByRole('button', { name: /install/i })).not.toBeInTheDocument();
		await first.unmount();

		render(TileCard, { tile: card('3aaf') });
		await expect.element(page.getByText('Installed')).toBeVisible();
	});

	it('takes the mark back when the write failed, and says so', async () => {
		app.data = { viewer: { did: 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb' } };
		remote.setInstalled.mockRejectedValueOnce({ body: { message: 'Not available.' } });
		render(TileCard, { tile: card('3aag') });
		await page.getByRole('button', { name: 'Install App 3aag' }).click();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Not available.');
		await expect.element(page.getByRole('button', { name: 'Install App 3aag' })).toBeVisible();
	});
});
