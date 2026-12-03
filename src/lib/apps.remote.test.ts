import { beforeEach, describe, expect, it, vi } from 'vitest';

// `postTile` itself: the account's limits, before anything is read or written. Remote
// functions are the plain functions they wrap here, marked as SvelteKit checks them.
const { remote, state } = vi.hoisted(() => ({
	remote: (type: string) => (schema: unknown, run?: unknown) =>
		Object.assign((run ?? schema) as object, { __: { type } }),
	state: { written: 0, release: undefined as undefined | (() => void) }
}));
vi.mock('$app/server', () => ({
	command: remote('command'),
	query: remote('query'),
	getRequestEvent: () => ({ fetch, getClientAddress: () => '203.0.113.7' })
}));
vi.mock('$app/env', () => ({ dev: false }));
vi.mock('./server/contrail/runtime.js', () => ({
	index: async () => ({}),
	notify: async () => {}
}));
vi.mock('./server/choices.js', () => ({ readerChoices: async () => undefined }));
vi.mock('./server/repo.js', () => ({
	viewer: () => ({ did: 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb' }),
	viewerDid: () => 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb'
}));
vi.mock('./server/tiles.js', () => ({
	getTile: async () => {
		// Held open by the test, so a second post can arrive meanwhile.
		await new Promise<void>((resolve) => (state.release = resolve));
		return { tile: {}, verdict: { action: 'allow' }, author: {}, labels: [] };
	},
	uncovered: async () => null
}));
vi.mock('./server/post.js', () => ({
	cardPicture: async () => undefined,
	writePost: async () => {
		state.written++;
		return { uri: 'at://x/app.bsky.feed.post/3p' };
	}
}));

import { env } from 'cloudflare:workers';
import { postTile } from './apps.remote.js';

const limiter = { left: Infinity, keys: [] as string[] };
(env as unknown as { API_LIMIT: unknown }).API_LIMIT = {
	limit: async ({ key }: { key: string }) => {
		limiter.keys.push(key);
		return { success: limiter.left-- > 0 };
	}
};
const post = postTile as unknown as (input: Record<string, unknown>) => Promise<unknown>;
const input = {
	uri: 'at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/ing.dasl.masl/3aaa',
	text: 'hi',
	facets: [],
	card: true
};
const status = (run: Promise<unknown>) =>
	run.then(
		() => 200,
		(cause) => (cause as { status?: number }).status
	);

beforeEach(() => {
	state.written = 0;
	limiter.left = Infinity;
	limiter.keys.length = 0;
});

describe('posting, per account', () => {
	it('is limited a minute, under a key of its own, before anything is read', async () => {
		limiter.left = 0;
		expect(await status(post(input))).toBe(429);
		expect(limiter.keys).toEqual(['post:did:plc:bbbbbbbbbbbbbbbbbbbbbbbb']);
		expect(state.written).toBe(0);
	});

	it('takes one post at a time', async () => {
		const first = post(input);
		await vi.waitFor(() => expect(state.release).toBeDefined());
		expect(await status(post(input))).toBe(429);
		state.release!();
		expect(await status(first)).toBe(200);
		expect(state.written).toBe(1);
		// And the next once it is done.
		state.release = undefined;
		const next = post(input);
		await vi.waitFor(() => expect(state.release).toBeDefined());
		state.release!();
		expect(await status(next)).toBe(200);
	});
});
