import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { LayoutGrid } from '@sketchyicons/svelte/icons/layout-grid';
import { chromium } from 'playwright';

// The static preview image of every page without a picture of its own: the app's mark,
// wordmark and font, and hand-drawn grids. No app server or live data needed.
//   pnpm og:generate   → static/og.png (1200 × 630)
const kitRequire = createRequire(import.meta.resolve('@atmo-dev/kit'));
const font = await readFile(
	kitRequire.resolve('@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2')
);
const mark = await readFile(new URL('../src/lib/assets/favicon.svg', import.meta.url), 'utf8');

const paths = LayoutGrid.map(
	([tag, attributes]) =>
		`<${tag} ${Object.entries(attributes)
			.map(
				([name, value]) =>
					`${name}="${String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`
			)
			.join(' ')} />`
).join('');
// Stroke widths are in the icon's 24-unit grid, so large grids keep a pen-like line.
const grid = (className, width) =>
	`<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

const browser = await chromium.launch({
	executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined
});
try {
	const page = await browser.newPage({
		viewport: { width: 1200, height: 630 },
		deviceScaleFactor: 1
	});
	await page.setContent(`<!doctype html>
<html lang="en">
<meta charset="utf-8" />
<title>apps.atmo.tools</title>
<style>
	@font-face {
		font-family: Figtree;
		src: url(data:font/woff2;base64,${font.toString('base64')}) format('woff2');
		font-weight: 300 900;
	}
	* { box-sizing: border-box; }
	body { margin: 0; overflow: hidden; background: #111113; color: #fafafa; font-family: Figtree, sans-serif; }
	svg { position: absolute; }
	.logo { position: absolute; left: 76px; top: 100px; display: flex; align-items: center; gap: 14px; }
	.logo svg { position: static; width: 48px; height: 48px; }
	.wordmark { font-size: 42px; font-weight: 600; letter-spacing: -1.05px; line-height: 1; }
	.wordmark span { color: #a1a1aa; }
	h1 { position: absolute; left: 76px; top: 255px; margin: 0; font-size: 70px; line-height: 1.06; font-weight: 600; letter-spacing: -1.75px; }
	.near { left: 700px; top: 175px; width: 390px; color: #fafafa; }
	.far { left: 640px; top: 48px; width: 140px; color: #52525c; transform: rotate(-8deg); }
	.accent { left: 985px; top: 60px; width: 140px; color: #51a2ff; transform: rotate(10deg); }
</style>
<div class="logo">
	${mark}
	<div class="wordmark">apps<span>.atmo.tools</span></div>
</div>
<h1>Mini-apps for<br />the Atmosphere.</h1>
${grid('far', 0.9)}
${grid('near', 0.42)}
${grid('accent', 0.95)}
</html>`);
	await page.evaluate(() => document.fonts.ready);
	await page.screenshot({ path: new URL('../static/og.png', import.meta.url).pathname });
	console.log('Generated static/og.png (1200 × 630).');
} finally {
	await browser.close();
}
