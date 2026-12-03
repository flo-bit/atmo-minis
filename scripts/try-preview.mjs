// Runs a folder in the publish page's preview as the pretend account and prints what the
// mini-app's own page says: node scripts/try-preview.mjs <folder> [out.png]
import { chromium } from 'playwright';
import { resolve } from 'node:path';

const base = process.env.BASE ?? 'http://127.0.0.1:5610';
const [folder, out] = process.argv.slice(2);
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.addCookies([{ name: 'mock_account', value: '1', url: base }]);
const page = await context.newPage();
page.setDefaultTimeout(120_000);
await page.goto(base + '/new', { waitUntil: 'networkidle' });
if (await page.getByRole('button', { name: 'Allow publishing' }).isVisible())
	await page.getByRole('button', { name: 'Allow publishing' }).click();
await page.getByText('Choose folder').waitFor();
await page.waitForLoadState('networkidle');
await page.waitForTimeout(1500);
await page.locator('input[webkitdirectory]').setInputFiles(resolve(folder));
await page.getByRole('button', { name: 'Run' }).click();
await page.getByText('Running').waitFor();
await page.waitForTimeout(6000);
const inner = page
	.frames()
	.filter((f) => /webtil\.es$/.test(new URL(f.url() || 'about:blank').host))
	.at(-1);
console.log(
	'left out:',
	(
		await page
			.locator('text=Left out')
			.locator('..')
			.innerText()
			.catch(() => '')
	).replace(/\s+/g, ' ')
);
console.log('tile says:', (await inner?.locator('body').innerText())?.replace(/\s+/g, ' '));
if (out) await page.screenshot({ path: out });
await browser.close();
