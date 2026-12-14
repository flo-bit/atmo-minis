import { isDid, isNsid, isRecordKey } from '@atcute/lexicons/syntax';

export class PublishError extends Error {}

export type Protocols = Record<string, unknown> & {
	atproto?: { signIn?: 'optional'; scopes: string[] };
};

const object = (value: unknown): value is Record<string, unknown> =>
	!!value &&
	typeof value === 'object' &&
	[Object.prototype, null].includes(Object.getPrototypeOf(value));

// A deliberately small import profile. Do not normalize permission strings or infer grants.
export function readScope(scope: unknown) {
	if (typeof scope !== 'string' || scope.length > 512) return;
	const match = /^repo:([^?]+)\?action=read&repos=([^&]+)(?:&rkey=([^&]+))?$/.exec(scope);
	if (!match) return;
	const [, collection, repo, rkey] = match;
	if (!isNsid(collection) || (repo !== 'author' && !isDid(repo))) return;
	if (rkey !== undefined && !isRecordKey(rkey)) return;
	return { collection, repo, rkey };
}

/** Keep opaque siblings intact or refuse the whole edit. No typed AT JSON, special JS
 * properties, non-integer numbers, cycles, or unbounded structures. */
export function checkedProtocols(value: unknown): Protocols | undefined {
	if (value === undefined) return;
	let remaining = 512;
	function safe(item: unknown, depth: number): boolean {
		if (--remaining < 0 || depth > 8) return false;
		if (typeof item === 'string') return item.length <= 2048 && !/[\ud800-\udfff]/u.test(item);
		if (Array.isArray(item)) return item.length <= 64 && item.every((v) => safe(v, depth + 1));
		if (object(item))
			return Object.entries(item).every(
				([key, v]) =>
					/^[a-zA-Z0-9._:-]{1,128}$/.test(key) &&
					!['__proto__', 'constructor', 'prototype'].includes(key) &&
					safe(v, depth + 1)
			);
		return item === null || typeof item === 'boolean' || Number.isSafeInteger(item);
	}
	if (
		!object(value) ||
		!safe(value, 0) ||
		new TextEncoder().encode(JSON.stringify(value)).length > 8192
	)
		throw new PublishError('Unsupported manifest protocols. Use plain JSON up to 8 KiB.');
	const entry = value.atproto;
	if (
		entry !== undefined &&
		(!object(entry) ||
			Object.keys(entry).some((k) => k !== 'signIn' && k !== 'scopes') ||
			(entry.signIn !== undefined && entry.signIn !== 'optional') ||
			!Array.isArray(entry.scopes) ||
			entry.scopes.length > 16 ||
			!Array.from(entry.scopes).every(readScope) ||
			new Set(entry.scopes).size !== entry.scopes.length)
	)
		throw new PublishError(
			'Check protocols.atproto in the manifest. Use optional sign-in and explicit public reads for author or a DID.'
		);
	return value as Protocols;
}

export function editProtocols(previous: unknown, replacement: unknown) {
	const before = checkedProtocols(previous);
	const next = checkedProtocols(replacement);
	return before && next ? checkedProtocols({ ...before, ...next }) : (next ?? before);
}
