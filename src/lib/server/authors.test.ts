import { beforeEach, describe, expect, it, vi } from 'vitest';
import { did } from '../../test/index.js';
import { forgetAuthors, loadAuthors } from './authors.js';

const profile = (name: string, extra: Record<string, unknown> = {}) => ({
	did: did(name),
	handle: `${name}.test`,
	labels: [],
	...extra
});

const answering = (profiles: unknown[] | Response) =>
	vi.fn<typeof fetch>(async () =>
		profiles instanceof Response ? profiles : Response.json({ profiles })
	);

beforeEach(() => forgetAuthors());

describe('who published a mini-app', () => {
	it('reads handle, name, avatar and active labels', async () => {
		const fetcher = answering([
			profile('alice', {
				displayName: 'Alice',
				avatar: 'https://cdn.bsky.app/img/avatar/plain/x/y',
				labels: [
					{ val: 'porn' },
					{ val: 'spam', neg: true },
					{ val: 'spam' },
					{ val: '!hide', exp: '2020-01-01T00:00:00Z' }
				]
			})
		]);
		const author = (await loadAuthors([did('alice')], { fetch: fetcher })).get(did('alice'));
		expect(author).toEqual({
			did: did('alice'),
			state: 'known',
			handle: 'alice.test',
			// A label covers the account: its avatar and display name are not shown.
			labels: ['porn']
		});
	});

	it('a label on the profile record covers the avatar, not what the account publishes', async () => {
		const self = (name: string) => `at://${did(name)}/app.bsky.actor.profile/self`;
		const avatar = 'https://cdn.bsky.app/img/avatar/plain/x/y';
		const fetcher = answering([
			profile('alice', { avatar, labels: [{ val: 'sexual', uri: self('alice') }] }),
			profile('bob', {
				avatar,
				labels: [
					{ val: '!no-unauthenticated', uri: self('bob'), src: did('bob') },
					{ val: '!hide', uri: self('bob') }
				]
			}),
			profile('carol', { avatar, labels: [{ val: 'graphic-media', uri: did('carol') }] }),
			profile('dave', { avatar, labels: [{ val: 'bot', uri: self('dave') }] }),
			profile('erin', {
				avatar,
				displayName: 'Name under a warning',
				labels: [{ val: '!warn', uri: self('erin') }]
			}),
			profile('frank', {
				displayName: 'Frank',
				labels: [{ val: 'impersonation', uri: self('frank') }]
			})
		]);
		const found = await loadAuthors(
			['alice', 'bob', 'carol', 'dave', 'erin', 'frank'].map((name) => did(name)),
			{ fetch: fetcher }
		);
		const of = (name: string) => found.get(did(name)) as { labels: string[]; avatar?: string };
		expect(of('alice')).toMatchObject({ labels: [] });
		expect(of('alice').avatar).toBeUndefined();
		// Hiding, and asking for signed-in readers only, count wherever they are.
		expect(of('bob').labels.sort()).toEqual(['!hide', '!no-unauthenticated']);
		expect(of('carol')).toMatchObject({ labels: ['graphic-media'] });
		expect(of('carol').avatar).toBeUndefined();
		expect(of('dave')).toMatchObject({ labels: [], avatar });
		// The name goes with the avatar: as Bluesky blurs it under `!warn` on the profile.
		expect(of('erin')).toMatchObject({ labels: [] });
		expect((of('erin') as { displayName?: string }).displayName).toBeUndefined();
		expect(of('erin').avatar).toBeUndefined();
		// The store's own labels count wherever they are.
		expect(of('frank')).toMatchObject({ labels: ['impersonation'] });
		expect((of('frank') as { displayName?: string }).displayName).toBeUndefined();
	});

	it('an account the API leaves out is gone, not clean', async () => {
		const fetcher = answering([profile('alice')]);
		const authors = await loadAuthors([did('alice'), did('takendown')], { fetch: fetcher });
		expect(authors.get(did('takendown'))).toEqual({ did: did('takendown'), state: 'gone' });
	});

	it.each([
		['a server error', () => new Response('no', { status: 500 })],
		['a rate limit', () => new Response('slow down', { status: 429 })],
		['an answer that is not a list', () => Response.json({ profiles: null })],
		['an answer that is not JSON', () => new Response('<html>')]
	])('%s leaves every account unknown', async (_, response) => {
		const authors = await loadAuthors([did('alice')], { fetch: answering(response()) });
		expect(authors.get(did('alice'))).toEqual({ did: did('alice'), state: 'unknown' });
	});

	it('a request that throws leaves every account unknown', async () => {
		const fetcher = vi.fn<typeof fetch>(async () => {
			throw new Error('offline');
		});
		const authors = await loadAuthors([did('alice')], { fetch: fetcher });
		expect(authors.get(did('alice'))?.state).toBe('unknown');
	});

	it('a profile whose labels are not a list is not taken for unlabelled', async () => {
		const fetcher = answering([profile('alice', { labels: 'none' })]);
		const authors = await loadAuthors([did('alice')], { fetch: fetcher });
		expect(authors.get(did('alice'))?.state).toBe('gone');
	});

	it('does not keep a failure: the next request asks again', async () => {
		const failing = answering(new Response('no', { status: 500 }));
		await loadAuthors([did('alice')], { fetch: failing });
		const working = answering([profile('alice')]);
		const authors = await loadAuthors([did('alice')], { fetch: working });
		expect(authors.get(did('alice'))?.state).toBe('known');
		// And an answer is kept.
		await loadAuthors([did('alice')], { fetch: working });
		expect(working).toHaveBeenCalledTimes(1);
	});

	it('asks for 25 at a time, and leaves what is over the budget unknown', async () => {
		const dids = Array.from({ length: 60 }, (_, i) =>
			did(`n${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`)
		);
		const fetcher = vi.fn<typeof fetch>(async (input) => {
			const asked = new URL(String(input)).searchParams.getAll('actors');
			return Response.json({ profiles: asked.map((d) => ({ did: d, handle: 'x.test' })) });
		});
		const authors = await loadAuthors(dids, { fetch: fetcher, maxRequests: 2 });
		expect(fetcher).toHaveBeenCalledTimes(2);
		const states = [...authors.values()].map((a) => a.state);
		expect(states.filter((s) => s === 'known')).toHaveLength(50);
		expect(states.filter((s) => s === 'unknown')).toHaveLength(10);
	});

	it('asks six at a time; with edge off, never touches the Cache API', async () => {
		const calls = { match: 0, put: 0 };
		vi.stubGlobal('caches', {
			default: {
				match: async () => void calls.match++,
				put: async () => void calls.put++
			}
		});
		const b32 = (n: number) =>
			Array.from({ length: 3 }, (_, k) => 'abcdefghijklmnopqrstuvwxyz234567'[(n >> (5 * k)) & 31]);
		const dids = Array.from(
			{ length: 1100 },
			(_, i) => `did:plc:${b32(i).join('').padStart(24, 'a')}`
		);
		let open = 0;
		let most = 0;
		const fetcher = vi.fn<typeof fetch>(async (input) => {
			most = Math.max(most, ++open);
			await new Promise((done) => setTimeout(done, 1));
			open--;
			const asked = new URL(String(input)).searchParams.getAll('actors');
			return Response.json({ profiles: asked.map((d) => ({ did: d, handle: 'x.test' })) });
		});
		try {
			const authors = await loadAuthors(dids, { fetch: fetcher, maxRequests: 40, edge: false });
			expect(fetcher).toHaveBeenCalledTimes(40);
			expect(most).toBe(6);
			expect([...authors.values()].filter((a) => a.state === 'known')).toHaveLength(1000);
			expect(calls).toEqual({ match: 0, put: 0 });
			// With the edge, only those that could be asked for are looked for there.
			forgetAuthors();
			await loadAuthors(dids, { fetch: fetcher, maxRequests: 2 });
			expect(calls.match).toBe(50);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('an account without a working handle is named by its DID', async () => {
		const fetcher = answering([profile('alice', { handle: 'handle.invalid' })]);
		const author = (await loadAuthors([did('alice')], { fetch: fetcher })).get(did('alice'));
		expect(author).toEqual({ did: did('alice'), state: 'known', labels: [] });
	});

	it('never asks about something that is not a DID', async () => {
		const fetcher = answering([]);
		const authors = await loadAuthors(['alice.test'], { fetch: fetcher });
		expect(fetcher).not.toHaveBeenCalled();
		expect(authors.get('alice.test')?.state).toBe('gone');
	});
});
