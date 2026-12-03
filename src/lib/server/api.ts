import { parseTilePointer } from '@atmo-dev/kit/tiles-data';
import { DID, SITE_URL, tilePath } from '../site.js';
import { category as cleanCategory } from '../tile.js';
import type { ApiMethod } from './api-methods.js';
import { usedCategory, type Categories } from './categories.js';
import { getTile, listTiles, type Deps, type Index, type Listed } from './tiles.js';

// The public read API, for apps that want to show mini-apps without an index of their own
// (atmo.social, mu). It reads the index, takes only the parameters below, and leaves out
// everything the site's lists leave out: an answer is the same for everyone, so only
// mini-apps whose author is known to carry no label are in it.

export { API_METHODS, type ApiMethod } from './api-methods.js';

export const MAX_LIMIT = 50;
export const DEFAULT_LIMIT = 25;
const MAX_CURSOR_LENGTH = 512;

export class InvalidRequest extends Error {}
export class NotFound extends Error {}
/** Could not be found out just now; never cached. */
export class Unavailable extends Error {}

export type Params = {
	limit: number;
	cursor?: string;
	category?: string;
	actor?: string;
	uri?: string;
	q?: string;
};

const ALLOWED: Record<ApiMethod, readonly (keyof Params)[]> = {
	'tools.atmo.apps.listPopular': ['limit', 'cursor', 'category'],
	'tools.atmo.apps.listNew': ['limit', 'cursor', 'category'],
	'tools.atmo.apps.listByAuthor': ['actor', 'limit', 'cursor'],
	'tools.atmo.apps.getApp': ['uri'],
	'tools.atmo.apps.search': ['q', 'limit', 'cursor', 'category']
};
const REQUIRED: Partial<Record<ApiMethod, keyof Params>> = {
	'tools.atmo.apps.listByAuthor': 'actor',
	'tools.atmo.apps.getApp': 'uri',
	'tools.atmo.apps.search': 'q'
};
/** The order a method's cursors are for. */
const CURSOR_KIND: Partial<Record<ApiMethod, string>> = {
	'tools.atmo.apps.listPopular': 'count:install',
	'tools.atmo.apps.listNew': 'time',
	'tools.atmo.apps.listByAuthor': 'time',
	'tools.atmo.apps.search': 'search'
};

/** Contrail's keyset cursor: base64url JSON `{ t, u, k, v? }`, for this method's order. */
function checkCursor(cursor: string, kind: string, nowMs = Date.now()) {
	const bad = () => new InvalidRequest('Invalid cursor');
	if (!cursor || cursor.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw bad();
	let payload: { t?: unknown; u?: unknown; k?: unknown; v?: unknown };
	try {
		const base64 = cursor.replaceAll('-', '+').replaceAll('_', '/');
		payload = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')));
	} catch {
		throw bad();
	}
	if (
		!payload ||
		typeof payload !== 'object' ||
		payload.k !== kind ||
		!Number.isSafeInteger(payload.t) ||
		(payload.t as number) < 0 ||
		(payload.t as number) > (nowMs + 300_000) * 1000 ||
		typeof payload.u !== 'string' ||
		!parseTilePointer(payload.u) ||
		(kind !== 'time' && typeof payload.v !== 'number')
	)
		throw bad();
}

/** Only this method's parameters, each at most once, each valid. */
export function parseParams(method: ApiMethod, search: URLSearchParams): Params {
	const allowed = ALLOWED[method] as readonly string[];
	for (const name of search.keys()) {
		if (!allowed.includes(name)) throw new InvalidRequest(`Unknown parameter: ${name}`);
		if (search.getAll(name).length > 1) throw new InvalidRequest(`Repeated parameter: ${name}`);
	}
	const required = REQUIRED[method];
	if (required && !search.get(required)) throw new InvalidRequest(`Missing parameter: ${required}`);

	const params: Params = { limit: DEFAULT_LIMIT };
	const rawLimit = search.get('limit');
	if (rawLimit !== null) {
		if (!/^\d{1,3}$/.test(rawLimit)) throw new InvalidRequest('limit must be an integer');
		params.limit = Number(rawLimit);
		if (params.limit < 1 || params.limit > MAX_LIMIT)
			throw new InvalidRequest(`limit must be between 1 and ${MAX_LIMIT}`);
	}
	const cursor = search.get('cursor');
	if (cursor !== null) {
		checkCursor(cursor, CURSOR_KIND[method]!);
		params.cursor = cursor;
	}
	const category = search.get('category');
	if (category !== null) {
		params.category = cleanCategory(category);
		if (!params.category || category.length > 32) throw new InvalidRequest('Invalid category');
	}
	const actor = search.get('actor');
	if (actor !== null) {
		// A DID, never a handle: a handle would have to be resolved, and can change hands.
		if (!DID.test(actor)) throw new InvalidRequest('actor must be a DID');
		params.actor = actor;
	}
	const uri = search.get('uri');
	if (uri !== null) {
		const pointer = uri.length <= 600 ? parseTilePointer(uri) : null;
		if (!pointer) throw new InvalidRequest('uri must be the at-URI of a mini-app, by DID');
		params.uri = pointer.uri;
	}
	const q = search.get('q');
	if (q !== null) {
		const text = q.trim();
		if (!text || text.length > 100) throw new InvalidRequest('q must be 1 to 100 characters');
		params.q = text;
	}
	return params;
}

/** The same parameters in one order: what the response is cached under. */
export const cacheKey = (method: ApiMethod, params: Params) =>
	`${method}?` +
	new URLSearchParams(
		(['limit', 'cursor', 'category', 'actor', 'uri', 'q'] as const).flatMap((name) =>
			params[name] === undefined || (name === 'limit' && method.endsWith('.getApp'))
				? []
				: [[name, String(name === 'q' ? params.q!.toLowerCase() : params[name])]]
		)
	).toString();

/** What a card needs, and nothing of the mini-app's files but its two pictures' addresses. */
export type AppView = {
	uri: string;
	cid: string | null;
	name: string;
	shortName?: string;
	description?: string;
	categories: string[];
	icon?: string;
	screenshot?: string;
	author: Listed['author'];
	installs: number;
	createdAt?: string;
	/** Its page on this site. */
	url: string;
};

export function appView(tile: Listed): AppView {
	return {
		uri: tile.uri,
		cid: tile.cid,
		name: tile.name,
		...(tile.shortName ? { shortName: tile.shortName } : {}),
		...(tile.description ? { description: tile.description } : {}),
		categories: tile.categories,
		...(tile.icon ? { icon: tile.icon } : {}),
		...(tile.screenshot ? { screenshot: tile.screenshot } : {}),
		author: tile.author,
		installs: tile.installs,
		...(tile.createdAt ? { createdAt: tile.createdAt } : {}),
		url: `${SITE_URL}${tilePath(tile.did, tile.rkey)}`
	};
}

export type ApiResponse = { apps: AppView[]; cursor?: string } | { app: AppView };
export type ApiResult = {
	body: ApiResponse;
	/** Not to be kept: something was missing. */ incomplete?: boolean;
};

export async function run(
	method: ApiMethod,
	params: Params,
	index: Index,
	deps: Deps & { categories?: (at: Index) => Promise<Categories> } = {}
): Promise<ApiResult> {
	if (method === 'tools.atmo.apps.getApp') {
		const pointer = parseTilePointer(params.uri)!;
		const found = await getTile(index, pointer.did, pointer.rkey, deps);
		if (found?.verdict.action === 'cover')
			throw new Unavailable('The author could not be checked just now');
		// Hidden, labelled and warned mini-apps are not in the API at all, as if not published.
		if (!found || found.verdict.action !== 'allow' || found.author.state !== 'known')
			throw new NotFound('No such mini-app');
		const { tile, author } = found;
		const { authorView } = await import('./tiles.js');
		return { body: { app: appView({ ...tile, author: authorView(author) }) } };
	}
	// A category nobody uses lists nothing, without a query (`usedCategory`).
	if (params.category && !(await usedCategory(index, params.category, deps.categories)))
		return { body: { apps: [] } };
	const { tiles, cursor, incomplete } = await listTiles(
		index,
		{
			sort: method === 'tools.atmo.apps.listPopular' ? 'popular' : 'new',
			limit: params.limit,
			cursor: params.cursor,
			category: params.category,
			did: params.actor,
			search: params.q
		},
		deps
	);
	return { body: { apps: tiles.map(appView), ...(cursor ? { cursor } : {}) }, incomplete };
}
