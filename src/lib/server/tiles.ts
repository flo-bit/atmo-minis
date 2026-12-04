import type { Database, RecordRow } from '@atmo-dev/contrail';
import { recordsTableName, visibleRecordSql } from '@atmo-dev/contrail';
import { listed, TRENDING_TABLE } from '../contrail.config.js';
import {
	extractSelfLabels,
	verdict,
	type Author,
	type Context,
	type LabelChoices,
	type Verdict
} from '../moderation.js';
import { INSTALL, TILE, tileUri } from '../site.js';
import {
	category as cleanCategory,
	spellings,
	tileCard,
	tileDetail,
	type AuthorView,
	type Covered,
	type LibraryEntry,
	type Listed,
	type Shown,
	type TileCard,
	type TileDetail
} from '../tile.js';

export {
	isCovered,
	isUnavailable,
	type AuthorView,
	type Covered,
	type LibraryEntry,
	type Listed,
	type Shown,
	type Unavailable
} from '../tile.js';
import { loadAuthors } from './authors.js';

// Every list of mini-apps the site and the public API show comes through here, so that the
// rules are in one place: only mini-apps that can run, one for each published several times,
// and none whose author is not known to be clean (`listable`).

type Row = RecordRow & { counts?: Record<string, number>; rank?: number };
export type Query = (
	collection: string,
	options: Record<string, unknown>,
	db: Database
) => Promise<{ records: Row[]; cursor?: string }>;
export type Index = { db: Database; contrail: { query: Query } };
type Authors = typeof loadAuthors;
export type Deps = { authors?: Authors; fetch?: typeof fetch };

/** What a list may show of a mini-app a label covers. */
export function coveredCard(
	card: TileCard,
	author: AuthorView,
	decision: Extract<Verdict, { action: 'warn' }>
): Covered {
	return {
		uri: card.uri,
		cid: card.cid,
		did: card.did,
		rkey: card.rkey,
		installs: card.installs,
		...(card.createdAt ? { createdAt: card.createdAt } : {}),
		// Who, and nothing a label could be about: no avatar, no display name.
		author: { did: author.did, ...(author.handle ? { handle: author.handle } : {}) },
		covered: { reason: decision.warning, labels: decision.labels }
	};
}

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

export type Sort = 'trending' | 'popular' | 'new';

export type ListOptions = {
	/** `popular` is Top: by installs, all time. `trending`: as the cron last ranked them. */
	sort: Sort;
	limit: number;
	cursor?: string;
	did?: string;
	search?: string;
	category?: string;
	/**
	 * Only mini-apps with an icon of their own: Home's lists, where one published without stands
	 * beside those worth keeping. A search, a category and an author's page list them all.
	 */
	icons?: boolean;
	/**
	 * The answer is for signed-in readers: accounts that ask to be shown to signed-in readers
	 * only are listed. Kept for signed-in readers alone (Home: one cache for each set of label
	 * settings), never for anyone signed out. Never set for the public API.
	 */
	signedIn?: boolean;
	/** `api`: covered mini-apps are listed for other apps to cover by their own reader's settings. */
	context?: Extract<Context, 'list' | 'api'>;
	/** The reader's label settings (`readerChoices`); Bluesky's defaults when not given. */
	choices?: LabelChoices;
};

/** A page can come back short while more follow: authors are checked after the query. */
const MAX_ROUNDS = 3;

const recordsTable = recordsTableName('tile');

const b64 = (value: string) =>
	btoa(value).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

/** Contrail's cursor for what follows this row, in the order given. */
function cursorAfter(row: Row, options: ListOptions): string {
	const t = Number(row.time_us);
	if (options.search) throw new Error('Search pages are not continued mid-page');
	if (options.sort === 'trending')
		return b64(JSON.stringify({ t, u: row.uri, v: row.rank, k: 'trending' }));
	if (options.sort === 'popular')
		return b64(JSON.stringify({ t, u: row.uri, v: row.counts?.install ?? 0, k: 'count:install' }));
	return b64(JSON.stringify({ t, u: row.uri, k: 'time' }));
}

/**
 * FTS5 takes a query language; a reader's words are matched as words, each as a prefix. A word
 * of one letter is left out: as a prefix it matches nearly every word in the index, and reading
 * them all is the most expensive search there is.
 */
export function searchQuery(input: string): string | undefined {
	const words = input
		.normalize('NFKC')
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => Array.from(word).length > 1)
		.slice(0, 6)
		.map((word) => `"${word.slice(0, 32)}"*`);
	return words.length ? words.join(' ') : undefined;
}

/** Where a Trending page ended: the rank in its cursor (0 for the first page). */
function trendingRank(cursor: string | undefined): number {
	if (!cursor) return 0;
	try {
		const base64 = cursor.replaceAll('-', '+').replaceAll('_', '/');
		const payload = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))) as {
			k?: unknown;
			v?: unknown;
		};
		return payload.k === 'trending' && Number.isSafeInteger(payload.v) ? (payload.v as number) : 0;
	} catch {
		return 0;
	}
}

/**
 * A page of Trending (`server/contrail/trending.ts`): the ranked mini-apps in their order, with
 * what every list leaves out left out, as Contrail's query would. Reads the ranked rows from
 * the cursor's rank on, and each one's record by its address: nothing of the install records.
 */
async function trendingPage(
	db: Database,
	where: { conditions: string[]; params: string[] },
	limit: number,
	cursor?: string
): Promise<{ records: Row[]; cursor?: string }> {
	const after = trendingRank(cursor);
	const { results } = await db
		.prepare(
			`SELECT r.uri, r.did, r.rkey, r.cid, r.record, r.time_us, r.indexed_at, r.count_install,
				t.rank AS rank
			FROM ${TRENDING_TABLE} t JOIN ${recordsTable} r ON r.uri = t.uri
			WHERE t.rank > ? AND ${visibleRecordSql('r')}
			${where.conditions.map((condition) => `AND ${condition}`).join(' ')}
			ORDER BY t.rank LIMIT ?`
		)
		.bind(after, ...where.params, limit)
		.all<RecordRow & { count_install: number | null; rank: number }>();
	const records = (results ?? []).map(({ count_install, ...row }): Row => ({
		...row,
		collection: TILE,
		...(count_install ? { counts: { install: count_install } } : {})
	}));
	const last = records.at(-1);
	return {
		records,
		...(records.length === limit && last
			? {
					cursor: b64(
						JSON.stringify({ t: Number(last.time_us), u: last.uri, v: last.rank, k: 'trending' })
					)
				}
			: {})
	};
}

/**
 * A page of mini-apps that may be listed, with their authors. Rows whose author is hidden,
 * labelled or could not be looked up are left out, and the next rows are read in their place.
 */
export async function listTiles(
	{ db, contrail }: Index,
	options: ListOptions,
	deps: Deps = {}
): Promise<{ tiles: Listed[]; cursor?: string; incomplete?: boolean }> {
	const authors = deps.authors ?? loadAuthors;
	const where = listed();
	if (options.category) {
		const names = spellings(options.category);
		where.conditions.push(
			`EXISTS (SELECT 1 FROM json_each(r.record, '$.tile.categories') c
				WHERE LOWER(c.value) IN (${names.map(() => '?').join(', ')}))`
		);
		where.params.push(...names);
	}
	// The database passes over those with no icon at all; whether one of them is a picture among
	// the files (`tileCard`) is checked on what it found.
	if (options.icons) where.conditions.push(`json_array_length(r.record, '$.tile.icons') > 0`);
	// Words of one letter only: a category filter still applies; nothing else to search by.
	const search = options.search ? searchQuery(options.search) : undefined;
	if (options.search && !search) {
		if (!options.category) return { tiles: [] };
		options = { ...options, search: undefined };
	}
	const tiles: Listed[] = [];
	let cursor = options.cursor;
	/** An author could not be looked up: the page is missing what would otherwise be on it. */
	let incomplete = false;
	// A search reads one page of matches: its rounds would each cost what the first did.
	const rounds = search ? 1 : MAX_ROUNDS;
	// Trending is not searched: a search is ranked by its matches.
	const trending = options.sort === 'trending' && !search;
	for (let round = 0; round < rounds && tiles.length < options.limit; round++) {
		const missing = options.limit - tiles.length;
		const page = trending
			? await trendingPage(db, where, Math.min(50, Math.max(missing + 4, 12)), cursor)
			: await contrail.query(
					'tile',
					{
						// Search results are ranked by the database and their cursor is its own, so a page of
						// them is never cut short here: only as many as are still missing are asked for.
						limit: search ? missing : Math.min(50, Math.max(missing + 4, 12)),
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
		// Nobody on this page could be checked (Bluesky's API is down): the next page would be the
		// same, at the price of another query.
		const nobody =
			rows.length > 0 && rows.every(({ row }) => known.get(row.did)?.state === 'unknown');
		for (const [index, { row, parsed }] of rows.entries()) {
			const author = known.get(row.did);
			const card = tileCard(parsed);
			if (!card || !author || (options.icons && !card.icon)) continue;
			if (author.state === 'unknown') incomplete = true;
			const decision = verdict(author, extractSelfLabels(parsed.value), {
				signedIn: options.signedIn,
				context: options.context ?? 'list',
				choices: options.choices
			});
			if (decision.action === 'warn') tiles.push(coveredCard(card, authorView(author), decision));
			else if (decision.action === 'allow') tiles.push({ ...card, author: authorView(author) });
			else continue;
			if (tiles.length === options.limit) {
				if (index < rows.length - 1 && !search) cursor = cursorAfter(row, options);
				break;
			}
		}
		if (!cursor || nobody) break;
	}
	return { tiles, ...(cursor ? { cursor } : {}), ...(incomplete ? { incomplete } : {}) };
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
	deps: Deps & { signedIn?: boolean; context?: Context; choices?: LabelChoices } = {}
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
	return {
		tile,
		author,
		labels,
		verdict: verdict(author, labels, {
			signedIn: deps.signedIn,
			context: deps.context ?? 'page',
			choices: deps.choices
		})
	};
}

/**
 * A mini-app a list covered, once the reader asked to see it: its card. Null for anything a list
 * leaves out for this reader (adult content they have off, spam, hidden, unchecked).
 */
export async function uncovered(
	at: Index,
	did: string,
	rkey: string,
	deps: Deps & { signedIn?: boolean; choices?: LabelChoices } = {}
): Promise<Shown | null> {
	const found = await getTile(at, did, rkey, { ...deps, context: 'list' });
	const action = found?.verdict.action;
	if (!found || (action !== 'allow' && action !== 'warn')) return null;
	// eslint-disable-next-line @typescript-eslint/no-unused-vars
	const { screenshots, sizing, files, preview, ...card } = found.tile;
	return { ...card, author: authorView(found.author) };
}

/** The categories listed mini-apps have, with how many authors use each, most used first. */
export async function listCategories(
	{ db }: Index,
	limit = 100
): Promise<{ name: string; authors: number }[]> {
	const where = listed();
	// Authors are counted, so a mini-app published twice changes nothing: the comparison that
	// finds those (the first condition, and by far the most expensive) is left out.
	const rest = where.conditions.slice(1);
	const { results } = await db
		.prepare(
			`SELECT LOWER(c.value) AS name, r.did AS did
			FROM records_tile r, json_each(r.record, '$.tile.categories') c
			WHERE c.type = 'text' AND LENGTH(c.value) BETWEEN 1 AND 32
			AND NOT EXISTS (SELECT 1 FROM moderation_hidden mh WHERE mh.subject IN (r.did, r.uri)
				AND (mh.exp IS NULL OR mh.exp > unixepoch()))
			${rest.map((condition) => `AND ${condition}`).join(' ')}
			GROUP BY name, did LIMIT 5000`
		)
		.bind(...where.params)
		.all<{ name: string; did: string }>();
	const authors = new Map<string, Set<string>>();
	for (const row of results ?? []) {
		const name = cleanCategory(row.name);
		if (!name) continue;
		authors.set(name, (authors.get(name) ?? new Set()).add(row.did));
	}
	return [...authors]
		.sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1))
		.slice(0, limit)
		.map(([name, dids]) => ({ name, authors: dids.size }));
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

/**
 * The mini-apps an account installed, one entry each, the latest installed first. One that is
 * gone is an entry of its own, with nothing of it but its address, so that it can still be
 * uninstalled.
 */
export async function library(
	index: Index,
	did: string,
	deps: Deps & { choices?: LabelChoices } = {}
): Promise<LibraryEntry[]> {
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
	const authors = await (deps.authors ?? loadAuthors)([...new Set(records.map((row) => row.did))], {
		fetch: deps.fetch
	});
	return uris.flatMap((uri): LibraryEntry[] => {
		const row = byUri.get(uri);
		if (!row) return [{ uri, unavailable: true }];
		const parsed = parse(row);
		const card = tileCard(parsed);
		const author = authors.get(row.did);
		if (!card) return [{ uri, unavailable: true }];
		// Not known yet: nothing of it is shown, and it is not gone either.
		if (!author || author.state === 'unknown') return [];
		// The library is its owner's alone, so an account that asks to be shown to signed-in
		// readers only is shown. Covered as on any list.
		const decision = verdict(author, extractSelfLabels(parsed.value), {
			signedIn: true,
			choices: deps.choices
		});
		if (decision.action === 'warn') return [coveredCard(card, authorView(author), decision)];
		if (decision.action === 'allow') return [{ ...card, author: authorView(author) }];
		return [{ uri, unavailable: true }];
	});
}

/**
 * Mini-apps picked by hand (`picks.ts`), in the order they were picked: those of them a list may
 * show this reader. One that is gone, hidden, labelled out of lists, without an icon of its own,
 * or whose author could not be checked is left out. A pick is that record, whether or not its
 * author published the mini-app again since.
 */
export async function listPicked(
	index: Index,
	uris: readonly string[],
	options: Pick<ListOptions, 'signedIn' | 'choices'> = {},
	deps: Deps = {}
): Promise<{ tiles: Listed[]; incomplete?: boolean }> {
	if (!uris.length) return { tiles: [] };
	const where = listed();
	const { records } = await index.contrail.query(
		'tile',
		{
			limit: 200,
			source: {
				conditions: [...where.conditions.slice(1), `r.uri IN (${uris.map(() => '?').join(', ')})`],
				params: [...where.params, ...uris]
			}
		},
		index.db
	);
	const byUri = new Map(records.map((row) => [row.uri, row]));
	const authors = await (deps.authors ?? loadAuthors)([...new Set(records.map((row) => row.did))], {
		fetch: deps.fetch
	});
	let incomplete = false;
	const tiles = uris.flatMap((uri): Listed[] => {
		const row = byUri.get(uri);
		const author = row && authors.get(row.did);
		const parsed = row && parse(row);
		const card = parsed && tileCard(parsed);
		if (!parsed || !card?.icon || !author) return [];
		if (author.state === 'unknown') incomplete = true;
		const decision = verdict(author, extractSelfLabels(parsed.value), {
			signedIn: options.signedIn,
			context: 'list',
			choices: options.choices
		});
		if (decision.action === 'warn') return [coveredCard(card, authorView(author), decision)];
		return decision.action === 'allow' ? [{ ...card, author: authorView(author) }] : [];
	});
	return { tiles, ...(incomplete ? { incomplete } : {}) };
}

export { TILE };
