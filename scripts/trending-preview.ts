// Trending as the cron would rank it now, on a copy of the local index, with installing
// accounts looked up on Bluesky's public API (read only):
//   pnpm dlx tsx scripts/trending-preview.ts [--at 2026-12-03T22:00:00Z] [--days 7] [--half-life 1]
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contrail } from '@atmo-dev/contrail';
import { getPlatformProxy } from 'wrangler';
import config, { createAppIndexes, TRENDING_TABLE } from '../src/lib/contrail.config.js';
import { loadAuthors } from '../src/lib/server/authors.js';
import { rankTrending, TRENDING } from '../src/lib/server/contrail/trending.js';

const args = process.argv.slice(2);
const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const copy = mkdtempSync(join(tmpdir(), 'atmo-apps-trending-'));
cpSync('.wrangler/state/v3', join(copy, 'v3'), { recursive: true });
const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>({
	persist: { path: join(copy, 'v3') }
});
await new Contrail(config).init(env.DB);
await createAppIndexes(env.DB);
const options = {
	...TRENDING,
	...(arg('--days') ? { windowDays: Number(arg('--days')) } : {}),
	...(arg('--half-life') ? { halfLifeDays: Number(arg('--half-life')) } : {})
};
const now = arg('--at') ? Date.parse(arg('--at')!) : Date.now();
const result = await rankTrending(env.DB as never, {
	now,
	options,
	installers: (dids) => loadAuthors(dids, { maxRequests: 8 })
});
const { results } = await env.DB.prepare(
	`SELECT t.rank, t.accounts, json_extract(r.record, '$.tile.name') AS name, r.count_install AS total
	FROM ${TRENDING_TABLE} t JOIN records_tile r ON r.uri = t.uri ORDER BY t.rank LIMIT 24`
).all<{ rank: number; accounts: number; name: string; total: number }>();
console.log(`${result.ranked} ranked at ${new Date(now).toISOString()}`);
for (const row of results)
	console.log(
		`${String(row.rank).padStart(3)}  ${row.name}  (${row.accounts} this window, ${row.total} all time)`
	);
await dispose();
rmSync(copy, { recursive: true, force: true });
