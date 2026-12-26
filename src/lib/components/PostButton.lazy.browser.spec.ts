import { expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

// The composer arrives when the test lets it. One test: a page fetches it once.
const composer = vi.hoisted(() => {
	let arrive = () => {};
	const arrived = new Promise<void>((resolve) => (arrive = resolve));
	return { asked: vi.fn(), arrived, arrive };
});
vi.mock('./PostComposer.svelte', async (original) => {
	composer.asked();
	await composer.arrived;
	return await original();
});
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
const viewer = (canPost: boolean) => ({
	did: 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb',
	handle: 'me.test',
	canPost
});
const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);

it('fetches the composer for someone about to post, and not offline', async () => {
	const { rerender } = await render(PostButton, { tile, viewer: viewer(false) });
	const button = page.getByRole('button', { name: 'Post to Bluesky' });

	// Signed in without posting: there is no composer to open.
	await button.click();
	await expect.element(page.getByRole('button', { name: 'Sign in again' })).toBeVisible();
	await page.getByRole('button', { name: 'Cancel' }).click();
	expect(composer.asked).not.toHaveBeenCalled();

	// Offline: says so, and has asked for nothing.
	await rerender({ viewer: viewer(true) });
	online.mockReturnValue(false);
	(button.element() as HTMLElement).focus();
	await userEvent.keyboard('{Enter}');
	const retry = page.getByRole('button', { name: 'Try again' });
	await expect.element(retry).toHaveFocus();
	expect(composer.asked).not.toHaveBeenCalled();

	// Back online: the button says it is opening, and keeps the focus.
	online.mockReturnValue(true);
	await userEvent.keyboard('{Enter}');
	const opening = page.getByRole('button', { name: 'Opening…' });
	await expect.element(opening).toHaveFocus();
	await expect.element(opening).toHaveAttribute('aria-busy', 'true');

	// The permission is gone by the time it is here: signing in again is offered instead.
	await rerender({ viewer: viewer(false) });
	composer.arrive();
	await expect.element(page.getByRole('button', { name: 'Sign in again' })).toBeVisible();
	await page.getByRole('button', { name: 'Cancel' }).click();

	// It is here: opens at once, takes the focus and gives it back.
	await rerender({ viewer: viewer(true) });
	online.mockReturnValue(false);
	(button.element() as HTMLElement).focus();
	await userEvent.keyboard('{Enter}');
	const dialog = page.getByRole('dialog');
	await vi.waitFor(() => expect(dialog.element().contains(document.activeElement)).toBe(true));
	await expect.element(dialog.getByText('Paper Aces').first()).toBeVisible();
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect.element(button).toHaveFocus();
	expect(composer.asked).toHaveBeenCalledOnce();
});
