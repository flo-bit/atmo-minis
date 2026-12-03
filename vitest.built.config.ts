import { defineConfig } from 'vitest/config';

// Tests of the built Worker, run by `pnpm test:built` after a build.
export default defineConfig({
	test: {
		include: ['test/built/**/*.test.ts'],
		testTimeout: 60_000,
		expect: { requireAssertions: true }
	}
});
