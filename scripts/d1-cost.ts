// What a page costs in D1 rows, against a copy of the local database (run `pnpm backfill`
// first; the copy is thrown away after):
//   pnpm dlx tsx scripts/d1-cost.ts                 # as the app runs it
//   pnpm dlx tsx scripts/d1-cost.ts --inflate 1624  # one account with that many records more
//   pnpm dlx tsx scripts/d1-cost.ts --no-index      # without the app's own indexes
import { Contrail } from '@atmo-dev/contrail';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import config, { createAppIndexes } from '../src/lib/contrail.config.js';
import type { Author } from '../src/lib/moderation.js';
import {
	getTile,
	library,
	listCategories,
	listTiles,
	type Index
} from '../src/lib/server/tiles.js';

const args = process.argv.slice(2);
const inflate = args.includes('--inflate') ? Number(args[args.indexOf('--inflate') + 1]) : 0;
const withIndex = !args.includes('--no-index');

const copy = mkdtempSync(join(tmpdir(), 'atmo-apps-cost-'));
cpSync('.wrangler/state/v3', join(copy, 'v3'), { recursive: true });
const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>({
	persist: { path: join(copy, 'v3') }
});
const cost = { queries: 0, read: 0, written: 0 };
const add = (meta?: { rows_read?: number; rows_written?: number }) => {
	cost.queries++;
	cost.read += meta?.rows_read ?? 0;
	cost.written += meta?.rows_written ?? 0;
};
// Every statement is run through `.all()`, which reports what it read.
const wrap = (statement: D1PreparedStatement): unknown => ({
	bind: (...values: unknown[]) => wrap(statement.bind(...values)),
	async all() {
		const result = await statement.all();
		add(result.meta);
		return result;
	},
	async run() {
		const result = await statement.run();
		add(result.meta);
		return result;
	},
	async first() {
		const result = await statement.all();
		add(result.meta);
		return result.results[0] ?? null;
	},
	raw: statement
});
const db = {
	prepare: (sql: string) => wrap(env.DB.prepare(sql)),
	async batch(statements: { raw: D1PreparedStatement }[]) {
		const results = await env.DB.batch(statements.map((s) => s.raw));
		for (const result of results) add(result.meta);
		return results;
	}
};

const contrail = new Contrail(config);
await contrail.init(env.DB);
if (withIndex) await createAppIndexes(env.DB);
else await env.DB.prepare('DROP INDEX IF EXISTS idx_tile_dedupe').run();

const FLORIAN = 'did:plc:257wekqxg4hyapkq6k47igmp';
if (inflate) {
	// One account republishes the same mini-app over and over: an `ing.dasl.masl` record needs
	// only a name and a start page, so this costs a spammer nothing.
	const row = await env.DB.prepare('SELECT * FROM records_tile WHERE did = ? ORDER BY rkey LIMIT 1')
		.bind(FLORIAN)
		.first<Record<string, unknown>>();
	const statements = Array.from({ length: inflate }, (_, i) => {
		const rkey = `3zzz${String(i).padStart(9, '0')}`;
		return env.DB.prepare(
			`INSERT INTO records_tile (uri, did, rkey, cid, record, time_us, indexed_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)`
		).bind(
			`at://${FLORIAN}/ing.dasl.masl/${rkey}`,
			FLORIAN,
			rkey,
			row!.cid,
			row!.record,
			Number(row!.time_us) - i,
			row!.indexed_at
		);
	});
	for (let i = 0; i < statements.length; i += 100) await env.DB.batch(statements.slice(i, i + 100));
}

const index = {
	db,
	contrail: { query: (c, o, d) => contrail.query(c, o as never, d as never) }
} as unknown as Index;
// Authors come from Bluesky's API, not from D1.
const known = async (dids: readonly string[]) =>
	new Map(
		dids.map((did): [string, Author] => [
			did,
			{ did, state: 'known', handle: 'x.test', labels: [] }
		])
	);
// Bluesky's API is down: nobody can be checked.
const unknown = async (dids: readonly string[]) =>
	new Map(dids.map((did): [string, Author] => [did, { did, state: 'unknown' }]));
const authors = known;

const results: [string, number][] = [];
async function measure(name: string, run: () => Promise<unknown>) {
	Object.assign(cost, { queries: 0, read: 0, written: 0 });
	await run();
	results.push([name, cost.read]);
	console.log(
		`${name.padEnd(44)} ${String(cost.queries).padStart(2)} queries  ${String(cost.read).padStart(7)} rows read  ${cost.written} written`
	);
}

console.log(
	`${(await env.DB.prepare('SELECT COUNT(*) AS n FROM records_tile').first<{ n: number }>())!.n} mini-app records` +
		`${inflate ? `, ${inflate} of them added to one account` : ''}; dedupe index ${withIndex ? 'on' : 'off'}\n`
);
const used = await listCategories(index, 100);
const rarest = used.at(-1)?.name ?? 'games';

await measure('Home: Popular (12)', () =>
	listTiles(index, { sort: 'popular', limit: 12 }, { authors })
);
await measure('Home: New (12)', () => listTiles(index, { sort: 'new', limit: 12 }, { authors }));
await measure('API: listPopular (50)', () =>
	listTiles(index, { sort: 'popular', limit: 50 }, { authors })
);
await measure('API: listNew (50)', () => listTiles(index, { sort: 'new', limit: 50 }, { authors }));
await measure('Search "game" (24)', () =>
	listTiles(index, { sort: 'popular', limit: 24, search: 'game' }, { authors })
);
await measure('Search "a" (50)', () =>
	listTiles(index, { sort: 'popular', limit: 50, search: 'a' }, { authors })
);
await measure('Search "an" (50)', () =>
	listTiles(index, { sort: 'popular', limit: 50, search: 'an' }, { authors })
);
await measure('Search, six two-letter words (50)', () =>
	listTiles(index, { sort: 'popular', limit: 50, search: 'an de th co pa ma' }, { authors })
);
await measure('Search "zzzzqq" (50, no match)', () =>
	listTiles(index, { sort: 'popular', limit: 50, search: 'zzzzqq' }, { authors })
);
await measure('Category games (24)', () =>
	listTiles(index, { sort: 'popular', limit: 24, category: 'games' }, { authors })
);
await measure(`Category, the rarest allowed: ${rarest} (50)`, () =>
	listTiles(index, { sort: 'popular', limit: 50, category: rarest }, { authors })
);
await measure('Categories (cached 10 min)', () => listCategories(index, 100));
await measure('An author: Florian (24)', () =>
	listTiles(index, { sort: 'new', limit: 24, did: FLORIAN }, { authors })
);
await measure('An author: Florian (50)', () =>
	listTiles(index, { sort: 'new', limit: 50, did: FLORIAN }, { authors })
);
await measure('One mini-app', () => getTile(index, FLORIAN, '3n3nbvmmxj22k', { authors }));
await measure('Library (the account with most installs)', async () => {
	const top = await env.DB.prepare(
		'SELECT did FROM records_install GROUP BY did ORDER BY COUNT(*) DESC LIMIT 1'
	).first<{ did: string }>();
	await library(index, top!.did, { authors });
});
await measure('API: listPopular (50), Bluesky down', () =>
	listTiles(index, { sort: 'popular', limit: 50 }, { authors: unknown })
);
await measure('Category games (50), Bluesky down', () =>
	listTiles(index, { sort: 'popular', limit: 50, category: 'games' }, { authors: unknown })
);

const worst = results.reduce((a, b) => (b[1] > a[1] ? b : a));
console.log(`\nWorst: ${worst[0]}, ${worst[1]} rows`);
await dispose();
rmSync(copy, { recursive: true, force: true });
