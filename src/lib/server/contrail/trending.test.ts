import { describe, expect, it } from 'vitest';
import {
	authorsOf,
	did,
	install,
	setup,
	takedown,
	tile,
	tileAt,
	uninstall,
	CID_B,
	NOW
} from '../../../test/index.js';
import { TRENDING_TABLE } from '../../contrail.config.js';
import { listTiles } from '../tiles.js';
import {
	installerWeight,
	rank,
	rankingOverdue,
	rankTrending,
	copiesSql,
	recentInstallsSql,
	TRENDING
} from './trending.js';

const authors = authorsOf();
/** A time `hours` before the index's clock (3 December 2026, 00:00 UTC). */
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const ranked = async (index: Awaited<ReturnType<typeof setup>>) =>
	(
		await index.db
			.prepare(`SELECT uri, accounts FROM ${TRENDING_TABLE} ORDER BY rank`)
			.all<{ uri: string; accounts: number }>()
	).results.map((row) => [row.uri, row.accounts]);
const names = async (index: Awaited<ReturnType<typeof setup>>, extra = {}) =>
	(await listTiles(index, { sort: 'trending', limit: 20, ...extra }, { authors })).tiles.map((t) =>
		'covered' in t ? '(covered)' : t.name
	);

const OLD = tileAt('alice', '3aaa');
const FRESH = tileAt('alice', '3aab');
const apps = [tile('alice', '3aaa', 'Old hit'), tile('alice', '3aab', 'Fresh', { start: CID_B })];

describe('ranking Trending', () => {
	it('counts installs of the last seven days only, so a new mini-app rises above old totals', async () => {
		const index = await setup([
			...apps,
			// Five accounts installed the old one weeks ago, one of them again this week.
			...['b', 'c', 'd', 'e', 'f'].map((n) => install(`${n}old`, '3x00', OLD, 10)),
			install('gnew', '3x01', OLD, ago(30)),
			install('hnew', '3x01', OLD, ago(24 * 8)),
			install('inew', '3x02', FRESH, ago(2)),
			install('jnew', '3x02', FRESH, ago(5)),
			install('knew', '3x02', FRESH, ago(48))
		]);
		await rankTrending(index.db, { now: NOW });
		// The old one has one account this week: no trend.
		expect(await ranked(index)).toEqual([[FRESH, 3]]);
		expect(await names(index)).toEqual(['Fresh']);
		const top = await listTiles(index, { sort: 'popular', limit: 5 }, { authors });
		expect(top.tiles.map((t) => ('name' in t ? t.name : ''))).toEqual(['Old hit', 'Fresh']);
	});

	it('counts each account once, by its first install: another device is not another install', async () => {
		const index = await setup([
			...apps,
			install('bob', '3b01', OLD, ago(3)),
			install('bob', '3b02', OLD, ago(2)),
			install('bob', '3b03', OLD, ago(1)),
			install('carol', '3c01', OLD, ago(5)),
			// Dan installed it weeks ago: his new device's record is no new install.
			install('dan', '3d01', FRESH, 5),
			install('dan', '3d02', FRESH, ago(1)),
			install('erin', '3e01', FRESH, ago(1))
		]);
		await rankTrending(index.db, { now: NOW });
		expect(await ranked(index)).toEqual([[OLD, 2]]);
	});

	it('leaves out the author’s own installs', async () => {
		const index = await setup([
			...apps,
			install('alice', '3a01', FRESH, ago(1)),
			install('bob', '3b01', FRESH, ago(1)),
			install('carol', '3c01', OLD, ago(2)),
			install('dan', '3d01', OLD, ago(2))
		]);
		await rankTrending(index.db, { now: NOW });
		expect(await ranked(index)).toEqual([[OLD, 2]]);
	});

	it('follows deleted installs', async () => {
		const index = await setup([
			...apps,
			install('bob', '3b01', FRESH, ago(1)),
			install('carol', '3c01', FRESH, ago(1))
		]);
		expect(await rankingOverdue(index.db, NOW)).toBe(true);
		await rankTrending(index.db, { now: NOW });
		expect(await rankingOverdue(index.db, NOW + 9 * 60_000)).toBe(false);
		expect(await rankingOverdue(index.db, NOW + 10 * 60_000)).toBe(true);
		expect(await ranked(index)).toEqual([[FRESH, 2]]);
		await index.add([uninstall('carol', '3c01')]);
		expect(await rankTrending(index.db, { now: NOW })).toEqual({ ranked: 0, changed: true });
		expect(await ranked(index)).toEqual([]);
		// Nothing changed: nothing is written but when it ran. An empty ranking is not redone
		// until it is due.
		expect(await rankTrending(index.db, { now: NOW + 60_000 })).toEqual({
			ranked: 0,
			changed: false
		});
		expect(await rankingOverdue(index.db, NOW + 5 * 60_000)).toBe(false);
	});

	it('weighs recent installs more, and an account that installs everything less', () => {
		const now = NOW * 1000;
		const h = 3_600_000_000;
		const rows = [
			{ uri: 'a', did: '1', first: now - 1 * h },
			{ uri: 'a', did: '2', first: now - 1 * h },
			{ uri: 'b', did: '3', first: now - 100 * h },
			{ uri: 'b', did: '4', first: now - 100 * h },
			{ uri: 'b', did: '5', first: now - 100 * h }
		];
		// Two accounts in the last hour beat three four days ago.
		expect(rank(rows, now).map((r) => r.uri)).toEqual(['a', 'b']);
		// An account that installed 40 mini-apps this week counts a quarter for each.
		const greedy = Array.from({ length: 40 }, (_, i) => ({ uri: `x${i}`, did: 'g', first: now }));
		const scores = rank([...greedy, ...rows, { uri: 'x0', did: '6', first: now }], now, {
			...TRENDING,
			minAccounts: 1
		});
		expect(scores.find((r) => r.uri === 'x1')?.score).toBeCloseTo(0.25);
		expect(scores.find((r) => r.uri === 'x0')?.score).toBeCloseTo(1.25);
		// A ring of four fresh accounts weighs as one account that was here before.
		const ring = rank(
			[
				...['r1', 'r2', 'r3', 'r4'].map((d) => ({ uri: 'ring', did: d, first: now, weight: 0.25 })),
				{ uri: 'real', did: 'p1', first: now },
				{ uri: 'real', did: 'p2', first: now }
			],
			now
		);
		expect(ring.map((r) => [r.uri, r.score])).toEqual([
			['real', 2],
			['ring', 1]
		]);
	});

	it('leaves out the installs of accounts taken down or labelled spam; others not on Bluesky weigh less', async () => {
		const index = await setup([
			...apps,
			install('bob', '3b01', FRESH, ago(1)),
			install('carol', '3c01', FRESH, ago(1)),
			install('dan', '3d01', FRESH, ago(1)),
			install('erin', '3e01', OLD, ago(1)),
			install('fred', '3f01', OLD, ago(1)),
			takedown(did('dan'), '3m01')
		]);
		const installers = authorsOf({ carol: { labels: ['spam'] }, fred: 'gone', erin: 'unknown' });
		await rankTrending(index.db, { now: NOW, installers });
		// Dan is taken down, Carol labelled spam: Bob alone is no trend. Erin could not be looked
		// up and Fred is not on Bluesky: two accounts, a quarter each.
		expect(await ranked(index)).toEqual([[OLD, 2]]);
		await rankTrending(index.db, { now: NOW });
		// Without a lookup only the takedown counts, and a tie goes by address.
		expect(await ranked(index)).toEqual([
			[OLD, 2],
			[FRESH, 2]
		]);
		const at = NOW * 1000;
		expect(installerWeight({ did: 'x', state: 'unknown' }, at)).toBe(0.25);
		expect(installerWeight({ did: 'x', state: 'gone' }, at)).toBe(0.25);
		expect(installerWeight({ did: 'x', state: 'known', labels: ['!hide'] }, at)).toBe(0);
		expect(installerWeight({ did: 'x', state: 'known', labels: ['sexual'] }, at)).toBe(1);
		// An account made the week it installed weighs a quarter.
		const made = (iso: string) => ({
			did: 'x',
			state: 'known' as const,
			labels: [],
			createdAt: iso
		});
		expect(installerWeight(made('2026-12-01T00:00:00Z'), at)).toBe(0.25);
		expect(installerWeight(made('2026-10-01T00:00:00Z'), at)).toBe(1);
	});
});

describe('what the ranking reads', () => {
	it('ranks only mini-apps the index has, and a republished one under its newest copy', async () => {
		const nobody = 'at://did:plc:nobodyaaaaaaaaaaaaaaaaaa/ing.dasl.masl/3zzz';
		const index = await setup([
			tile('alice', '3a01', 'Game', { day: 1 }),
			tile('alice', '3a02', 'Game', { day: 2 }),
			install('bob', '3b01', tileAt('alice', '3a01'), ago(2)),
			install('carol', '3c01', tileAt('alice', '3a01'), ago(3)),
			install('carol', '3c02', tileAt('alice', '3a02'), ago(1)),
			install('dan', '3d01', tileAt('alice', '3a02'), ago(1)),
			install('erin', '3e01', nobody, ago(1)),
			install('fred', '3f01', nobody, ago(1))
		]);
		await rankTrending(index.db, { now: NOW });
		// Three accounts, Carol once though she installed both copies; no row for the address
		// nobody published.
		expect(await ranked(index)).toEqual([[tileAt('alice', '3a02'), 3]]);
	});

	it('finds an account’s earlier install by its own index, not by reading the mini-app’s installs', async () => {
		const index = await setup();
		const plan = await index.db
			.prepare(`EXPLAIN QUERY PLAN ${recentInstallsSql()}`)
			.bind(0, 0)
			.all<{ detail: string }>();
		const details = plan.results.map((row) => row.detail).join('\n');
		expect(details).toContain('SEARCH records_install USING INDEX idx_install_time');
		expect(details).toMatch(/SEARCH o USING (COVERING )?INDEX idx_install_did_subject/);
		expect(details).not.toMatch(/SCAN (records_install|o)\b/);
		const copies = await index.db
			.prepare(`EXPLAIN QUERY PLAN ${copiesSql()}`)
			.bind('[]')
			.all<{ detail: string }>();
		const copyPlan = copies.results.map((row) => row.detail).join('\n');
		expect(copyPlan).toMatch(/SEARCH t USING INDEX sqlite_autoindex_records_tile_1 \(uri=\?\)/);
		expect(copyPlan).not.toMatch(/SCAN t\b/);
	});

	it('looks up first those who installed what ranks highest', async () => {
		const index = await setup([
			...apps,
			...['p', 'q', 'r'].map((n) => install(`${n}user`, '3x01', FRESH, ago(1))),
			install('slow', '3x02', OLD, ago(100)),
			install('slower', '3x02', OLD, ago(100))
		]);
		const asked: string[][] = [];
		await rankTrending(index.db, {
			now: NOW,
			installers: async (dids) => {
				asked.push([...dids]);
				return authors(dids);
			}
		});
		expect(asked[0].slice(0, 3).sort()).toEqual(['p', 'q', 'r'].map((n) => did(`${n}user`)).sort());
	});
});

describe('the Trending list', () => {
	const events = [
		tile('alice', '3aaa', 'Clean'),
		tile('alice', '3aab', 'Older copy', { start: CID_B, day: 1 }),
		tile('alice', '3aac', 'Older copy', { start: CID_B, day: 2 }),
		tile('labelled', '3baa', 'Warned'),
		tile('spammer', '3caa', 'Spam'),
		tile('gone', '3daa', 'Gone'),
		tile('taken', '3eaa', 'Taken down'),
		tile('alice', '3aad', 'Hidden record', { start: 'bafkreih' })
	];
	const installed = (uri: string, n: number) =>
		Array.from({ length: 2 }, (_, i) => install(`u${n}${i}`, `3u${n}${i}`, uri, ago(n + 1)));
	const all = [
		...installed(tileAt('alice', '3aaa'), 1),
		...installed(tileAt('alice', '3aab'), 2),
		...installed(tileAt('labelled', '3baa'), 3),
		...installed(tileAt('spammer', '3caa'), 4),
		...installed(tileAt('gone', '3daa'), 5),
		...installed(tileAt('taken', '3eaa'), 6),
		...installed(tileAt('alice', '3aad'), 7)
	];
	const moderated = authorsOf({
		labelled: { labels: ['!warn'] },
		spammer: { labels: ['spam'] },
		gone: 'gone'
	});

	it('is moderated as every list is: covered, hidden, taken down, older copies', async () => {
		const index = await setup([
			...events,
			...all,
			takedown(did('taken'), '3m01'),
			takedown(tileAt('alice', '3aad'), '3m02')
		]);
		await rankTrending(index.db, { now: NOW });
		// The ranking leaves out what the index hides (the taken-down account, the hidden record),
		// and counts the older copy's installs for the newest copy, the one lists show. Labels
		// are the list's to apply.
		expect((await ranked(index)).map(([uri]) => uri)).toEqual([
			tileAt('alice', '3aaa'),
			tileAt('alice', '3aac'),
			tileAt('labelled', '3baa'),
			tileAt('spammer', '3caa'),
			tileAt('gone', '3daa')
		]);
		const { tiles } = await listTiles(
			index,
			{ sort: 'trending', limit: 20 },
			{ authors: moderated }
		);
		expect(tiles.map((t) => ('covered' in t ? '(covered)' : t.name))).toEqual([
			'Clean',
			'Older copy',
			'(covered)'
		]);
		const api = await listTiles(
			index,
			{ sort: 'trending', limit: 20, context: 'api' },
			{ authors: moderated }
		);
		expect(api.tiles).toHaveLength(3);
	});

	it('pages through with its cursor, takes a category, and is empty before the first ranking', async () => {
		const index = await setup([
			...events.slice(0, 3),
			tile('bob', '3baa', 'Tool', { start: 'bafkreit', extra: { categories: ['utilities'] } }),
			...installed(tileAt('alice', '3aaa'), 1),
			...installed(tileAt('alice', '3aac'), 2),
			...installed(tileAt('bob', '3baa'), 3)
		]);
		expect(await names(index)).toEqual([]);
		await rankTrending(index.db, { now: NOW });
		const first = await listTiles(index, { sort: 'trending', limit: 2 }, { authors });
		expect(first.tiles.map((t) => ('name' in t ? t.name : ''))).toEqual(['Clean', 'Older copy']);
		const next = await listTiles(
			index,
			{ sort: 'trending', limit: 2, cursor: first.cursor },
			{ authors }
		);
		expect(next.tiles.map((t) => ('name' in t ? t.name : ''))).toEqual(['Tool']);
		expect(next.cursor).toBeUndefined();
		expect(await names(index, { category: 'utilities' })).toEqual(['Tool']);
	});
});
