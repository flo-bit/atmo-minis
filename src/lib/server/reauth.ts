import { error } from '@sveltejs/kit';

export type Grant = 'install' | 'publish' | 'post';

/**
 * A write refused for want of a permission: the account signs in again for it. A session from
 * before sign-in asked for everything lacks publishing; one that switched posting off lacks
 * posting. `posting` says whether the session can post now, so that signing in again to publish
 * keeps that choice (unknown: asked for, as the sign-in dialog's default).
 */
export function needsSignIn(what: Exclude<Grant, 'install'>, posting?: boolean): never {
	error(403, what === 'post' ? 'Sign in again to post to Bluesky.' : 'Sign in again to publish.', {
		reauth: what,
		...(posting === undefined ? {} : { posting })
	});
}
