import { describe, expect, it, vi } from 'vitest';

vi.mock('../atproto/index.js', () => ({ getAuth: () => ({}) }));
vi.mock('./contrail/runtime.js', () => ({ notify: async () => {} }));
vi.mock('./mock.js', () => ({ MOCK_DID: '', mockActive: () => false, mockRepo: () => null }));

import { uploadBlob } from './repo.js';

const CID = 'bafkreiepkcd7lc5sf5omduagi4war4yi5hg4k4jazghfewjt3mzf62arx4';

describe('uploading a file to the account’s server', () => {
	it('sends the very bytes it was given, as octet-stream, with no copy in between', async () => {
		const sent: { input?: unknown; headers?: unknown }[] = [];
		const client = {
			post: async (_name: string, options: { input?: unknown; headers?: unknown }) => {
				sent.push(options);
				return {
					ok: true,
					status: 200,
					data: { blob: { ref: { $link: CID }, mimeType: 'image/png', size: 3 } }
				};
			}
		};
		const bytes = new Uint8Array([1, 2, 3]);
		const blob = await uploadBlob(client as never, bytes);
		expect(sent[0].input).toBe(bytes);
		expect(sent[0].headers).toEqual({ 'content-type': 'application/octet-stream' });
		expect(blob).toEqual({ $type: 'blob', ref: { $link: CID }, mimeType: 'image/png', size: 3 });
	});

	it('says what the server refused, and a server that did not answer is a timeout', async () => {
		const refusing = {
			post: async () => ({ ok: false, status: 413, data: { error: 'BlobTooLarge' } })
		};
		await expect(uploadBlob(refusing as never, new Uint8Array(1))).rejects.toMatchObject({
			status: 413
		});
		const silent = {
			post: async () => {
				throw new Error('socket hang up');
			}
		};
		const call = async <T>(run: () => Promise<T>) => {
			try {
				return await run();
			} catch {
				throw Object.assign(new Error('timeout'), { status: 504 });
			}
		};
		await expect(uploadBlob(silent as never, new Uint8Array(1), call)).rejects.toMatchObject({
			status: 504
		});
	});
});

describe('a write the session has no permission for', () => {
	it('says to sign in again, for publishing or for posting', async () => {
		const refusing = {
			post: async () => ({
				ok: false,
				status: 403,
				data: { error: 'InsufficientScope' },
				headers: new Headers()
			})
		};
		await expect(uploadBlob(refusing as never, new Uint8Array(1))).rejects.toMatchObject({
			status: 403,
			body: { message: 'Sign in again to publish.', reauth: 'publish' }
		});
		await expect(
			uploadBlob(refusing as never, new Uint8Array(1), undefined, {
				type: 'image/jpeg',
				missing: 'post'
			})
		).rejects.toMatchObject({ status: 403, body: { reauth: 'post' } });
	});
});
