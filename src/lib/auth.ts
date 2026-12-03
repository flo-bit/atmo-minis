import type { LoginOptions } from '@atmo-dev/kit';
import { login } from '@svelte-atproto/oauth/client';
import { BLUESKY_SCOPE, getLoginScopes } from './site.js';

/**
 * Sign-in from the dialog: everything the app needs, and posting to Bluesky when its switch was
 * left on. Back to the page it started on.
 */
export async function signIn(handle: string, options?: LoginOptions) {
	await login(handle, { scope: getLoginScopes(options?.scopes ?? [BLUESKY_SCOPE]).join(' ') });
	return true;
}

/**
 * Signing in again, for a write the session has no permission for: a session from before
 * sign-in asked for everything, or one with posting switched off. `posting` keeps or adds it.
 * No handle: the server signs in the session's own account again, and no other.
 */
export function signInAgain(posting: boolean, returnTo?: string) {
	return login(undefined, {
		scope: getLoginScopes(posting ? [BLUESKY_SCOPE] : []).join(' '),
		...(returnTo ? { returnTo } : {})
	});
}

/** What a refused write says to do about it, if anything: from a remote function or a fetch. */
export function reauthOf(cause: unknown): App.Error | undefined {
	const body = (cause as { body?: App.Error } | null)?.body;
	return body?.reauth ? body : undefined;
}
