import assert from 'node:assert/strict';
import dns from 'node:dns';
import { readdir, readFile } from 'node:fs/promises';
import { Socket } from 'node:net';

// Before importing Terrarium, Miniflare or any application modules.
process.env.CLOUDFLARE_CF_FETCH_ENABLED = 'false';
process.env.WRANGLER_SEND_METRICS = 'false';
delete process.env.MODERATOR_DIDS;
const connect = Socket.prototype.connect;
const lookup = dns.lookup;
function loopback(host) {
	if (host) assert(['127.0.0.1', '::1', 'localhost'].includes(host), `Not loopback: ${host}`);
}
Socket.prototype.connect = function (...args) {
	const [options, host] = Array.isArray(args[0]) ? args[0] : args;
	if (typeof options === 'number') loopback(typeof host === 'string' && host);
	else if (!options?.path) loopback(options?.host);
	return connect.apply(this, args);
};
dns.lookup = function (host, ...args) {
	loopback(host);
	return lookup.call(this, host, ...args);
};

const { createTerrarium } = await import('@saeris/terrarium');
const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');
const { Contrail, createIngestEvent, ingestRecords, recordTimeUs } =
	await import('@atmo-dev/contrail');
const { TileMothership } = await import('@dasl/tile-loader');
const { ATTileLoader, recordCid } = await import('@dasl/tile-loader/at');
const { config, createAppIndexes } = await import('../../src/lib/contrail.config.ts');
const { getTile } = await import('../../src/lib/server/tiles.ts');
const { fromInput } = await import('../../src/lib/publish/folder.ts');
const { selectFiles } = await import('../../src/lib/publish/files.ts');
const { parseManifest } = await import('../../src/lib/publish/manifest.ts');
const { editProtocols } = await import('../../src/lib/publish/protocols.ts');
const { uploadAll } = await import('../../src/lib/publish/upload.ts');
const { buildManifest, buildRecord, manifestCid } = await import('../../src/lib/publish/record.ts');

await using cleanup = new AsyncDisposableStack();
const lab = cleanup.use(await createTerrarium());
const { endpoint, did, handle, password, engine } = await lab.createAccount({ name: 'author' });
assert.equal(engine, 'cirrus');
assert.equal(endpoint, 'https://author.terrarium.test');
const target = { repo: did, collection: 'ing.dasl.masl', rkey: '3mceykgxbkk2r' };
const uri = `at://${did}/${target.collection}/${target.rkey}`;

async function post(method, body, token) {
	const bytes = body instanceof Uint8Array;
	const headers = { 'content-type': bytes ? 'application/octet-stream' : 'application/json' };
	if (token) headers.authorization = `Bearer ${token}`;
	const response = await lab.fetch(
		new Request(`${endpoint}/xrpc/com.atproto.${method}`, {
			method: 'POST',
			headers,
			redirect: 'error',
			body: bytes ? body : JSON.stringify(body)
		})
	);
	assert.equal(response.status, 200, method);
	return response.json();
}
const session = await post('server.createSession', { identifier: handle, password });
assert.equal(session.did, did);

const mf = new Miniflare(
	convertV4MiniflareOptions({
		modules: true,
		script: 'export default {}',
		cf: false,
		d1Databases: ['DB'],
		outboundService: () => Response.error()
	})
);
cleanup.defer(() => mf.dispose());
const db = await mf.getD1Database('DB');
if (db[Symbol.dispose]) cleanup.use(db);
const contrail = new Contrail({ ...config, jetstreams: ['https://jetstream.terrarium.test'] });
await contrail.init(db);
await createAppIndexes(db);

const host = new TileMothership();
host.addLoader(
	new ATTileLoader({
		plcUrl: lab.plcUrl,
		destinations: { pds: (value) => value === endpoint && value },
		fetch: (url, init) => {
			assert(url === `${lab.plcUrl}/${did}` || new URL(url).origin === endpoint);
			return lab.fetch(new Request(url, { ...init, headers: {}, redirect: 'error' }));
		}
	})
);

const folder = new URL('./fixture/', import.meta.url);
const sources = await fromInput(
	await Promise.all(
		(await readdir(folder)).map(
			async (name) => new File([await readFile(new URL(name, folder))], name)
		)
	)
);
const { files, problems } = selectFiles(sources);
assert.deepEqual(problems, []);
const read = (path) => sources.find((file) => file.path === path).read();
const input = parseManifest(
	new TextDecoder().decode(await read('manifest.json')),
	new Set(files.map((file) => file.resource))
);
const protocols = {
	atproto: { scopes: ['repo:app.bsky.actor.profile?action=read&repos=author&rkey=self'] },
	example: { nested: [true, null, 4] }
};
assert.deepEqual(input.protocols, protocols);
const uploaded = new Map();
await uploadAll(
	files.map((file) => ({ ...file, read: () => read(file.path) })),
	uploaded,
	{
		send: async (bytes) => (await post('repo.uploadBlob', bytes, session.accessJwt)).blob
	}
);
const resources = Object.fromEntries(
	files.map(({ resource, contentType }) => [
		resource,
		{
			src: uploaded.get(resource),
			'content-type': contentType
		}
	])
);

async function publish(record, swapRecord) {
	const next = Promise.withResolvers();
	using _subscription = lab.jetstream.subscribe(
		{ wantedDids: [did], wantedCollections: [target.collection], kinds: ['commit'] },
		(event, seq) => next.resolve({ event, seq })
	);
	const written = await post(
		'repo.putRecord',
		{ ...target, record, swapRecord },
		session.accessJwt
	);
	assert.equal(written.uri, uri);
	const response = await lab.fetch(
		new Request(`${endpoint}/xrpc/com.atproto.repo.getRecord?${new URLSearchParams(target)}`, {
			redirect: 'error'
		})
	);
	assert.equal(response.status, 200);
	const raw = await response.json();
	assert.equal(raw.uri, uri);
	assert.equal(raw.cid, written.cid);
	assert.equal(raw.cid, await recordCid(raw.value));
	assert.deepEqual(raw.value, record);
	assert.equal(raw.value.cid, await manifestCid(raw.value.tile));
	assert.deepEqual(raw.value.tile.protocols, protocols);

	// Feed the real Cirrus commit into Contrail's common admission and projection path.
	const { event, seq } = await Promise.race([
		next.promise,
		new Promise((_, reject) => {
			AbortSignal.timeout(10000).onabort = () => reject(Error('No local Jetstream commit'));
		})
	]);
	const { commit, time_us } = event;
	assert.equal(commit.operation, swapRecord ? 'update' : 'create');
	assert.equal(commit.cid, raw.cid);
	assert.deepEqual(commit.record, raw.value);
	const mutation = createIngestEvent({
		...commit,
		did: event.did,
		value: commit.record,
		timeUs: recordTimeUs(commit.record, commit.collection, contrail.config, time_us),
		source: {
			id: 'jetstream',
			epoch: config.orderedSource.epoch,
			time_us,
			revision: commit.rev,
			cursor: String(seq)
		}
	});
	const result = await ingestRecords(db, [mutation], contrail.config);
	assert.equal(result.accepted.length, 1, JSON.stringify(result.dropped));
	const { records } = await contrail.query('tile', { did }, db);
	assert.equal(records.length, 1);
	assert.equal(records[0].cid, raw.cid);
	assert.deepEqual(JSON.parse(records[0].record), raw.value);
	const { tile } = await getTile({ contrail, db }, did, target.rkey, {
		authors: async () => new Map([[did, { did, handle, state: 'known', labels: [] }]])
	});
	assert.equal(tile.uri, uri);
	assert.equal(tile.cid, raw.cid);
	assert.equal(tile.readManifestCid, raw.value.cid);
	assert.equal(tile.name, record.tile.name);
	const loaded = await host.loadTile(tile.uri, { cid: tile.cid });
	assert.equal(loaded.cid, raw.cid);
	assert.equal(loaded.manifestCid, tile.readManifestCid);
	assert.deepEqual(loaded.manifest.protocols, protocols);
	const page = await loaded.resolvePath('/');
	assert.equal(page.status, 200);
	assert.deepEqual(new Uint8Array(page.body), await read('index.html'));
	console.log(
		commit.operation,
		JSON.stringify({
			uri,
			record: tile.cid,
			manifest: loaded.manifestCid,
			protocols: loaded.manifest.protocols
		})
	);
	return raw;
}

const first = await publish(await buildRecord(buildManifest({ ...input, resources })));
const edited = buildManifest({
	name: 'Renamed',
	resources: first.value.tile.resources,
	protocols: editProtocols(first.value.tile.protocols, { atproto: input.protocols.atproto })
});
const second = await publish(await buildRecord(edited, new Date(first.value.createdAt)), first.cid);
assert.notEqual(second.cid, first.cid);
assert.notEqual(second.value.cid, first.value.cid);
assert.equal(second.value.createdAt, first.value.createdAt);
await assert.rejects(host.loadTile(uri, { cid: first.cid }), { code: 'record-changed' });
console.log('Pinned stale version refused.');
