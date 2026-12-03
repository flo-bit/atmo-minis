import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { playwright } from '@vitest/browser-playwright';
import { fileURLToPath } from 'node:url';

// Components in a real browser (`pnpm test:browser`). SvelteKit's own modules and the remote
// functions a component calls are stood in for: each spec mocks what it needs.
const fixture = (path: string) =>
	fileURLToPath(new URL(`./src/test/browser/${path}`, import.meta.url));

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
			instances: [{ browser: 'chromium' }],
			headless: true,
			viewport: { width: 1280, height: 900 }
		}
	}
});
