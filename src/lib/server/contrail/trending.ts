import { recordsTableName, visibleRecordSql, type Database } from '@atmo-dev/contrail';
import { APP_STATE_TABLE, TRENDING_TABLE } from '../../contrail.config.js';
import { HIDE_LABELS, LABELS, type Author } from '../../moderation.js';

// Trending: the mini-apps accounts installed lately. Contrail's install counts are all-time, so
// the cron ranks them every ten minutes into a small table of the app's own (`TRENDING_TABLE`),
// and lists read that, never the install records.
//
// An install's time is its record's `time_us`: Contrail takes `createdAt`, but never later than
// when the record was seen (from the stream, the backfill or a notify), so it is what the
// installing app claimed, never in the future. Backdating one only makes it count less.

export type TrendingOptions = {
	windowDays: number;
	halfLifeDays: number;
	minAccounts: number;
	perAccount: number;
	newAccountDays: number;
	newAccountWeight: number;
	size: number;
};

export const TRENDING: TrendingOptions = {
	/** Installs older than this count for nothing. */
	windowDays: 7,
	/** An account that installed it a day ago counts half as much as one that did just now. */
	halfLifeDays: 1,
	/** Fewer accounts than this in the window is no trend yet. */
	minAccounts: 2,
	/**
	 * What one account's installs weigh together at most: one that installs more mini-apps than
	 * this within the window has its weight spread over all of them.
	 */
	perAccount: 10,
	/** An account made this many days before it installed weighs `newAccountWeight`. */
	newAccountDays: 7,
	newAccountWeight: 0.25,
	/** Ranked at most. */
	size: 200
};

const DAY_US = 86_400_000_000;

const NAME = `json_extract(n.record, '$.tile.name')`;
const START = `json_extract(n.record, '$.tile.resources."/".src.ref."$link"')`;

/**
 * Each account that first installed a mini-app within the window, once, and when: another
 * device's record of an earlier install does not count again. Not the author's own installs (by
 * the address), nor those of an account the index hides (a moderator's takedown; the operator's
 * `EXCLUDED_DIDS` lose their install records to the cap).
 *
 * Reads the window's install records (Contrail's `idx_install_time`, two rows each) and for each
 * account and mini-app whether it has an earlier install (`idx_install_did_subject`, one row).
 * Binds: the window's start (twice).
 */
export function recentInstallsSql(): string {
	const installs = recordsTableName('install');
	const subject = `json_extract(record, '$.subject.uri')`;
	// `tile`, not `uri`: that is the install record's own column.
	return `WITH recent AS (
			SELECT ${subject} AS tile, did, MIN(time_us) AS first
			-- Contrail's time index: by the subject's (to skip sorting) SQLite reads every install.
			FROM ${installs} INDEXED BY idx_install_time
			WHERE time_us >= ?
			GROUP BY tile, did
		)
		SELECT tile AS uri, did, first FROM recent
		WHERE substr(tile, 1, length(did) + 6) <> 'at://' || did || '/'
		AND NOT EXISTS (SELECT 1 FROM ${installs} o
			WHERE o.did = recent.did AND ${subject.replace('record', 'o.record')} = recent.tile
			AND o.time_us < ?)
		AND NOT EXISTS (SELECT 1 FROM moderation_hidden mh WHERE mh.subject = recent.did
			AND mh.cid = '' AND (mh.exp IS NULL OR mh.exp > unixepoch()))`;
}

/**
 * Of the mini-apps installed lately (a JSON list of addresses, bound once), those the index has
 * and shows (an install can name any address of the right shape), each with its newest copy:
 * the one lists show, which a republished mini-app's installs count for. About seven rows each,
 * by the primary key and `idx_tile_dedupe`, however many mini-apps the index holds.
 */
export function copiesSql(): string {
	const tiles = recordsTableName('tile');
	return `SELECT t.uri AS uri,
			(SELECT n.uri FROM ${tiles} n
				WHERE n.did = t.did AND ${NAME} = json_extract(t.record, '$.tile.name')
				AND ${START} = json_extract(t.record, '$.tile.resources."/".src.ref."$link"')
				AND ${visibleRecordSql('n')}
				ORDER BY n.rkey DESC LIMIT 1) AS copy
		-- Each address looked up by its key: as an IN list SQLite scans the table instead.
		FROM json_each(?) j CROSS JOIN ${tiles} t ON t.uri = j.value
		WHERE ${visibleRecordSql('t')}`;
}

/**
 * The rows under each mini-app's newest copy, one for each account (its first install of any
 * copy), as `rank` takes them; rows of a mini-app the index does not show are left out.
 */
export function byCopy(rows: Row[], copies: Map<string, string>): Row[] {
	const merged = new Map<string, Row>();
	for (const row of rows) {
		const uri = copies.get(row.uri);
		if (!uri) continue;
		const key = `${uri} ${row.did}`;
		const seen = merged.get(key);
		if (!seen || row.first < seen.first) merged.set(key, { uri, did: row.did, first: row.first });
	}
	return [...merged.values()];
}

type Row = { uri: string; did: string; first: number };

export type Ranked = { uri: string; accounts: number; score: number; latest: number };

/**
 * Each account counts once for a mini-app, weighing by how recently it installed it (and by
 * `weight`, `installerWeight`), and less when it installed more than `perAccount` mini-apps in
 * the window. `minAccounts` counts accounts, whatever they weigh. Ties go to more accounts,
 * then to the latest install.
 */
export function rank(
	rows: (Row & { weight?: number })[],
	nowUs: number,
	{
		halfLifeDays,
		minAccounts,
		perAccount,
		size
	}: Pick<TrendingOptions, 'halfLifeDays' | 'minAccounts' | 'perAccount' | 'size'> = TRENDING
): Ranked[] {
	const installed = new Map<string, number>();
	for (const row of rows) installed.set(row.did, (installed.get(row.did) ?? 0) + 1);
	const byUri = new Map<string, Ranked>();
	for (const row of rows) {
		const age = Math.max(0, nowUs - row.first) / DAY_US;
		const share = Math.min(1, perAccount / installed.get(row.did)!);
		const entry = byUri.get(row.uri) ?? { uri: row.uri, accounts: 0, score: 0, latest: 0 };
		entry.accounts++;
		entry.score += (row.weight ?? 1) * share * 0.5 ** (age / halfLifeDays);
		entry.latest = Math.max(entry.latest, row.first);
		byUri.set(row.uri, entry);
	}
	return [...byUri.values()]
		.filter((entry) => entry.accounts >= minAccounts)
		.sort(
			(a, b) =>
				b.score - a.score ||
				b.accounts - a.accounts ||
				b.latest - a.latest ||
				(a.uri < b.uri ? -1 : 1)
		)
		.slice(0, size);
}

/**
 * What an installing account's installs weigh: nothing when a label leaves it out (spam,
 * inauthentic and the like, `!hide`, `!takedown`); a quarter when the account was made within
 * a week of its install, so that a ring of fresh accounts lifts a mini-app less than people who
 * were here before. An account Bluesky's API does not show (taken down there, or simply not on
 * Bluesky: a mu user's account may never have been) or that was not looked up (the API was
 * down, or more accounts installed than one run looks up) weighs a quarter as well. What is
 * ranked is installs; the mini-apps themselves are moderated where they are listed.
 */
export function installerWeight(
	author: Author | undefined,
	installedUs: number,
	{
		newAccountDays,
		newAccountWeight
	}: Pick<TrendingOptions, 'newAccountDays' | 'newAccountWeight'> = TRENDING
): number {
	if (!author || author.state !== 'known') return newAccountWeight;
	if (author.labels.some((label) => HIDE_LABELS.has(label) || LABELS[label]?.store)) return 0;
	const made = author.createdAt ? Date.parse(author.createdAt) * 1000 : NaN;
	return installedUs - made < newAccountDays * DAY_US ? newAccountWeight : 1;
}

type Installers = (dids: readonly string[]) => Promise<Map<string, Author>>;

/** Ranked every ten minutes. */
export const RANK_EVERY_MS = 10 * 60_000;

/**
 * Whether a ranking is due off its schedule: never ranked (a new table, right after the deploy
 * that made it), or not for longer than `RANK_EVERY_MS` (missed runs). One row read.
 */
export async function rankingOverdue(db: Database, now = Date.now()): Promise<boolean> {
	const last = await db
		.prepare(`SELECT value FROM ${APP_STATE_TABLE} WHERE key = 'trending'`)
		.first<{ value: number }>();
	return !last || now - last.value >= RANK_EVERY_MS;
}

/**
 * Ranks what accounts installed lately into `TRENDING_TABLE`. One query over the window's
 * installs, one over the mini-apps they name, one read of the table, and only when the order changed, its rows written again;
 * when it ran is kept either way (`rankingOverdue`).
 * `installers` looks the installing accounts up (Bluesky's API, as authors are), so that the
 * installs of accounts labelled spam or gone stop counting.
 * Labels and the operator's lists are left to the lists that read it, as for every other list.
 */
export async function rankTrending(
	db: Database,
	{
		now = Date.now(),
		options = TRENDING,
		installers
	}: { now?: number; options?: TrendingOptions; installers?: Installers } = {}
): Promise<{ ranked: number; changed: boolean }> {
	const nowUs = now * 1000;
	const start = nowUs - options.windowDays * DAY_US;
	const { results } = await db.prepare(recentInstallsSql()).bind(start, start).all<Row>();
	const installed = [...new Set((results ?? []).map((row) => row.uri))];
	const shown = installed.length
		? (
				await db
					.prepare(copiesSql())
					.bind(JSON.stringify(installed))
					.all<{ uri: string; copy: string | null }>()
			).results
		: [];
	const copies = new Map((shown ?? []).map((row) => [row.uri, row.copy ?? row.uri]));
	let rows: (Row & { weight?: number })[] = byCopy(results ?? [], copies);
	if (installers && rows.length) {
		// Those who installed what ranks highest unweighed are looked up first: past the lookups'
		// budget, an account weighs a quarter.
		const order = new Map(
			rank(rows, nowUs, { ...options, minAccounts: 1, size: Infinity }).map((r, i) => [r.uri, i])
		);
		const dids = [...rows]
			.sort((a, b) => order.get(a.uri)! - order.get(b.uri)!)
			.map((row) => row.did);
		const known = await installers([...new Set(dids)]);
		rows = rows
			.map((row) => ({ ...row, weight: installerWeight(known.get(row.did), row.first, options) }))
			.filter((row) => row.weight > 0);
	}
	const ranked = rank(rows, nowUs, options);
	const before = await db
		.prepare(`SELECT uri, accounts FROM ${TRENDING_TABLE} ORDER BY rank`)
		.all<{ uri: string; accounts: number }>();
	const same =
		before.results?.length === ranked.length &&
		ranked.every(
			(entry, i) =>
				before.results[i].uri === entry.uri && before.results[i].accounts === entry.accounts
		);
	const ranAt = db
		.prepare(
			`INSERT INTO ${APP_STATE_TABLE} (key, value) VALUES ('trending', ?)
			ON CONFLICT (key) DO UPDATE SET value = excluded.value`
		)
		.bind(now);
	if (same) {
		await ranAt.run();
		return { ranked: ranked.length, changed: false };
	}
	await db.batch([
		ranAt,
		db.prepare(`DELETE FROM ${TRENDING_TABLE}`),
		...ranked.map((entry, i) =>
			db
				.prepare(`INSERT INTO ${TRENDING_TABLE} (rank, uri, accounts) VALUES (?, ?, ?)`)
				.bind(i + 1, entry.uri, entry.accounts)
		)
	]);
	return { ranked: ranked.length, changed: true };
}
