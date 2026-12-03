/** Why a body was refused, with the status to answer. */
export class BodyError extends Error {
	constructor(
		readonly status: 400 | 411 | 413,
		message: string
	) {
		super(message);
	}
}

/**
 * A request's body, read into one buffer of the length the request declared, which must be
 * there and at most `max`. Reading stops, and the rest of the stream is cancelled, as soon as
 * more arrives than was declared: nothing past `max` is ever held in memory.
 */
export async function readBody(request: Request, max: number): Promise<Uint8Array> {
	const declared = request.headers.get('content-length');
	if (declared === null) throw new BodyError(411, 'Send the file with its length.');
	if (!/^\d{1,10}$/.test(declared)) throw new BodyError(400, 'The file’s length is not a number.');
	const length = Number(declared);
	if (length > max) throw new BodyError(413, 'Too large.');
	if (length === 0 || !request.body) throw new BodyError(400, 'The file is empty.');
	const bytes = new Uint8Array(length);
	let filled = 0;
	const reader = request.body.getReader();
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		if (value.byteLength > length - filled) {
			await reader.cancel().catch(() => {});
			throw new BodyError(400, 'The file is longer than its length said.');
		}
		bytes.set(value, filled);
		filled += value.byteLength;
	}
	if (filled !== length) throw new BodyError(400, 'The file ended early.');
	return bytes;
}
