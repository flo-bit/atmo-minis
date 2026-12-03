import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
	calls: 0,
	result: { body: { apps: [] as unknown[] } } as { body: unknown; incomplete?: boolean },
	fail: undefined as Error | undefined
}));
vi.mock('#lib/server/contrail/runtime.js', () => ({
	index: async () => ({ db: {}, contrail: {} })
}));
vi.mock('#lib/server/api.js', async (original) => ({
	...(await original<typeof import('#lib/server/api.js')>()),
	run: async () => {
		state.calls++;
		if (state.fail) throw state.fail;
		return state.result;
	}
}));

import { env } from 'cloudflare:workers';
import { NotFound, Unavailable } from '#lib/server/api.js';
import { GET, OPTIONS, fallback } from './+server.js';

const limiter = { allowed: true, keys: [] as string[] };
(env as unknown as { API_LIMIT: unknown }).API_LIMIT = {
	limit: async ({ key }: { key: string }) => {
		limiter.keys.push(key);
		return { success: limiter.allowed };
	}
};

const get = (path: string, query = '', address = '203.0.113.7') =>
	GET({
		params: { path },
		url: new URL(`https://apps.atmo.tools/xrpc/${path}${query}`),
		getClientAddress: () => address
	} as never) as Promise<Response>;

/** The Cache API, as far as the handler uses it. */
function fakeCache() {
	const store = new Map<string, Response>();
	const cache = {
		match: async (request: Request) => store.get(request.url)?.clone(),
		put: async (request: Request, response: Response) => void store.set(request.url, response)
	};
	vi.stubGlobal('caches', { default: cache });
	return store;
}

beforeEach(() => {
	state.calls = 0;
	state.result = { body: { apps: [] } };
	state.fail = undefined;
	limiter.allowed = true;
	limiter.keys.length = 0;
	vi.unstubAllGlobals();
});

describe('/xrpc', () => {
	it('answers for any origin, publicly cacheable', async () => {
		const res = await get('tools.atmo.apps.listNew', '?limit=10');
		expect(res.status).toBe(200);
		expect(res.headers.get('access-control-allow-origin')).toBe('*');
		expect(res.headers.get('cache-control')).toBe('public, max-age=30, s-maxage=60');
		expect(res.headers.get('content-type')).toBe('application/json');
		expect(res.headers.get('x-robots-tag')).toBe('noindex');
		expect(res.headers.get('set-cookie')).toBeNull();
		expect(await res.json()).toEqual({ apps: [] });
	});

	it.each([
		['tools.atmo.apps.listPopular', '', 300],
		['tools.atmo.apps.listTrending', '', 300],
		['tools.atmo.apps.search', '?q=x', 120],
		['tools.atmo.apps.getApp', '?uri=at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/ing.dasl.masl/3aaa', 60],
		['tools.atmo.apps.listByAuthor', '?actor=did:plc:aaaaaaaaaaaaaaaaaaaaaaaa', 60]
	])('%s is kept at the edge for its own time', async (path, query, ttl) => {
		const res = await get(path, query);
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe(`public, max-age=30, s-maxage=${ttl}`);
	});

	it('refuses bad parameters without reading the index', async () => {
		const res = await get('tools.atmo.apps.listPopular', '?limit=500');
		expect(res.status).toBe(400);
		expect(((await res.json()) as { error: string }).error).toBe('InvalidRequest');
		expect(res.headers.get('access-control-allow-origin')).toBe('*');
		expect(state.calls).toBe(0);
	});

	it.each([
		'tools.atmo.apps.index.tile.listRecords',
		'tools.atmo.apps.index.tile.getRecord',
		'tools.atmo.apps.index.install.listRecords',
		'tools.atmo.apps.index.getProfile',
		'tools.atmo.apps.index.notifyOfUpdate',
		'com.atproto.repo.listRecords',
		'nothing'
	])('does not expose %s', async (path) => {
		const res = await get(path);
		expect(res.status).toBe(404);
		expect(state.calls).toBe(0);
	});

	it('answers repeats from the cache, whatever order the parameters came in', async () => {
		const store = fakeCache();
		state.result = { body: { apps: [{ name: 'A' }] } };
		const first = await get('tools.atmo.apps.search', '?q=Paper&limit=5');
		const second = await get('tools.atmo.apps.search', '?limit=5&q=paper');
		expect(state.calls).toBe(1);
		expect(store.size).toBe(1);
		expect(await second.json()).toEqual(await first.json());
		// The stored entry's own lifetime is not what clients are told.
		expect(second.headers.get('cache-control')).toBe('public, max-age=30, s-maxage=120');
		expect(second.headers.get('access-control-allow-origin')).toBe('*');
	});

	it('gives an answer that is missing something to no client to keep, and keeps it ten seconds', async () => {
		const store = fakeCache();
		state.result = { body: { apps: [] }, incomplete: true };
		const res = await get('tools.atmo.apps.listPopular');
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect([...store.values()][0].headers.get('cache-control')).toBe('public, max-age=10');
		const again = await get('tools.atmo.apps.listPopular');
		expect(state.calls).toBe(1);
		expect(again.headers.get('cache-control')).toBe('no-store');
		expect(again.headers.has('x-atmo-apps-brief')).toBe(false);
	});

	it('404 for a mini-app that is not there or not shown, briefly cacheable', async () => {
		const store = fakeCache();
		state.fail = new NotFound('No such mini-app');
		const res = await get(
			'tools.atmo.apps.getApp',
			'?uri=at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/ing.dasl.masl/3aaa'
		);
		expect(res.status).toBe(404);
		expect(res.headers.get('cache-control')).toBe('public, max-age=30');
		expect(store.size).toBe(0);
	});

	it('503 kept ten seconds at the edge when the author could not be checked; 500 kept nowhere', async () => {
		const store = fakeCache();
		state.fail = new Unavailable('later');
		const unavailable = await get('tools.atmo.apps.listPopular');
		expect(unavailable.status).toBe(503);
		expect(unavailable.headers.get('cache-control')).toBe('no-store');
		expect([...store.values()][0].headers.get('cache-control')).toBe('public, max-age=10');
		const again = await get('tools.atmo.apps.listPopular');
		expect(again.status).toBe(503);
		expect(again.headers.get('cache-control')).toBe('no-store');
		expect(state.calls).toBe(1);
		store.clear();
		state.fail = new Error('database password is hunter2');
		const broken = await get('tools.atmo.apps.listPopular');
		expect(broken.status).toBe(500);
		expect(broken.headers.get('cache-control')).toBe('no-store');
		expect(await broken.text()).not.toContain('hunter2');
		expect(store.size).toBe(0);
	});

	it('keeps listTrending at the edge under its own key, and limits it as every method', async () => {
		const store = fakeCache();
		await get('tools.atmo.apps.listTrending', '?limit=5');
		await get('tools.atmo.apps.listTrending', '?limit=5');
		await get('tools.atmo.apps.listPopular', '?limit=5');
		expect(state.calls).toBe(2);
		expect([...store.keys()].some((url) => url.includes('listTrending?limit=5'))).toBe(true);
		limiter.allowed = false;
		expect((await get('tools.atmo.apps.listTrending')).status).toBe(429);
	});

	it('limits each client address, before the cache, an IPv6 /64 as one', async () => {
		fakeCache();
		await get('tools.atmo.apps.listPopular', '', '2001:db8:1:2:aaaa::1');
		await get('tools.atmo.apps.listPopular', '', '2001:db8:1:2:bbbb::2');
		expect(limiter.keys).toEqual(['2001:db8:1:2::/64', '2001:db8:1:2::/64']);
		limiter.allowed = false;
		const res = await get('tools.atmo.apps.listPopular');
		expect(res.status).toBe(429);
		expect(res.headers.get('retry-after')).toBe('60');
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(res.headers.get('access-control-allow-origin')).toBe('*');
	});

	it('answers preflight for its methods only, and nothing but GET', async () => {
		const ok = (await OPTIONS({
			params: { path: 'tools.atmo.apps.listNew' }
		} as never)) as Response;
		expect(ok.status).toBe(204);
		expect(ok.headers.get('access-control-allow-methods')).toBe('GET, OPTIONS');
		const no = (await OPTIONS({ params: { path: 'nothing' } } as never)) as Response;
		expect(no.status).toBe(404);
		const post = (await fallback({} as never)) as Response;
		expect(post.status).toBe(405);
		expect(post.headers.get('allow')).toBe('GET, OPTIONS');
	});
});
