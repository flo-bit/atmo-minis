import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import { fileURLToPath } from 'node:url';
import { DEV_PORT } from './src/lib/site.ts';

export default defineConfig({
	// Sign-in returns to this exact address, so Vite must not pick another port.
	server: { host: '127.0.0.1', port: DEV_PORT, strictPort: true },
	resolve: {
		alias: process.env.VITEST
			? {
					'cloudflare:workers': fileURLToPath(new URL('./src/test/cloudflare.ts', import.meta.url))
				}
			: {},
		dedupe: ['svelte']
	},
	// The server runs in workerd. Without `node`, packages that offer a Node build beside a
	// portable one (the Jetstream client's `ws` transport) resolve to the latter.
	ssr: {
		resolve: { conditions: ['workerd', 'worker', 'module', 'development|production'] },
		// One copy of SvelteKit on the server. Prebundled, its `error()` makes errors of another
		// class than the one the running server knows, and every 404 comes out as a 500.
		optimizeDeps: { exclude: ['@sveltejs/kit'] }
	},
	plugins: [
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter(),
			experimental: { remoteFunctions: true }
		})
	],
	test: {
		expect: { requireAssertions: true },
		environment: 'node',
		include: ['src/**/*.test.ts']
	}
});
