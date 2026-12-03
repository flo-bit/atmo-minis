/** Why a body was refused, with the status to answer. */
export class BodyError extends Error {
	constructor(
		readonly status: 400 | 408 | 411 | 413,
		message: string
	) {
		super(message);
	}
}

/** How long a whole body may take to arrive. */
export const BODY_TIMEOUT_MS = 60_000;

/**
 * A request's body, whose length the request must declare, at most `max`. Only what has
 * arrived is held, chunk by chunk, and joined once at the end: a request that declares 10 MiB
 * and sends nothing holds nothing. Reading stops, and the rest of the stream is cancelled, as
 * soon as more arrives than was declared, or when the body is not all there within `timeoutMs`.
 */
export async function readBody(
	request: Request,
	max: number,
	{ timeoutMs = BODY_TIMEOUT_MS }: { timeoutMs?: number } = {}
): Promise<Uint8Array> {
	const declared = request.headers.get('content-length');
	if (declared === null) throw new BodyError(411, 'Send the file with its length.');
	if (!/^\d{1,10}$/.test(declared)) throw new BodyError(400, 'The file’s length is not a number.');
	const length = Number(declared);
	if (length > max) throw new BodyError(413, 'Too large.');
	if (length === 0 || !request.body) throw new BodyError(400, 'The file is empty.');
	const reader = request.body.getReader();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<never>((_, reject) => {
		timer = setTimeout(
			() => reject(new BodyError(408, 'The file took too long to arrive.')),
			timeoutMs
		);
	});
	const chunks: Uint8Array[] = [];
	let received = 0;
	try {
		for (;;) {
			const { done, value } = await Promise.race([reader.read(), late]);
			if (done) break;
			if (value.byteLength > length - received)
				throw new BodyError(400, 'The file is longer than its length said.');
			chunks.push(value);
			received += value.byteLength;
		}
	} catch (cause) {
		await reader.cancel().catch(() => {});
		throw cause;
	} finally {
		clearTimeout(timer);
	}
	if (received !== length) throw new BodyError(400, 'The file ended early.');
	if (chunks.length === 1) return chunks[0];
	const bytes = new Uint8Array(length);
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}
	return bytes;
}
