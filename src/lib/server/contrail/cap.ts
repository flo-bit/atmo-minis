import {
	createIngestEvent,
	ingestRecords,
	recordsTableName,
	type Database,
	type ResolvedContrailConfig
} from '@atmo-dev/contrail';
import { EXCLUDED_DIDS, HIDDEN_TILES } from '../../contrail.config.js';
import { INSTALL, TILE } from '../../site.js';

// What one account can add to the index. Lists pass over the records they leave out (copies of
// a mini-app published again and again, an account's thousands of records), so one account
// could otherwise set what every list costs. Removed records go as a delete from the stream
// would: counts and search follow. They stay in their author's account; a record that changes
// later comes back, and is removed again by the next run.

export const CAP = {
	/** The newest copies kept of one mini-app (same name and start page) by one account. */
	copies: 3,
	/** The newest records kept of one account. */
	perAccount: 200,
	/** Records removed in one run at most; the next run goes on. */
	batch: 500
} as const;

type Log = Pick<Console, 'warn'>;

/**
 * Removes from the index what is over the caps, and everything of the operator's own lists
 * (`EXCLUDED_DIDS`, `HIDDEN_TILES`, which stop new records but leave stored ones). A record
 * someone installed is kept, so that their library and its page still work. One pass over the
 * mini-apps (`N` rows read) and one query a list; warns once for each account over a cap.
 */
export async function capIndex(
	db: Database,
	config: ResolvedContrailConfig,
	{
		cap = CAP,
		excluded = EXCLUDED_DIDS,
		hidden = HIDDEN_TILES,
		log = console as Log,
		now = Date.now()
	}: {
		cap?: { copies: number; perAccount: number; batch: number };
		excluded?: readonly string[];
		hidden?: readonly string[];
		log?: Log;
		now?: number;
	} = {}
): Promise<{ removed: string[] }> {
	const tiles = recordsTableName('tile');
	const installs = recordsTableName('install');
	const NAME = `json_extract(record, '$.tile.name')`;
	const START = `json_extract(record, '$.tile.resources."/".src.ref."$link"')`;
	type Row = { uri: string; did: string; rkey: string; collection: string; over?: string };
	const found: Row[] = [];

	const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');
	if (excluded.length || hidden.length) {
		const operator = await db
			.prepare(
				`SELECT uri, did, rkey, '${TILE}' AS collection FROM ${tiles}
				WHERE did IN (${marks(excluded.length) || "''"}) OR uri IN (${marks(hidden.length) || "''"})
				UNION ALL
				SELECT uri, did, rkey, '${INSTALL}' AS collection FROM ${installs}
				WHERE did IN (${marks(excluded.length) || "''"})
				LIMIT ?`
			)
			.bind(...excluded, ...hidden, ...excluded, cap.batch)
			.all<Row>();
		found.push(...(operator.results ?? []));
	}

	const left = cap.batch - found.length;
	if (left > 0) {
		const over = await db
			.prepare(
				`SELECT uri, did, rkey, '${TILE}' AS collection,
					CASE WHEN copy > ? THEN 'copies' ELSE 'records' END AS over
				FROM (
					SELECT uri, did, rkey, count_install,
						ROW_NUMBER() OVER (PARTITION BY did, ${NAME}, ${START} ORDER BY rkey DESC) AS copy,
						ROW_NUMBER() OVER (PARTITION BY did ORDER BY rkey DESC) AS nth
					FROM ${tiles}
				)
				WHERE (copy > ? OR nth > ?) AND count_install = 0
				LIMIT ?`
			)
			.bind(cap.copies, cap.copies, cap.perAccount, left)
			.all<Row>();
		const rows = over.results ?? [];
		found.push(...rows);
		const accounts = new Map<string, { copies: number; records: number }>();
		for (const row of rows) {
			const seen = accounts.get(row.did) ?? { copies: 0, records: 0 };
			seen[row.over === 'copies' ? 'copies' : 'records']++;
			accounts.set(row.did, seen);
		}
		for (const [did, seen] of accounts)
			log.warn(
				`[index] ${did} is over the cap: removing ${seen.copies} older copies (more than ${cap.copies} of one mini-app) and ${seen.records} older records (more than ${cap.perAccount}) from the index`
			);
	}
	if (!found.length) return { removed: [] };

	const events = found.map((row) =>
		createIngestEvent({
			did: row.did,
			collection: row.collection,
			rkey: row.rkey,
			operation: 'delete',
			timeUs: now * 1000
		})
	);
	await ingestRecords(db, events, config);
	return { removed: found.map((row) => row.uri) };
}
