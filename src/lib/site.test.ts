import { describe, expect, it } from 'vitest';
import { resolveLoginOptions } from '@atmo-dev/kit';
import { loginPermissions } from './permissions.js';
import { BLUESKY_SCOPE, getLoginScopes, requiredScopes, scopes } from './site.js';

const everything = [
	'atproto',
	'repo:ing.dasl.install?action=create&action=delete',
	'repo:ing.dasl.masl',
	'blob:application/octet-stream'
];
const posting = ['include:app.bsky.authCreatePosts', 'blob:image/jpeg'];

describe('the permissions', () => {
	it('sign-in asks for installing and publishing at once; the metadata declares posting too', () => {
		expect(requiredScopes).toEqual(everything);
		expect(scopes).toEqual([...everything, ...posting]);
	});

	it('posting to Bluesky is listed, optional and on by default', () => {
		const options = resolveLoginOptions(loginPermissions, {});
		expect(options.permissionIds).toEqual(['apps', 'bluesky']);
		expect(getLoginScopes(options.scopes)).toEqual([...everything, ...posting]);
		expect(options.scopes.sort()).toEqual([...everything, ...posting].sort());
	});

	it('switched off, sign-in asks for everything else and not posting', () => {
		const options = resolveLoginOptions(loginPermissions, { bluesky: false });
		expect(options.permissionIds).toEqual(['apps']);
		expect(getLoginScopes(options.scopes)).toEqual(everything);
	});

	it('the mini-app permissions cannot be switched off, and nothing else gets in', () => {
		const options = resolveLoginOptions(loginPermissions, { apps: false, bluesky: false });
		expect(options.scopes.sort()).toEqual([...everything].sort());
		expect(getLoginScopes([])).toEqual(everything);
		expect(getLoginScopes(['transition:generic', 'repo:*'])).toEqual(everything);
		expect(getLoginScopes([BLUESKY_SCOPE])).toEqual([...everything, ...posting]);
	});
});
