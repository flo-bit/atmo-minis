import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';

// The page head every page gets from the layout: the site's preview image where a page has
// no picture of its own, the page's own where it has one.
const state = vi.hoisted(() => ({
	page: {
		url: new URL('https://apps.atmo.tools/'),
		data: {} as Record<string, unknown>,
		state: {},
		error: null,
		status: 200
	}
}));
vi.mock('$app/state', () => ({ page: state.page }));
vi.mock('$app/navigation', () => ({
	beforeNavigate: () => {},
	goto: async () => {},
	preloadData: async () => ({})
}));

const { default: Layout } = await import('./+layout.svelte');
const { createRawSnippet } = await import('svelte');

const head = (data: Record<string, unknown>) => {
	state.page.data = data;
	return render(Layout, {
		props: {
			data: { viewer: null, ...data },
			children: createRawSnippet(() => ({ render: () => '<p>page</p>' }))
		} as never
	}).head;
};

describe('the link preview', () => {
	it('Home carries the site’s image, at its size, as a large card', () => {
		const html = head({ pageDescription: 'Mini-apps for your Atmosphere account.' });
		expect(html).toContain('<meta property="og:image" content="https://apps.atmo.tools/og.png"');
		expect(html).toContain('<meta property="og:image:width" content="1200"');
		expect(html).toContain('<meta property="og:image:height" content="630"');
		expect(html).toContain('<meta name="twitter:card" content="summary_large_image"');
	});

	it('a mini-app’s page keeps its own picture', () => {
		const own = 'https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:x/bafkrei@jpeg';
		const html = head({ pageTitle: 'Paper Aces', ogImage: own });
		expect(html).toContain(`<meta property="og:image" content="${own}"`);
		expect(html).not.toContain('og.png');
	});
});
