import { describe, expect, it } from 'vitest';
import { authorsOf, did, install, setup, tile, tileAt } from '../../../test/index.js';
import { listTiles, getTile } from '../tiles.js';
import { capIndex, overCapSql } from './cap.js';

const authors = authorsOf();
const count = async (index: Awaited<ReturnType<typeof setup>>, sql: string, ...params: string[]) =>
	(await index.db
		.prepare(sql)
		.bind(...params)
		.first<{ n: number }>())!.n;
const warnings = () => {
	const said: string[] = [];
	return { said, log: { warn: (message: string) => void said.push(message) } };
};

describe('what one account can add to the index', () => {
	it('keeps the newest three copies of a mini-app published again and again, and any installed one', async () => {
		const copies = Array.from({ length: 8 }, (_, i) =>
			tile('alice', `3a0${i}`, 'Game', { day: i + 1 })
		);
		const index = await setup([
			...copies,
			tile('alice', '3b00', 'Other', { start: 'bafkreib' }),
			install('bob', '3baa', tileAt('alice', '3a01'))
		]);
		const { said, log } = warnings();
		const { removed } = await capIndex(index.db, index.contrail.config, { log });
		expect(removed.sort()).toEqual(['3a00', '3a02', '3a03', '3a04'].map((k) => tileAt('alice', k)));
		const left = await index.db
			.prepare(`SELECT rkey FROM records_tile WHERE did = ? ORDER BY rkey`)
			.bind(did('alice'))
			.all<{ rkey: string }>();
		expect(left.results.map((r) => r.rkey)).toEqual(['3a01', '3a05', '3a06', '3a07', '3b00']);
		// The installed copy still has its page and its count.
		expect((await getTile(index, did('alice'), '3a01', { authors }))?.tile.installs).toBe(1);
		expect(said).toHaveLength(1);
		expect(said[0]).toContain(did('alice'));
		// A second run has nothing left to do, and says nothing.
		const again = warnings();
		expect((await capIndex(index.db, index.contrail.config, { log: again.log })).removed).toEqual(
			[]
		);
		expect(again.said).toEqual([]);
	});

	it('keeps the newest records of an account over the cap, and lists and search follow', async () => {
		const many = Array.from({ length: 12 }, (_, i) =>
			tile('carol', `3c${String(i).padStart(2, '0')}`, `Puzzle ${i}`, {
				start: `bafkrei${i}`,
				day: i + 1
			})
		);
		const index = await setup(many);
		const cap = { copies: 3, perAccount: 5, batch: 500 };
		const { removed } = await capIndex(index.db, index.contrail.config, {
			cap,
			log: warnings().log
		});
		expect(removed).toHaveLength(7);
		const list = await listTiles(index, { sort: 'new', limit: 50 }, { authors });
		expect(list.tiles).toHaveLength(5);
		const found = await listTiles(
			index,
			{ sort: 'popular', limit: 50, search: 'puzzle' },
			{ authors }
		);
		expect(found.tiles).toHaveLength(5);
	});

	it('counts an account’s records after its copies go: a flood of copies pushes out no other mini-app', async () => {
		const index = await setup([
			tile('alice', '3a00', 'Old one', { start: 'bafkreio', day: 1 }),
			...Array.from({ length: 8 }, (_, i) => tile('alice', `3a1${i}`, 'Game', { day: i + 2 }))
		]);
		const cap = { copies: 3, perAccount: 5, batch: 500 };
		const { removed } = await capIndex(index.db, index.contrail.config, {
			cap,
			log: warnings().log
		});
		expect(removed).toHaveLength(5);
		expect(removed).not.toContain(tileAt('alice', '3a00'));
		expect(await getTile(index, did('alice'), '3a00', { authors })).not.toBeNull();
	});

	it('keeps only what another account installed: an author installing its own copies keeps none', async () => {
		const index = await setup([
			...Array.from({ length: 6 }, (_, i) => tile('alice', `3a0${i}`, 'Game', { day: i + 1 })),
			...Array.from({ length: 6 }, (_, i) =>
				install('alice', `3ai${i}`, tileAt('alice', `3a0${i}`))
			),
			install('bob', '3baa', tileAt('alice', '3a00'))
		]);
		const { removed } = await capIndex(index.db, index.contrail.config, { log: warnings().log });
		expect(removed.sort()).toEqual(['3a01', '3a02'].map((k) => tileAt('alice', k)));
	});

	it('removes what the operator’s lists name, installs of an excluded account included, a batch at a time', async () => {
		const index = await setup([
			tile('alice', '3aaa', 'Game'),
			tile('junk', '3jaa', 'Junk', { start: 'bafkreij' }),
			tile('junk', '3jab', 'Junk 2', { start: 'bafkreik' }),
			tile('bob', '3baa', 'Hidden one', { start: 'bafkreil' }),
			install('junk', '3jia', tileAt('alice', '3aaa'))
		]);
		expect((await getTile(index, did('alice'), '3aaa', { authors }))?.tile.installs).toBe(1);
		const lists = { excluded: [did('junk')], hidden: [tileAt('bob', '3baa')], log: warnings().log };
		// As the Worker runs it: the account is in the config's own `excludeRepos` too, and
		// Contrail drops every event of such an account unless told otherwise.
		const config = { ...index.contrail.config, excludeRepos: { dids: [did('junk')] } };
		const first = await capIndex(index.db, config, {
			...lists,
			cap: { copies: 3, perAccount: 200, batch: 2 }
		});
		expect(first.removed).toHaveLength(2);
		expect(
			await count(index, 'SELECT COUNT(*) AS n FROM records_tile WHERE did = ?', did('junk'))
		).toBe(0);
		await capIndex(index.db, config, lists);
		expect(
			await count(index, 'SELECT COUNT(*) AS n FROM records_tile WHERE did = ?', did('junk'))
		).toBe(0);
		expect(
			await count(index, 'SELECT COUNT(*) AS n FROM records_install WHERE did = ?', did('junk'))
		).toBe(0);
		expect(await getTile(index, did('bob'), '3baa', { authors })).toBeNull();
		expect((await getTile(index, did('alice'), '3aaa', { authors }))?.tile.installs).toBe(0);
	});

	it('reads installs by their index, not by a pass over them for each mini-app', async () => {
		const index = await setup([tile('alice', '3aaa', 'Game')]);
		const plan = await index.db
			.prepare(`EXPLAIN QUERY PLAN ${overCapSql()}`)
			.bind(3, 3, 200, 500)
			.all<{ detail: string }>();
		const details = plan.results.map((row) => row.detail).join('\n');
		expect(details).toMatch(/SEARCH i USING (COVERING )?INDEX idx_install_subject_uri/);
		expect(details).not.toMatch(/SCAN i\b/);
	});
});
