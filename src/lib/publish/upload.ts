import { fileCid, verifyUploaded, type BlobRef } from './record.js';

// Sends a mini-app's files to the author's account, a few at a time, and remembers what is
// there: a run that failed part-way is continued, not started over.

export type Pending = {
	resource: string;
	size: number;
	read: () => Promise<Uint8Array>;
};

export type Progress = { files: number; bytes: number; reused: number };

type Send = (bytes: Uint8Array) => Promise<unknown>;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The app's own upload endpoint: the request body is the file. A server busy with other uploads
 * says how long to wait (503 with Retry-After); that is waited out, a few times.
 */
export const sendToAccount: Send = async (bytes) => {
	for (let attempt = 1; ; attempt++) {
		const response = await fetch('/api/upload', {
			method: 'POST',
			headers: { 'content-type': 'application/octet-stream' },
			body: bytes as Uint8Array<ArrayBuffer>
		});
		const after = Number(response.headers.get('retry-after'));
		if (response.status === 503 && attempt < 5 && after > 0 && after <= 10) {
			await wait(after * 1000);
			continue;
		}
		if (!response.ok) {
			const body = (await response.json().catch(() => ({}))) as App.Error;
			// Kept as a remote function's error is, so the form handles both alike.
			throw Object.assign(new Error(body.message || `Upload failed (${response.status}).`), {
				status: response.status,
				body
			});
		}
		return response.json();
	}
};

export const CONCURRENCY = 3;

/**
 * Makes sure every file is on the account's server and fills `done` with the reference for
 * each. A file already in `done`, or among `existing` (by the CID of its bytes and its size)
 * and still on the account's server (`confirm`), is not sent. Throws at the first failure, once
 * the uploads under way have ended; calling it again with the same `done` continues.
 */
export async function uploadAll(
	files: Pending[],
	done: Map<string, BlobRef>,
	{
		existing = {},
		confirm = async () => true,
		send = sendToAccount,
		onprogress
	}: {
		existing?: Record<string, BlobRef>;
		/**
		 * Whether the account's server has the file: one of its records naming it does not make
		 * it so (an account moved from another server can be missing some).
		 */
		confirm?: (cid: string) => Promise<boolean>;
		send?: Send;
		onprogress?: (progress: Progress) => void;
	} = {}
): Promise<void> {
	const progress: Progress = { files: 0, bytes: 0, reused: 0 };
	const todo: Pending[] = [];
	for (const file of files) {
		if (done.has(file.resource)) {
			progress.files++;
			progress.bytes += file.size;
		} else todo.push(file);
	}
	onprogress?.({ ...progress });
	let failure: unknown;
	const worker = async () => {
		for (;;) {
			const file = todo.shift();
			if (!file || failure) return;
			try {
				const bytes = await file.read();
				const cid = await fileCid(bytes);
				const there = existing[cid];
				if (there && there.size === bytes.length && (await confirm(cid).catch(() => false))) {
					done.set(file.resource, there);
					progress.reused++;
				} else {
					const ours = { cid, size: bytes.length };
					done.set(file.resource, verifyUploaded(file.resource, ours, await send(bytes)));
				}
				progress.files++;
				progress.bytes += file.size;
				onprogress?.({ ...progress });
			} catch (cause) {
				failure ??= cause;
			}
		}
	};
	await Promise.all(Array.from({ length: CONCURRENCY }, worker));
	if (failure) throw failure;
}
