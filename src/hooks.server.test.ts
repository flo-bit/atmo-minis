import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ authRan: 0, did: null as string | null }));
vi.mock('$app/env', () => ({ dev: false }));
vi.mock('#lib/server/mock.js', () => ({
	MOCK_COOKIE: 'mock_account',
	MOCK_DID: 'did:plc:mockmockmockmockmockmock',
	mockActive: () => false,
	mockEnabled: () => true,
	mockCookieFor: () => 'install'
}));
vi.mock('#lib/atproto/index.js', () => ({
	getAuth: () => ({
		handle: async ({
			event,
			resolve
		}: {
			event: { locals: Record<string, unknown> };
			resolve: (e: unknown) => Promise<Response>;
		}) => {
			state.authRan++;
			event.locals.did = state.did;
			return resolve(event);
		}
	})
}));

import { handle } from './hooks.server.js';

const request = (path: string, response: () => Response, locals: Record<string, unknown> = {}) =>
	handle({
		event: { url: new URL(`https://apps.atmo.tools${path}`), locals },
		resolve: async () => response()
	} as never) as Promise<Response>;
const html = () => new Response('<html>', { headers: { 'content-type': 'text/html' } });

beforeEach(() => {
	state.authRan = 0;
	state.did = null;
});

describe('every response', () => {
	it('a public page may be cached, but is checked each time, and varies by cookie', async () => {
		const res = await request('/', html);
		expect(res.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
		expect(res.headers.get('vary')).toBe('Cookie');
		expect(res.headers.get('x-frame-options')).toBe('DENY');
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
		const csp = res.headers.get('content-security-policy') ?? '';
		expect(csp).toContain("img-src 'self' https://cdn.bsky.app data: blob:");
		expect(csp).toContain('frame-src https://load.atmotiles.party;');
		expect(csp).toContain("frame-ancestors 'none'");
	});

	it('nothing a signed-in reader gets is kept by anyone', async () => {
		state.did = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
		expect((await request('/', html)).headers.get('cache-control')).toBe('private, no-store');
	});

	it.each(['/library', '/new', '/api/upload', '/app/did:plc:x/3aaa/edit', '/oauth/callback'])(
		'%s is never kept, signed in or not',
		async (path) => {
			expect((await request(path, html)).headers.get('cache-control')).toBe('private, no-store');
		}
	);

	it('the pretend account does not exist outside development, even when asked for', async () => {
		await request('/', html);
		expect(state.authRan).toBe(1);
	});
});

describe('the public API', () => {
	const api = '/xrpc/tools.atmo.apps.listPopular';
	const json = () =>
		new Response('{}', {
			headers: {
				'content-type': 'application/json',
				'cache-control': 'public, max-age=30, s-maxage=300',
				'set-cookie': 'x=1'
			}
		});

	it('runs no sign-in, sees no account, and sets no cookie', async () => {
		const locals: Record<string, unknown> = { did: 'did:plc:left-over' };
		const res = await request(api, json, locals);
		expect(state.authRan).toBe(0);
		expect(locals).toEqual({ session: null, client: null, did: null });
		expect(res.headers.get('set-cookie')).toBeNull();
		expect(res.headers.get('cache-control')).toBe('public, max-age=30, s-maxage=300');
	});

	it('only its own methods skip sign-in', async () => {
		await request('/xrpc/com.atproto.repo.createRecord', json);
		await request('/xrpc/tools.atmo.apps.listPopular/extra', json);
		expect(state.authRan).toBe(2);
	});
});

describe('the scheduled run', () => {
	it('runs no sign-in, so that ingestion does not depend on it, and is kept by nobody', async () => {
		const locals: Record<string, unknown> = {};
		const res = await request('/api/cron', () => new Response('OK'), locals);
		expect(state.authRan).toBe(0);
		expect(locals).toEqual({ session: null, client: null, did: null });
		expect(res.headers.get('cache-control')).toBe('private, no-store');
	});

	it('only that path', async () => {
		await request('/api/cron/x', () => new Response('OK'));
		await request('/api/upload', () => new Response('OK'));
		expect(state.authRan).toBe(2);
	});
});
