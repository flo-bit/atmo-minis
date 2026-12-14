// node scripts/connected-playback.mjs (Node 24, Chromium, network to *.atmotiles.party)
// Only the index seed and public PLC/PDS responses are fixtures. No account or sign-in.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { encode } from '@atcute/cbor';
import { CODEC_DCBOR, create, toString } from '@atcute/cid';

const hash = async (value) => toString(await create(CODEC_DCBOR, encode(value)));
const scope = 'repo:app.bsky.actor.profile?action=read&repos=author&rkey=self';
const legacyHtml = '<!doctype html><h1>Playback fixture</h1>';
const html =
	legacyHtml +
	`<pre></pre><script type="module">
  import * as api from '/.well-known/web-tiles/atproto.js';
  const context = await new Promise(resolve => {api.addContextHandler(resolve);api.listen();});
  const get = repo => api.getRecord({ repo, collection:'app.bsky.actor.profile',rkey:'self' });
  const allowed = await get('author');
  const denied = await get('did:plc:aaaaaaaaaaaaaaaaaaaaaaaa');
  document.querySelector('h1').textContent = allowed.value?.value.displayName || allowed.result;
  document.querySelector('pre').textContent = JSON.stringify({ context, allowed, denied });
</script>`;
const dir = await mkdtemp(resolve(tmpdir(), 'connected-playback-'));
await using cleanup = new AsyncDisposableStack();
cleanup.defer(() => rm(dir, { recursive: true, force: true }));
for (const name of [
	'src',
	'static',
	'package.json',
	'tsconfig.json',
	'vite.config.ts',
	'wrangler.jsonc'
])
	await cp(name, resolve(dir, name), { recursive: true });
await symlink(resolve('node_modules'), resolve(dir, 'node_modules'));
await writeFile(resolve(dir, '.env'), 'MOCK_ACCOUNT=1\nVITE_PUBLIC_MINI_READS=1\n');
// Add a fixture route only to a disposable copy, using mockRepo's actual Contrail ingestion.
await mkdir(resolve(dir, 'src/routes/fixture'));
await writeFile(
	resolve(dir, 'src/routes/fixture/+server.js'),
	`
import { json } from '@sveltejs/kit';
import { mockRepo } from '#lib/server/mock.js';
import { buildManifest, buildRecord, manifestCid } from '#lib/publish/record.js';
export async function GET() {
  const repo = mockRepo([]);
  const records = [];
  for (const name of ['Connected', 'Legacy', 'Bad manifest']) {
    const source = name === 'Legacy' ? ${JSON.stringify(legacyHtml)} : ${JSON.stringify(html)};
    const src = await repo.upload(new TextEncoder().encode(source));
    const tile = buildManifest({ name, resources: { '/': { src, 'content-type': 'text/html' } },
      protocols: name === 'Legacy' ? undefined : { atproto: { scopes: [${JSON.stringify(scope)}] } } });
    const value = await buildRecord(tile);
    if (name === 'Bad manifest') value.cid = await manifestCid({ ...tile, name: 'Different' });
    const result = await repo.create(value.$type, value);
    records.push({ ...result, value });
  }
  await repo.changed(records.map(r => r.uri));
  return json({ did: repo.did, records });
}`
);
// Bundle ahead of seeding: an optimizer reload clears mockRepo's in-memory author.
const include = [
	'@svelte-atproto/oauth/server',
	'@svelte-atproto/oauth/server/stores/cloudflare',
	'@svelte-atproto/oauth/permissions',
	'@svelte-atproto/oauth/client',
	'@svelte-atproto/oauth/helper',
	'@atmo-dev/contrail',
	'@atcute/cbor',
	'@atcute/cid',
	'@atmo-dev/kit',
	'@atmo-dev/kit/richtext',
	'@atmo-dev/kit/tiles',
	'@atmo-dev/kit/tiles-data',
	'@sketchyicons/svelte',
	'@sketchyicons/svelte/icons/layout-grid',
	'@sketchyicons/svelte/icons/message-circle',
	'@atcute/lexicons/syntax',
	'valibot',
	'@atcute/atproto',
	'@dasl/tile-loader',
	'@dasl/tile-loader/at',
	'@dasl/tile-loader/guard',
	'@dasl/tile-loader/link',
	'@dasl/tile-loader/size'
];
const options = {
	cacheDir: '.cache',
	ssr: { optimizeDeps: { include } },
	// Local D1 writes must not trigger a page reload mid-play.
	server: {
		port: 0,
		hmr: false,
		watch: { ignored: ['**/.wrangler/**'] },
		fs: { allow: ['.', resolve('node_modules')] }
	}
};
await writeFile(
	resolve(dir, 'dev.mjs'),
	`
import { createServer } from 'vite';
const server = await createServer(${JSON.stringify(options)});
await server.listen();
process.send(server.resolvedUrls.local[0]);
`
);
const server = spawn(process.execPath, ['dev.mjs'], {
	cwd: dir,
	stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
	env: { ...process.env, CLOUDFLARE_CF_FETCH_ENABLED: 'false', WRANGLER_SEND_METRICS: 'false' }
});
const exit = once(server, 'exit');
cleanup.defer(async () => {
	server.kill();
	await exit;
});
const [base] = await Promise.race([
	once(server, 'message'),
	exit.then(() => {
		throw Error('Vite exited');
	})
]);
const seed = await fetch(base + 'fixture');
if (!seed.ok) throw Error(await seed.text());
const {
	did,
	records: [connected, legacy, bad]
} = await seed.json();
const profile = { $type: 'app.bsky.actor.profile', displayName: 'Publisher fixture' };
const author = {
	uri: `at://${did}/${profile.$type}/self`,
	value: profile,
	cid: await hash(profile)
};
const browser = await chromium.launch({
	chromiumSandbox: true,
	args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE *.atmotiles.party']
});
cleanup.defer(() => browser.close());
const page = await browser.newPage();
page.setDefaultTimeout(30000);
page.on('pageerror', (e) => console.error(e.message));
page.on('requestfailed', (r) => console.error(r.url(), r.failure()));
const checks = [],
	reads = [],
	modules = [];
page.on('response', (r) => {
	if (r.request().method() === 'POST') checks.push(r);
	if (r.url().endsWith('/.well-known/web-tiles/atproto.js')) modules.push(r);
});
const pds = 'https://fixture.social';
let served;
await page.route(/^https:\/\/(plc\.directory|fixture\.social)\//, async (route) => {
	const req = route.request();
	reads.push(req);
	const url = new URL(req.url());
	const args = Object.fromEntries(url.searchParams);
	if (url.href === `https://plc.directory/${did}`)
		return route.fulfill({
			json: {
				id: did,
				service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: pds }]
			}
		});
	if (url.pathname === '/xrpc/com.atproto.repo.getRecord' && args.repo === did) {
		const record = [served, author].find(
			(r) => r.uri === `at://${did}/${args.collection}/${args.rkey}`
		);
		if (record) return route.fulfill({ json: record });
	}
	if (
		url.pathname === '/xrpc/com.atproto.sync.getBlob' &&
		args.did === did &&
		args.cid === served.value.tile.resources['/'].src.ref.$link
	)
		return route.fulfill({
			body: served === legacy ? legacyHtml : html,
			contentType: 'application/octet-stream'
		});
	return route.abort();
});
const play = page.getByRole('button', { name: /^Play mini-app/ });
async function start(indexed, current = indexed) {
	served = current;
	checks.length = reads.length = modules.length = 0;
	const res = await page.goto(`${base}app/${did}/${indexed.uri.split('/').pop()}`, {
		waitUntil: 'networkidle'
	});
	if (!res.ok()) throw Error(await page.locator('body').innerText());
	await play.waitFor();
	assert.equal(checks.length + reads.length + modules.length, 0);
	const response =
		indexed !== legacy && page.waitForResponse((r) => r.request().method() === 'POST');
	await play.click();
	if (response) {
		const check = await response;
		assert(check.url().endsWith('/checkPlayback'));
		console.log(check.url(), await check.text());
		assert.equal(check.status(), 200);
		const text = await check.text();
		assert(text.includes(indexed.cid) && text.includes(indexed.value.cid));
	}
}
async function running(title) {
	const match = /^https:\/\/[a-z]{20}\.atmotiles\.party\/$/;
	const frame =
		page.frame({ url: match }) ??
		(await page.waitForEvent('framenavigated', (f) => match.test(f.url())));
	await frame.getByRole('heading', { name: title, exact: true }).waitFor();
	return frame;
}
async function stop() {
	await page.getByRole('button', { name: 'Stop mini-app' }).click();
	await play.waitFor();
	await page.locator('iframe').last().waitFor({ state: 'detached' });
	assert.equal(page.frames().length, 1);
}
try {
	await start(connected);
	const frame = await running(profile.displayName);
	const proof = JSON.parse(await frame.locator('pre').innerText());
	assert.equal(checks.length, 1);
	assert(page.frames().some((f) => f.url().startsWith('https://load.atmotiles.party/')));
	console.log(
		proof,
		reads.map((r) => r.url())
	);
	assert.equal(proof.context.author.did, did);
	assert.equal(proof.context.visitor, undefined);
	assert.deepEqual(proof.context.scopes, []);
	assert.equal(proof.context.describe.scopes[scope], 'ready');
	assert.equal(proof.allowed.result, 'ready');
	assert.deepEqual(proof.allowed.value, author);
	assert.equal(proof.denied.result, 'not-declared');
	assert.equal(modules[0]?.status(), 200);
	for (const r of reads) {
		assert.equal(r.method(), 'GET');
		const headers = await r.allHeaders();
		for (const name of ['authorization', 'cookie']) assert.equal(headers[name], undefined);
	}
	await stop();
	const value = { ...connected.value, createdAt: '2025-01-01T00:00:00.000Z' };
	for (const [indexed, current] of [
		[connected, { ...connected, value, cid: await hash(value) }],
		[bad, bad]
	]) {
		await start(indexed, current);
		await page.getByText('This mini-app has changed since it was posted.').waitFor();
		assert(reads.some((r) => r.url().includes('repo.getRecord')));
		assert(!reads.some((r) => r.url().includes('sync.getBlob')));
		assert.equal(modules.length, 0);
		console.log('Rejected', current.cid, current.value.cid);
	}
	await start(legacy);
	await running('Playback fixture');
	assert.equal(checks.length + modules.length, 0);
	await stop();
	console.log('Legacy Play and Stop passed');
} catch (error) {
	console.error(
		await page.locator('body').innerText(),
		page.frames().map((f) => f.url()),
		reads.map((r) => r.url())
	);
	throw error;
}
