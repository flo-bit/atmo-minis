import { afterEach, expect, it, vi } from 'vitest';
import { commands, page, server, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

// Real requests for a stand-in of the composer in two files, where the second one fails. Runs in
// WebKit too, which never asks for such a file again (vitest.browser.config.ts).
// Every spec gives this module the same names: specs that run side by side share its shape.
vi.mock('../apps.remote.js', () => ({
	postTile: vi.fn(),
	moreTiles: vi.fn(),
	uncover: vi.fn(),
	installedUris: vi.fn(async () => []),
	setInstalled: vi.fn()
}));
vi.mock('@svelte-atproto/oauth/client', () => ({ login: vi.fn() }));

import PostButton from './PostButton.svelte';

const did = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
const tile = { did, rkey: '3aaa', name: 'Paper Aces', description: 'Fly a paper plane.' };
// By keyboard: the mouse of Playwright's WebKit can land beside its target.
const press = async (button: ReturnType<typeof page.getByRole>) => {
	((await button.findElement()) as HTMLElement).focus();
	await userEvent.keyboard('{Enter}');
};
const viewer = { did: 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb', handle: 'me.test', canPost: true };

// Also when the test fails: the next spec file may share the browser context.
afterEach(() => commands.restoreComposer());

it('offers a fresh page once a file of the composer keeps failing', async () => {
	await commands.failComposer();
	await render(PostButton, { tile, viewer });
	await vi.waitFor(async () => expect(await commands.composerFailures()).toBeGreaterThan(0));

	// It failed as the page came alive, and again on the press.
	const button = page.getByRole('button', { name: 'Post to Bluesky' });
	await press(button);
	const reload = page.getByRole('link', { name: 'Reload page' });
	await expect.element(reload).toHaveAttribute('href', `/app/${did}/3aaa?post=1`);
	await expect.element(reload).toHaveAttribute('data-sveltekit-reload');

	// Offline a reload would lose the page: not offered.
	const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
	window.dispatchEvent(new Event('offline'));
	await expect.element(page.getByRole('button', { name: 'Try again' })).toBeVisible();
	await expect.element(reload).not.toBeInTheDocument();
	online.mockReturnValue(true);

	// Served again: only WebKit still needs the fresh page.
	await commands.serveComposer();
	await press(page.getByRole('button', { name: 'Try again' }));
	if (server.browser === 'webkit') await expect.element(reload).toBeVisible();
	else await expect.element(page.getByRole('dialog', { name: 'Composer' })).toBeInTheDocument();
});
