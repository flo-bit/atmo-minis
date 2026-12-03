import { env } from 'cloudflare:workers';
import { ORIGIN, COOKIE_SECRET, CLIENT_ASSERTION_KEY } from '$app/env/private';
// Side-effect: loads `com.atproto.*` lexicon types into the atcute Client.
import '@atcute/atproto';
import { DEV_PORT, scopes } from '../site.js';
import { createAtprotoAuth, type AtprotoAuth } from '@svelte-atproto/oauth/server';
import { cloudflareD1Sessions, cloudflareKV } from '@svelte-atproto/oauth/server/stores/cloudflare';

let auth: AtprotoAuth | undefined;

/** Made on first use: the build loads this module where no secrets are set. */
export function getAuth(): AtprotoAuth {
	return (auth ??= createAtprotoAuth({
		origin: ORIGIN,
		cookieSecret: COOKIE_SECRET,
		clientAssertionKey: CLIENT_ASSERTION_KEY,
		scope: scopes,
		devPort: DEV_PORT,
		// Sessions in a database of their own: strongly consistent, with the refresh lock every
		// isolate shares. Callback state is single-use and short-lived, which KV is fine for.
		sessions: cloudflareD1Sessions('OAUTH_DB'),
		states: () => (env.OAUTH_STATES ? cloudflareKV(env.OAUTH_STATES, { ttl: 600 }) : undefined)
	}));
}
