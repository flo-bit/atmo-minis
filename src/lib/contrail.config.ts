import { recordsTableName, visibleRecordSql, type ContrailConfig } from '@atmo-dev/contrail';

// The index of every mini-app (DASL web tile) and of who installed which. Loaded by the
// Contrail CLI as well as the app, so it imports nothing from the app.

const TILE_URI =
	/^at:\/\/did:(?:plc:[a-z2-7]{24}|web:[a-z0-9.-]{1,253})\/ing\.dasl\.masl\/[A-Za-z0-9._:~-]{1,512}$/;

/**
 * The accounts whose `tools.atmo.moderation.action` records take a mini-app or an account down
 * here, within a minute and without a deploy (README, "Taking something down"). From
 * `MODERATOR_DIDS`, comma-separated; empty, nobody can.
 */
export function moderatorDids(
	value: string | undefined,
	log: Pick<Console, 'error'> = console
): string[] {
	const dids = [...new Set((value ?? '').split(/[\s,]+/).filter(Boolean))];
	// A typo must not take the whole Worker down: it is said, and left out.
	const valid = /^did:(?:plc:[a-z2-7]{24}|web:[a-z0-9.-]{1,253})$/;
	for (const bad of dids.filter((did) => !valid.test(did)))
		log.error(`[index] MODERATOR_DIDS: not a did:plc or did:web, left out: ${bad}`);
	return dids.filter((did) => valid.test(did));
}

/** The operator's own list, in code: accounts whose mini-apps are never stored or shown. */
export const EXCLUDED_DIDS: string[] = [];
/** Single mini-apps (at-URIs) that are never shown, whoever published them. */
export const HIDDEN_TILES: string[] = [];

type Json = Record<string, unknown>;
const object = (value: unknown): Json | undefined =>
	value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : undefined;

/** The CID of a mini-app's start page (`/` in its resources), if it has one. */
export function startPage(record: unknown): string | undefined {
	const src = object(object(object(object(record)?.tile)?.resources)?.['/'])?.src;
	const link = object(object(src)?.ref)?.$link;
	return typeof link === 'string' && link ? link : undefined;
}

/** Only mini-apps that can run: a name, and a start page. The rest cost no row. */
export function runnable(record: Json): boolean {
	const name = object(record.tile)?.name;
	return typeof name === 'string' && !!name.trim() && !!startPage(record);
}

/** Only installs that point at a mini-app by DID: a handle can change hands. */
export function pointsAtTile(record: Json): boolean {
	const uri = object(record.subject)?.uri;
	return typeof uri === 'string' && TILE_URI.test(uri);
}

/** The app's own table of the Trending list, made with its indexes. */
export const TRENDING_TABLE = 'app_trending';
/** The app's own small state: when Trending was last ranked. */
export const APP_STATE_TABLE = 'app_state';

const NAME = `'$.tile.name'`;
const START = `'$.tile.resources."/".src.ref."$link"'`;
const marks = (count: number) => Array.from({ length: count }, () => '?').join(', ');

/**
 * Indexes of the app's own, made after Contrail's schema (`createAppIndexes`). The first one is
 * what makes collapsing republished mini-apps cheap: without it, every row of a list compares
 * itself with every other row of its account, and an account with a thousand records costs a
 * list hundreds of thousands of rows read. The expressions must stay exactly those `listed()`
 * compares, or SQLite does not use the index.
 */
export const APP_INDEXES = [
	`CREATE INDEX IF NOT EXISTS idx_tile_dedupe ON ${recordsTableName('tile')}
		(did, json_extract(record, ${NAME}), json_extract(record, ${START}), rkey)`,
	// Trending's check for an account's earlier install of the same mini-app: without it, each
	// recent install reads every older install of its mini-app (millions of rows a run for a
	// popular one, and an account can backdate install records to cause it). The expression must
	// stay exactly the one `recentInstallsSql` compares.
	`CREATE INDEX IF NOT EXISTS idx_install_did_subject ON ${recordsTableName('install')}
		(did, json_extract(record, '$.subject.uri'), time_us)`,
	// Trending, as the cron last ranked it (`server/contrail/trending.ts`): the mini-apps that
	// accounts installed lately, in order. A few hundred rows at most, all rewritten by each
	// ranking. Made if missing and never altered: a change of columns needs a DROP first.
	`CREATE TABLE IF NOT EXISTS ${TRENDING_TABLE} (
		rank INTEGER PRIMARY KEY,
		uri TEXT NOT NULL,
		accounts INTEGER NOT NULL
	)`,
	// When Trending was last ranked (`key` 'trending', `value` ms), so that an empty ranking is
	// not redone every minute.
	`CREATE TABLE IF NOT EXISTS ${APP_STATE_TABLE} (
		key TEXT PRIMARY KEY,
		value INTEGER NOT NULL
	)`
];

type Runner = { prepare(sql: string): { run(): Promise<unknown> } };
export async function createAppIndexes(db: Runner) {
	for (const sql of APP_INDEXES) await db.prepare(sql).run();
}

/**
 * What every list leaves out, as conditions on `r`: the operator's lists, and all but the
 * newest of the records one account published for the same mini-app (same start page under
 * the same name). Newest is by record key, which the account's server set, as atmo.social's
 * profile grid has it; a date in the record is only a claim.
 */
export function listed(): { conditions: string[]; params: string[] } {
	const table = recordsTableName('tile');
	const conditions = [
		`NOT EXISTS (SELECT 1 FROM ${table} n
			WHERE n.did = r.did AND n.rkey > r.rkey
			AND json_extract(n.record, ${NAME}) = json_extract(r.record, ${NAME})
			AND json_extract(n.record, ${START}) = json_extract(r.record, ${START})
			AND ${visibleRecordSql('n')})`
	];
	if (EXCLUDED_DIDS.length) conditions.push(`r.did NOT IN (${marks(EXCLUDED_DIDS.length)})`);
	if (HIDDEN_TILES.length) conditions.push(`r.uri NOT IN (${marks(HIDDEN_TILES.length)})`);
	return { conditions, params: [...EXCLUDED_DIDS, ...HIDDEN_TILES] };
}

export const config: ContrailConfig = {
	namespace: 'tools.atmo.apps.index',
	jetstreams: ['https://jetstream.us-east.bsky.network'],
	orderedSource: { source: 'jetstream', epoch: 'atmo-apps-2026-12' },
	excludeRepos: { dids: EXCLUDED_DIDS },
	// Takedowns by the operator, enforced in SQL on every list, page and count. The Worker sets
	// the moderators from its own variable (`server/contrail/runtime.ts`); this is the CLI's.
	moderation: {
		moderators: moderatorDids(
			typeof process === 'undefined' ? undefined : process.env.MODERATOR_DIDS
		),
		reports: false
	},
	// Handles, avatars and labels come from Bluesky's API when a page is shown. Without this,
	// every profile change on the network would pass through each ingest cycle.
	profiles: [],
	collections: {
		tile: {
			collection: 'ing.dasl.masl',
			recordFilter: runnable,
			recordFilterTombstones: false,
			searchable: ['tile.name', 'tile.description'],
			// One for each account, however many install records it wrote (one a device).
			relations: { installs: { collection: 'install', field: 'subject.uri', countDistinct: 'did' } }
		},
		install: {
			collection: 'ing.dasl.install',
			recordFilter: pointsAtTile,
			recordFilterTombstones: false,
			queryable: { 'subject.uri': {} },
			references: { tile: { collection: 'tile', field: 'subject.uri' } }
		}
	}
};

export default config;
