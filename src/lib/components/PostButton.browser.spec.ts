import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const post = vi.hoisted(() => vi.fn(async () => ({ uri: 'at://x/app.bsky.feed.post/3p' })));
const login = vi.hoisted(() => vi.fn(async () => {}));
// Every spec gives this module the same names: specs that run side by side share its shape.
vi.mock('../apps.remote.js', () => ({
	postTile: post,
	moreTiles: vi.fn(),
	uncover: vi.fn(),
	installedUris: vi.fn(async () => []),
	setInstalled: vi.fn()
}));
vi.mock('@svelte-atproto/oauth/client', () => ({ login }));

import PostButton from './PostButton.svelte';

const did = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
const tile = { did, rkey: '3aaa', name: 'Paper Aces', description: 'Fly a paper plane.' };
const link = `https://apps.atmo.tools/app/${did}/3aaa`;
const viewer = (canPost: boolean) => ({
	did: 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb',
	handle: 'me.test',
	canPost
});

beforeEach(() => {
	post.mockClear();
	login.mockClear();
});

describe('Post to Bluesky', () => {
	it('opens the composer with the name, the link and its card, and posts through the server', async () => {
		render(PostButton, { tile, viewer: viewer(true) });
		await page.getByRole('button', { name: 'Post to Bluesky' }).click();
		const dialog = page.getByRole('dialog');
		await expect.element(dialog.getByText('Paper Aces').first()).toBeVisible();
		await expect.element(dialog.getByText(link).first()).toBeVisible();
		// The card: the link, with the name as its title.
		await expect
			.element(dialog.getByRole('link', { name: /apps\.atmo\.tools.*Paper Aces/ }))
			.toHaveAttribute('href', link);
		await dialog.getByRole('button', { name: 'Post', exact: true }).click();
		await vi.waitFor(() => expect(post).toHaveBeenCalled());
		expect(post).toHaveBeenCalledWith(
			expect.objectContaining({
				uri: `at://${did}/ing.dasl.masl/3aaa`,
				text: `Paper Aces\n${link}`,
				card: true,
				// Sent untouched, the link is still a link.
				facets: [
					{
						index: { byteStart: 11, byteEnd: 11 + link.length },
						features: [{ $type: 'app.bsky.richtext.facet#link', uri: link }]
					}
				]
			})
		);
	});

	it('with posting switched off at sign-in, offers to sign in again with it on', async () => {
		render(PostButton, { tile, viewer: viewer(false) });
		await page.getByRole('button', { name: 'Post to Bluesky' }).click();
		await page.getByRole('button', { name: 'Sign in again' }).click();
		await vi.waitFor(() => expect(login).toHaveBeenCalled());
		// No handle: the server signs in the session's own account again, and no other.
		expect(login).toHaveBeenCalledWith(undefined, {
			scope:
				'atproto repo:ing.dasl.install?action=create&action=delete repo:ing.dasl.masl blob:application/octet-stream include:app.bsky.authCreatePosts blob:image/jpeg',
			returnTo: '/?post=1'
		});
		expect(post).not.toHaveBeenCalled();
	});
});
