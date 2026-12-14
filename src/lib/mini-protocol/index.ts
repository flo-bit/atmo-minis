import type { ProtocolEvent, Tile } from '@dasl/tile-loader';
import { didDocumentUrl } from '@dasl/tile-loader/at';
import { isDid } from '@atcute/lexicons/syntax';
import { checkedProtocols, readScope } from '../publish/protocols.js';
import { object, parseRead } from './request.js';
import { publicTransport } from './transport.js';

type ReadTile = Pick<Tile, 'manifest' | 'addEventListener' | 'sendProtocol'>;

/** Published playback never receives the viewer's identity. */
export function attachPublicReads(tile: ReadTile, signal: AbortSignal, authorDid?: string) {
	attach(tile, signal, authorDid);
}

/** Only local folder previews simulate both roles with the current account. */
export function attachPreviewReads(tile: ReadTile, signal: AbortSignal, viewerDid?: string) {
	attach(tile, signal, viewerDid, true);
}

function attach(tile: ReadTile, signal: AbortSignal, authorDid?: string, preview = false): void {
	if (signal.aborted) return;
	const entry = checkedProtocols((tile.manifest as { protocols?: unknown }).protocols)?.atproto;
	if (!entry) return;
	const author = isDid(authorDid) ? authorDid : undefined;
	const literals = new Set<string>();
	const grants = entry.scopes.map((scope) => {
		const { repo, collection, rkey } = readScope(scope)!;
		if (repo !== 'author') literals.add(repo);
		const did = repo === 'author' ? author : repo;
		return { scope, collection, rkey, did: did && didDocumentUrl(did) ? did : undefined };
	});
	const identity = author && { did: author, handle: 'handle.invalid' };
	const context = {
		...(identity && { author: identity }),
		...(preview && identity && { visitor: identity }),
		scopes: [],
		spaces: {},
		params: literals.size === 1 ? { repo: [...literals][0] } : {},
		describe: {
			scopes: Object.fromEntries(
				grants.map(({ scope, did }) => [scope, did ? 'ready' : 'not-offered'])
			),
			unauthenticated: 'not-offered'
		}
	};
	const read = publicTransport();
	const seen = new Set<string>();
	let rev = 0;
	let active = 0;
	function send(kind: string, payload: unknown) {
		if (!signal.aborted) tile.sendProtocol('atproto', kind, payload);
	}
	tile.addEventListener(
		'protocol',
		async (event) => {
			const { protocol, kind, payload } = event as ProtocolEvent;
			if (protocol !== 'atproto' || signal.aborted) return;
			if (kind === 'ready') return send('context', { ...context, rev: ++rev });
			if ((kind !== 'request' && kind !== 'access-request') || !object(payload)) return;
			const { id, op, args } = payload;
			if (typeof id !== 'string' || !id.length || id.length > 128 || seen.has(id)) return;
			if (kind === 'access-request') return send('access-result', { id, result: 'not-offered' });
			const deny = (result: string) => send('result', { id, result });
			if (!rev || seen.size >= 64) return deny('not-offered');
			seen.add(id);
			if (Object.keys(payload).length !== 3 || !object(args)) return deny('not-declared');
			if (op !== 'getRecord' && op !== 'listRecords' && op !== 'getBlob')
				return deny('not-offered');
			const request = parseRead(op, args, author);
			if (
				!request ||
				!grants.some(
					({ did, collection, rkey }) =>
						did === request.repo &&
						collection === request.collection &&
						(rkey === undefined || (request.op !== 'listRecords' && rkey === request.rkey))
				)
			)
				return deny(args.repo === 'author' && !author ? 'not-offered' : 'not-declared');
			if (active >= 6) return deny('failed');
			active++;
			const deadline = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
			// Settle even if a transport ignores abort. Never post late results into a new run.
			const cancelled = Promise.withResolvers<never>();
			const stop = () => cancelled.reject(deadline.reason);
			deadline.addEventListener('abort', stop, { once: true });
			try {
				const value = await Promise.race([read(request, deadline), cancelled.promise]);
				deadline.throwIfAborted();
				send('result', { id, result: 'ready', value });
			} catch {
				deny('failed');
			} finally {
				deadline.removeEventListener('abort', stop);
				active--;
			}
		},
		{ signal }
	);
}
