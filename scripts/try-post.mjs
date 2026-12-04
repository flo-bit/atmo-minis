// Sign-in's permission list, posting a mini-app, and signing in again without a permission, with
// the pretend account (MOCK_ACCOUNT=1 in .env); pictures of the dialog and the composer:
//   node scripts/try-post.mjs <out-dir>
// Nothing is posted anywhere: the pretend account's records stay in the dev server's memory.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const base = process.env.BASE ?? 'http://127.0.0.1:5610';
const [out = 'screenshots'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const APP = '/app/did:plc:257wekqxg4hyapkq6k47igmp/3n3nbvmmxj22k';
const sizes = [
	['desktop', { width: 1440, height: 900 }, 1],
	['phone', { width: 390, height: 844 }, 2]
];
const browser = await chromium.launch();

async function signIn(page, { posting }) {
	await page.goto(base + APP, { waitUntil: 'networkidle' });
	await page.getByRole('button', { name: 'Sign in' }).first().click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('combobox').or(dialog.getByRole('textbox')).first().fill('you.test');
	await dialog.getByRole('button', { name: /^log in$/i }).click();
	await dialog.getByRole('heading', { name: 'Requested permissions' }).waitFor();
	const box = dialog.getByRole('checkbox', { name: 'Post to Bluesky' });
	assert.equal(await box.isChecked(), true, 'posting is on by default');
	if (!posting) await box.click();
	return dialog;
}

for (const [device, viewport, deviceScaleFactor] of sizes)
	for (const colorScheme of ['light', 'dark']) {
		const context = await browser.newContext({ viewport, deviceScaleFactor, colorScheme });
		const page = await context.newPage();
		const name = (what) => join(out, `${what}-${device}-${colorScheme}.png`);

		// The permission list, then signed in with posting on.
		const dialog = await signIn(page, { posting: true });
		await page.screenshot({ path: name('sign-in-permissions') });
		await dialog.getByRole('button', { name: 'Continue to log in' }).click();
		// Signed in, the page comes back with the button.
		await page.getByRole('button', { name: 'Post', exact: true }).waitFor();
		await page.waitForLoadState('networkidle');
		const cookie = (await context.cookies()).find((c) => c.name === 'mock_account');
		assert.equal(cookie?.value, 'install.publish.post');

		// The composer, prefilled.
		await page.getByRole('button', { name: 'Post', exact: true }).click();
		const composer = page;
		await composer.getByText('This will be posted on Bluesky.').waitFor();
		const text = await composer.locator('[contenteditable="true"]').first().innerText();
		assert.match(
			text,
			/Paper Aces\s+https:\/\/apps\.atmo\.tools\/app\/did:plc:257wekqxg4hyapkq6k47igmp\/3n3nbvmmxj22k/
		);
		await page.waitForTimeout(800);
		await page.screenshot({ path: name('composer') });

		if (device === 'desktop' && colorScheme === 'light') {
			// Posted (into the pretend account's memory).
			await composer.getByRole('button', { name: 'Post', exact: true }).click();
			await page.getByRole('button', { name: 'Posted' }).waitFor();

			// Posting switched off: the button offers to sign in again.
			await context.clearCookies();
			const again = await signIn(page, { posting: false });
			await again.getByRole('button', { name: 'Continue to log in' }).click();
			await page.getByRole('button', { name: 'Post', exact: true }).waitFor();
			await page.waitForLoadState('networkidle');
			assert.equal(
				(await context.cookies()).find((c) => c.name === 'mock_account')?.value,
				'install.publish'
			);
			await page.getByRole('button', { name: 'Post', exact: true }).click();
			await page.getByRole('button', { name: 'Sign in again' }).waitFor();
			await page.screenshot({ path: name('post-switched-off') });

			// A session from before: install only. Publishing offers to sign in again.
			await context.clearCookies();
			await context.addCookies([{ name: 'mock_account', value: '1', url: base }]);
			await page.goto(base + '/new', { waitUntil: 'networkidle' });
			await page.getByRole('button', { name: 'Sign in again to publish' }).waitFor();
			await page.screenshot({ path: name('publish-signed-in-before') });
			await page.getByRole('button', { name: 'Sign in again to publish' }).click();
			await page
				.getByRole('button', { name: 'Sign in again to publish' })
				.waitFor({ state: 'detached' });
			await page.waitForLoadState('networkidle');
			// Signed in again with everything; posting kept off, as it was.
			assert.equal(
				(await context.cookies()).find((c) => c.name === 'mock_account')?.value,
				'install.publish'
			);
			await page
				.getByRole('button', { name: /choose a folder|folder/i })
				.first()
				.waitFor();
		}
		await context.close();
	}
await browser.close();
console.log('ok');
