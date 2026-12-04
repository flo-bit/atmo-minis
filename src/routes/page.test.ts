import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
	lists: 0,
	libraries: 0,
	viewer: null as string | null,
	sorts: [] as string[],
	picked: [] as number[]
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
	listPicked: async (_: unknown, uris: string[]) => {
		state.picked.push(uris.length);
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

const at = (search = '') => ({ fetch, url: new URL(`http://x/${search}`) }) as never;
const status = (run: unknown) =>
	Promise.resolve(run).then(
		() => 200,
		(cause) => (cause as { status?: number }).status
	);
const BOB = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb';
const CAROL = 'did:plc:cccccccccccccccccccccccc';

beforeEach(() => {
	Object.assign(state, { lists: 0, libraries: 0, viewer: null, sorts: [], picked: [] });
	limiter.left = Infinity;
	limiter.keys.length = 0;
	store.clear();
});

describe('Home', () => {
	it('is kept a minute for signed-in readers too, apart from what signed-out readers get', async () => {
		state.viewer = BOB;
		await home(at());
		state.viewer = CAROL;
		await home(at());
		// Three lists, read once for both readers.
		expect(state.lists).toBe(3);
		state.viewer = null;
		await home(at());
		await home(at());
		expect(state.lists).toBe(6);
		expect(
			[...store.keys()].map((url) => decodeURIComponent(url.split('/').pop()!)).sort()
		).toEqual(['home:3', 'home:3:signed-in:no-adult']);
	});

	it('reads Trending, Top and New', async () => {
		expect(Object.keys((await home(at())) ?? {})).toEqual(
			expect.arrayContaining(['trending', 'top', 'fresh'])
		);
		expect(state.sorts).toEqual(['trending', 'popular', 'new']);
	});

	it('with a category, reads the mini-apps picked for it and nothing else, kept as Home is', async () => {
		const games = (await home(at('?category=games'))) as { category?: string; picked?: unknown };
		expect(games).toMatchObject({ category: 'games', picked: { tiles: [] } });
		await home(at('?category=games'));
		expect(state.picked).toHaveLength(1);
		expect(state.picked[0]).toBeGreaterThan(0);
		expect(state.lists).toBe(0);
		expect([...store.keys()].map((url) => decodeURIComponent(url.split('/').pop()!))).toEqual([
			'home:pick:games'
		]);
		// A word that names no category is Home as it is.
		expect(await home(at('?category=nothing'))).toMatchObject({ category: undefined });
		expect(state.lists).toBe(3);
	});

	it('is limited for each signed-in account; signed out, the cache answers', async () => {
		state.viewer = BOB;
		limiter.left = 1;
		expect(await status(home(at()))).toBe(200);
		expect(await status(home(at()))).toBe(429);
		expect(limiter.keys).toEqual([`reader:${BOB}`, `reader:${BOB}`]);
		state.viewer = null;
		expect(await status(home(at()))).toBe(200);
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
