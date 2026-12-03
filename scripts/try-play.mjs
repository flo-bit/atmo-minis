// Presses Play on a published mini-app's page and reports what loaded before and after:
//   node scripts/try-play.mjs [out-dir]
import { chromium } from 'playwright';
import { join } from 'node:path';

const base = process.env.BASE ?? 'http://127.0.0.1:5610';
const out = process.argv[2];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(120_000);
const hosts = new Set();
page.on('request', (r) => hosts.add(new URL(r.url()).host));
await page.goto(base + '/app/did:plc:257wekqxg4hyapkq6k47igmp/3n3nbvmmxj22k', {
	waitUntil: 'networkidle'
});
console.log('before Play:', [...hosts].sort().join(', '));
hosts.clear();
await page.getByRole('button', { name: /^Play mini-app/ }).click();
await page.getByRole('button', { name: 'Stop mini-app' }).waitFor();
await page.locator('iframe').first().waitFor();
await page.waitForTimeout(12_000);
console.log('after Play:', [...hosts].sort().join(', '));
console.log('loading shown:', await page.getByText('Loading…').isVisible());
console.log(
	'frames:',
	page
		.frames()
		.map((f) => new URL(f.url() || 'about:blank').host)
		.join(', ')
);
if (out) await page.screenshot({ path: join(out, 'app-playing-desktop-light.png') });
await page.goto(base + '/', { waitUntil: 'networkidle' });
console.log('frames after leaving:', page.frames().length);
await browser.close();
