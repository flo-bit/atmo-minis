import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_startWorker } from 'wrangler';

// The built Worker (`pnpm test:built` builds it first), run by Wrangler: its scheduled run,
// as Cloudflare's cron starts it, with no sign-in configuration at all.
const built = resolve('.svelte-kit/cloudflare');
const dir = mkdtempSync(join(tmpdir(), 'atmo-apps-built-'));
const d1 = join(dir, 'state', 'v3', 'd1', 'miniflare-D1DatabaseObject');
let worker: Awaited<ReturnType<typeof unstable_startWorker>>;

beforeAll(async () => {
	if (!existsSync(join(built, '_worker.js'))) throw new Error('Build first: pnpm build');
	const config = join(dir, 'wrangler.json');
	writeFileSync(
		config,
		JSON.stringify({
			name: 'atmo-apps-test',
			compatibility_date: '2026-11-14',
			compatibility_flags: ['nodejs_compat'],
			main: join(built, '_worker.js'),
			assets: { binding: 'ASSETS', directory: built },
			d1_databases: [{ binding: 'DB', database_name: 'index', database_id: 'test-index' }],
			// No COOKIE_SECRET, CLIENT_ASSERTION_KEY, session database or KV: ingestion needs none.
			vars: { ORIGIN: 'https://apps.atmo.tools', CRON_SECRET: 'test-cron-secret' }
		})
	);
	worker = await unstable_startWorker({
		config,
		dev: {
			server: { port: 0 },
			inspector: false,
			persist: join(dir, 'state'),
			watch: false,
			testScheduled: true,
			logLevel: 'none'
		}
	} as never);
	await worker.ready;
}, 60_000);

afterAll(async () => {
	await worker?.dispose();
	rmSync(dir, { recursive: true, force: true });
});

/** The index's tables and indexes, once the run has made them (the app's own last). */
async function indexSchema(): Promise<string[]> {
	for (let waited = 0; waited < 15_000; waited += 250) {
		const file = existsSync(d1)
			? readdirSync(d1).find((name) => name.endsWith('.sqlite') && name !== 'metadata.sqlite')
			: undefined;
		if (file) {
			const db = new DatabaseSync(join(d1, file), { readOnly: true });
			try {
				const names = db
					.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'index')")
					.all()
					.map((row) => String(row.name));
				if (names.includes('app_state')) return names;
			} finally {
				db.close();
			}
		}
		await new Promise((done) => setTimeout(done, 250));
	}
	return [];
}

describe('the built Worker', () => {
	it('reaches the index from its scheduled run, with no sign-in configured', async () => {
		const res = await worker.fetch('http://localhost/__scheduled?cron=*/1+*+*+*+*');
		expect(res.status).toBe(200);
		// The run posts to /api/cron, which opened the index (and, with nothing backfilled into
		// this empty one, refused to start ingesting). Through the sign-in hook it got no further
		// than a 500, and no database was ever opened.
		const schema = await indexSchema();
		expect(schema).toContain('records_tile');
		expect(schema).toContain('idx_tile_dedupe');
		expect(schema).toContain('app_trending');
		expect(schema).toContain('idx_install_did_subject');
	});
});
