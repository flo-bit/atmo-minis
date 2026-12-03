import { error, json } from '@sveltejs/kit';
import { isBlobRef } from '#lib/publish/record.js';
import { viewer } from '#lib/server/repo.js';
import { MAX_FILE_BYTES } from '#lib/site.js';
import type { RequestHandler } from './$types';

/**
 * One file of a mini-app, on its way to the signed-in account's own server: the request body
 * is the file. Sent on as `application/octet-stream`, as `@dasl/atile` uploads, and answered
 * with the reference that server gave; the browser checks that it names the bytes it sent.
 * Nothing is kept here.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	// Only this site's own pages upload. (A cross-site page could not send this content type
	// without a preflight, nor the session cookie; this says so outright.)
	if (request.headers.get('origin') !== url.origin) error(403, 'Forbidden');
	if (request.headers.get('content-type') !== 'application/octet-stream')
		error(415, 'Send the file as application/octet-stream');
	const repo = viewer();
	if (!(await repo.can('publish'))) error(403, 'Publishing needs your permission first.');
	if (Number(request.headers.get('content-length')) > MAX_FILE_BYTES)
		error(413, 'A file can be 10 MiB at most.');
	const bytes = new Uint8Array(await request.arrayBuffer());
	if (bytes.length > MAX_FILE_BYTES) error(413, 'A file can be 10 MiB at most.');
	if (!bytes.length) error(400, 'The file is empty.');
	const blob = await repo.upload(bytes);
	if (!isBlobRef(blob)) error(502, 'Your account server did not store the file.');
	return json(blob, { headers: { 'cache-control': 'no-store' } });
};
