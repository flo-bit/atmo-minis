import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { Copy as CopyIcon } from '@sketchyicons/svelte';
import Copy from './Copy.svelte';

const uri = 'at://did:plc:257wekqxg4hyapkq6k47igmp/ing.dasl.masl/3n3nbvmmxj22k';

describe('Copy at-URI', () => {
	it('copies exactly the record’s URI, and says so for a moment', async () => {
		const writeText = vi.fn(async () => {});
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		render(Copy, { text: uri, label: 'Copy at-URI', icon: CopyIcon });
		await page.getByRole('button', { name: 'Copy at-URI' }).click();
		expect(writeText).toHaveBeenCalledExactlyOnceWith(uri);
		await expect.element(page.getByRole('button', { name: 'Copied' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Copy at-URI' })).toBeVisible();
	});
});
