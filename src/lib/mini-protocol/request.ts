import { isNsid, isRecordKey } from '@atcute/lexicons/syntax';

export const object = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;

export const cursorOk = (value: unknown): value is string =>
	typeof value === 'string' &&
	value.length > 0 &&
	value.length <= 1024 &&
	!/[\ud800-\udfff]/u.test(value);

type Target = { repo: string; collection: string };
export type Read = Target &
	(
		| { op: 'listRecords'; limit: number; cursor?: string; reverse?: boolean }
		| { op: 'getRecord'; rkey: string; cid?: string }
		| { op: 'getBlob'; rkey: string; cid: string }
	);

export function parseRead(
	op: unknown,
	args: Record<string, unknown>,
	author?: string
): Read | undefined {
	const { uri, cid, limit = 20, cursor, reverse } = args;
	let { repo, collection, rkey } = args;
	const only = (...keys: string[]) => Object.keys(args).every((key) => keys.includes(key));
	if (uri !== undefined) {
		if (typeof uri !== 'string' || uri.length > 2048 || !only('uri', 'cid')) return;
		const match = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(uri);
		if (!match) return;
		[, repo, collection, rkey] = match;
	}
	if (repo === 'author') repo = author;
	if (typeof repo !== 'string' || !isNsid(collection)) return;
	if (op === 'listRecords') {
		if (
			!only('repo', 'collection', 'limit', 'cursor', 'reverse') ||
			typeof limit !== 'number' ||
			!Number.isInteger(limit) ||
			limit < 1 ||
			limit > 100 ||
			(cursor !== undefined && !cursorOk(cursor)) ||
			(reverse !== undefined && typeof reverse !== 'boolean')
		)
			return;
		return { op, repo, collection, limit, cursor, reverse };
	}
	if (!isRecordKey(rkey) || (uri === undefined && !only('repo', 'collection', 'rkey', 'cid')))
		return;
	if (op === 'getBlob' && typeof cid === 'string' && /^bafkrei[a-z2-7]{52}$/.test(cid))
		return { op, repo, collection, rkey, cid };
	if (
		op === 'getRecord' &&
		(cid === undefined || (typeof cid === 'string' && /^bafyrei[a-z2-7]{52}$/.test(cid)))
	)
		return { op, repo, collection, rkey, cid };
}
