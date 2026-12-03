import type { Database, RecordRow } from '@atmo-dev/contrail';
import { listed } from '../contrail.config.js';
import { extractSelfLabels, verdict, type Author, type Verdict } from '../moderation.js';
import { INSTALL, TILE, tileUri } from '../site.js';
import { tileCard, tileDetail, type TileCard, type TileDetail } from '../tile.js';
import { loadAuthors } from './authors.js';

// Every list of mini-apps the site and the public API show comes through here, so that the
// rules are in one place: only mini-apps that can run, one for each published several times,
// and none whose author is not known to be clean (`listable`).

type Row = RecordRow & { counts?: Record<string, number> };
export type Query = (
	collection: string,
	options: Record<string, unknown>,
	db: Database
) => Promise<{ records: Row[]; cursor?: string }>;
export type Index = { db: Database; contrail: { query: Query } };
type Authors = typeof loadAuthors;
export type Deps = { authors?: Authors; fetch?: typeof fetch };

export type AuthorView = { did: string; handle?: string; displayName?: string; avatar?: string };
export type Listed = TileCard & { author: AuthorView };

export const authorView = (author: Author): AuthorView =>
	author.state === 'known'
		? {
				did: author.did,
				...(author.handle ? { handle: author.handle } : {}),
				...(author.displayName ? { displayName: author.displayName } : {}),
				...(author.avatar ? { avatar: author.avatar } : {})
			}
		: { did: author.did };

const parse = (row: Row) => ({
	uri: row.uri,
	did: row.did,
	rkey: row.rkey,
	cid: row.cid,
	value: row.record ? (JSON.parse(row.record) as unknown) : undefined,
	installs: row.counts?.install ?? 0
});

export type ListOptions = {
	sort: 'popular' | 'new';
	limit: number;
	cursor?: string;
	did?: string;
	search?: string;
	category?: string;
	/**
	 * The answer is for one signed-in reader and is not cached for anyone else: accounts that
	 * ask to be shown to signed-in readers only are listed. Never set for the public API.
	 */
	signedIn?: boolean;
};

/** A page can come back short while more follow: authors are checked after the query. */
const MAX_ROUNDS = 3;

const b64 = (value: string) =>
	btoa(value).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

/** Contrail's cursor for what follows this row, in the order given. */
function cursorAfter(row: Row, options: ListOptions): string {
	const t = Number(row.time_us);
	if (options.search) throw new Error('Search pages are not continued mid-page');
	if (options.sort === 'popular')
		return b64(JSON.stringify({ t, u: row.uri, v: row.counts?.install ?? 0, k: 'count:install' }));
	return b64(JSON.stringify({ t, u: row.uri, k: 'time' }));
}

/** FTS5 takes a query language; a reader's words are matched as words, each as a prefix. */
export function searchQuery(input: string): string | undefined {
	const words = input
		.normalize('NFKC')
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean)
		.slice(0, 6)
		.map((word) => `"${word.slice(0, 32)}"*`);
	return words.length ? words.join(' ') : undefined;
}

/**
 * A page of mini-apps that may be listed, with their authors. Rows whose author is hidden,
 * labelled or could not be looked up are left out, and the next rows are read in their place.
 */
export async function listTiles(
	{ db, contrail }: Index,
	options: ListOptions,
	deps: Deps = {}
): Promise<{ tiles: Listed[]; cursor?: string }> {
	const authors = deps.authors ?? loadAuthors;
	const where = listed();
	if (options.category) {
		where.conditions.push(
			`EXISTS (SELECT 1 FROM json_each(r.record, '$.tile.categories') c WHERE LOWER(c.value) = ?)`
		);
		where.params.push(options.category);
	}
	const search = options.search ? searchQuery(options.search) : undefined;
	if (options.search && !search) return { tiles: [] };
	const tiles: Listed[] = [];
	let cursor = options.cursor;
	for (let round = 0; round < MAX_ROUNDS && tiles.length < options.limit; round++) {
		const missing = options.limit - tiles.length;
		const page = await contrail.query(
			'tile',
			{
				limit: Math.min(50, Math.max(missing + 4, 12)),
				cursor,
				...(options.did ? { did: options.did } : {}),
				...(search ? { search } : {}),
				...(options.sort === 'popular' && !search
					? { sort: { countType: 'install', direction: 'desc' } }
					: {}),
				source: where
			},
			db
		);
		const rows = page.records.map((row) => ({ row, parsed: parse(row) }));
		const known = await authors([...new Set(rows.map(({ row }) => row.did))], {
			fetch: deps.fetch
		});
		cursor = page.cursor;
		for (const [index, { row, parsed }] of rows.entries()) {
			const author = known.get(row.did);
			const card = tileCard(parsed);
			if (!card || !author) continue;
			const decision = verdict(author, extractSelfLabels(parsed.value), {
				signedIn: options.signedIn
			});
			if (decision.action !== 'allow') continue;
			tiles.push({ ...card, author: authorView(author) });
			if (tiles.length === options.limit) {
				// Search results are ranked by the database; a page of them ends where the query's does.
				if (index < rows.length - 1 && !search) cursor = cursorAfter(row, options);
				break;
			}
		}
		if (!cursor) break;
	}
	return { tiles, ...(cursor ? { cursor } : {}) };
}

export type TilePage = { tile: TileDetail; author: Author; verdict: Verdict; labels: string[] };

/**
 * One mini-app by its address, with what is known of its author. Null when the index has no
 * such runnable record, or the operator or the index's own moderation hides it. The verdict
 * still has to be acted on: `cover` and `hide` show nothing of it.
 */
export async function getTile(
	{ db, contrail }: Index,
	did: string,
	rkey: string,
	deps: Deps & { signedIn?: boolean } = {}
): Promise<TilePage | null> {
	const where = listed();
	// The address names one record: an older record of the same mini-app still has its page.
	const conditions = [...where.conditions.slice(1), 'r.uri = ?'];
	const page = await contrail.query(
		'tile',
		{ limit: 1, did, source: { conditions, params: [...where.params, tileUri(did, rkey)] } },
		db
	);
	const row = page.records[0];
	if (!row) return null;
	const parsed = parse(row);
	const tile = tileDetail(parsed);
	if (!tile) return null;
	const author =
		(await (deps.authors ?? loadAuthors)([did], { fetch: deps.fetch })).get(did) ??
		({ did, state: 'unknown' } as Author);
	const labels = extractSelfLabels(parsed.value);
	return { tile, author, labels, verdict: verdict(author, labels, { signedIn: deps.signedIn }) };
}

/** Categories in use, most used first, counting each listed mini-app once. */
export async function listCategories({ db }: Index, limit = 12): Promise<string[]> {
	const where = listed();
	const { results } = await db
		.prepare(
			`SELECT LOWER(c.value) AS name, COUNT(DISTINCT r.did) AS authors, COUNT(*) AS tiles
			FROM records_tile r, json_each(r.record, '$.tile.categories') c
			WHERE c.type = 'text' AND LENGTH(c.value) BETWEEN 1 AND 32
			AND NOT EXISTS (SELECT 1 FROM moderation_hidden mh WHERE mh.subject IN (r.did, r.uri)
				AND (mh.exp IS NULL OR mh.exp > unixepoch()))
			AND ${where.conditions.join(' AND ')}
			GROUP BY name HAVING tiles >= 3 ORDER BY authors DESC, tiles DESC, name LIMIT ?`
		)
		.bind(...where.params, limit)
		.all<{ name: string }>();
	return (results ?? []).map((row) => row.name);
}

/** The install records an account has for mini-apps, newest first: its library. */
export async function listInstalls(
	{ db, contrail }: Index,
	did: string,
	subject?: string
): Promise<{ rkey: string; subject: string; cid?: string; createdAt: string }[]> {
	const installs: { rkey: string; subject: string; cid?: string; createdAt: string }[] = [];
	let cursor: string | undefined;
	for (let page = 0; page < 5; page++) {
		const next = await contrail.query(
			INSTALL,
			{ did, limit: 200, cursor, ...(subject ? { filters: { 'subject.uri': subject } } : {}) },
			db
		);
		for (const row of next.records) {
			const value = row.record ? (JSON.parse(row.record) as Record<string, unknown>) : {};
			const ref = value.subject as { uri?: unknown; cid?: unknown } | undefined;
			if (typeof ref?.uri !== 'string') continue;
			installs.push({
				rkey: row.rkey,
				subject: ref.uri,
				...(typeof ref.cid === 'string' ? { cid: ref.cid } : {}),
				createdAt: typeof value.createdAt === 'string' ? value.createdAt : ''
			});
		}
		cursor = next.cursor;
		if (!cursor) break;
	}
	return installs;
}

/** The mini-apps an account installed, one entry each, the latest installed first. */
export async function library(
	index: Index,
	did: string,
	deps: Deps = {}
): Promise<(Listed & { warning?: string })[]> {
	const installs = await listInstalls(index, did);
	const uris = [...new Set(installs.map((install) => install.subject))].slice(0, 200);
	if (!uris.length) return [];
	const where = listed();
	const { records } = await index.contrail.query(
		'tile',
		{
			limit: 200,
			source: {
				// What was installed is that record, whether or not a newer one replaced it.
				conditions: [...where.conditions.slice(1), `r.uri IN (${uris.map(() => '?').join(', ')})`],
				params: [...where.params, ...uris]
			}
		},
		index.db
	);
	const byUri = new Map(records.map((row) => [row.uri, row]));
	const authors = await (deps.authors ?? loadAuthors)(
		[...new Set(records.map((row) => row.did))],
		{ fetch: deps.fetch }
	);
	return uris.flatMap((uri) => {
		const row = byUri.get(uri);
		if (!row) return [];
		const parsed = parse(row);
		const card = tileCard(parsed);
		const author = authors.get(row.did);
		if (!card || !author) return [];
		// The library is its owner's alone, so an account that asks to be shown to signed-in
		// readers only is shown; a warning covers the picture, as on the mini-app's page.
		const decision = verdict(author, extractSelfLabels(parsed.value), { signedIn: true });
		if (decision.action === 'hide' || decision.action === 'cover') return [];
		if (decision.action === 'warn') {
			// eslint-disable-next-line @typescript-eslint/no-unused-vars
			const { icon, screenshot, ...bare } = card;
			return [{ ...bare, author: authorView(author), warning: decision.warning }];
		}
		return [{ ...card, author: authorView(author) }];
	});
}

export { TILE };
