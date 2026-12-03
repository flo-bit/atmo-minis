import type { Tile } from '@dasl/tile-loader';
import type { guardFocus, guardScroll } from '@dasl/tile-loader/guard';

/** How long the preview runs on in a tab nobody is looking at. */
export const HIDDEN_MS = 30_000;

type Guards = { guardFocus: typeof guardFocus; guardScroll: typeof guardScroll };

/**
 * What Kit's player does for a published mini-app, for the preview of a folder, which is code
 * from anywhere too: the keyboard goes into it only when the author takes it there, its moves of
 * the page are taken back and presses are kept off what they slid under the pointer, a preview
 * that keeps doing either is stopped (a `stopped` event on the tile), and one left running in a
 * tab nobody looks at is stopped after `HIDDEN_MS`. Gives back what ends all of it.
 */
export function guardPreview(
	guards: Guards,
	tile: Tile,
	frame: HTMLIFrameElement,
	{
		name,
		onHidden,
		doc = document
	}: { name: string; onHidden: () => void; doc?: Pick<Document, 'visibilityState'> & EventTarget }
): () => void {
	// `patch`: the page's own scrolling (taking the cover picture scrolls the preview into view)
	// says so, and is left alone.
	const scrolling = guards.guardScroll(tile, frame, { own: 'patch' });
	const focusing = guards.guardFocus(tile, frame, {
		enterLabel: `Use the keyboard in ${name.trim() || 'the preview'}`
	});
	let away: ReturnType<typeof setTimeout> | undefined;
	const watch = () => {
		clearTimeout(away);
		away = doc.visibilityState === 'visible' ? undefined : setTimeout(onHidden, HIDDEN_MS);
	};
	doc.addEventListener('visibilitychange', watch);
	return () => {
		clearTimeout(away);
		doc.removeEventListener('visibilitychange', watch);
		focusing.stop();
		scrolling.stop();
	};
}
