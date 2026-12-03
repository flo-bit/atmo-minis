import { describe, expect, it } from 'vitest';
import { authorsOf, did, install, setup, tile, tileAt, CID_B } from '../../test/index.js';
import { listed } from '../contrail.config.js';
import { getTile, library, listCategories, listTiles, searchQuery } from './tiles.js';

const names = (tiles: { name: string }[]) => tiles.map((t) => t.name);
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
		expect(tiles.map((t) => [t.name, t.installs])).toEqual([
			['Twice', 2],
			['Once', 1]
		]);
		const page = await getTile(index, did('alice'), '3aaa', { authors });
		expect(page?.tile.installs).toBe(2);
	});

	it('orders Popular by installs, then newest, and pages through it without gaps', async () => {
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
		tile('clean', '3aac', 'Self-hidden', { start: 'bafkreih', day: 9, labels: ['!hide'] })
	];
	const special = authorsOf({
		takendown: { labels: ['!takedown'] },
		hidden: { labels: ['!hide'] },
		adult: { labels: ['porn'] },
		gone: 'gone',
		unknown: 'unknown',
		private: { labels: ['!no-unauthenticated'] }
	});

	it.each(['popular', 'new'] as const)('%s lists only authors known to be clean', async (sort) => {
		const index = await setup(events);
		const { tiles } = await listTiles(index, { sort, limit: 20 }, { authors: special });
		expect(names(tiles)).toEqual(['Clean']);
		// A signed-in reader's own page also lists accounts that ask for signed-in readers only.
		const mine = await listTiles(index, { sort, limit: 20, signedIn: true }, { authors: special });
		expect(names(mine.tiles).sort()).toEqual(['Clean', 'Signed-in only']);
	});

	it('search and an author’s list follow the same rule', async () => {
		const index = await setup(events);
		const search = await listTiles(
			index,
			{ sort: 'popular', limit: 20, search: 'game' },
			{ authors: special }
		);
		expect(names(search.tiles)).toEqual(['Clean']);
		for (const name of ['takendown', 'hidden', 'adult', 'gone', 'unknown', 'private']) {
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
		expect(await of('adult')).toEqual({ action: 'warn', warning: 'Adult content' });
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
	it('lists each installed mini-app once, latest installed first, and skips deleted ones', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'First'),
			tile('alice', '3aab', 'Second', { start: CID_B }),
			install('bob', '3baa', tileAt('alice', '3aaa'), 2),
			install('bob', '3bab', tileAt('alice', '3aab'), 3),
			install('bob', '3bac', tileAt('alice', '3aaa'), 4),
			install('bob', '3bad', tileAt('alice', '3zzz'), 5),
			install('carol', '3caa', tileAt('alice', '3aab'), 2)
		]);
		expect(names(await library(index, did('bob'), { authors }))).toEqual(['First', 'Second']);
	});

	it('follows the labels: hidden and unchecked authors are left out, warned ones lose their picture', async () => {
		const index = await setup([
			tile('adult', '3aaa', 'Adult'),
			tile('hidden', '3aaa', 'Hidden'),
			tile('unknown', '3aaa', 'Unknown'),
			install('bob', '3baa', tileAt('adult', '3aaa')),
			install('bob', '3bab', tileAt('hidden', '3aaa')),
			install('bob', '3bac', tileAt('unknown', '3aaa'))
		]);
		const special = authorsOf({
			adult: { labels: ['porn'] },
			hidden: { labels: ['!takedown'] },
			unknown: 'unknown'
		});
		const mine = await library(index, did('bob'), { authors: special });
		expect(names(mine)).toEqual(['Adult']);
		expect(mine[0].icon).toBeUndefined();
		expect(mine[0].screenshot).toBeUndefined();
		expect(mine[0].warning).toBe('Adult content');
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
