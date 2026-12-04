// Walks through installing and publishing as the pretend account (MOCK_ACCOUNT=1, `pnpm dev`),
// and takes pictures of the signed-in pages:
//   node scripts/try-publish.mjs <folder-with-index.html> <out-dir>
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const base = process.env.BASE ?? 'http://127.0.0.1:5610';
const [folder, out = 'screenshots'] = process.argv.slice(2);
if (!folder) throw new Error('Give a folder to publish.');
mkdirSync(out, { recursive: true });
const PAPER_ACES = '/app/did:plc:257wekqxg4hyapkq6k47igmp/3n3nbvmmxj22k';
const log = (...args) => console.log(...args);

const browser = await chromium.launch({ headless: !process.env.HEADED });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
page.setDefaultTimeout(120_000);
page.setDefaultNavigationTimeout(120_000);
page.on('console', (m) => m.type() === 'error' && log('  console:', m.text().slice(0, 200)));
/** Does something that calls the server, and waits for the server's answer. */
const answered = async (act) => {
	const response = page.waitForResponse(
		(r) => r.url().includes('/_app/remote/') && r.request().method() === 'POST',
		{ timeout: 60_000 }
	);
	await act();
	return (await response).status();
};
const count = () =>
	page
		.locator('main header span')
		.filter({ hasText: /install/ })
		.last()
		.innerText();
const shot = (name, options = {}) =>
	page.screenshot({ path: join(out, `${name}.png`), fullPage: true, ...options });

// Sign in: the dialog, then the pretend account.
await page.goto(base + '/library', { waitUntil: 'networkidle' });
await page.getByRole('button', { name: 'Sign in' }).first().click();
await page.getByRole('dialog').waitFor();
await shot('sign-in-desktop-light', { fullPage: false });
await page.getByPlaceholder('Handle').fill('you.test');
await page.getByRole('dialog').getByRole('button', { name: 'Log in' }).click();
// Everything at once; posting to Bluesky left on.
await page.getByRole('button', { name: 'Continue to log in' }).click();
// Signed in: the account menu takes the place of "Sign in". (The pretend account keeps what
// an earlier run installed until the dev server restarts.)
await page.getByText('Sign in to see the mini-apps you installed.').waitFor({ state: 'detached' });
await page.waitForLoadState('networkidle');
log('library empty:', await page.getByText('Nothing installed yet').isVisible());
await shot('library-empty-desktop-light', { fullPage: false });

// Install: a double click writes one record, and the count goes up by one.
await page.goto(base + PAPER_ACES, { waitUntil: 'networkidle' });
const before = await count();
let writes = 0;
page.on('request', (r) => r.url().includes('/_app/remote/') && r.method() === 'POST' && writes++);
await answered(() => page.getByRole('button', { name: /^Install/ }).dblclick());
await page.getByRole('button', { name: 'Uninstall' }).waitFor();
log(
	'installs:',
	before.trim(),
	'->',
	(await count()).trim(),
	'| requests for a double click:',
	writes
);
await page.reload({ waitUntil: 'networkidle' });
log(
	'after reload:',
	(await count()).trim(),
	'| installed:',
	await page.getByRole('button', { name: 'Uninstall' }).isVisible()
);
await shot('app-installed-desktop-light');
for (const path of [
	'/app/did:plc:ngt5aq7vcho754rjsmrsi45c',
	'/app/did:plc:fivmz34azxgjafrk6ogns7k5'
]) {
	await page.goto(base + '/', { waitUntil: 'networkidle' });
	const href = await page.locator(`a[href^="${path}"]`).first().getAttribute('href');
	await page.goto(base + href, { waitUntil: 'networkidle' });
	await answered(() => page.getByRole('button', { name: /^Install/ }).click());
}
await page.goto(base + '/library', { waitUntil: 'networkidle' });
log('library:', await page.locator('main > div ul li a').count(), 'apps');
await shot('library-desktop-light', { fullPage: false });
await page.getByRole('button', { name: 'Edit' }).click();
await shot('library-edit-desktop-light', { fullPage: false });
await answered(() => page.getByRole('button', { name: /^Uninstall mu advent/ }).click());
await page.reload({ waitUntil: 'networkidle' });
log('library after uninstall:', await page.locator('main > div ul li a').count(), 'apps');

// Publish: the folder, the preview, and the record. Sign-in gave every permission.
await page.goto(base + '/new', { waitUntil: 'networkidle' });
await page.getByText('Choose folder').waitFor();
await page.waitForLoadState('networkidle');
await page.waitForTimeout(1500);
await shot('new-empty-desktop-light', { fullPage: false });
await page.locator('input[webkitdirectory]').setInputFiles(resolve(folder));
await page.getByLabel('Name', { exact: true }).waitFor();
log('prefilled name:', await page.getByLabel('Name', { exact: true }).inputValue());
// A folder without a manifest: a name is all it needs, and its icon is made from it.
if (!(await page.getByLabel('Name', { exact: true }).inputValue()))
	await page.getByLabel('Name', { exact: true }).fill('Zebra test');
await page.getByRole('button', { name: 'Run' }).click();
const ran = await page
	.getByText('Running')
	.waitFor({ timeout: 30_000 })
	.then(
		() => true,
		() => false
	);
log('preview running:', ran);
await page.waitForTimeout(2500);
await shot('new-preview-desktop-light');
await page.getByRole('button', { name: 'Publish' }).click();
await page.waitForURL(/published=1/, { timeout: 60_000 });
await page.waitForLoadState('networkidle');
log('published at', page.url());
log('offers to post it:', await page.getByText('Published. Post it?').isVisible());
await shot('published-desktop-light');
const published = page.url().split('?')[0];

await page.goto(published + '/edit', { waitUntil: 'networkidle' });
// The form takes input once the page has come alive.
await page.waitForTimeout(2000);
await page.getByLabel('Description').fill('Changed in the edit form.');
await shot('edit-desktop-light');
await page.getByRole('button', { name: 'Save' }).click();
await page.waitForURL((url) => !url.pathname.endsWith('/edit'));
await page.waitForLoadState('networkidle');
await page
	.getByText('Changed in the edit form.')
	.first()
	.waitFor({ timeout: 10_000 })
	.catch(() => {});
log(
	'same address after update:',
	page.url().split('?')[0] === published,
	'| new description shown:',
	await page.getByText('Changed in the edit form.').first().isVisible()
);
await page.goto(base + '/profile/did:plc:mockmockmockmockmockmock', { waitUntil: 'networkidle' });
log('on own page:', await page.locator('main > div ul li a').count());
await shot('own-profile-desktop-light', { fullPage: false });

await page.goto(published, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: 'Delete' }).click();
await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
await page.waitForURL(/\/profile\//);
const gone = await page.goto(published);
log('after delete:', gone.status());
await browser.close();
