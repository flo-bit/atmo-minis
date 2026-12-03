import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { LoginDialog } from '@atmo-dev/kit';

const login = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@svelte-atproto/oauth/client', () => ({ login, logout: vi.fn() }));

import { signIn } from '../auth.js';
import { loginPermissions } from '../permissions.js';

const everything =
	'atproto repo:ing.dasl.install?action=create&action=delete repo:ing.dasl.masl blob:application/octet-stream';
const posting = 'include:app.bsky.authCreatePosts blob:image/jpeg';

async function signInAs(handle: string, { switchOff = false } = {}) {
	render(LoginDialog, {
		open: true,
		permissions: loginPermissions,
		login: (handle, _actor, options) => signIn(handle, options)
	});
	await page.getByRole('combobox').or(page.getByRole('textbox')).first().fill(handle);
	await page
		.getByRole('dialog')
		.getByRole('button', { name: /^(log in|continue)$/i })
		.click();
	await expect.element(page.getByText('Mini-apps (required)')).toBeVisible();
	const bluesky = page.getByRole('checkbox', { name: 'Post to Bluesky' });
	await expect.element(bluesky).toBeChecked();
	if (switchOff) await bluesky.click();
	await page.getByRole('button', { name: 'Continue to log in' }).click();
	await vi.waitFor(() => expect(login).toHaveBeenCalled());
}

beforeEach(() => login.mockClear());

describe('signing in', () => {
	it('asks for everything, and posting to Bluesky while its switch is on', async () => {
		await signInAs('alice.test');
		expect(login).toHaveBeenCalledWith('alice.test', { scope: `${everything} ${posting}` });
	});

	it('with posting switched off, asks for everything else', async () => {
		await signInAs('bob.test', { switchOff: true });
		expect(login).toHaveBeenCalledWith('bob.test', { scope: everything });
	});
});
