import { dev } from '$app/env';
import { json } from '@sveltejs/kit';
import type { AtprotoAuth } from '@svelte-atproto/oauth/server';
import { getAuth } from '#lib/atproto/index.js';
import { API_METHODS } from '#lib/server/api-methods.js';
import { CONTENT_SECURITY_POLICY } from '#lib/server/headers.js';
import { MOCK_COOKIE, MOCK_DID, mockActive, mockCookieFor, mockEnabled } from '#lib/server/mock.js';
import { scopes } from '#lib/site.js';

type Handle = AtprotoAuth['handle'];

const PRIVATE_PATH = /^\/(?:library(?:\/|$)|new(?:\/|$)|api\/|oauth\/)|\/edit(?:\/|$)/;
const API_PATHS = new Set<string>(API_METHODS.map((method) => `/xrpc/${method}`));
/** The scheduled run (its own secret, `routes/api/cron`): ingestion needs no sign-in. */
const CRON_PATH = '/api/cron';

function appendVary(headers: Headers, value: string) {
	const current = headers.get('vary');
	if (!current) return void headers.set('vary', value);
	const parts = current.split(',').map((part) => part.trim().toLowerCase());
	if (!parts.includes(value.toLowerCase())) headers.set('vary', `${current}, ${value}`);
}

/** Development only: the pretend account's sign-in and sign-out. */
const mock: Handle = async ({ event, resolve }) => {
	const { url, cookies, request } = event;
	// A response made here does not pass through SvelteKit's cookie handling.
	const cookie = (value: string, maxAge: number) => ({
		'set-cookie': `${MOCK_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`
	});
	if (request.method === 'POST' && url.pathname === '/oauth/login') {
		const body = (await request.json().catch(() => ({}))) as {
			returnTo?: string;
			scope?: string | string[];
		};
		// It is granted what it asked for, as an account server would; nothing asked is everything.
		const scope = [body.scope ?? scopes].flat().join(' ');
		return json(
			{ url: body.returnTo?.startsWith('/') ? body.returnTo : '/' },
			{ headers: cookie(mockCookieFor(scope), 86400) }
		);
	}
	if (request.method === 'POST' && url.pathname === '/oauth/logout')
		return json({ ok: true }, { headers: cookie('', 0) });
	Object.assign(event.locals, {
		session: null,
		client: null,
		did: mockActive(cookies) ? MOCK_DID : null
	});
	return resolve(event);
};

export const handle: Handle = async (input) => {
	const { event } = input;
	const { url } = event;
	// The public API is the same for everyone: it neither reads nor refreshes a session. Only
	// its methods, by name: nothing else under /xrpc/ skips sign-in.
	const isApi = API_PATHS.has(url.pathname);
	// Nor does the scheduled run: ingestion must not depend on sign-in being configured, nor on
	// the session database.
	const signedOut = isApi || url.pathname === CRON_PATH;
	if (signedOut) Object.assign(event.locals, { session: null, client: null, did: null });
	const response = signedOut
		? await input.resolve(event)
		: dev && mockEnabled()
			? await mock(input)
			: await getAuth().handle(input);
	const headers = new Headers(response.headers);
	if (isApi) headers.delete('set-cookie');

	if (!headers.has('x-content-type-options')) headers.set('x-content-type-options', 'nosniff');
	if (!headers.has('referrer-policy'))
		headers.set('referrer-policy', 'strict-origin-when-cross-origin');
	// Nobody frames this site: an install or a publish button under someone else's page.
	if (!headers.has('x-frame-options')) headers.set('x-frame-options', 'DENY');

	const isHtml = (headers.get('content-type') ?? '').includes('text/html');
	if (isHtml && !headers.has('content-security-policy'))
		headers.set('content-security-policy', CONTENT_SECURITY_POLICY);
	const isPersonalized =
		(!isApi && !!event.locals.did) || PRIVATE_PATH.test(url.pathname) || headers.has('set-cookie');

	if (isPersonalized && (isHtml || !headers.has('cache-control'))) {
		headers.set('cache-control', 'private, no-store');
	} else if (isHtml && !headers.has('cache-control')) {
		headers.set('cache-control', 'public, max-age=0, must-revalidate');
	}
	if (isHtml) appendVary(headers, 'Cookie');

	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers
	});
};
