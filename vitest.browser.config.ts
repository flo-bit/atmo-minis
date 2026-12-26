import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { playwright } from '@vitest/browser-playwright';
import type { BrowserCommand } from 'vitest/node';
import { fileURLToPath } from 'node:url';

// Components in a real browser (`pnpm test:browser`). SvelteKit's own modules and the remote
// functions a component calls are stood in for: each spec mocks what it needs.
const fixture = (path: string) =>
	fileURLToPath(new URL(`./src/test/browser/${path}`, import.meta.url));

// The composer as two files, as a build makes several of it: the second fails, as with a lost
// connection, until it is served.
const composer = '/src/test/browser/composer/nested.ts';
const COMPOSER_ROOT = '**/components/PostComposer.svelte*';
const COMPOSER_NESTED = `**${composer}*`;
let failed = 0;
const failComposer: BrowserCommand<[]> = async ({ context }) => {
	failed = 0;
	await context.route(COMPOSER_ROOT, (route) =>
		route.fulfill({
			contentType: 'text/javascript',
			body: `export { default } from '${composer}';`
		})
	);
	await context.route(COMPOSER_NESTED, (route) => {
		failed++;
		return route.abort();
	});
};
const composerFailures: BrowserCommand<[]> = () => failed;
const serveComposer: BrowserCommand<[]> = ({ context }) => context.unroute(COMPOSER_NESTED);
/** The real composer again: spec files can share the browser context. */
const restoreComposer: BrowserCommand<[]> = async ({ context }) => {
	await context.unroute(COMPOSER_ROOT);
	await context.unroute(COMPOSER_NESTED);
};

declare module 'vitest/browser' {
	interface BrowserCommands {
		failComposer: () => Promise<void>;
		composerFailures: () => Promise<number>;
		serveComposer: () => Promise<void>;
		restoreComposer: () => Promise<void>;
	}
}

export default defineConfig({
	plugins: [
		svelte({
			compilerOptions: {
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			}
		}),
		tailwindcss()
	],
	optimizeDeps: {
		exclude: ['cloudflare:workers'],
		include: [
			'@sketchyicons/svelte',
			'@sketchyicons/svelte/icons/layout-grid',
			'@sketchyicons/svelte/icons/message-circle',
			'valibot'
		]
	},
	server: { preTransformRequests: false },
	resolve: {
		dedupe: ['svelte'],
		alias: {
			'#lib': fileURLToPath(new URL('./src/lib', import.meta.url)),
			'$app/state': fixture('app.svelte.ts'),
			'$app/navigation': fixture('app.svelte.ts'),
			'$app/env': fixture('env.ts')
		}
	},
	test: {
		expect: { requireAssertions: true },
		include: ['src/**/*.browser.spec.ts'],
		browser: {
			enabled: true,
			provider: playwright(),
			instances: [
				{ browser: 'chromium' },
				// WebKit alone keeps a failed import: what is about that runs there too.
				{ browser: 'webkit', include: ['src/**/*.stuck.browser.spec.ts'] }
			],
			commands: { failComposer, composerFailures, serveComposer, restoreComposer },
			headless: true,
			viewport: { width: 1280, height: 900 }
		}
	}
});
