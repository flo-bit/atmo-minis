// What a page costs in D1 rows, against a copy of the local database (run `pnpm backfill`
// first; the copy is thrown away after):
//   pnpm dlx tsx scripts/d1-cost.ts                 # as the app runs it
//   pnpm dlx tsx scripts/d1-cost.ts --inflate 1624  # one new account publishes one mini-app 1,624 times
//     --distinct     # ... 1,624 different mini-apps instead
//     --label spam   # ... and its account carries this label
//   --cap            # the cron's cap runs first (`server/contrail/cap.ts`), after any flood
//   --installs 2000  # 2,000 fresh accounts each install the flood's mini-app (or every mini-app
//                    # with --distinct) within the last hour, before Trending is ranked
//   --old-installs 5000  # ... after 5,000 accounts installed Florian's mini-app weeks ago (and
//                    # 500 of them again this week): what a ranking reads of older installs
//   pnpm dlx tsx scripts/d1-cost.ts --no-index      # without the app's own indexes
import { Contrail, createIngestEvent, ingestRecords } from '@atmo-dev/contrail';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import config, { createAppIndexes } from '../src/lib/contrail.config.js';
import { capIndex } from '../src/lib/server/contrail/cap.js';
import { rankTrending } from '../src/lib/server/contrail/trending.js';
import type { Author } from '../src/lib/moderation.js';
import { pickOf } from '../src/lib/picks.js';
import {
	getTile,
	library,
	listCategories,
	listPicked,
	listTiles,
	type Index
} from '../src/lib/server/tiles.js';

const args = process.argv.slice(2);
const inflate = args.includes('--inflate') ? Number(args[args.indexOf('--inflate') + 1]) : 0;
const withIndex = !args.includes('--no-index');
const distinct = args.includes('--distinct');
const label = args.includes('--label') ? args[args.indexOf('--label') + 1] : undefined;
const capped = args.includes('--cap');
const installs = args.includes('--installs') ? Number(args[args.indexOf('--installs') + 1]) : 0;
const oldInstalls = args.includes('--old-installs')
	? Number(args[args.indexOf('--old-installs') + 1])
	: 0;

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
/** The account that floods the index. */
const SPAMMER = 'did:plc:spamspamspamspamspamspam';
if (inflate) {
	// New records, through Contrail, as they would arrive from the stream: an `ing.dasl.masl`
	// record needs only a name and a start page, so this costs a spammer nothing.
	const row = await env.DB.prepare(
		'SELECT record FROM records_tile WHERE did = ? ORDER BY rkey LIMIT 1'
	)
		.bind(FLORIAN)
		.first<{ record: string }>();
	const base = JSON.parse(row!.record) as {
		tile: Record<string, unknown> & {
			resources: Record<string, { src: { ref: { $link: string } } }>;
		};
	};
	const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
	const b32 = (n: number, width: number) =>
		Array.from({ length: width }, (_, i) => B32[Math.floor(n / 32 ** (width - 1 - i)) % 32]).join(
			''
		);
	const start = Date.now() * 1000;
	const events = Array.from({ length: inflate }, (_, i) => {
		const value = structuredClone(base);
		if (distinct) {
			value.tile.name = `Junk ${i}`;
			value.tile.resources['/'].src.ref.$link = `bafkreijunk${b32(i, 6)}${'a'.repeat(42)}`;
		}
		return createIngestEvent({
			did: SPAMMER,
			collection: 'ing.dasl.masl',
			rkey: `3zz${b32(i, 10)}`,
			operation: 'create',
			cid: `bafyreijunk${b32(i, 6)}${'a'.repeat(42)}`,
			value: { ...value, createdAt: new Date(start / 1000 + i).toISOString() },
			timeUs: start + i
		});
	});
	for (let i = 0; i < events.length; i += 200)
		await ingestRecords(env.DB, events.slice(i, i + 200), contrail.config);
}

if (installs) {
	// Fresh accounts that install what the flooding account published, as the stream brings it.
	const targets = (
		await env.DB.prepare(
			`SELECT uri FROM records_tile WHERE did = ? ORDER BY rkey DESC LIMIT ${distinct ? 200 : 1}`
		)
			.bind(inflate ? SPAMMER : FLORIAN)
			.all<{ uri: string }>()
	).results.map((row) => row.uri);
	const at = Date.now() * 1000;
	const events = Array.from({ length: installs }, (_, i) => {
		const subject = targets[i % targets.length];
		return createIngestEvent({
			did: `did:plc:ring${String(i).padStart(20, '0')}`,
			collection: 'ing.dasl.install',
			rkey: '3zzzzzzzzzz22',
			operation: 'create',
			cid: `bafyreiring${String(i).padStart(10, '0')}${'a'.repeat(38)}`,
			value: {
				$type: 'ing.dasl.install',
				subject: {
					uri: subject,
					cid: 'bafyreifhvvk4nma7f26h5dg4usmqwnprddehmbnwlvtkqmrnwomhljny2u'
				},
				createdAt: new Date(at / 1000 - i * 1000).toISOString()
			},
			timeUs: at - i * 1000
		});
	});
	for (let i = 0; i < events.length; i += 200)
		await ingestRecords(env.DB, events.slice(i, i + 200), contrail.config);
}

if (oldInstalls) {
	const subject = `at://${FLORIAN}/ing.dasl.masl/3n3nbvmmxj22k`;
	const at = Date.now() * 1000;
	const make = (i: number, rkey: string, timeUs: number) =>
		createIngestEvent({
			did: `did:plc:old${String(i).padStart(21, '0')}`,
			collection: 'ing.dasl.install',
			rkey,
			operation: 'create',
			cid: `bafyreiold${String(i).padStart(10, '0')}${rkey.slice(-1)}${'a'.repeat(38)}`,
			value: {
				$type: 'ing.dasl.install',
				subject: {
					uri: subject,
					cid: 'bafyreifhvvk4nma7f26h5dg4usmqwnprddehmbnwlvtkqmrnwomhljny2u'
				},
				createdAt: new Date(timeUs / 1000).toISOString()
			},
			timeUs
		});
	const events = [
		...Array.from({ length: oldInstalls }, (_, i) =>
			make(i, '3zzzzzzzzzz2a', at - 30 * 86_400_000_000 - i * 1000)
		),
		...Array.from({ length: Math.min(500, oldInstalls) }, (_, i) =>
			make(i, '3zzzzzzzzzz2b', at - i * 1000)
		)
	];
	for (let i = 0; i < events.length; i += 200)
		await ingestRecords(env.DB, events.slice(i, i + 200), contrail.config);
}

if (capped) {
	// What the first runs remove, with each record's name and how many copies of it stay.
	const names = new Map(
		(
			await env.DB.prepare(
				`SELECT uri, json_extract(record, '$.tile.name') AS name FROM records_tile`
			).all<{ uri: string; name: string }>()
		).results.map((row) => [row.uri, row.name])
	);
	const removed: string[] = [];
	for (;;) {
		const run = await capIndex(env.DB, contrail.config, { log: { warn: () => {} } });
		if (!run.removed.length) break;
		removed.push(...run.removed);
	}
	const left = new Set(
		(
			await env.DB.prepare(
				`SELECT json_extract(record, '$.tile.name') AS name, did FROM records_tile`
			).all<{
				name: string;
				did: string;
			}>()
		).results.map((row) => `${row.did} ${row.name}`)
	);
	const byAccount = new Map<string, number>();
	for (const uri of removed) {
		const did = uri.split('/')[2];
		byAccount.set(did, (byAccount.get(did) ?? 0) + 1);
	}
	console.log(`The cap removed ${removed.length} records:`);
	for (const [did, n] of [...byAccount].sort((a, b) => b[1] - a[1])) console.log(`  ${did}: ${n}`);
	const gone = removed.filter((uri) => !left.has(`${uri.split('/')[2]} ${names.get(uri)}`));
	console.log(`  mini-apps left with no copy at all: ${gone.length ? gone.join(', ') : 'none'}`);
	if (args.includes('--removed'))
		for (const uri of removed) console.log(`  - ${uri}  ${names.get(uri)}`);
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
			{ did, state: 'known', handle: 'x.test', labels: did === SPAMMER && label ? [label] : [] }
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
		`${inflate ? `; one account added ${inflate} ${distinct ? 'different mini-apps' : 'copies of one mini-app'}${label ? `, labelled ${label}` : ''}${capped ? ', then the cap ran' : ''}` : ''}; dedupe index ${withIndex ? 'on' : 'off'}\n`
);
// Trending as the cron ranks it: the first run writes the table, the next finds it unchanged.
await measure('Ranking Trending, first run', () => rankTrending(db as never));
await measure('Ranking Trending, unchanged', () => rankTrending(db as never));
const used = await listCategories(index, 100);
const rarest = used.at(-1)?.name ?? 'games';

await measure('Home: Trending (12)', () =>
	listTiles(index, { sort: 'trending', limit: 12, icons: true }, { authors })
);
await measure('API: listTrending (50)', () =>
	listTiles(index, { sort: 'trending', limit: 50 }, { authors })
);
await measure('Trending, rarest category (50)', () =>
	listTiles(index, { sort: 'trending', limit: 50, category: rarest }, { authors })
);
await measure('Home: Top (12)', () =>
	listTiles(index, { sort: 'popular', limit: 12, icons: true }, { authors })
);
await measure('Home: New (12)', () =>
	listTiles(index, { sort: 'new', limit: 12, icons: true }, { authors })
);
await measure('Home: a category (the games picked)', () =>
	listPicked(index, pickOf('games')!.uris, {}, { authors })
);
await measure('API: listPopular (Top, 50)', () =>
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
if (inflate)
	await measure('That account (24)', () =>
		listTiles(index, { sort: 'new', limit: 24, did: SPAMMER }, { authors })
	);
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

if (capped)
	await measure('A capping run with nothing to remove', () =>
		capIndex(db as unknown as Parameters<typeof capIndex>[0], contrail.config, {
			log: { warn: () => {} }
		})
	);

const worst = results.reduce((a, b) => (b[1] > a[1] ? b : a));
console.log(`\nWorst: ${worst[0]}, ${worst[1]} rows`);
await dispose();
rmSync(copy, { recursive: true, force: true });
