import { describe, expect, it } from 'vitest';
import { authorsOf, did, install, setup, takedown, tile, tileAt, CID_B } from '../../test/index.js';
import { listed } from '../contrail.config.js';
import {
	getTile,
	library,
	listCategories,
	listPicked,
	listTiles,
	searchQuery,
	uncovered,
	type LibraryEntry
} from './tiles.js';

/** What a list shows: a name, or that a label covers it, or that it is gone. */
const names = (tiles: LibraryEntry[]) =>
	tiles.map((t) =>
		'unavailable' in t
			? '(not available)'
			: 'covered' in t
				? `(covered: ${t.covered.reason})`
				: t.name
	);
const authors = authorsOf();

describe('what the index stores', () => {
	it('leaves out mini-apps that cannot run: no start page, or no name', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'Runs'),
			tile('alice', '3aab', 'No start page', { start: null }),
			tile('alice', '3aac', undefined),
			tile('alice', '3aad', '   ')
		]);
		const { tiles } = await listTiles(index, { sort: 'new', limit: 10 }, { authors });
		expect(names(tiles)).toEqual(['Runs']);
		const stored = await index.db.prepare('SELECT COUNT(*) AS n FROM records_tile').first();
		expect(stored.n).toBe(1);
	});

	it('leaves out installs that do not point at a mini-app by DID', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'Runs'),
			install('bob', '3baa', tileAt('alice', '3aaa')),
			install('bob', '3bab', 'at://alice.test/ing.dasl.masl/3aaa'),
			install('bob', '3bac', `at://${did('alice')}/app.bsky.feed.post/3aaa`)
		]);
		const stored = await index.db.prepare('SELECT COUNT(*) AS n FROM records_install').first();
		expect(stored.n).toBe(1);
	});
});

describe('install counts', () => {
	it('counts accounts, not records: two devices of one account are one install', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'Twice'),
			tile('alice', '3aab', 'Once', { start: CID_B }),
			install('bob', '3baa', tileAt('alice', '3aaa')),
			install('bob', '3bab', tileAt('alice', '3aaa')),
			install('bob', '3bac', tileAt('alice', '3aaa')),
			install('carol', '3caa', tileAt('alice', '3aaa')),
			install('carol', '3cab', tileAt('alice', '3aab'))
		]);
		const { tiles } = await listTiles(index, { sort: 'popular', limit: 10 }, { authors });
		expect(tiles.map((t) => [names([t])[0], t.installs])).toEqual([
			['Twice', 2],
			['Once', 1]
		]);
		const page = await getTile(index, did('alice'), '3aaa', { authors });
		expect(page?.tile.installs).toBe(2);
	});

	it('orders Top by installs, then newest, and pages through it without gaps', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'A', { start: 'bafkreia', day: 1 }),
			tile('alice', '3aab', 'B', { start: 'bafkreib', day: 2 }),
			tile('alice', '3aac', 'C', { start: 'bafkreic', day: 3 }),
			tile('alice', '3aad', 'D', { start: 'bafkreid', day: 4 }),
			install('bob', '3baa', tileAt('alice', '3aab')),
			install('carol', '3caa', tileAt('alice', '3aab')),
			install('bob', '3bab', tileAt('alice', '3aaa'))
		]);
		const first = await listTiles(index, { sort: 'popular', limit: 2 }, { authors });
		expect(names(first.tiles)).toEqual(['B', 'A']);
		const second = await listTiles(
			index,
			{ sort: 'popular', limit: 2, cursor: first.cursor },
			{ authors }
		);
		expect(names(second.tiles)).toEqual(['D', 'C']);
	});
});

describe('the same mini-app published several times', () => {
	it('is found from an index, not by comparing every record of an account with every other', async () => {
		// Without it one account with a thousand records costs a list a million rows read.
		const index = await setup([tile('alice', '3aaa', 'Game')]);
		const where = listed();
		const plan = await index.db
			.prepare(
				`EXPLAIN QUERY PLAN SELECT r.uri FROM records_tile r WHERE ${where.conditions.join(' AND ')}`
			)
			.bind(...where.params)
			.all<{ detail: string }>();
		expect(plan.results.map((row) => row.detail).join('\n')).toMatch(
			/SEARCH n USING (COVERING )?INDEX idx_tile_dedupe \(did=\? AND <expr>=\? AND <expr>=\? AND rkey>\?\)/
		);
	});

	it('is listed once, as its newest record', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'Game', { day: 1 }),
			tile('alice', '3aab', 'Game', { day: 2 }),
			tile('alice', '3aac', 'Game', { day: 3 }),
			// Another name, or another start page, is another mini-app.
			tile('alice', '3aad', 'Game 2', { day: 4 }),
			tile('alice', '3aae', 'Game', { day: 5, start: CID_B }),
			// Someone else's copy is theirs.
			tile('bob', '3baa', 'Game', { day: 6 })
		]);
		const { tiles } = await listTiles(index, { sort: 'new', limit: 10 }, { authors });
		expect(tiles.map((t) => `${t.did === did('bob') ? 'bob' : 'alice'}/${t.rkey}`)).toEqual([
			'bob/3baa',
			'alice/3aae',
			'alice/3aad',
			'alice/3aac'
		]);
		const own = await listTiles(index, { sort: 'new', limit: 10, did: did('alice') }, { authors });
		expect(own.tiles).toHaveLength(3);
	});

	it('keeps the page of an older record, since installs and links point at it', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'Game', { day: 1 }),
			tile('alice', '3aab', 'Game', { day: 2 }),
			install('bob', '3baa', tileAt('alice', '3aaa'))
		]);
		expect((await getTile(index, did('alice'), '3aaa', { authors }))?.tile.installs).toBe(1);
		expect(names(await library(index, did('bob'), { authors }))).toEqual(['Game']);
	});
});

describe('moderation on lists', () => {
	const events = [
		tile('clean', '3aaa', 'Clean', { day: 1 }),
		tile('takendown', '3aaa', 'Taken down', { start: 'bafkreia', day: 2 }),
		tile('hidden', '3aaa', 'Hidden', { start: 'bafkreib', day: 3 }),
		tile('adult', '3aaa', 'Adult', { start: 'bafkreic', day: 4 }),
		tile('gone', '3aaa', 'Gone', { start: 'bafkreid', day: 5 }),
		tile('unknown', '3aaa', 'Unknown', { start: 'bafkreie', day: 6 }),
		tile('private', '3aaa', 'Signed-in only', { start: 'bafkreif', day: 7 }),
		tile('clean', '3aab', 'Self-labelled', { start: 'bafkreig', day: 8, labels: ['porn'] }),
		tile('clean', '3aac', 'Self-hidden', { start: 'bafkreih', day: 9, labels: ['!hide'] }),
		tile('warned', '3aaa', 'Warned', { start: 'bafkreii', day: 10 }),
		tile('spam', '3aaa', 'Spam', { start: 'bafkreij', day: 11 }),
		tile('graphic', '3aaa', 'Graphic', { start: 'bafkreim', day: 14 }),
		tile('clean', '3aad', 'Self-warned', { start: 'bafkreik', day: 12, labels: ['!warn'] }),
		tile('clean', '3aae', 'Asks for sign-in', {
			start: 'bafkreil',
			day: 13,
			labels: ['!no-unauthenticated']
		})
	];
	const special = authorsOf({
		takendown: { labels: ['!takedown'] },
		hidden: { labels: ['!hide'] },
		adult: { labels: ['porn'] },
		warned: {
			labels: ['!warn'],
			displayName: 'Warned',
			avatar: 'https://cdn.bsky.app/img/avatar/plain/x/y'
		},
		// Adult content in Bluesky, and so off lists while adult content is off.
		graphic: { labels: ['graphic-media'] },
		spam: { labels: ['spam'] },
		gone: 'gone',
		unknown: 'unknown',
		private: { labels: ['!no-unauthenticated'] }
	});

	it.each(['popular', 'new'] as const)(
		'%s lists clean authors, covers what a label covers, and leaves out the rest',
		async (sort) => {
			const index = await setup(events);
			const { tiles } = await listTiles(index, { sort, limit: 20 }, { authors: special });
			expect(names(tiles).sort()).toEqual([
				'(covered: Content warning)',
				'(covered: Content warning)',
				'Clean'
			]);
			// A signed-in reader's own page also lists what asks for signed-in readers only.
			const mine = await listTiles(
				index,
				{ sort, limit: 20, signedIn: true },
				{ authors: special }
			);
			expect(names(mine.tiles).sort()).toEqual([
				'(covered: Content warning)',
				'(covered: Content warning)',
				'Asks for sign-in',
				'Clean',
				'Signed-in only'
			]);
		}
	);

	it('a covered card keeps its place with nothing of the mini-app but who made it (did, handle) and why', async () => {
		const index = await setup(events);
		const { tiles } = await listTiles(
			index,
			{ sort: 'new', limit: 20, did: did('warned') },
			{ authors: special }
		);
		expect(tiles).toEqual([
			{
				uri: tileAt('warned', '3aaa'),
				cid: 'cid-warned-3aaa',
				did: did('warned'),
				rkey: '3aaa',
				installs: 0,
				createdAt: '2026-11-10T00:00:00.000Z',
				author: { did: did('warned'), handle: `${did('warned').slice(8, 14)}.test` },
				covered: { reason: 'Content warning', labels: ['!warn'] }
			}
		]);
	});

	it('“Show” gives a covered card whole, and nothing a list leaves out', async () => {
		const index = await setup(events);
		const show = async (name: string, rkey = '3aaa') =>
			(await uncovered(index, did(name), rkey, { authors: special }))?.name ?? null;
		expect(await show('warned')).toBe('Warned');
		expect(await show('clean', '3aad')).toBe('Self-warned');
		expect(await show('clean')).toBe('Clean');
		for (const name of ['adult', 'graphic', 'spam', 'hidden', 'unknown', 'private'])
			expect(await show(name), name).toBeNull();
		expect(await show('clean', '3aab')).toBeNull();
	});

	it('a moderator’s takedown of an account or a record takes it off every list and page', async () => {
		const index = await setup(events);
		await index.add([takedown(did('clean'), '3maa'), takedown(tileAt('warned', '3aaa'), '3mab')]);
		const { tiles } = await listTiles(index, { sort: 'new', limit: 20 }, { authors: special });
		expect(tiles).toEqual([]);
		expect(await getTile(index, did('clean'), '3aaa', { authors: special })).toBeNull();
		expect(await getTile(index, did('warned'), '3aaa', { authors: special })).toBeNull();
		// Deleting the action undoes it.
		await index.add([
			{ ...takedown(did('clean'), '3maa'), operation: 'delete', record: undefined } as never
		]);
		expect(await getTile(index, did('clean'), '3aaa', { authors: special })).not.toBeNull();
	});

	it('search and an author’s list follow the same rule', async () => {
		const index = await setup(events);
		const search = await listTiles(
			index,
			{ sort: 'popular', limit: 20, search: 'game' },
			{ authors: special }
		);
		expect(names(search.tiles).sort()).toEqual([
			'(covered: Content warning)',
			'(covered: Content warning)',
			'Clean'
		]);
		for (const name of [
			'takendown',
			'hidden',
			'adult',
			'graphic',
			'spam',
			'gone',
			'unknown',
			'private'
		]) {
			const own = await listTiles(
				index,
				{ sort: 'new', limit: 20, did: did(name) },
				{ authors: special }
			);
			expect(own.tiles, name).toEqual([]);
		}
	});

	it('fills a page past rows that are left out, and its cursor skips nothing', async () => {
		const many = Array.from({ length: 30 }, (_, i) =>
			tile(i % 3 === 0 ? 'clean' : 'unknown', `3a${String(i).padStart(2, '0')}`, `T${i}`, {
				start: `bafkrei${i}`,
				day: 1 + (i % 28)
			})
		);
		const index = await setup(many);
		const seen: string[] = [];
		let cursor: string | undefined;
		for (let page = 0; page < 10; page++) {
			const next = await listTiles(index, { sort: 'new', limit: 3, cursor }, { authors: special });
			seen.push(...names(next.tiles));
			cursor = next.cursor;
			if (!cursor) break;
		}
		expect(seen).toHaveLength(10);
		expect(new Set(seen).size).toBe(10);
	});

	it('a failed lookup lists nothing rather than everything', async () => {
		const index = await setup(events);
		const failing = async (dids: readonly string[]) =>
			new Map(dids.map((d) => [d, { did: d, state: 'unknown' as const }]));
		const { tiles } = await listTiles(index, { sort: 'new', limit: 20 }, { authors: failing });
		expect(tiles).toEqual([]);
	});

	it('reads one page only when nobody on it could be checked', async () => {
		const many = Array.from({ length: 40 }, (_, i) =>
			tile(`a${i}`, `3a${String(i).padStart(2, '0')}`, `T${i}`, { start: `bafkrei${i}` })
		);
		const index = await setup(many);
		let queries = 0;
		const counted = {
			...index,
			contrail: {
				query: (...args: Parameters<typeof index.contrail.query>) => {
					queries++;
					return index.contrail.query(...args);
				}
			}
		};
		const failing = async (dids: readonly string[]) =>
			new Map(dids.map((d) => [d, { did: d, state: 'unknown' as const }]));
		const down = await listTiles(counted, { sort: 'new', limit: 20 }, { authors: failing });
		expect(down).toMatchObject({ tiles: [], incomplete: true });
		expect(queries).toBe(1);
		// Some checked, some not: the page is filled from the next rows, as before.
		queries = 0;
		const some = await listTiles(
			counted,
			{ sort: 'new', limit: 20 },
			{
				authors: authorsOf(
					Object.fromEntries(many.slice(0, 30).map((_, i) => [`a${i}`, 'unknown']))
				)
			}
		);
		expect(some.tiles.length).toBeGreaterThan(0);
		expect(queries).toBeGreaterThan(1);
	});

	it('leaves out what the index itself hides (a moderator’s action, a deactivated account)', async () => {
		const index = await setup(events);
		await index.db
			.prepare(
				`INSERT INTO moderation_hidden (subject, kind, cid, exp) VALUES (?, 'account', '', NULL)`
			)
			.bind(did('clean'))
			.run()
			.catch(async () => {
				// The table's columns are Contrail's own; fail loudly if they change.
				const columns = await index.db.prepare(`PRAGMA table_info(moderation_hidden)`).all();
				throw new Error(`moderation_hidden: ${JSON.stringify(columns.results)}`);
			});
		const { tiles } = await listTiles(index, { sort: 'new', limit: 20 }, { authors });
		expect(names(tiles)).not.toContain('Clean');
		expect(await getTile(index, did('clean'), '3aaa', { authors })).toBeNull();
	});
});

describe('one mini-app', () => {
	it('gives the verdict with it: warn, hide, cover', async () => {
		const index = await setup([
			tile('adult', '3aaa', 'Adult'),
			tile('hidden', '3aaa', 'Hidden'),
			tile('unknown', '3aaa', 'Unknown'),
			tile('private', '3aaa', 'Private')
		]);
		const special = authorsOf({
			adult: { labels: ['porn'] },
			hidden: { labels: ['!hide'] },
			unknown: 'unknown',
			private: { labels: ['!no-unauthenticated'] }
		});
		const of = async (name: string, signedIn = false) =>
			(await getTile(index, did(name), '3aaa', { authors: special, signedIn }))?.verdict;
		expect(await of('adult')).toEqual({
			action: 'warn',
			warning: 'Adult content',
			labels: ['porn'],
			override: false
		});
		expect(await of('hidden')).toEqual({ action: 'hide' });
		expect(await of('unknown')).toEqual({ action: 'cover' });
		expect(await of('private')).toEqual({ action: 'hide' });
		expect(await of('private', true)).toEqual({ action: 'allow' });
	});

	it('is null for a record the index does not have', async () => {
		const index = await setup([tile('alice', '3aaa', 'Game')]);
		expect(await getTile(index, did('alice'), '3zzz', { authors })).toBeNull();
		expect(await getTile(index, did('bob'), '3aaa', { authors })).toBeNull();
	});
});

describe('library', () => {
	it('lists each installed mini-app once, latest installed first, a deleted one as not available', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'First'),
			tile('alice', '3aab', 'Second', { start: CID_B }),
			install('bob', '3baa', tileAt('alice', '3aaa'), 2),
			install('bob', '3bab', tileAt('alice', '3aab'), 3),
			install('bob', '3bac', tileAt('alice', '3aaa'), 4),
			install('bob', '3bad', tileAt('alice', '3zzz'), 5),
			install('carol', '3caa', tileAt('alice', '3aab'), 2)
		]);
		// The deleted one is still there to uninstall.
		expect(names(await library(index, did('bob'), { authors }))).toEqual([
			'(not available)',
			'First',
			'Second'
		]);
	});

	it('follows the labels: covered as on lists, unavailable when hidden, nothing while unchecked', async () => {
		const index = await setup([
			tile('adult', '3aaa', 'Adult'),
			tile('graphic', '3aaa', 'Graphic'),
			tile('hidden', '3aaa', 'Hidden'),
			tile('unknown', '3aaa', 'Unknown'),
			tile('removed', '3aaa', 'Removed'),
			tile('warned', '3aaa', 'Warned'),
			install('bob', '3baa', tileAt('adult', '3aaa'), 1),
			install('bob', '3bab', tileAt('graphic', '3aaa'), 2),
			install('bob', '3bac', tileAt('hidden', '3aaa'), 3),
			install('bob', '3bad', tileAt('unknown', '3aaa'), 4),
			install('bob', '3bae', tileAt('removed', '3aaa'), 5),
			install('bob', '3baf', tileAt('warned', '3aaa'), 6),
			takedown(did('removed'))
		]);
		const special = authorsOf({
			adult: { labels: ['porn'] },
			graphic: { labels: ['graphic-media'] },
			warned: { labels: ['!warn'] },
			hidden: { labels: ['!takedown'] },
			unknown: 'unknown'
		});
		const mine = await library(index, did('bob'), { authors: special });
		expect(names(mine)).toEqual([
			'(covered: Content warning)',
			'(not available)',
			'(not available)',
			'(not available)',
			'(not available)'
		]);
		expect(mine.map((entry) => entry.uri)).toEqual([
			tileAt('warned', '3aaa'),
			tileAt('removed', '3aaa'),
			tileAt('hidden', '3aaa'),
			tileAt('graphic', '3aaa'),
			tileAt('adult', '3aaa')
		]);
		expect(JSON.stringify(mine)).not.toMatch(/Warned"|Graphic"|Adult"|cdn\.bsky\.app/);
	});
});

describe('search and categories', () => {
	it('finds by name and description, as words and prefixes', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'Paper Aces'),
			tile('alice', '3aab', 'Glider', { start: CID_B })
		]);
		const find = async (search: string) =>
			names((await listTiles(index, { sort: 'popular', limit: 10, search }, { authors })).tiles);
		expect(await find('paper')).toEqual(['Paper Aces']);
		expect(await find('gli')).toEqual(['Glider']);
		expect((await find('game')).sort()).toEqual(['Glider', 'Paper Aces']);
		expect(await find('"); DROP')).toEqual([]);
		expect(await find('***')).toEqual([]);
	});

	it('pages through search results without skipping any, past rows that are left out', async () => {
		const many = Array.from({ length: 20 }, (_, i) =>
			tile(i % 2 ? 'alice' : 'unknown', `3a${String(i).padStart(2, '0')}`, `Puzzle ${i}`, {
				start: `bafkrei${i}`
			})
		);
		const index = await setup(many);
		const special = authorsOf({ unknown: 'unknown' });
		const seen: string[] = [];
		let cursor: string | undefined;
		for (let page = 0; page < 12; page++) {
			const next = await listTiles(
				index,
				{ sort: 'popular', limit: 3, search: 'puzzle', cursor },
				{ authors: special }
			);
			seen.push(...names(next.tiles));
			cursor = next.cursor;
			if (!cursor) break;
		}
		expect(new Set(seen).size).toBe(10);
		expect(seen).toHaveLength(10);
	});

	it('reads one page of matches only, however many are left out', async () => {
		const many = Array.from({ length: 40 }, (_, i) =>
			tile(i % 4 ? 'unknown' : 'alice', `3a${String(i).padStart(2, '0')}`, `Puzzle ${i}`, {
				start: `bafkrei${i}`
			})
		);
		const index = await setup(many);
		let queries = 0;
		const counted = {
			...index,
			contrail: {
				query: (...args: Parameters<typeof index.contrail.query>) => {
					queries++;
					return index.contrail.query(...args);
				}
			}
		};
		const special = authorsOf({ unknown: 'unknown' });
		const found = await listTiles(
			counted,
			{ sort: 'popular', limit: 20, search: 'puzzle' },
			{ authors: special }
		);
		expect(queries).toBe(1);
		expect(found.tiles.length).toBeLessThan(20);
		expect(found.cursor).toBeDefined();
	});

	it('a search of one-letter words alone still filters by category', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'Game', { start: 'bafkreia' }),
			tile('alice', '3aab', 'Tool', { start: 'bafkreib', extra: { categories: ['tools'] } })
		]);
		const find = async (search: string, category?: string) =>
			names(
				(await listTiles(index, { sort: 'new', limit: 10, search, category }, { authors })).tiles
			);
		expect(await find('a', 'tools')).toEqual(['Tool']);
		expect(await find('a')).toEqual([]);
		// A page cut short is continued as a list by category, not as a search.
		const more = await setup(
			Array.from({ length: 6 }, (_, i) =>
				tile('alice', `3c0${i}`, `Tool ${i}`, {
					start: `bafkreic${i}`,
					day: i + 1,
					extra: { categories: ['tools'] }
				})
			)
		);
		const first = await listTiles(
			more,
			{ sort: 'new', limit: 2, search: 'a', category: 'tools' },
			{ authors }
		);
		expect(names(first.tiles)).toEqual(['Tool 5', 'Tool 4']);
		expect(first.cursor).toBeDefined();
	});

	it('quotes every word, so that nothing a reader types is query syntax', () => {
		expect(searchQuery('paper AND "aces" NOT xy*')).toBe('"paper"* "AND"* "aces"* "NOT"* "xy"*');
		expect(searchQuery(' - ')).toBeUndefined();
	});

	it('leaves out words of one letter, which as a prefix would match nearly every word', () => {
		expect(searchQuery('a game')).toBe('"game"*');
		expect(searchQuery('ü 2 x')).toBeUndefined();
		expect(searchQuery('猫の')).toBe('"猫の"*');
	});

	it('filters by category and lists the ones two authors or more use, spellings as one', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'One', { start: 'bafkreia' }),
			tile('alice', '3aab', 'Two', { start: 'bafkreib' }),
			tile('bob', '3baa', 'Three', { start: 'bafkreic', extra: { categories: ['Games'] } }),
			tile('bob', '3bab', 'Tool', { start: 'bafkreid', extra: { categories: ['Utilities'] } })
		]);
		expect(await listCategories(index)).toEqual([
			{ name: 'games', authors: 2 },
			{ name: 'utilities', authors: 1 }
		]);
		const find = async (category: string) =>
			names((await listTiles(index, { sort: 'new', limit: 10, category }, { authors })).tiles);
		expect(await find('utilities')).toEqual(['Tool']);
		// "game" and "Games" are the same category.
		expect((await find('games')).sort()).toEqual(['One', 'Three', 'Two']);
	});
});

describe('Home’s lists and picks', () => {
	const noIcon = { extra: { icons: [] } };
	// An icon the manifest names that is no picture among the files.
	const brokenIcon = { extra: { icons: [{ src: '/missing.png' }] } };

	it('with `icons`, leave out mini-apps with no icon of their own; other lists keep them', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'Iconed', { start: 'bafkreia', day: 1 }),
			tile('alice', '3aab', 'Bare', { start: 'bafkreib', day: 2, ...noIcon }),
			tile('alice', '3aac', 'Broken', { start: 'bafkreic', day: 3, ...brokenIcon }),
			tile('alice', '3aad', 'Also iconed', { start: 'bafkreid', day: 4 })
		]);
		for (const sort of ['new', 'popular'] as const) {
			const { tiles } = await listTiles(index, { sort, limit: 10, icons: true }, { authors });
			expect(names(tiles)).toEqual(['Also iconed', 'Iconed']);
		}
		const all = await listTiles(index, { sort: 'new', limit: 10 }, { authors });
		expect(names(all.tiles)).toEqual(['Also iconed', 'Broken', 'Bare', 'Iconed']);
		// A page of them is filled past what is left out, and goes on after it.
		const first = await listTiles(index, { sort: 'new', limit: 1, icons: true }, { authors });
		expect(names(first.tiles)).toEqual(['Also iconed']);
		const second = await listTiles(
			index,
			{ sort: 'new', limit: 1, icons: true, cursor: first.cursor },
			{ authors }
		);
		expect(names(second.tiles)).toEqual(['Iconed']);
	});

	it('a card carries the mini-app’s own colour when it is a plain hex one, and its size', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'Themed', {
				start: 'bafkreia',
				day: 1,
				extra: { theme_color: ' #1F2023 ', background_color: '#ffffff' }
			}),
			tile('alice', '3aab', 'Background', {
				start: 'bafkreib',
				day: 2,
				extra: { theme_color: 'url(https://example.com/x)', background_color: '#abc' }
			}),
			tile('alice', '3aac', 'Neither', {
				start: 'bafkreic',
				day: 3,
				extra: { theme_color: 'red;background:url(//x)' }
			})
		]);
		const { tiles } = await listTiles(index, { sort: 'new', limit: 10 }, { authors });
		expect(tiles.map((t) => ('colour' in t ? t.colour : undefined))).toEqual([
			undefined,
			'#abc',
			'#1f2023'
		]);
		expect(tiles.map((t) => ('bytes' in t ? t.bytes : undefined))).toEqual([300, 300, 300]);
	});

	it('picks are listed in the order picked, without what no list shows', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'First', { start: 'bafkreia', day: 1 }),
			tile('alice', '3aab', 'Older copy', { start: 'bafkreib', day: 2 }),
			tile('alice', '3aac', 'Older copy', { start: 'bafkreib', day: 3 }),
			tile('alice', '3aad', 'Bare', { start: 'bafkreid', day: 4, ...noIcon }),
			tile('spammer', '3saa', 'Spam', { start: 'bafkreie' }),
			tile('warned', '3waa', 'Warned', { start: 'bafkreif' }),
			tile('lost', '3laa', 'Unchecked', { start: 'bafkreig' }),
			tile('carol', '3caa', 'Taken down', { start: 'bafkreih' }),
			takedown(tileAt('carol', '3caa'))
		]);
		const authors = authorsOf({
			spammer: { labels: ['spam'] },
			warned: { labels: ['!warn'] },
			lost: 'unknown'
		});
		const picked = await listPicked(
			index,
			[
				tileAt('warned', '3waa'),
				tileAt('alice', '3aab'),
				tileAt('nobody', '3zzz'),
				tileAt('alice', '3aad'),
				tileAt('spammer', '3saa'),
				tileAt('lost', '3laa'),
				tileAt('carol', '3caa'),
				tileAt('alice', '3aaa')
			],
			{},
			{ authors }
		);
		// A pick is that record, though its author published the mini-app again since.
		expect(names(picked.tiles)).toEqual([
			expect.stringMatching(/^\(covered: /),
			'Older copy',
			'First'
		]);
		expect(picked.incomplete).toBe(true);
		expect(await listPicked(index, [], {}, { authors })).toEqual({ tiles: [] });
	});
});
