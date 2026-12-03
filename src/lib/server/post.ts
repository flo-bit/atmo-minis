import { error } from '@sveltejs/kit';
import { isBlobRef } from '../publish/record.js';
import { facetsFor, linkCard, type Facet } from '../post.js';
import { POST, tileUri } from '../site.js';
import type { TileDetail } from '../tile.js';
import { verdict as judge, type Author, type Verdict } from '../moderation.js';
import { needsSignIn } from './reauth.js';
import type { Repo } from './repo.js';

// A Bluesky post about a mini-app, from the signed-in account, with the mini-app's link card.

/** Bluesky refuses a link card's picture above 1,000,000 bytes. */
export const THUMB_BYTES = 1_000_000;
export const MAX_GRAPHEMES = 300;

export type { Facet };
export type PostInput = { text: string; facets: Facet[]; languages?: string[]; card: boolean };

export type Postable = { verdict: Verdict; author: Author; labels: readonly string[] };

/**
 * Only a mini-app nothing covers, and one anybody may see: a covered or locked one is not
 * posted from here, nor one its author shows signed-in readers only (`!no-unauthenticated`): a
 * post and its card are public.
 */
export const mayPost = ({ verdict, author, labels }: Postable) =>
	verdict.action === 'allow' &&
	judge(author, labels, { signedIn: false, context: 'page' }).action === 'allow';

const CDN = 'https://cdn.bsky.app';

/**
 * The picture of the card from Bluesky's image CDN, as JPEG bytes; undefined when there is none.
 * From that host only, with no redirect followed, and read only up to the limit.
 */
export async function cardPicture(
	url: string | undefined,
	fetch: typeof globalThis.fetch
): Promise<Uint8Array | undefined> {
	if (!url || !URL.canParse(url) || new URL(url).origin !== CDN) return undefined;
	const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
	const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
	const length = Number(response.headers.get('content-length') ?? 0);
	if (response.status !== 200 || type !== 'image/jpeg' || length > THUMB_BYTES || !response.body) {
		await response.body?.cancel();
		return undefined;
	}
	const chunks: Uint8Array[] = [];
	let received = 0;
	const reader = response.body.getReader();
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		received += value.byteLength;
		if (received > THUMB_BYTES) {
			await reader.cancel();
			return undefined;
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(received);
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}
	return bytes;
}

/**
 * Writes the post. `card` false: the author removed the card in the composer, and it is not
 * added back. A card picture that cannot be had or uploaded leaves the card without one.
 */
export async function writePost(
	repo: Repo,
	input: PostInput,
	found: Postable & { tile: TileDetail },
	picture: () => Promise<Uint8Array | undefined>
) {
	// Its author could not be checked: nothing of it goes out until it can.
	if (found.verdict.action === 'cover')
		error(503, 'This mini-app cannot be shown right now. Try again in a moment.');
	if (!mayPost(found)) error(403, 'This mini-app cannot be posted.');
	if (!(await repo.can('post'))) needsSignIn('post');
	if (!input.text.trim() && !input.card) error(400, 'Write something first.');
	if ([...new Intl.Segmenter().segment(input.text)].length > MAX_GRAPHEMES)
		error(400, `A post is ${MAX_GRAPHEMES} characters at most.`);
	const facets = facetsFor(input.text, input.facets);
	const { did, rkey, cid } = found.tile;
	// The pointer mu (and Kit's `parseTilePointer`) reads off the card to play the mini-app in
	// place: a strongRef with the repo by DID. The app view leaves it out of its view; readers
	// take it from the record.
	const pointer = { uri: tileUri(did, rkey), ...(cid ? { cid } : {}) };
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
		...(facets.length ? { facets } : {}),
		...(input.languages?.length ? { langs: input.languages } : {}),
		createdAt: new Date().toISOString(),
		...(input.card
			? {
					embed: {
						$type: 'app.bsky.embed.external',
						external: {
							...linkCard(found.tile),
							...(isBlobRef(thumb) ? { thumb } : {}),
							tile: pointer
						}
					}
				}
			: {})
	};
	return repo.create(POST, record);
}
