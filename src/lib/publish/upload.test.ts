import { describe, expect, it, vi } from 'vitest';
import { fileCid, type BlobRef } from './record.js';
import { sendToAccount, uploadAll, type Pending } from './upload.js';

const bytesOf = (text: string) => new TextEncoder().encode(text);
const file = (resource: string, text: string): Pending => ({
	resource,
	size: bytesOf(text).length,
	read: async () => bytesOf(text)
});
/** An account server: answers with its own reference to what it was sent. */
const server = (failOn?: string) => {
	const sent: string[] = [];
	const send = vi.fn(async (bytes: Uint8Array) => {
		const text = new TextDecoder().decode(bytes);
		if (text === failOn) throw new Error('Upload failed (502).');
		sent.push(text);
		return {
			$type: 'blob',
			ref: { $link: await fileCid(bytes) },
			mimeType: 'application/octet-stream',
			size: bytes.length
		};
	});
	return { send, sent };
};

describe('uploading a mini-app’s files', () => {
	it('uploads every file once and reports progress', async () => {
		const { send, sent } = server();
		const done = new Map<string, BlobRef>();
		const seen: number[] = [];
		const files = [file('/', 'page'), file('/a.js', 'aa'), file('/b.js', 'bbb')];
		await uploadAll(files, done, { send, onprogress: (p) => seen.push(p.files) });
		expect(sent.sort()).toEqual(['aa', 'bbb', 'page']);
		expect([...done.keys()].sort()).toEqual(['/', '/a.js', '/b.js']);
		expect(done.get('/')?.ref.$link).toBe(await fileCid(bytesOf('page')));
		expect(seen.at(-1)).toBe(3);
	});

	it('does not upload what the account already has', async () => {
		const { send, sent } = server();
		const there: BlobRef = {
			$type: 'blob',
			ref: { $link: await fileCid(bytesOf('aa')) },
			mimeType: 'text/javascript',
			size: 2
		};
		const done = new Map<string, BlobRef>();
		let reused = 0;
		await uploadAll([file('/', 'page'), file('/a.js', 'aa')], done, {
			send,
			existing: { [there.ref.$link]: there },
			onprogress: (p) => (reused = p.reused)
		});
		expect(sent).toEqual(['page']);
		// The reference the account's server gave when it was first uploaded, type included.
		expect(done.get('/a.js')).toEqual(there);
		expect(reused).toBe(1);
	});

	it('sends again what a record names but the account’s server does not have', async () => {
		const { send, sent } = server();
		const there = async (text: string): Promise<BlobRef> => ({
			$type: 'blob',
			ref: { $link: await fileCid(bytesOf(text)) },
			mimeType: 'text/javascript',
			size: bytesOf(text).length
		});
		const a = await there('aa');
		const b = await there('bbb');
		const asked: string[] = [];
		await uploadAll([file('/a.js', 'aa'), file('/b.js', 'bbb')], new Map(), {
			send,
			existing: { [a.ref.$link]: a, [b.ref.$link]: b },
			confirm: async (cid) => (asked.push(cid), cid === a.ref.$link)
		});
		expect(sent).toEqual(['bbb']);
		expect(asked.sort()).toEqual([a.ref.$link, b.ref.$link].sort());
	});

	it('continues after a failed file without sending the others again', async () => {
		const first = server('bbb');
		const done = new Map<string, BlobRef>();
		const files = [
			file('/', 'page'),
			file('/a.js', 'aa'),
			file('/b.js', 'bbb'),
			file('/c.js', 'c')
		];
		await expect(uploadAll(files, done, { send: first.send })).rejects.toThrow('Upload failed');
		expect(done.has('/b.js')).toBe(false);
		const before = [...done.keys()];
		expect(before.length).toBeGreaterThan(0);

		const second = server();
		await uploadAll(files, done, { send: second.send });
		expect(done.size).toBe(4);
		// Only what was missing went out the second time.
		expect(second.sent.sort()).toEqual(
			['page', 'aa', 'bbb', 'c'].filter((text, i) => !before.includes(files[i].resource)).sort()
		);
		expect(second.sent).toContain('bbb');
	});

	it('refuses a reference that does not name what was sent', async () => {
		const send = async () => ({
			$type: 'blob',
			ref: { $link: await fileCid(bytesOf('something else')) },
			mimeType: 'application/octet-stream',
			size: 4
		});
		const done = new Map<string, BlobRef>();
		await expect(uploadAll([file('/', 'page')], done, { send })).rejects.toThrow(/something else/);
		expect(done.size).toBe(0);
	});

	it('sends at most three files at a time', async () => {
		let now = 0;
		let most = 0;
		const send = async (bytes: Uint8Array) => {
			most = Math.max(most, ++now);
			await new Promise((resolve) => setTimeout(resolve, 5));
			now--;
			return {
				$type: 'blob',
				ref: { $link: await fileCid(bytes) },
				mimeType: 'application/octet-stream',
				size: bytes.length
			};
		};
		const files = Array.from({ length: 10 }, (_, i) => file(`/f${i}.js`, `file ${i}`));
		await uploadAll(files, new Map(), { send });
		expect(most).toBe(3);
	});
});

describe('sending one file', () => {
	it('waits out a busy server as it asks, and gives up on anything else', async () => {
		vi.useFakeTimers();
		try {
			const answers = [
				new Response('{}', { status: 503, headers: { 'retry-after': '2' } }),
				Response.json({ ok: 1 })
			];
			const fetcher = vi.fn(async () => answers.shift()!);
			vi.stubGlobal('fetch', fetcher);
			const sent = sendToAccount(bytesOf('page'));
			await vi.advanceTimersByTimeAsync(2000);
			expect(await sent).toEqual({ ok: 1 });
			expect(fetcher).toHaveBeenCalledTimes(2);
			vi.stubGlobal(
				'fetch',
				vi.fn(async () => Response.json({ message: 'Too many files' }, { status: 429 }))
			);
			await expect(sendToAccount(bytesOf('page'))).rejects.toThrow('Too many files');
		} finally {
			vi.useRealTimers();
			vi.unstubAllGlobals();
		}
	});
});
