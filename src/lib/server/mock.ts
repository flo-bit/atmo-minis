import { createIngestEvent, ingestRecords, recordTimeUs } from '@atmo-dev/contrail';
import type { Cookies } from '@sveltejs/kit';
import { dev } from '$app/env';
import { env } from 'cloudflare:workers';
import config from '../contrail.config.js';
import { fileCid, manifestCid } from '../publish/record.js';
import { pinAuthor } from './authors.js';
import { index } from './contrail/runtime.js';
import type { Listed, Repo } from './repo.js';

// Development only (`MOCK_ACCOUNT=1` in .env, and only under `vite dev`: every use is behind
// `dev`, which a build compiles away). A pretend account, so that installing and publishing
// can be tried without a real one: its records and files are kept in this process's memory,
// and what it writes goes into the local index directly, where a real write is fetched from
// the account's server. A mini-app it publishes cannot be played: its files are nowhere a
// loader could fetch them from.

export const MOCK_DID = 'did:plc:mockmockmockmockmockmock';
export const MOCK_COOKIE = 'mock_account';

const records = new Map<string, Listed>();
const blobs = new Map<string, { mimeType: string; size: number }>();
let publishing = false;
let clock = 0;

const B32 = '234567abcdefghijklmnopqrstuvwxyz';
function tid() {
	let n = BigInt(Math.max(Date.now() * 1000, clock + 1));
	clock = Number(n);
	let out = '';
	for (let i = 0; i < 11; i++) {
		out = B32[Number(n & 31n)] + out;
		n >>= 5n;
	}
	return `${out}22`;
}

/** Never outside `vite dev`, whatever the environment says. */
export const mockEnabled = () => dev && !!(env as { MOCK_ACCOUNT?: string }).MOCK_ACCOUNT;
export const mockActive = (cookies: Cookies) => mockEnabled() && cookies.get(MOCK_COOKIE) === '1';
export const mockGrantPublishing = () => void (publishing = true);

function sniff(bytes: Uint8Array) {
	const [a, b, c, d] = bytes;
	if (a === 0x89 && b === 0x50 && c === 0x4e && d === 0x47) return 'image/png';
	if (a === 0xff && b === 0xd8) return 'image/jpeg';
	if (a === 0x47 && b === 0x49 && c === 0x46) return 'image/gif';
	if (a === 0x52 && b === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) return 'image/webp';
	return 'application/octet-stream';
}

async function write(collection: string, rkey: string, value: Record<string, unknown> | null) {
	const uri = `at://${MOCK_DID}/${collection}/${rkey}`;
	const cid = value ? await manifestCid(value) : undefined;
	if (value && cid) records.set(uri, { uri, cid, value });
	else records.delete(uri);
	return { uri, cid: cid ?? '' };
}

export function mockRepo(): Repo {
	pinAuthor({ did: MOCK_DID, state: 'known', handle: 'you.test', labels: [] });
	return {
		did: MOCK_DID,
		async list(collection) {
			return [...records.values()]
				.filter((record) => record.uri.startsWith(`at://${MOCK_DID}/${collection}/`))
				.reverse();
		},
		get: async (collection, rkey) => records.get(`at://${MOCK_DID}/${collection}/${rkey}`),
		create: (collection, record) => write(collection, tid(), record),
		put: (collection, rkey, record) => write(collection, rkey, record),
		remove: async (collection, rkey) => void (await write(collection, rkey, null)),
		async upload(bytes) {
			// A slow account server, so that progress can be seen.
			await new Promise((resolve) => setTimeout(resolve, 120));
			const cid = await fileCid(bytes);
			const stored = { mimeType: sniff(bytes), size: bytes.length };
			blobs.set(cid, stored);
			return { $type: 'blob', ref: { $link: cid }, ...stored };
		},
		hasBlob: async (cid) => blobs.has(cid),
		async changed(uris) {
			const { db, contrail } = await index();
			const events = uris.map((uri) => {
				const [, collection, rkey] = uri.slice(5).split('/');
				const record = records.get(uri);
				return createIngestEvent({
					did: MOCK_DID,
					collection,
					rkey,
					operation: record ? 'update' : 'delete',
					cid: record?.cid,
					value: record?.value,
					timeUs: recordTimeUs(record?.value, collection, config, Date.now() * 1000)
				});
			});
			await ingestRecords(db, events, contrail.config);
		},
		can: async (what) => what === 'install' || publishing
	};
}
