import {
	API_METHODS,
	InvalidRequest,
	NotFound,
	Unavailable,
	cacheKey,
	parseParams,
	run,
	type ApiMethod,
	type Params
} from '#lib/server/api.js';
import { index } from '#lib/server/contrail/runtime.js';
import { limitKey } from '#lib/server/limit-key.js';
import { INCOMPLETE_TTL } from '#lib/server/edge-cache.js';
import { overLimit } from '#lib/server/rate-limit.js';
import type { RequestHandler } from './$types';

// The public read API. GET only, for any origin, the same for everyone: no cookies are read
// (`hooks.server.ts` does not run sign-in here), and every answer may be cached publicly.

const CORS = {
	'access-control-allow-origin': '*',
	'access-control-allow-methods': 'GET, OPTIONS',
	'access-control-max-age': '86400'
};

/**
 * Seconds the edge keeps an answer (`s-maxage`). Browsers keep it for `BROWSER_TTL` only, so
 * that a takedown leaves them soon. Labels are looked up at most every five minutes, so a
 * labelled account is gone from every answer within ten.
 */
const TTL: Record<ApiMethod, number> = {
	'tools.atmo.apps.listTrending': 300,
	'tools.atmo.apps.listPopular': 300,
	'tools.atmo.apps.listNew': 60,
	'tools.atmo.apps.listByAuthor': 60,
	'tools.atmo.apps.getApp': 60,
	'tools.atmo.apps.search': 120
};
const BROWSER_TTL = 30;
/** Marks an answer kept briefly at the edge because something could not be checked. */
const BRIEF = 'x-atmo-apps-brief';

const isMethod = (path: string): path is ApiMethod =>
	(API_METHODS as readonly string[]).includes(path);

function json(body: unknown, status: number, cacheControl: string) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			...CORS,
			'content-type': 'application/json',
			'cache-control': cacheControl,
			'x-robots-tag': 'noindex'
		}
	});
}

const edgeCache = () =>
	typeof caches !== 'undefined' && 'default' in caches
		? (caches as unknown as { default: Cache }).default
		: undefined;

/**
 * Requests a client address may make a minute (`API_LIMIT` in `wrangler.jsonc`), counted
 * before the cache. Without the binding (tests, Vite dev) there is no limit.
 */
const limited = (address: string) => overLimit('API_LIMIT', limitKey(address));

export const GET: RequestHandler = async ({ params, url, getClientAddress }) => {
	const method = params.path;
	if (!isMethod(method))
		return json(
			{ error: 'MethodNotImplemented', message: 'Method not implemented' },
			404,
			'public, max-age=300'
		);
	if (await limited(getClientAddress()))
		return new Response(
			JSON.stringify({ error: 'RateLimitExceeded', message: 'Too many requests' }),
			{
				status: 429,
				headers: {
					...CORS,
					'content-type': 'application/json',
					'cache-control': 'no-store',
					'retry-after': '60',
					'access-control-expose-headers': 'retry-after'
				}
			}
		);

	let parsed: Params;
	try {
		parsed = parseParams(method, url.searchParams);
	} catch (cause) {
		if (cause instanceof InvalidRequest)
			return json({ error: 'InvalidRequest', message: cause.message }, 400, 'public, max-age=60');
		throw cause;
	}

	const ttl = TTL[method];
	const cacheControl = `public, max-age=${Math.min(ttl, BROWSER_TTL)}, s-maxage=${ttl}`;
	// A Worker's own answers do not pass through Cloudflare's cache: it is used here instead,
	// under the parameters in one order, so that repeats do not reach the database.
	const cache = edgeCache();
	const key = new Request(`https://api-cache.internal/${cacheKey(method, parsed)}`);
	const hit = await cache?.match(key).catch(() => undefined);
	if (hit) {
		// Cloudflare rewrites a stored entry's Cache-Control (the zone's browser TTL): the answer
		// carries the headers it was given, not the stored ones. One kept because Bluesky's API
		// was down is kept by nobody else.
		const headers = new Headers(hit.headers);
		const brief = headers.has(BRIEF);
		headers.delete(BRIEF);
		headers.set('cache-control', brief ? 'no-store' : cacheControl);
		return new Response(hit.body, { status: hit.status, headers });
	}
	/** Keeps an answer at the edge alone: the full lifetime, or a few seconds when it is brief. */
	const keep = async (body: unknown, status: number, brief: boolean) => {
		if (!cache) return;
		const stored = json(body, status, `public, max-age=${brief ? INCOMPLETE_TTL : ttl}`);
		if (brief) stored.headers.set(BRIEF, '1');
		await cache.put(key, stored).catch(() => {});
	};

	try {
		const result = await run(method, parsed, await index());
		// An answer that is missing something (an author could not be checked) is given, but kept
		// by no client, and at the edge for a few seconds only, to spare the database meanwhile.
		if (result.incomplete) {
			await keep(result.body, 200, true);
			return json(result.body, 200, 'no-store');
		}
		await keep(result.body, 200, false);
		return json(result.body, 200, cacheControl);
	} catch (cause) {
		if (cause instanceof InvalidRequest)
			return json({ error: 'InvalidRequest', message: cause.message }, 400, 'public, max-age=60');
		if (cause instanceof NotFound)
			return json({ error: 'NotFound', message: cause.message }, 404, 'public, max-age=30');
		if (cause instanceof Unavailable) {
			const body = { error: 'Unavailable', message: cause.message };
			await keep(body, 503, true);
			return json(body, 503, 'no-store');
		}
		console.error('[api] Failed', method, cause);
		return json({ error: 'InternalServerError', message: 'Try again later' }, 500, 'no-store');
	}
};

export const OPTIONS: RequestHandler = ({ params }) =>
	isMethod(params.path)
		? new Response(null, {
				status: 204,
				headers: { ...CORS, 'access-control-allow-headers': 'content-type' }
			})
		: new Response(null, { status: 404 });

/** Not a read: nothing here changes anything. */
export const fallback: RequestHandler = () =>
	new Response(JSON.stringify({ error: 'MethodNotAllowed', message: 'Use GET' }), {
		status: 405,
		headers: { allow: 'GET, OPTIONS', 'content-type': 'application/json' }
	});
