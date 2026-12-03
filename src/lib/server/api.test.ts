import { describe, expect, it } from 'vitest';
import {
	authorsOf,
	did,
	install,
	setup,
	takedown,
	tile,
	tileAt,
	CID_B,
	CID_PIC
} from '../../test/index.js';
import {
	API_METHODS,
	InvalidRequest,
	NotFound,
	Unavailable,
	cacheKey,
	parseParams,
	run,
	type ApiMethod
} from './api.js';
import { rankTrending } from './contrail/trending.js';

const TRENDING = 'tools.atmo.apps.listTrending';
const POPULAR = 'tools.atmo.apps.listPopular';
const NEW = 'tools.atmo.apps.listNew';
const BY_AUTHOR = 'tools.atmo.apps.listByAuthor';
const GET = 'tools.atmo.apps.getApp';
const SEARCH = 'tools.atmo.apps.search';
const parse = (method: ApiMethod, query = '') => parseParams(method, new URLSearchParams(query));
const authors = authorsOf();

describe('parameters', () => {
	it('defaults', () => {
		expect(parse(POPULAR)).toEqual({ limit: 25 });
		expect(parse(NEW, 'limit=50&category=Games')).toEqual({ limit: 50, category: 'games' });
	});

	it.each([
		[POPULAR, 'limit=0'],
		[POPULAR, 'limit=51'],
		[POPULAR, 'limit=1e1'],
		[POPULAR, 'limit=-1'],
		[POPULAR, 'limit=5&limit=6'],
		[POPULAR, 'sort=installs'],
		[POPULAR, 'actor=did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'],
		[POPULAR, 'category='],
		[POPULAR, `category=${'x'.repeat(33)}`],
		[POPULAR, 'category=<script>'],
		[POPULAR, 'cursor='],
		[POPULAR, 'cursor=!!!'],
		[POPULAR, `cursor=${'a'.repeat(513)}`],
		[TRENDING, 'limit=51'],
		[TRENDING, 'actor=did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'],
		[TRENDING, 'q=game'],
		[BY_AUTHOR, ''],
		[BY_AUTHOR, 'actor=alice.test'],
		[BY_AUTHOR, 'actor=did:plc:short'],
		[GET, ''],
		[GET, 'uri=at://alice.test/ing.dasl.masl/3aaa'],
		[GET, 'uri=at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/app.bsky.feed.post/3aaa'],
		[GET, 'uri=at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/ing.dasl.masl/3aaa&limit=5'],
		[SEARCH, ''],
		[SEARCH, 'q=%20'],
		[SEARCH, `q=${'x'.repeat(101)}`]
	] as [ApiMethod, string][])('%s refuses ?%s', (method, query) => {
		expect(() => parse(method, query)).toThrow(InvalidRequest);
	});

	it('takes a cursor only for the order it was made for', () => {
		const cursor = (payload: unknown) =>
			btoa(JSON.stringify(payload)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
		const u = tileAt('alice', '3aaa');
		const t = Date.parse('2026-11-01') * 1000;
		const time = cursor({ t, u, k: 'time' });
		const count = cursor({ t, u, v: 3, k: 'count:install' });
		expect(parse(NEW, `cursor=${time}`).cursor).toBe(time);
		expect(parse(POPULAR, `cursor=${count}`).cursor).toBe(count);
		expect(() => parse(POPULAR, `cursor=${time}`)).toThrow(InvalidRequest);
		expect(() => parse(NEW, `cursor=${count}`)).toThrow(InvalidRequest);
		const ranked = cursor({ t, u, v: 3, k: 'trending' });
		expect(parse(TRENDING, `cursor=${ranked}`).cursor).toBe(ranked);
		expect(() => parse(TRENDING, `cursor=${count}`)).toThrow(InvalidRequest);
		expect(() => parse(POPULAR, `cursor=${ranked}`)).toThrow(InvalidRequest);
		for (const v of [0, -1, 1.5])
			expect(() => parse(TRENDING, `cursor=${cursor({ t, u, v, k: 'trending' })}`)).toThrow(
				InvalidRequest
			);
		for (const bad of [
			{ t: 'x', u, k: 'time' },
			{ t: -1, u, k: 'time' },
			{ t: Date.now() * 1000 * 2, u, k: 'time' },
			{ t, u: 'at://x', k: 'time' },
			{ t, u: `${u}' OR 1=1 --`, k: 'time' },
			{ t, u },
			[t, u],
			null
		])
			expect(() => parse(NEW, `cursor=${cursor(bad)}`), JSON.stringify(bad)).toThrow(
				InvalidRequest
			);
	});

	it('caches under the parameters in one order', () => {
		expect(cacheKey(SEARCH, parse(SEARCH, 'limit=5&q=Paper'))).toBe(
			cacheKey(SEARCH, parse(SEARCH, 'q=paper&limit=5'))
		);
		expect(cacheKey(POPULAR, parse(POPULAR))).toBe(cacheKey(POPULAR, parse(POPULAR, 'limit=25')));
		expect(cacheKey(POPULAR, parse(POPULAR))).not.toBe(cacheKey(NEW, parse(NEW)));
		expect(cacheKey(POPULAR, parse(POPULAR))).not.toBe(
			cacheKey(POPULAR, parse(POPULAR, 'category=games'))
		);
	});

	it('has six methods', () => {
		expect(API_METHODS).toEqual([TRENDING, POPULAR, NEW, BY_AUTHOR, GET, SEARCH]);
	});
});

describe('answers', () => {
	const events = [
		tile('alice', '3aaa', 'Paper Aces', { day: 1 }),
		tile('alice', '3aab', 'Glider', { day: 2, start: CID_B }),
		tile('bob', '3baa', 'Tool', { day: 3, extra: { categories: ['Utilities'] } }),
		install('carol', '3caa', tileAt('alice', '3aab')),
		install('carol', '3cab', tileAt('alice', '3aab')),
		install('bob', '3bab', tileAt('alice', '3aab')),
		install('bob', '3bac', tileAt('alice', '3aaa'))
	];
	const list = async (method: ApiMethod, query = '', deps = { authors }) => {
		const { body } = await run(method, parse(method, query), await setup(events), deps);
		return body as { apps: { name: string }[]; cursor?: string };
	};

	it('a card carries what it needs, and none of the files', async () => {
		const { body } = await run(
			GET,
			parse(GET, `uri=${tileAt('alice', '3aab')}`),
			await setup(events),
			{
				authors
			}
		);
		expect(body).toEqual({
			app: {
				uri: tileAt('alice', '3aab'),
				cid: 'cid-alice-3aab',
				name: 'Glider',
				description: 'Glider is a game',
				categories: ['games'],
				icon: `https://cdn.bsky.app/img/avatar_thumbnail/plain/${did('alice')}/${CID_B}@webp`,
				screenshot: `https://cdn.bsky.app/img/feed_thumbnail/plain/${did('alice')}/${CID_PIC}@webp`,
				author: {
					did: did('alice'),
					handle: 'aliceaa.test'.replace('aliceaa', did('alice').slice(8, 14))
				},
				installs: 2,
				createdAt: '2026-11-02T00:00:00.000Z',
				url: `https://apps.atmo.tools/app/${did('alice')}/3aab`
			}
		});
		expect(JSON.stringify(body)).not.toContain('resources');
	});

	it('popular, new, by author, search', async () => {
		expect((await list(POPULAR)).apps.map((a) => a.name)).toEqual(['Glider', 'Paper Aces', 'Tool']);
		expect((await list(NEW)).apps.map((a) => a.name)).toEqual(['Tool', 'Glider', 'Paper Aces']);
		expect((await list(NEW, 'category=utilities')).apps.map((a) => a.name)).toEqual(['Tool']);
		expect((await list(BY_AUTHOR, `actor=${did('bob')}`)).apps.map((a) => a.name)).toEqual([
			'Tool'
		]);
		expect((await list(SEARCH, 'q=glid')).apps.map((a) => a.name)).toEqual(['Glider']);
	});

	it('lists nothing for a category nobody uses, without a query for it', async () => {
		const index = await setup(events);
		const queries: unknown[] = [];
		const watched = {
			...index,
			contrail: {
				query: (...args: Parameters<typeof index.contrail.query>) => {
					queries.push(args[1]);
					return index.contrail.query(...args);
				}
			}
		};
		const categories = async () => ({ shown: [], all: ['games', 'utilities'] });
		const ask = (query: string) =>
			run(NEW, parse(NEW, query), watched as never, { authors, categories });
		expect(await ask('category=zzzz')).toEqual({ body: { apps: [] } });
		expect(queries).toHaveLength(0);
		const found = (await ask('category=Utilities')).body as { apps: { name: string }[] };
		expect(found.apps.map((a) => a.name)).toEqual(['Tool']);
		expect(queries).toHaveLength(1);
	});

	it('pages a search of one-letter words with a category, as a list by category', async () => {
		const index = await setup(events);
		const deps = { authors, categories: async () => ({ shown: [], all: ['games'] }) };
		const first = (await run(SEARCH, parse(SEARCH, 'q=a&category=games&limit=1'), index, deps))
			.body as { apps: { name: string }[]; cursor?: string };
		expect(first.apps).toHaveLength(1);
		expect(first.cursor).toBeDefined();
		const next = (
			await run(
				SEARCH,
				parse(SEARCH, `q=a&category=games&limit=1&cursor=${first.cursor}`),
				index,
				deps
			)
		).body as { apps: { name: string }[] };
		expect(next.apps).toHaveLength(1);
		expect(next.apps[0].name).not.toBe(first.apps[0].name);
	});

	it('trending: what accounts installed lately, as the cron ranked it, with the same items', async () => {
		const recent = [
			install('dan', '3daa', tileAt('bob', '3baa'), '2026-12-02T12:00:00.000Z'),
			install('erin', '3eaa', tileAt('bob', '3baa'), '2026-12-02T18:00:00.000Z'),
			install('dan', '3dab', tileAt('alice', '3aaa'), '2026-12-02T12:00:00.000Z'),
			install('erin', '3eab', tileAt('alice', '3aaa'), '2026-12-01T12:00:00.000Z')
		];
		const index = await setup([...events, ...recent]);
		const ask = async (query = '') =>
			(await run(TRENDING, parse(TRENDING, query), index, { authors })).body as {
				apps: { name: string; installs: number }[];
				cursor?: string;
			};
		expect((await ask()).apps).toEqual([]);
		await rankTrending(index.db, { now: Date.parse('2026-12-03T00:00:00Z') });
		const all = await ask();
		expect(all.apps.map((a) => [a.name, a.installs])).toEqual([
			['Tool', 2],
			['Paper Aces', 3]
		]);
		// The same item shape as Top's.
		const top = (await list(POPULAR)).apps.find((a) => a.name === 'Paper Aces');
		expect(Object.keys(all.apps[1]).sort()).toEqual(Object.keys(top!).sort());
		const first = await ask('limit=1');
		expect(first.apps.map((a) => a.name)).toEqual(['Tool']);
		const next = await ask(`limit=1&cursor=${first.cursor}`);
		expect(next.apps.map((a) => a.name)).toEqual(['Paper Aces']);
		expect((await ask('category=utilities')).apps.map((a) => a.name)).toEqual(['Tool']);
	});

	it('pages with cursors that the next request accepts', async () => {
		const first = await list(POPULAR, 'limit=2');
		expect(first.apps.map((a) => a.name)).toEqual(['Glider', 'Paper Aces']);
		const second = await list(POPULAR, `limit=2&cursor=${first.cursor}`);
		expect(second.apps.map((a) => a.name)).toEqual(['Tool']);
		expect(second.cursor).toBeUndefined();
	});
});

describe('moderation in the API', () => {
	const events = [
		tile('clean', '3aaa', 'Clean'),
		tile('hidden', '3aaa', 'Hidden game'),
		tile('adult', '3aaa', 'Adult game'),
		tile('graphic', '3aaa', 'Graphic game'),
		tile('spam', '3aaa', 'Spam game'),
		tile('gone', '3aaa', 'Gone game'),
		tile('unknown', '3aaa', 'Unknown game'),
		tile('private', '3aaa', 'Private game'),
		tile('removed', '3aaa', 'Taken down here'),
		tile('clean', '3aab', 'Labelled itself', { start: CID_B, labels: ['sexual'] }),
		takedown(tileAt('removed', '3aaa'))
	];
	const special = authorsOf({
		hidden: { labels: ['!hide'] },
		adult: {
			labels: ['porn'],
			displayName: 'Adult',
			avatar: 'https://cdn.bsky.app/img/avatar/plain/x/y'
		},
		graphic: { labels: ['graphic-media'] },
		spam: { labels: ['spam'] },
		gone: 'gone',
		unknown: 'unknown',
		private: { labels: ['!no-unauthenticated'] }
	});
	const deps = { authors: special };
	type App = { name?: string; covered?: true; labels?: string[]; author: { did: string } };
	const summary = (apps: App[]) =>
		apps.map((a) => (a.covered ? `covered: ${a.labels!.join(', ')}` : a.name!)).sort();

	it.each([
		[POPULAR, ''],
		[NEW, ''],
		[SEARCH, 'q=game'],
		[NEW, 'category=games']
	] as [ApiMethod, string][])(
		'%s ?%s lists the clean one, and stubs of covered ones for other apps to cover',
		async (method, query) => {
			const result = await run(method, parse(method, query), await setup(events), deps);
			const apps = (result.body as { apps: App[] }).apps;
			expect(summary(apps)).toEqual([
				'Clean',
				'covered: graphic-media',
				'covered: porn',
				'covered: sexual'
			]);
			// An author could not be checked: nobody is to keep this answer.
			expect(result.incomplete).toBe(true);
		}
	);

	it('a stub has nothing of the mini-app but its address, author, count and labels', async () => {
		const result = await run(
			BY_AUTHOR,
			parse(BY_AUTHOR, `actor=${did('adult')}`),
			await setup(events),
			deps
		);
		expect((result.body as { apps: unknown[] }).apps).toEqual([
			{
				uri: tileAt('adult', '3aaa'),
				cid: 'cid-adult-3aaa',
				author: { did: did('adult'), handle: `${did('adult').slice(8, 14)}.test` },
				installs: 0,
				createdAt: '2026-11-01T00:00:00.000Z',
				url: `https://apps.atmo.tools/app/${did('adult')}/3aaa`,
				labels: ['porn'],
				covered: true
			}
		]);
	});

	it('getApp gives a covered one whole, with its labels, for an app whose reader chose to see it', async () => {
		const index = await setup(events);
		const of = async (name: string, rkey = '3aaa') =>
			((await run(GET, parse(GET, `uri=${tileAt(name, rkey)}`), index, deps)).body as { app: App })
				.app;
		expect(await of('adult')).toMatchObject({ name: 'Adult game', labels: ['porn'] });
		expect(await of('graphic')).toMatchObject({ name: 'Graphic game', labels: ['graphic-media'] });
		expect(await of('clean', '3aab')).toMatchObject({
			name: 'Labelled itself',
			labels: ['sexual']
		});
		expect(await of('clean')).not.toHaveProperty('labels');
	});

	it.each(['hidden', 'spam', 'gone', 'private', 'removed'])(
		'has nothing by a %s author',
		async (name) => {
			const index = await setup(events);
			const result = await run(BY_AUTHOR, parse(BY_AUTHOR, `actor=${did(name)}`), index, deps);
			expect(result.body).toEqual({ apps: [] });
			await expect(
				run(GET, parse(GET, `uri=${tileAt(name, '3aaa')}`), index, deps)
			).rejects.toBeInstanceOf(NotFound);
		}
	);

	it('an author who could not be checked is unavailable, not missing and not shown', async () => {
		await expect(
			run(GET, parse(GET, `uri=${tileAt('unknown', '3aaa')}`), await setup(events), deps)
		).rejects.toBeInstanceOf(Unavailable);
	});

	it('a complete answer is not marked incomplete', async () => {
		const result = await run(POPULAR, parse(POPULAR), await setup([events[0]]), { authors });
		expect(result.incomplete).toBeUndefined();
	});
});
