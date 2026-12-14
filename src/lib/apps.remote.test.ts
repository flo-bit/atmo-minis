import { beforeEach, describe, expect, it, vi } from 'vitest';

// `postTile` itself: the account's limits, before anything is read or written. Remote
// functions are the plain functions they wrap here, marked as SvelteKit checks them.
const { remote, state } = vi.hoisted(() => ({
	remote: (type: string) => (schema: unknown, run?: unknown) =>
		Object.assign((run ?? schema) as object, { __: { type } }),
	state: {
		written: 0,
		release: undefined as undefined | (() => void),
		reads: false,
		playback: undefined as unknown
	}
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
vi.mock('./public-reads.js', () => ({
	get publicReadsEnabled() {
		return state.reads;
	}
}));
vi.mock('./server/tiles.js', () => ({
	getTile: async () => {
		if (state.playback !== undefined) return state.playback;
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
import { checkPlayback, postTile } from './apps.remote.js';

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
	state.playback = undefined;
	state.reads = false;
	limiter.left = Infinity;
	limiter.keys.length = 0;
});

describe('moderated playback', () => {
	const check = (warning?: string) => checkPlayback({ uri: input.uri, warning });
	const tile = { cid: 'record', readManifestCid: 'manifest' };
	const author = { did: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa' };
	it('only returns the pins when enabled and the current verdict permits playback', async () => {
		state.playback = { tile, author, verdict: { action: 'allow' } };
		expect(await status(check())).toBe(404);
		state.reads = true;
		expect(await check()).toEqual({ cid: 'record', manifestCid: 'manifest' });
		for (const action of ['hide', 'cover']) {
			state.playback = { tile, author, verdict: { action } };
			expect(await status(check())).toBe(404);
		}
	});
	it('refuses locked and newly changed warnings', async () => {
		state.reads = true;
		const verdict = { action: 'warn', warning: 'Sensitive', override: false };
		state.playback = { tile, author, verdict };
		expect(await status(check('Sensitive'))).toBe(404);
		verdict.override = true;
		expect(await status(check('Different'))).toBe(404);
		expect(await status(check('Sensitive'))).toBe(200);
	});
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
