import { detectTokens } from '@atmo-dev/kit/richtext';
import { SITE_URL, tilePath } from './site.js';
import type { TileDetail } from './tile.js';

// What a Bluesky post about a mini-app starts with, in the composer and in the record.

/** The link card: the mini-app's address, name and description. */
export const linkCard = (tile: Pick<TileDetail, 'did' | 'rkey' | 'name' | 'description'>) => ({
	uri: `${SITE_URL}${tilePath(tile.did, tile.rkey)}`,
	title: tile.name,
	description: tile.description ?? ''
});

/** The text the composer opens with: the name, and the link on its own line. */
export const postText = (tile: Pick<TileDetail, 'did' | 'rkey' | 'name'>) =>
	`${tile.name}\n${SITE_URL}${tilePath(tile.did, tile.rkey)}`;

export type Facet = {
	index: { byteStart: number; byteEnd: number };
	features: ({ $type: string } & Record<string, unknown>)[];
};

/**
 * The links and hashtags in `text`, as Kit's composer finds them: the text it opens with has
 * none until it is edited, so a post sent untouched would have a link nobody can click.
 */
export function detectFacets(text: string): Facet[] {
	const encoder = new TextEncoder();
	const facets: Facet[] = [];
	let byteStart = 0;
	for (const token of detectTokens(text)) {
		const byteEnd = byteStart + encoder.encode(token.raw).length;
		if (token.type === 'autolink')
			facets.push({
				index: { byteStart, byteEnd },
				features: [{ $type: 'app.bsky.richtext.facet#link', uri: token.url }]
			});
		if (token.type === 'topic')
			facets.push({
				index: { byteStart, byteEnd },
				features: [{ $type: 'app.bsky.richtext.facet#tag', tag: token.name }]
			});
		byteStart = byteEnd;
	}
	return facets;
}

/**
 * The facets to write: the composer's, unless it sent none, or any that do not fit the text
 * (a facet past its end, or empty); then the ones the text has.
 */
export function facetsFor(text: string, given: Facet[]): Facet[] {
	const length = new TextEncoder().encode(text).length;
	const fit = given.every(
		({ index }) => index.byteStart < index.byteEnd && index.byteEnd <= length
	);
	return given.length && fit ? given : detectFacets(text);
}
