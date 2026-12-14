import { error } from '@sveltejs/kit';
import { getRequestEvent } from '$app/server';
import { dev } from '$app/env';
import { needsPermissions } from '@svelte-atproto/oauth/permissions';
import { getAuth } from '../atproto/index.js';
import type { BlobRef } from '../publish/record.js';
import { CAN_INSTALL, CAN_POST, CAN_PUBLISH, POST } from '../site.js';
import { notify } from './contrail/runtime.js';
import { needsSignIn, type Grant } from './reauth.js';
import { MOCK_DID, mockActive, mockGrants, mockRepo } from './mock.js';

// The signed-in account's own records, on its own server. Everything the app writes goes
// through here, and nothing here takes an account from the request: it is the session's.

export type Listed = { uri: string; cid: string; value: Record<string, unknown> };
export type Written = { uri: string; cid: string };

export type Repo = {
	did: string;
	list(collection: string, most?: number): Promise<Listed[]>;
	get(collection: string, rkey: string): Promise<Listed | undefined>;
	create(collection: string, record: Record<string, unknown>): Promise<Written>;
	/** Replace only this version, or create only if absent (null). Undefined means a conflict. */
	put(
		collection: string,
		rkey: string,
		record: Record<string, unknown>,
		swapRecord: string | null
	): Promise<Written | undefined>;
	remove(collection: string, rkey: string): Promise<void>;
	/** As `application/octet-stream`, as atile uploads; answers with the server's own reference. */
	upload(bytes: Uint8Array): Promise<unknown>;
	/** A picture for a Bluesky post's link card, as the type it is. */
	uploadImage(bytes: Uint8Array, type: string): Promise<unknown>;
	/** Whether the account's server has this file. Not sure is no: sending it again is safe. */
	hasBlob(cid: string): Promise<boolean>;
	/** Tells the index about records that were just written or deleted. */
	changed(uris: string[]): Promise<void>;
	can(what: Grant): Promise<boolean>;
};

type Nsid = `${string}.${string}.${string}`;

function refuse(
	response: { status: number; data?: { error?: string } },
	what: string,
	missing: Exclude<Grant, 'install'> = 'publish'
): never {
	if (needsPermissions(response as never)) needsSignIn(missing);
	console.error(`[repo] ${what} refused`, response.status, response.data?.error);
	if (response.status === 413) error(413, 'Your account server says this is too large.');
	error(502, `Your account server refused (${response.status}). Try again.`);
}

type Client = NonNullable<App.Locals['client']>;

/**
 * Sends one file to the account's server as `application/octet-stream` (a post's card picture
 * as the image it is), the bytes as they are (a Worker holds up to 10 MiB of them once, not
 * twice), and gives back that server's reference as plain data.
 */
export async function uploadBlob(
	client: Pick<Client, 'post'>,
	bytes: Uint8Array,
	call: <T>(run: () => Promise<T>) => Promise<T> = (run) => run(),
	{ type = 'application/octet-stream', missing = 'publish' as 'publish' | 'post' } = {}
) {
	const response = await call(() =>
		client.post('com.atproto.repo.uploadBlob', {
			input: bytes,
			headers: { 'content-type': type },
			signal: AbortSignal.timeout(60_000)
		})
	);
	if (!response.ok) refuse(response, 'uploadBlob', missing);
	const blob = response.data.blob as unknown as BlobRef & { ref: unknown };
	// As plain data, whatever the client library made of the link.
	const ref = blob?.ref as { $link?: unknown } | undefined;
	return {
		$type: 'blob',
		ref: { $link: typeof ref?.$link === 'string' ? ref.$link : String(ref) },
		mimeType: blob?.mimeType,
		size: blob?.size
	};
}

/** The signed-in account, or 401. */
export function viewer(): Repo {
	const { locals, cookies } = getRequestEvent();
	if (dev && mockActive(cookies)) return mockRepo(mockGrants(cookies));
	const { client, did } = locals;
	if (!client || !did) error(401, 'Sign in to continue');
	const call = async <T>(run: () => Promise<T>): Promise<T> => {
		try {
			return await run();
		} catch (cause) {
			console.error('[repo] request did not complete', cause);
			error(504, 'Your account server did not answer. Try again.');
		}
	};
	return {
		did,
		async list(collection, most = 500) {
			const records: Listed[] = [];
			let cursor: string | undefined;
			while (records.length < most) {
				const response = await call(() =>
					client.get('com.atproto.repo.listRecords', {
						params: { repo: did, collection: collection as Nsid, limit: 100, cursor },
						signal: AbortSignal.timeout(15_000)
					})
				);
				if (!response.ok) refuse(response, 'listRecords');
				const page = response.data.records as unknown as Listed[];
				records.push(...page);
				cursor = page.length ? response.data.cursor : undefined;
				if (!cursor) break;
			}
			return records;
		},
		async get(collection, rkey) {
			const response = await call(() =>
				client.get('com.atproto.repo.getRecord', {
					params: { repo: did, collection: collection as Nsid, rkey },
					signal: AbortSignal.timeout(15_000)
				})
			);
			if (!response.ok) {
				if (response.status === 400 || response.status === 404) return undefined;
				refuse(response, 'getRecord');
			}
			return response.data as unknown as Listed;
		},
		async create(collection, record) {
			const response = await call(() =>
				client.post('com.atproto.repo.createRecord', {
					input: { repo: did, collection: collection as Nsid, record },
					signal: AbortSignal.timeout(20_000)
				})
			);
			if (!response.ok) refuse(response, 'createRecord', collection === POST ? 'post' : 'publish');
			return { uri: response.data.uri, cid: response.data.cid };
		},
		async put(collection, rkey, record, swapRecord) {
			const response = await call(() =>
				client.post('com.atproto.repo.putRecord', {
					input: { repo: did, collection: collection as Nsid, rkey, record, swapRecord },
					signal: AbortSignal.timeout(20_000)
				})
			);
			if (!response.ok) {
				if (response.data?.error === 'InvalidSwap') return undefined;
				refuse(response, 'putRecord');
			}
			return { uri: response.data.uri, cid: response.data.cid };
		},
		async remove(collection, rkey) {
			const response = await call(() =>
				client.post('com.atproto.repo.deleteRecord', {
					input: { repo: did, collection: collection as Nsid, rkey },
					signal: AbortSignal.timeout(20_000)
				})
			);
			if (!response.ok) refuse(response, 'deleteRecord');
		},
		upload: (bytes) => uploadBlob(client, bytes, call),
		uploadImage: (bytes, type) => uploadBlob(client, bytes, call, { type, missing: 'post' }),
		async hasBlob(cid) {
			const query = new URLSearchParams({ did, cid });
			try {
				const response = await client.handler(`/xrpc/com.atproto.sync.getBlob?${query}`, {
					method: 'HEAD',
					signal: AbortSignal.timeout(10_000)
				});
				await response.body?.cancel();
				return response.ok;
			} catch {
				return false;
			}
		},
		changed: (uris) => notify(uris),
		async can(what) {
			const api = getAuth().api;
			// An unavailable token is not a permission.
			if (what === 'install') return api.can(CAN_INSTALL).catch(() => false);
			if (what === 'post') return api.can(CAN_POST).catch(() => false);
			const all = await Promise.all(CAN_PUBLISH.map((c) => api.can(c).catch(() => false)));
			return all.every(Boolean);
		}
	};
}

/** The signed-in account's DID, if any, without needing its server. */
export function viewerDid(): string | null {
	const { locals, cookies } = getRequestEvent();
	if (dev && mockActive(cookies)) return MOCK_DID;
	return locals.did;
}
