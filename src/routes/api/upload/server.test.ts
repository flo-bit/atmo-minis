import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
	did: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa',
	signedIn: true,
	mayPublish: true,
	uploaded: [] as Uint8Array[]
}));
vi.mock('#lib/server/repo.js', async () => {
	const { error } = await import('@sveltejs/kit');
	return {
		viewer: () => {
			if (!state.signedIn) error(401, 'Sign in to continue');
			return {
				did: state.did,
				can: async (what: string) => (what === 'post' ? false : state.mayPublish),
				upload: async (bytes: Uint8Array) => {
					state.uploaded.push(bytes);
					return {
						$type: 'blob',
						ref: { $link: 'bafkreiepkcd7lc5sf5omduagi4war4yi5hg4k4jazghfewjt3mzf62arx4' },
						mimeType: 'application/octet-stream',
						size: bytes.length
					};
				}
			};
		}
	};
});

import { env } from 'cloudflare:workers';
import { readBody } from '#lib/server/body.js';
import { MAX_FILE_BYTES } from '#lib/site.js';
import { POST } from './+server.js';

const limiter = { left: Infinity, keys: [] as string[] };
(env as unknown as { UPLOAD_LIMIT: unknown }).UPLOAD_LIMIT = {
	limit: async ({ key }: { key: string }) => {
		limiter.keys.push(key);
		return { success: limiter.left-- > 0 };
	}
};

/** A body that comes in `chunks`, and says whether it was read to the end or cancelled. */
function body(chunks: Uint8Array[]) {
	const seen = { pulled: 0, cancelled: false };
	const stream = new ReadableStream<Uint8Array>(
		{
			pull(controller) {
				const next = chunks[seen.pulled++];
				if (next) controller.enqueue(next);
				else controller.close();
			},
			cancel() {
				seen.cancelled = true;
			}
		},
		{ highWaterMark: 0 }
	);
	return { stream, seen };
}

async function upload(
	chunks: Uint8Array[],
	headers: Record<string, string | null> = {},
	origin = 'https://apps.atmo.tools'
) {
	const { stream, seen } = body(chunks);
	const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
	const given: Record<string, string> = {};
	for (const [name, value] of Object.entries({
		origin,
		'content-type': 'application/octet-stream',
		'content-length': String(length),
		...headers
	}))
		if (value !== null) given[name] = value;
	// A Request made here would fill in or check the length itself; the Worker gets what was sent.
	const request = {
		headers: new Headers(given),
		body: stream
	} as unknown as Request;
	const status = await (
		POST({
			request,
			url: new URL('https://apps.atmo.tools/api/upload')
		} as never) as Promise<Response>
	).then(
		(response) => response.status,
		(cause) => {
			refused = (cause as { body?: App.Error }).body;
			return (cause as { status?: number }).status ?? 500;
		}
	);
	return { status, seen };
}

let refused: App.Error | undefined;
const bytes = (size: number) => new Uint8Array(size).fill(7);

beforeEach(() => {
	Object.assign(state, {
		did: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa',
		signedIn: true,
		mayPublish: true,
		uploaded: []
	});
	limiter.left = Infinity;
	limiter.keys.length = 0;
});

describe('/api/upload', () => {
	it('passes a file on to the account’s server, the bytes as they came', async () => {
		const { status } = await upload([bytes(3), bytes(2)]);
		expect(status).toBe(200);
		expect(state.uploaded).toHaveLength(1);
		expect(state.uploaded[0]).toEqual(bytes(5));
	});

	it('only from this site, only as octet-stream, only signed in with the permission', async () => {
		expect((await upload([bytes(1)], {}, 'https://evil.example')).status).toBe(403);
		expect((await upload([bytes(1)], { 'content-type': 'image/png' })).status).toBe(415);
		state.signedIn = false;
		expect((await upload([bytes(1)])).status).toBe(401);
		state.signedIn = true;
		state.mayPublish = false;
		expect((await upload([bytes(1)])).status).toBe(403);
		expect(state.uploaded).toHaveLength(0);
		// An account that signed in before everything was asked for: it signs in again, keeping
		// posting off as it had it.
		expect(refused).toMatchObject({
			message: 'Sign in again to publish.',
			reauth: 'publish',
			posting: false
		});
	});

	it('needs the length first, and refuses a file over 10 MiB before reading any of it', async () => {
		expect((await upload([bytes(1)], { 'content-length': null })).status).toBe(411);
		expect((await upload([bytes(1)], { 'content-length': 'many' })).status).toBe(400);
		const big = await upload([bytes(1)], { 'content-length': String(MAX_FILE_BYTES + 1) });
		expect(big.status).toBe(413);
		expect(big.seen.pulled).toBe(0);
		expect((await upload([], { 'content-length': '0' })).status).toBe(400);
		expect(state.uploaded).toHaveLength(0);
	});

	it('stops reading, and cancels the rest, once more comes than was said', async () => {
		const chunks = [bytes(4), bytes(4), bytes(4), bytes(4)];
		const longer = await upload(chunks, { 'content-length': '6' });
		expect(longer.status).toBe(400);
		expect(longer.seen.cancelled).toBe(true);
		expect(longer.seen.pulled).toBeLessThan(4);
		const shorter = await upload([bytes(4)], { 'content-length': '6' });
		expect(shorter.status).toBe(400);
		expect(state.uploaded).toHaveLength(0);
	});

	it('holds four uploads at once in one isolate, three from one account, and says when to try again', async () => {
		const senders: ReadableStreamDefaultController<Uint8Array>[] = [];
		/** One that declares a file and is still sending it, from `did`. */
		const stall = (did: string) => {
			state.did = did;
			const stream = new ReadableStream<Uint8Array>(
				{ start: (controller) => void senders.push(controller) },
				{ highWaterMark: 0 }
			);
			const request = {
				headers: new Headers({
					origin: 'https://apps.atmo.tools',
					'content-type': 'application/octet-stream',
					'content-length': '5'
				}),
				body: stream
			} as unknown as Request;
			return Promise.resolve(
				POST({ request, url: new URL('https://apps.atmo.tools/api/upload') } as never)
			);
		};
		const A = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
		const B = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb';
		const C = 'did:plc:cccccccccccccccccccccccc';
		const stalled = [stall(A), stall(A), stall(A)];
		await new Promise((resolve) => setTimeout(resolve, 10));
		// A fourth from the same account waits, though the isolate has room.
		state.did = A;
		const counted = limiter.keys.length;
		const fourth = await upload([bytes(1)]);
		expect(fourth.status).toBe(503);
		stalled.push(stall(B));
		await new Promise((resolve) => setTimeout(resolve, 10));
		state.did = C;
		const fifth = await upload([bytes(1)]);
		expect(fifth.status).toBe(503);
		// A "busy" costs nothing of an account's 300 a minute.
		expect(limiter.keys).toHaveLength(counted + 1);
		// Once they are done, there is room again.
		for (const sender of senders) {
			sender.enqueue(bytes(5));
			sender.close();
		}
		expect((await Promise.all(stalled)).map((r) => (r as Response).status)).toEqual([
			200, 200, 200, 200
		]);
		expect((await upload([bytes(1)])).status).toBe(200);
	});

	it('takes 300 files a minute from one account', async () => {
		limiter.left = 1;
		expect((await upload([bytes(1)])).status).toBe(200);
		expect((await upload([bytes(1)])).status).toBe(429);
		expect(limiter.keys).toEqual([
			'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa',
			'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
		]);
	});
});

describe('reading a body', () => {
	it('gives up on one that does not arrive in time, and cancels it', async () => {
		let cancelled = false;
		const request = {
			headers: new Headers({ 'content-length': '5' }),
			body: new ReadableStream<Uint8Array>(
				{ pull() {}, cancel: () => void (cancelled = true) },
				{ highWaterMark: 0 }
			)
		} as unknown as Request;
		await expect(readBody(request, 10, { timeoutMs: 30 })).rejects.toMatchObject({ status: 408 });
		expect(cancelled).toBe(true);
	});

	it('holds what arrived as it arrived, and joins it once', async () => {
		const { stream } = body([bytes(2), bytes(2), bytes(1)]);
		const request = { headers: new Headers({ 'content-length': '5' }), body: stream };
		expect(await readBody(request as unknown as Request, 10)).toEqual(bytes(5));
	});
});
