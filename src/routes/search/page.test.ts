import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ lists: 0, viewer: null as string | null }));
vi.mock('#lib/server/contrail/runtime.js', () => ({
	index: async () => ({ db: {}, contrail: {} })
}));
vi.mock('#lib/server/categories.js', () => ({
	categories: async () => ({ shown: ['games'], all: ['games', 'writing'] }),
	usedCategory: async (_at: unknown, name: string) =>
		['games', 'writing'].includes(name) ? name : null
}));
vi.mock('#lib/server/repo.js', () => ({ viewerDid: () => state.viewer }));
vi.mock('#lib/server/tiles.js', () => ({
	listTiles: async () => {
		state.lists++;
		return { tiles: [] };
	}
}));

import { env } from 'cloudflare:workers';
import { load } from './+page.server.js';

const limiter = { allowed: true, keys: [] as string[] };
(env as unknown as { API_LIMIT: unknown }).API_LIMIT = {
	limit: async ({ key }: { key: string }) => {
		limiter.keys.push(key);
		return { success: limiter.allowed };
	}
};

const search = (query: string) =>
	load({
		url: new URL(`https://apps.atmo.tools/search${query}`),
		fetch,
		getClientAddress: () => '203.0.113.7'
	} as never) as Promise<Record<string, unknown>>;

function fakeCache() {
	const store = new Map<string, Response>();
	vi.stubGlobal('caches', {
		default: {
			match: async (request: Request) => store.get(request.url)?.clone(),
			put: async (request: Request, response: Response) => void store.set(request.url, response)
		}
	});
	return store;
}

beforeEach(() => {
	state.lists = 0;
	state.viewer = null;
	limiter.allowed = true;
	limiter.keys.length = 0;
	vi.unstubAllGlobals();
});

describe('/search', () => {
	it('is limited for each client address once it reads the index', async () => {
		await search('');
		expect(limiter.keys).toEqual([]);
		await search('?q=paper');
		expect(limiter.keys).toEqual(['page:203.0.113.7']);
		limiter.allowed = false;
		await expect(search('?q=paper')).rejects.toMatchObject({ status: 429 });
	});

	it('lists nothing for a category nobody uses, without a query for it', async () => {
		expect((await search('?category=zzzz')).list).toEqual({ tiles: [] });
		expect(state.lists).toBe(0);
		await search('?category=writing');
		expect(state.lists).toBe(1);
	});

	it('keeps an answer for signed-out readers a minute, never one for a signed-in reader', async () => {
		fakeCache();
		await search('?q=Paper');
		await search('?q=paper');
		expect(state.lists).toBe(1);
		state.viewer = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
		await search('?q=paper');
		await search('?q=paper');
		expect(state.lists).toBe(3);
	});
});
