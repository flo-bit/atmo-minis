import { createIngestEvent, ingestRecords, recordTimeUs } from '@atmo-dev/contrail';
import type { Cookies } from '@sveltejs/kit';
import { dev } from '$app/env';
import { env } from 'cloudflare:workers';
import config from '../contrail.config.js';
import { fileCid, manifestCid } from '../publish/record.js';
import { BLUESKY_SCOPE, TILE } from '../site.js';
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

/** What the pretend account's sign-in gave, in its cookie: `1` is a sign-in from before. */
export type MockGrant = 'install' | 'publish' | 'post';
const GRANTS: MockGrant[] = ['install', 'publish', 'post'];
export const mockGrants = (cookies: Cookies): MockGrant[] => {
	const value = cookies.get(MOCK_COOKIE);
	if (value === '1') return ['install'];
	return (value?.split('.') ?? []).filter((g): g is MockGrant => GRANTS.includes(g as MockGrant));
};
export const mockActive = (cookies: Cookies) => mockEnabled() && mockGrants(cookies).length > 0;
/** The cookie for a sign-in that asked for `scope`: what a real account server would grant. */
export function mockCookieFor(scope: string): string {
	const asked = scope.split(' ');
	const grants: MockGrant[] = ['install'];
	if (asked.includes(`repo:${TILE}`)) grants.push('publish');
	if (asked.includes(BLUESKY_SCOPE)) grants.push('post');
	return grants.join('.');
}

function sniff(bytes: Uint8Array) {
	const [a, b, c, d] = bytes;
	if (a === 0x89 && b === 0x50 && c === 0x4e && d === 0x47) return 'image/png';
	if (a === 0xff && b === 0xd8) return 'image/jpeg';
	if (a === 0x47 && b === 0x49 && c === 0x46) return 'image/gif';
	if (a === 0x52 && b === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) return 'image/webp';
	return 'application/octet-stream';
}

const put: Repo['put'] = async (collection, rkey, value, swapRecord) => {
	const uri = `at://${MOCK_DID}/${collection}/${rkey}`;
	const cid = await manifestCid(value);
	if ((records.get(uri)?.cid ?? null) !== swapRecord) return undefined;
	records.set(uri, { uri, cid, value });
	return { uri, cid };
};

export function mockRepo(grants: MockGrant[]): Repo {
	pinAuthor({ did: MOCK_DID, state: 'known', handle: 'you.test', labels: [] });
	return {
		did: MOCK_DID,
		async list(collection) {
			return [...records.values()]
				.filter((record) => record.uri.startsWith(`at://${MOCK_DID}/${collection}/`))
				.reverse();
		},
		get: async (collection, rkey) => records.get(`at://${MOCK_DID}/${collection}/${rkey}`),
		async create(collection, record) {
			const written = await put(collection, tid(), record, null);
			if (!written) throw new Error('Duplicate mock record key');
			return written;
		},
		put,
		remove: async (collection, rkey) =>
			void records.delete(`at://${MOCK_DID}/${collection}/${rkey}`),
		async uploadImage(bytes) {
			const cid = await fileCid(bytes);
			const stored = { mimeType: sniff(bytes), size: bytes.length };
			blobs.set(cid, stored);
			return { $type: 'blob', ref: { $link: cid }, ...stored };
		},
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
		can: async (what) => grants.includes(what)
	};
}
