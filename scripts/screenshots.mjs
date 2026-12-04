// Pictures of every page, phone and desktop, light and dark, from the running dev server:
//   node scripts/screenshots.mjs <out-dir> [name ...]
// With MOCK_ACCOUNT=1 in .env the signed-in pages are taken as the pretend account.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const base = process.env.BASE ?? 'http://127.0.0.1:5610';
const [out = 'screenshots', ...only] = process.argv.slice(2);
mkdirSync(out, { recursive: true });

const PAPER_ACES = '/app/did:plc:257wekqxg4hyapkq6k47igmp/3n3nbvmmxj22k';
const pages = [
	['home', '/'],
	['home-category', '/?category=games'],
	// A card pressed: the mini-app's sheet over the list.
	['sheet', '/', 'card'],
	['app', PAPER_ACES],
	['author', '/profile/flo-bit.dev'],
	['search', '/search?q=game'],
	['search-category', '/search?category=games'],
	['library-signed-out', '/library'],
	['new-signed-out', '/new'],
	['terms', '/terms'],
	['privacy', '/privacy'],
	['imprint', '/imprint'],
	['not-found', '/app/did:plc:257wekqxg4hyapkq6k47igmp/nothing']
];
// SIGNED_IN=1: the pages of the pretend account instead (MOCK_ACCOUNT=1 in .env).
const signedIn = [
	['library-signed-in', '/library'],
	['new-signed-in', '/new'],
	['app-signed-in', PAPER_ACES],
	['home-signed-in', '/'],
	['sheet-signed-in', '/', 'card']
];
const sizes = [
	['desktop', { width: 1440, height: 900 }, 1],
	['phone', { width: 390, height: 844 }, 2]
];

const browser = await chromium.launch();
for (const [device, viewport, deviceScaleFactor] of sizes)
	for (const colorScheme of ['light', 'dark']) {
		const context = await browser.newContext({ viewport, deviceScaleFactor, colorScheme });
		if (process.env.SIGNED_IN)
			await context.addCookies([{ name: 'mock_account', value: '1', url: base }]);
		const page = await context.newPage();
		for (const [name, path, press] of process.env.SIGNED_IN ? signedIn : pages) {
			if (only.length && !only.includes(name)) continue;
			await page.goto(base + path, { waitUntil: 'networkidle' });
			// Pictures further down load when they come into view.
			if (press === 'card') {
				await page.locator('main ul a[href^="/app/"]').first().click();
				await page.getByRole('dialog').getByRole('link', { name: 'Open' }).waitFor();
				await page.waitForLoadState('networkidle');
			}
			const whole = device === 'desktop' && !name.startsWith('home') && !press;
			if (whole) {
				await page.evaluate(async () => {
					for (let y = 0; y < document.body.scrollHeight; y += 600) {
						scrollTo(0, y);
						await new Promise((resolve) => setTimeout(resolve, 80));
					}
					scrollTo(0, 0);
				});
				await page.waitForLoadState('networkidle');
			}
			await page.screenshot({
				path: join(out, `${name}-${device}-${colorScheme}.png`),
				fullPage: whole
			});
		}
		await context.close();
	}
await browser.close();
