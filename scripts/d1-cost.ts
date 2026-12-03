// What a page costs in D1 rows, against the local database (run `pnpm backfill` first):
//   pnpm dlx tsx scripts/d1-cost.ts
import { Contrail } from '@atmo-dev/contrail';
import { getPlatformProxy } from 'wrangler';
import config from '../src/lib/contrail.config.js';
import type { Author } from '../src/lib/moderation.js';
import {
	getTile,
	library,
	listCategories,
	listTiles,
	type Index
} from '../src/lib/server/tiles.js';

const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>();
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
const index = {
	db,
	contrail: { query: (c, o, d) => contrail.query(c, o as never, d as never) }
} as unknown as Index;
// Authors come from Bluesky's API, not from D1.
const authors = async (dids: readonly string[]) =>
	new Map(
		dids.map((did): [string, Author] => [
			did,
			{ did, state: 'known', handle: 'x.test', labels: [] }
		])
	);

async function measure(name: string, run: () => Promise<unknown>) {
	Object.assign(cost, { queries: 0, read: 0, written: 0 });
	await run();
	console.log(
		`${name.padEnd(34)} ${String(cost.queries).padStart(2)} queries  ${String(cost.read).padStart(6)} rows read  ${cost.written} written`
	);
}

const FLORIAN = 'did:plc:257wekqxg4hyapkq6k47igmp';
await measure('Home: Popular (12)', () =>
	listTiles(index, { sort: 'popular', limit: 12 }, { authors })
);
await measure('Home: New (12)', () => listTiles(index, { sort: 'new', limit: 12 }, { authors }));
await measure('API: listPopular (50)', () =>
	listTiles(index, { sort: 'popular', limit: 50 }, { authors })
);
await measure('Search "game" (24)', () =>
	listTiles(index, { sort: 'popular', limit: 24, search: 'game' }, { authors })
);
await measure('Category games (24)', () =>
	listTiles(index, { sort: 'popular', limit: 24, category: 'games' }, { authors })
);
await measure('Categories (cached 10 min)', () => listCategories(index));
await measure('An author (24)', () =>
	listTiles(index, { sort: 'new', limit: 24, did: FLORIAN }, { authors })
);
await measure('One mini-app', () => getTile(index, FLORIAN, '3n3nbvmmxj22k', { authors }));
await measure('Library (an account with 20)', async () => {
	const top = await env.DB.prepare(
		'SELECT did FROM records_install GROUP BY did ORDER BY COUNT(*) DESC LIMIT 1'
	).first<{ did: string }>();
	await library(index, top!.did, { authors });
});
await dispose();
