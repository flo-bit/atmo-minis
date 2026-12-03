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
