import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { encode } from '@atcute/cbor';
import { CODEC_DCBOR, CODEC_RAW, create, toString } from '@atcute/cid';
const fileCid = async (bytes) => toString(await create(CODEC_RAW, bytes));
const manifestCid = async (record) => toString(await create(CODEC_DCBOR, encode(record)));

const live = process.argv.includes('--live');
const signedIn = process.argv.includes('--signed-in');
if (signedIn && live) throw Error('The local mock account requires fixture data');
const lately = signedIn || process.argv.includes('--lately');
if (lately && !live && !signedIn) throw Error('Use --lately with --live or --signed-in');
let folder;
const path = '/.well-known/web-tiles/atproto.js';
const repo = signedIn ? 'did:plc:mockmockmockmockmockmock' : 'did:plc:257wekqxg4hyapkq6k47igmp';
const browser = await chromium.launch({
	chromiumSandbox: true,
	args: [
		`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE *.atmotiles.party${live ? ', EXCLUDE npmx.social, EXCLUDE plc.directory' : ''}`
	]
});
try {
	const page = await browser.newPage({ viewport: { width: 1250, height: 860 } });
	page.setDefaultTimeout(45000);
	page.on('pageerror', (e) => console.error(e.message));
	page.on('requestfailed', (r) => console.error(r.url(), r.failure()));
	const reads = [];
	const modules = [];
	page.on('response', (r) => {
		if (r.url().endsWith(path)) modules.push(r);
	});
	page.on('request', (r) => {
		if (['npmx.social', 'plc.directory'].includes(new URL(r.url()).hostname)) reads.push(r);
	});
	if (!live) {
		await page.route('https://plc.directory/**', (route) =>
			route.fulfill({
				json: {
					id: repo,
					service: [
						{
							id: '#atproto_pds',
							type: 'AtprotoPersonalDataServer',
							serviceEndpoint: 'https://npmx.social'
						}
					]
				}
			})
		);
		const bytes = await page.screenshot({
			type: 'jpeg',
			clip: { x: 0, y: 0, width: 16, height: 16 }
		});
		const record = async (value, key) => ({
			uri: `at://${repo}/${value.$type}/${key}`,
			cid: await manifestCid(value),
			value
		});
		const profile = await record(
			{
				$type: 'app.bsky.actor.profile',
				displayName: 'Sample profile',
				description: 'Fixture only.',
				avatar: {
					$type: 'blob',
					ref: { $link: await fileCid(bytes) },
					mimeType: 'image/jpeg',
					size: bytes.length
				}
			},
			'self'
		);
		const post = await record(
			{ $type: 'app.bsky.feed.post', text: 'Example post', createdAt: '2026-01-02T00:00:00Z' },
			'3n4ldwq3iisx2'
		);
		await page.route('https://npmx.social/**', (route) => {
			const method = new URL(route.request().url()).pathname.split('.').pop();
			if (method === 'getBlob') return route.fulfill({ body: bytes, contentType: 'image/jpeg' });
			const collection = new URL(route.request().url()).searchParams.get('collection');
			return route.fulfill({
				json:
					method === 'getRecord'
						? profile
						: { records: collection === post.value.$type ? [post] : [] }
			});
		});
	}
	if (signedIn)
		await page
			.context()
			.addCookies([
				{ name: 'mock_account', value: 'install.publish', url: 'http://127.0.0.1:5610' }
			]);
	const response = await page.goto('http://127.0.0.1:5610/new');
	await page.waitForLoadState('networkidle');
	if (!response.ok() || !(await page.locator('[webkitdirectory]').count()))
		throw Error((await page.locator('body').innerText()).slice(0, 700));
	if (lately && !signedIn) {
		folder = await mkdtemp(resolve(tmpdir(), 'minis-lately-'));
		await cp(resolve('examples/lately'), folder, { recursive: true });
		const manifest = resolve(folder, 'manifest.json');
		await writeFile(
			manifest,
			(await readFile(manifest, 'utf8')).replaceAll('repos=author', `repos=${repo}`)
		);
	}
	await page
		.locator('[webkitdirectory]')
		.setInputFiles(folder ?? resolve(signedIn ? 'examples/lately' : 'examples/field-card'));
	const button = (name) => page.getByRole('button', { name, exact: true });
	await button('Run').waitFor();
	assert.equal(reads.length, 0);
	assert.equal(modules.length, 0);
	if (!signedIn) assert.equal(await button('Publish').count(), 0);
	await button('Run').click();
	await page.getByText('Running', { exact: true }).or(page.getByRole('alert')).first().waitFor();
	const frame = page
		.frames()
		.find((f) => /^https:\/\/[a-z]{20}\.atmotiles\.party\/$/.test(f.url()));
	assert(
		frame,
		JSON.stringify(page.frames().map((f) => f.url())) + (await page.locator('body').innerText())
	);
	if (lately) await frame.locator('#status').waitFor({ state: 'detached' });
	else
		await frame
			.locator('section:visible')
			.or(frame.getByText('Public profile unavailable.'))
			.waitFor();
	console.log(
		frame.url(),
		await frame.locator('h1').innerText(),
		reads.map((r) => r.url())
	);
	const module = modules.find((r) => r.url() === new URL(frame.url()).origin + path);
	assert.equal(module?.status(), 200);
	const digest = createHash('sha256')
		.update(await module.body())
		.digest('hex');
	console.log({ digest });
	assert.equal(digest, '0fc67a081f32ab431b14dda5c52ae16ee336230fc2fd9c0e1627f8e82cd11bd6');
	await frame.locator('img:visible').first().waitFor();
	await frame
		.locator('img')
		.evaluateAll((images) => Promise.all(images.map((img) => img.decode())));
	assert(await frame.locator('article').count());
	if (!live) assert.equal(await frame.locator('article p').innerText(), 'Example post');
	const proof = await frame.evaluate(async (path) => {
		const api = await import(path);
		const context = await new Promise((resolve) => api.addContextHandler(resolve));
		const denied = await api.getRecord({
			repo: 'author',
			collection: 'org.example.undeclared',
			rkey: 'self'
		});
		return { context, denied };
	}, path);
	assert.equal(proof.context.author?.did, signedIn ? repo : undefined);
	assert.equal(proof.context.visitor?.did, signedIn ? repo : undefined);
	assert.deepEqual(proof.context.scopes, []);
	assert.equal(proof.context.params.repo, signedIn ? undefined : repo);
	assert.equal(proof.denied.result, signedIn ? 'not-declared' : 'not-offered');
	assert(reads.some((r) => new URL(r.url()).hostname === 'plc.directory'));
	if (!lately)
		assert.equal(reads.filter((r) => new URL(r.url()).hostname === 'npmx.social').length, 4);
	for (const request of reads) {
		assert.equal(request.method(), 'GET');
		const headers = await request.allHeaders();
		for (const key of ['authorization', 'cookie', 'referer']) assert.equal(headers[key], undefined);
	}
	const screenshot = `node_modules/${lately ? 'lately' : 'field'}-${live ? 'live' : 'fixture'}.png`;
	await page.locator('iframe[title=Preview]').screenshot({ path: screenshot });
	if (lately) {
		await frame.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
		await page
			.locator('iframe[title=Preview]')
			.screenshot({ path: 'node_modules/lately-more.png' });
	}
	await page.evaluate(() => {
		window.wipes = [];
		window.addEventListener('message', (event) => {
			if (
				event.origin === 'https://load.atmotiles.party' &&
				typeof event.data?.payload?.wiped === 'boolean'
			)
				window.wipes.push(event.data.payload.wiped);
		});
	});
	await button('Stop').click();
	await page.waitForFunction(() => window.wipes.length >= 2);
	assert.deepEqual(await page.evaluate(() => window.wipes), [true, true]);
	assert(frame.isDetached());
	console.log('Verified', proof, screenshot);
} finally {
	await browser.close();
	if (folder) await rm(folder, { recursive: true, force: true });
}
