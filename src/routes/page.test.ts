import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
	lists: 0,
	libraries: 0,
	viewer: null as string | null,
	sorts: [] as string[]
}));
vi.mock('#lib/server/contrail/runtime.js', () => ({
	index: async () => ({ db: {}, contrail: {} })
}));
vi.mock('#lib/server/repo.js', () => ({ viewerDid: () => state.viewer }));
vi.mock('#lib/server/tiles.js', () => ({
	listTiles: async (_: unknown, { sort }: { sort: string }) => {
		state.lists++;
		state.sorts.push(sort);
		return { tiles: [] };
	},
	library: async () => {
		state.libraries++;
		return [];
	}
}));

import { env } from 'cloudflare:workers';
import { load as home } from './+page.server.js';
import { load as library } from './library/+page.server.js';

const limiter = { left: Infinity, keys: [] as string[] };
(env as unknown as { API_LIMIT: unknown }).API_LIMIT = {
	limit: async ({ key }: { key: string }) => {
		limiter.keys.push(key);
		return { success: limiter.left-- > 0 };
	}
};
const store = new Map<string, Response>();
vi.stubGlobal('caches', {
	default: {
		match: async (request: Request) => store.get(request.url)?.clone(),
		put: async (request: Request, response: Response) => void store.set(request.url, response)
	}
});

const status = (run: unknown) =>
	Promise.resolve(run).then(
		() => 200,
		(cause) => (cause as { status?: number }).status
	);
const BOB = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb';
const CAROL = 'did:plc:cccccccccccccccccccccccc';

beforeEach(() => {
	Object.assign(state, { lists: 0, libraries: 0, viewer: null, sorts: [] });
	limiter.left = Infinity;
	limiter.keys.length = 0;
	store.clear();
});

describe('Home', () => {
	it('is kept a minute for signed-in readers too, apart from what signed-out readers get', async () => {
		state.viewer = BOB;
		await home({ fetch } as never);
		state.viewer = CAROL;
		await home({ fetch } as never);
		// Three lists, read once for both readers.
		expect(state.lists).toBe(3);
		state.viewer = null;
		await home({ fetch } as never);
		await home({ fetch } as never);
		expect(state.lists).toBe(6);
		expect(
			[...store.keys()].map((url) => decodeURIComponent(url.split('/').pop()!)).sort()
		).toEqual(['home:2', 'home:2:signed-in:no-adult']);
	});

	it('reads Trending, Top and New', async () => {
		expect(Object.keys((await home({ fetch } as never)) ?? {})).toEqual(
			expect.arrayContaining(['trending', 'top', 'fresh'])
		);
		expect(state.sorts).toEqual(['trending', 'popular', 'new']);
	});

	it('is limited for each signed-in account; signed out, the cache answers', async () => {
		state.viewer = BOB;
		limiter.left = 1;
		expect(await status(home({ fetch } as never))).toBe(200);
		expect(await status(home({ fetch } as never))).toBe(429);
		expect(limiter.keys).toEqual([`reader:${BOB}`, `reader:${BOB}`]);
		state.viewer = null;
		expect(await status(home({ fetch } as never))).toBe(200);
		expect(limiter.keys).toHaveLength(2);
	});
});

describe('the library', () => {
	it('is limited for each account', async () => {
		state.viewer = BOB;
		limiter.left = 1;
		expect(await status(library({ fetch } as never))).toBe(200);
		expect(await status(library({ fetch } as never))).toBe(429);
		expect(state.libraries).toBe(1);
		expect(limiter.keys).toEqual([`reader:${BOB}`, `reader:${BOB}`]);
	});
});
