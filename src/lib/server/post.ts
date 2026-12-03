import { error } from '@sveltejs/kit';
import { isBlobRef } from '../publish/record.js';
import { linkCard } from '../post.js';
import { POST } from '../site.js';
import type { TileDetail } from '../tile.js';
import type { Verdict } from '../moderation.js';
import { needsSignIn } from './reauth.js';
import type { Repo } from './repo.js';

// A Bluesky post about a mini-app, from the signed-in account, with the mini-app's link card.

/** Bluesky refuses a link card's picture above 1,000,000 bytes. */
export const THUMB_BYTES = 1_000_000;
export const MAX_GRAPHEMES = 300;

export type Facet = {
	index: { byteStart: number; byteEnd: number };
	features: ({ $type: string } & Record<string, unknown>)[];
};
export type PostInput = { text: string; facets: Facet[]; languages?: string[]; card: boolean };

/** Only a mini-app nothing covers: a covered or locked one is not posted from here. */
export const mayPost = (verdict: Verdict) => verdict.action === 'allow';

/** The picture of the card from Bluesky's image CDN, as JPEG bytes; undefined when there is none. */
export async function cardPicture(
	url: string | undefined,
	fetch: typeof globalThis.fetch
): Promise<Uint8Array | undefined> {
	if (!url?.startsWith('https://cdn.bsky.app/')) return undefined;
	const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
	const length = Number(response.headers.get('content-length') ?? 0);
	if (
		!response.ok ||
		response.headers.get('content-type') !== 'image/jpeg' ||
		length > THUMB_BYTES
	) {
		await response.body?.cancel();
		return undefined;
	}
	const bytes = new Uint8Array(await response.arrayBuffer());
	return bytes.byteLength <= THUMB_BYTES ? bytes : undefined;
}

/**
 * Writes the post. `card` false: the author removed the card in the composer, and it is not
 * added back. A card picture that cannot be had or uploaded leaves the card without one.
 */
export async function writePost(
	repo: Repo,
	input: PostInput,
	found: { tile: TileDetail; verdict: Verdict },
	picture: () => Promise<Uint8Array | undefined>
) {
	if (!mayPost(found.verdict)) error(403, 'This mini-app cannot be posted.');
	if (!(await repo.can('post'))) needsSignIn('post');
	if (!input.text.trim() && !input.card) error(400, 'Write something first.');
	if ([...new Intl.Segmenter().segment(input.text)].length > MAX_GRAPHEMES)
		error(400, `A post is ${MAX_GRAPHEMES} characters at most.`);
	let thumb: unknown;
	if (input.card) {
		try {
			const bytes = await picture();
			if (bytes) thumb = await repo.uploadImage(bytes, 'image/jpeg');
		} catch (cause) {
			console.warn('[post] card picture left out', cause);
		}
	}
	const record = {
		$type: POST,
		text: input.text,
		...(input.facets.length ? { facets: input.facets } : {}),
		...(input.languages?.length ? { langs: input.languages } : {}),
		createdAt: new Date().toISOString(),
		...(input.card
			? {
					embed: {
						$type: 'app.bsky.embed.external',
						external: { ...linkCard(found.tile), ...(isBlobRef(thumb) ? { thumb } : {}) }
					}
				}
			: {})
	};
	return repo.create(POST, record);
}
