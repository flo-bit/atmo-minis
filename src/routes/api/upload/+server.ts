import { error, json } from '@sveltejs/kit';
import { isBlobRef } from '#lib/publish/record.js';
import { BodyError, readBody } from '#lib/server/body.js';
import { overLimit } from '#lib/server/rate-limit.js';
import { needsSignIn } from '#lib/server/reauth.js';
import { viewer } from '#lib/server/repo.js';
import { MAX_FILE_BYTES } from '#lib/site.js';
import type { RequestHandler } from './$types';

/**
 * One file of a mini-app, on its way to the signed-in account's own server: the request body
 * is the file. Sent on as `application/octet-stream`, as `@dasl/atile` uploads, and answered
 * with the reference that server gave; the browser checks that it names the bytes it sent.
 * Nothing is kept here.
 */
/**
 * Uploads this isolate holds at once. Each holds up to 10 MiB while it arrives, and about as
 * much again while it is sent on: four stay well inside a Worker's 128 MB. One account holds at
 * most three of them (its browser sends three at a time), so that it cannot keep others out.
 */
const MAX_IN_FLIGHT = 4;
const MAX_IN_FLIGHT_PER_ACCOUNT = 3;
let inFlight = 0;
const perAccount = new Map<string, number>();

const busy = () =>
	Response.json(
		{ message: 'Busy. Trying again in a moment.' },
		{ status: 503, headers: { 'retry-after': '2', 'cache-control': 'no-store' } }
	);

export const POST: RequestHandler = async ({ request, url }) => {
	// Only this site's own pages upload. (A cross-site page could not send this content type
	// without a preflight, nor the session cookie; this says so outright.)
	if (request.headers.get('origin') !== url.origin) error(403, 'Forbidden');
	if (request.headers.get('content-type') !== 'application/octet-stream')
		error(415, 'Send the file as application/octet-stream');
	const repo = viewer();
	if (!(await repo.can('publish'))) needsSignIn('publish', await repo.can('post'));
	// A place is taken before anything else is awaited, and only then is the file counted: a
	// "busy, try again" costs nothing of the account's 300 a minute.
	const mine = perAccount.get(repo.did) ?? 0;
	if (inFlight >= MAX_IN_FLIGHT || mine >= MAX_IN_FLIGHT_PER_ACCOUNT) return busy();
	inFlight++;
	perAccount.set(repo.did, mine + 1);
	try {
		// 256 files make a mini-app, sent three at a time: 300 a minute is one and then some.
		if (await overLimit('UPLOAD_LIMIT', repo.did))
			error(429, 'Too many files at once. Try again in a minute.');
		let bytes: Uint8Array;
		try {
			bytes = await readBody(request, MAX_FILE_BYTES);
		} catch (cause) {
			if (!(cause instanceof BodyError)) throw cause;
			error(cause.status, cause.status === 413 ? 'A file can be 10 MiB at most.' : cause.message);
		}
		const blob = await repo.upload(bytes);
		if (!isBlobRef(blob)) error(502, 'Your account server did not store the file.');
		return json(blob, { headers: { 'cache-control': 'no-store' } });
	} finally {
		inFlight--;
		const left = (perAccount.get(repo.did) ?? 1) - 1;
		if (left) perAccount.set(repo.did, left);
		else perAccount.delete(repo.did);
	}
};
