import { didDocumentUrl, publicEndpoint } from '@dasl/tile-loader/at';
import { isRecordKey } from '@atcute/lexicons/syntax';
import { fileCid, isBlobRef, manifestCid } from '../publish/record.js';
import { cursorOk, object, type Read } from './request.js';

// A CID must cover everything we return, including nested image references. AT JSON
// wrappers encode as a single CBOR value, not as maps with arbitrary extra keys.
function checkValue(value: unknown, depth = 0) {
	if (depth > 32) throw Error('Too deep');
	if (Array.isArray(value)) {
		for (const item of value) checkValue(item, depth + 1);
	} else if (object(value)) {
		if (('$link' in value || '$bytes' in value) && Object.keys(value).length !== 1)
			throw Error('Invalid AT wrapper');
		for (const [key, item] of Object.entries(value)) {
			if (/[\ud800-\udfff]/u.test(key)) throw Error('Invalid key');
			checkValue(item, depth + 1);
		}
	} else if (typeof value === 'string') {
		if (/[\ud800-\udfff]/u.test(value)) throw Error('Invalid text');
	} else if (value !== null && typeof value !== 'boolean' && !Number.isSafeInteger(value)) {
		throw Error('Invalid value');
	}
}

async function verify(item: unknown, request: Read) {
	const prefix = `at://${request.repo}/${request.collection}/`;
	if (
		!object(item) ||
		typeof item.uri !== 'string' ||
		!item.uri.startsWith(prefix) ||
		!isRecordKey(item.uri.slice(prefix.length)) ||
		(request.op !== 'listRecords' && item.uri !== prefix + request.rkey) ||
		(request.op === 'getRecord' && request.cid !== undefined && item.cid !== request.cid) ||
		!object(item.value) ||
		item.value.$type !== request.collection ||
		typeof item.cid !== 'string'
	)
		throw Error('Invalid record');
	checkValue(item.value);
	if ((await manifestCid(item.value)) !== item.cid) throw Error('Bad record CID');
	return { uri: item.uri, cid: item.cid, value: item.value };
}

function citation(value: unknown, cid: string): { mimeType: string; size: number } | undefined {
	if (isBlobRef(value) && value.ref.$link === cid) return value;
	if (object(value) || Array.isArray(value)) {
		for (const child of Object.values(value)) {
			const found = citation(child, cid);
			if (found) return found;
		}
	}
}

function imageType(bytes: Uint8Array) {
	const starts = (...signature: number[]) => signature.every((n, i) => bytes[i] === n);
	if (starts(255, 216, 255)) return 'image/jpeg';
	if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return 'image/png';
	if (starts(71, 73, 70, 56, 55, 97) || starts(71, 73, 70, 56, 57, 97)) return 'image/gif';
	if (starts(82, 73, 70, 70) && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP')
		return 'image/webp';
}

// One run, no visitor client or server fetch. DASL checks public names, not DNS
// answers: local-network isolation still depends on the viewer's browser.
export function publicTransport() {
	const origins = new Map<string, Promise<string>>();
	let remaining = 32 * 1024 * 1024;

	async function bytes(url: string, signal: AbortSignal, max: number, types: string[]) {
		signal.throwIfAborted();
		if (typeof window === 'undefined' || remaining <= 0) throw Error('Unavailable');
		const response = await fetch(url, {
			credentials: 'omit',
			redirect: 'error',
			referrerPolicy: 'no-referrer',
			cache: 'no-store',
			signal
		});
		const reader = response.body?.getReader();
		if (!reader) throw Error('No body');
		try {
			const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
			if (response.status !== 200 || response.redirected || !type || !types.includes(type))
				throw Error('Unavailable');
			const buffer = new Uint8Array(Math.min(max, remaining));
			let length = 0;
			for (;;) {
				signal.throwIfAborted();
				const chunk = await reader.read();
				if (chunk.done) return buffer.subarray(0, length);
				remaining -= chunk.value.length;
				if (remaining < 0 || length + chunk.value.length > max) throw Error('Too large');
				buffer.set(chunk.value, length);
				length += chunk.value.length;
			}
		} finally {
			void reader.cancel().catch(() => {});
		}
	}

	async function json(url: string, signal: AbortSignal, did = false): Promise<unknown> {
		const types = did
			? ['application/json', 'application/did+json', 'application/did+ld+json']
			: ['application/json'];
		const data = await bytes(url, signal, did ? 65536 : 1048576, types);
		return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
	}

	// A dashboard often requests several collections from the same DID at launch.
	function resolve(repo: string, signal: AbortSignal) {
		const known = origins.get(repo);
		if (known) return known;
		const pending = discover(repo, signal).catch((error) => {
			origins.delete(repo);
			throw error;
		});
		origins.set(repo, pending);
		return pending;
	}

	async function discover(repo: string, signal: AbortSignal) {
		const url = didDocumentUrl(repo);
		if (!url) throw Error('Unsupported DID');
		const doc = await json(url, signal, true);
		if (!object(doc) || doc.id !== repo || !Array.isArray(doc.service)) throw Error('Bad document');
		const service = doc.service.find(
			(s) =>
				object(s) &&
				s.type === 'AtprotoPersonalDataServer' &&
				(s.id === '#atproto_pds' || s.id === `${repo}#atproto_pds`)
		);
		const origin =
			object(service) &&
			typeof service.serviceEndpoint === 'string' &&
			publicEndpoint(service.serviceEndpoint);
		if (!origin) throw Error('No public PDS');
		signal.throwIfAborted();
		return origin;
	}

	return async (request: Read, signal: AbortSignal) => {
		const { repo, collection } = request;
		const base = `${await resolve(repo, signal)}/xrpc/com.atproto.`;
		const params = new URLSearchParams({ repo, collection });
		if (request.op === 'listRecords') {
			params.set('limit', String(request.limit));
			if (request.cursor !== undefined) params.set('cursor', request.cursor);
			if (request.reverse !== undefined) params.set('reverse', String(request.reverse));
			const page = await json(`${base}repo.listRecords?${params}`, signal);
			if (
				!object(page) ||
				!Array.isArray(page.records) ||
				page.records.length > request.limit ||
				(page.cursor !== undefined && !cursorOk(page.cursor))
			)
				throw Error('Bad page');
			const records = await Promise.all(page.records.map((item) => verify(item, request)));
			return page.cursor ? { records, cursor: page.cursor } : { records };
		}
		params.set('rkey', request.rkey);
		if (request.op === 'getRecord' && request.cid) params.set('cid', request.cid);
		// Always re-read the cited record, even if a previous page listed it.
		const record = await verify(await json(`${base}repo.getRecord?${params}`, signal), request);
		if (request.op === 'getRecord') return record;
		const { cid } = request;
		const ref = citation(record.value, cid);
		if (
			!ref ||
			ref.size < 3 ||
			ref.size > 5_000_000 ||
			!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(ref.mimeType)
		)
			throw Error('No supported citation');
		const query = new URLSearchParams({ did: repo, cid });
		const data = await bytes(`${base}sync.getBlob?${query}`, signal, ref.size, [
			ref.mimeType,
			'application/octet-stream'
		]);
		if (
			data.length !== ref.size ||
			imageType(data) !== ref.mimeType ||
			(await fileCid(data)) !== cid
		)
			throw Error('Bad image');
		return new Blob([data], { type: ref.mimeType });
	};
}
