import { goto, preloadData } from '$app/navigation';
import { createTileHost } from '@atmo-dev/kit/tiles';
import { LOAD_DOMAIN } from './site.js';

export const ui = $state({ login: false });

/** One loader for the app, and one mini-app running at a time. */
export const tileHost = createTileHost({ loadDomain: LOAD_DOMAIN, maxRunning: 1 });

export const count = (n: number) =>
	n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);

/**
 * A card's press opens the mini-app's sheet over the list it is in, at the mini-app's own address
 * (Back closes it). The sheet is made of what its page loads, so anything the page would not
 * simply show (a covered one, an error, a redirect) goes to the page instead, as does a press
 * that asks for a new tab.
 */
export async function openPreview(event: MouseEvent, href: string) {
	if (event.defaultPrevented || event.button !== 0) return;
	if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
	event.preventDefault();
	const loaded = await preloadData(href).catch(() => undefined);
	if (loaded?.type === 'loaded' && loaded.status === 200 && !loaded.data.warning)
		await goto(href, {
			shallow: true,
			state: { preview: loaded.data as App.PageState['preview'] }
		});
	else await goto(href);
}
