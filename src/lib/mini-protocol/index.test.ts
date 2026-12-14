import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fileCid, manifestCid } from '../publish/record.js';
import { attachPreviewReads, attachPublicReads } from './index.js';

const repo = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
const web = 'did:web:author.example.org';
const collection = 'org.example.entry';
const other = 'net.example.music.track';
const args = { repo, collection, rkey: 'today' };
const uri = `at://${repo}/${collection}/today`;
const literal = `repo:${collection}?action=read&repos=${repo}&rkey=today`;
const author = `repo:${other}?action=read&repos=author`;
const image = new Uint8Array([255, 216, 255, 42]);
const cid = await fileCid(image);
const blob = { $type: 'blob', ref: { $link: cid }, size: image.length, mimeType: 'image/jpeg' };
const value = { $type: collection, embeds: [{ photos: [blob] }] };
const record = { uri, value, cid: await manifestCid(value) };
const pds = 'https://pds.example.org';
const doc = (id = repo, serviceEndpoint = pds) =>
	Response.json({
		id,
		service: [{ id: `${id}#atproto_pds`, type: 'AtprotoPersonalDataServer', serviceEndpoint }]
	});
const network = vi.fn<typeof fetch>();

beforeEach(() => {
	vi.stubGlobal('window', {});
	vi.stubGlobal('fetch', network.mockReset());
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function run(scopes?: string[], publisher?: string, attach = attachPublicReads) {
	const controller = new AbortController();
	const sendProtocol = vi.fn();
	const tile = Object.assign(new EventTarget(), {
		manifest: {
			name: 'Test',
			resources: {},
			...(scopes && { protocols: { atproto: { scopes } } })
		},
		sendProtocol
	});
	attach(tile, controller.signal, publisher);
	const emit = (kind: string, payload?: unknown, protocol = 'atproto') =>
		tile.dispatchEvent(Object.assign(new Event('protocol'), { protocol, kind, payload }));
	const request = (id: string, op: string, args: unknown) => emit('request', { id, op, args });
	const replies = () => sendProtocol.mock.calls.map((call) => call[2]);
	const answer = async (id: string) =>
		vi.waitUntil(() => replies().find((payload) => payload.id === id), { interval: 1 });
	return { controller, emit, request, replies, answer, sendProtocol };
}

it('uses the signed-in DID for both preview roles only, without giving extra permissions', async () => {
	const preview = run([author], repo, attachPreviewReads);
	preview.emit('ready');
	const context = preview.replies()[0];
	expect(context.author.did).toBe(repo);
	expect(context.visitor.did).toBe(repo);
	expect(context.scopes).toEqual([]);
	expect(context.describe.scopes[author]).toBe('ready');
	preview.request('a1', 'getRecord', args);
	expect((await preview.answer('a1')).result).toBe('not-declared');
	expect(network).not.toHaveBeenCalled();
	const playback = run([author], repo);
	playback.emit('ready');
	expect(playback.replies()[0]).not.toHaveProperty('visitor');
});

it('leaves legacy runs alone and never invents a folder author or visitor', () => {
	const legacy = run();
	legacy.emit('ready');
	expect(legacy.replies()).toEqual([]);
	const { emit, request, replies, sendProtocol } = run(
		[literal, author],
		undefined,
		attachPreviewReads
	);
	emit('records-ready');
	emit('ready', {}, 'data');
	expect(replies()).toEqual([]);
	request('a1', 'getRecord', args);
	emit('ready');
	emit('ready');
	const context = {
		scopes: [],
		spaces: {},
		params: { repo },
		describe: {
			scopes: { [literal]: 'ready', [author]: 'not-offered' },
			unauthenticated: 'not-offered'
		}
	};
	expect(replies()).toEqual([
		{ id: 'a1', result: 'not-offered' },
		{ ...context, rev: 1 },
		{ ...context, rev: 2 }
	]);
	request('a2', 'listRecords', { repo: 'author', collection: other });
	emit('access-request', { id: 'a3' });
	expect(sendProtocol).toHaveBeenLastCalledWith('atproto', 'access-result', {
		id: 'a3',
		result: 'not-offered'
	});
	expect(network).not.toHaveBeenCalled();
});

it('resolves a pinned web author, accepts keyword and DID, preserves opaque pagination and verifies arbitrary collections', async () => {
	const song = { $type: other, title: 'Test' };
	const track = { uri: `at://${web}/${other}/1`, value: song, cid: await manifestCid(song) };
	const page = { records: [track], cursor: 'a+/&b=' };
	network
		.mockResolvedValueOnce(doc(web))
		.mockResolvedValueOnce(Response.json(page))
		.mockResolvedValueOnce(Response.json({ records: [] }));
	const { emit, request, replies, answer } = run([literal, author], web);
	emit('ready');
	expect(replies()[0].author).toEqual({ did: web, handle: 'handle.invalid' });
	expect(replies()[0].describe.scopes[author]).toBe('ready');
	expect(network).not.toHaveBeenCalled();
	request('a1', 'listRecords', { repo: 'author', collection: other, limit: 1 });
	expect(await answer('a1')).toEqual({ id: 'a1', result: 'ready', value: page });
	request('a2', 'listRecords', {
		repo: web,
		collection: other,
		cursor: page.cursor,
		reverse: true
	});
	expect((await answer('a2')).value).toEqual({ records: [] });
	expect(network.mock.calls[0][0]).toBe('https://author.example.org/.well-known/did.json');
	const url = new URL(String(network.mock.calls[2][0]));
	expect(url.origin + url.pathname).toBe(`${pds}/xrpc/com.atproto.repo.listRecords`);
	expect(Object.fromEntries(url.searchParams)).toEqual({
		repo: web,
		collection: other,
		cursor: page.cursor,
		limit: '20',
		reverse: 'true'
	});
	for (const [, init] of network.mock.calls)
		expect(init).toMatchObject({
			credentials: 'omit',
			redirect: 'error',
			referrerPolicy: 'no-referrer',
			cache: 'no-store'
		});
});

it('accepts a pinned record and rechecks its nested image citation against the current PLC record', async () => {
	network
		.mockResolvedValueOnce(doc())
		.mockResolvedValueOnce(Response.json(record))
		.mockResolvedValueOnce(Response.json(record))
		.mockResolvedValueOnce(
			new Response(image, { headers: { 'content-type': 'application/octet-stream' } })
		);
	const { emit, request, answer } = run([literal]);
	emit('ready');
	request('a1', 'getRecord', { uri, cid: record.cid });
	request('a1', 'getRecord', args);
	expect((await answer('a1')).value).toEqual(record);
	request('a2', 'getBlob', { uri, cid });
	const result = await answer('a2');
	expect(result.value.type).toBe('image/jpeg');
	expect(new Uint8Array(await result.value.arrayBuffer())).toEqual(image);
	expect(network).toHaveBeenCalledTimes(4);
	expect(network.mock.calls[0][0]).toBe(`https://plc.directory/${repo}`);
	expect(String(network.mock.calls[1][0])).toContain(`&cid=${record.cid}`);
	expect(String(network.mock.calls[2][0])).not.toContain('&cid=');
	expect(String(network.mock.calls[3][0])).toContain('com.atproto.sync.getBlob?did=');
});

it('denies scope widening, malformed arguments, omitted repositories and non-read operations before transport', () => {
	const { emit, request, replies } = run([literal, author]);
	emit('ready');
	for (const [i, arg] of [
		{ ...args, repo: 'author' },
		{ ...args, repo: 'self' },
		{ ...args, repo: web },
		{ ...args, rkey: 'other' },
		{ ...args, collection: other },
		{ ...args, url: pds },
		{ uri, repo },
		{ uri: uri + '?a' },
		{ uri, cid: 'bad' }
	].entries())
		request(`g${i}`, 'getRecord', arg);
	for (const [i, arg] of [
		{ repo, collection },
		{ collection },
		{ repo, collection, limit: 101 },
		{ repo, collection, cursor: 'x'.repeat(1025) }
	].entries())
		request(`l${i}`, 'listRecords', arg);
	request('b', 'getBlob', { uri: uri + 'x', cid });
	request('w', 'createRecord', args);
	expect(
		replies()
			.slice(1)
			.map((r) => r.result)
	).toEqual(['not-offered', ...Array(13).fill('not-declared'), 'not-offered']);
	expect(network).not.toHaveBeenCalled();
});

it('fails a page as a whole on wrong URIs, bad record CIDs, long cursors or excess records', async () => {
	const { emit, request, answer } = run([`repo:${collection}?action=read&repos=${repo}`]);
	emit('ready');
	network.mockResolvedValueOnce(doc());
	for (const [i, page] of [
		{ records: [{ ...record, uri: `at://${web}/${collection}/today` }] },
		{ records: [{ ...record, value: { ...value, extra: true } }] },
		{ records: [record, record] },
		{ records: [], cursor: 'a'.repeat(1025) }
	].entries()) {
		network.mockResolvedValueOnce(Response.json(page));
		request(`a${i}`, 'listRecords', { repo, collection, limit: 1 });
		expect(await answer(`a${i}`)).toEqual({ id: `a${i}`, result: 'failed' });
	}
});

it('bounds requests for the entire mount even across repeated handshakes', async () => {
	const { emit, request, answer } = run([literal]);
	emit('ready');
	for (let i = 0; i < 64; i++) request(`d${i}`, 'listRecords', { repo, collection });
	emit('ready');
	request('a1', 'getRecord', args);
	expect(await answer('a1')).toEqual({ id: 'a1', result: 'not-offered' });
	expect(network).not.toHaveBeenCalled();
});

it('does not follow unsafe PDS endpoints, mismatched DID documents or redirects', async () => {
	for (const response of [
		doc(web),
		doc(repo, 'https://127.0.0.1'),
		doc(repo, pds + '/extra'),
		doc(repo, 'http://example.org'),
		Response.redirect(pds)
	]) {
		network.mockReset().mockResolvedValueOnce(response);
		const { emit, request, answer } = run([literal]);
		emit('ready');
		request('a1', 'getRecord', args);
		expect((await answer('a1')).result).toBe('failed');
		expect(network).toHaveBeenCalledTimes(1);
	}
});

it('rejects changed or oversized records, nonmembers and incorrect image bytes', async () => {
	const changed = { $type: collection, caption: 'No image' };
	for (const [i, response] of [
		Response.json({ ...record, uri: uri + 'x' }),
		Response.json({ ...record, value: changed }),
		Response.json({ uri, value: changed, cid: await manifestCid(changed) }),
		new Response(' '.repeat(1048577), { headers: { 'content-type': 'application/json' } }),
		Response.json(record)
	].entries()) {
		network
			.mockReset()
			.mockResolvedValueOnce(doc())
			.mockResolvedValueOnce(response)
			.mockResolvedValueOnce(
				new Response(new Uint8Array([255, 216, 255, 0]), {
					headers: { 'content-type': 'image/jpeg' }
				})
			);
		const { emit, request, answer } = run([literal]);
		emit('ready');
		request('a1', 'getBlob', { uri, cid });
		expect((await answer('a1')).result).toBe('failed');
		expect(network).toHaveBeenCalledTimes(i === 4 ? 3 : 2);
	}
});

it('stops in-flight requests and never dispatches a late result after teardown', async () => {
	const pending = Promise.withResolvers<Response>();
	network.mockReturnValueOnce(pending.promise);
	const { emit, request, controller, replies } = run([literal]);
	emit('ready');
	request('a1', 'getRecord', args);
	controller.abort();
	expect(network.mock.calls[0][1]?.signal?.aborted).toBe(true);
	pending.resolve(doc());
	await new Promise((resolve) => setTimeout(resolve, 0));
	emit('ready');
	expect(replies()).toHaveLength(1);
	expect(network).toHaveBeenCalledTimes(1);
});

it('settles even if fetch ignores the deadline and refuses excess parallel requests', async () => {
	const timeout = new AbortController();
	vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
	network.mockImplementation(() => new Promise(() => {}));
	const { emit, request, answer } = run([literal]);
	emit('ready');
	for (let i = 1; i <= 7; i++) request(`a${i}`, 'getRecord', args);
	// Six concurrent requests share one pending DID lookup. The seventh fails before timeout.
	expect(network).toHaveBeenCalledTimes(1);
	expect((await answer('a7')).result).toBe('failed');
	timeout.abort();
	for (let i = 1; i <= 6; i++) expect((await answer(`a${i}`)).result).toBe('failed');
});
