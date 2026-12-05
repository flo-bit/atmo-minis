export const SITE_URL = 'https://apps.atmo.tools';
export const SITE_NAME = 'atmo minis';
/** The preview image of every page without a picture of its own (`pnpm og:generate`). */
export const SITE_OG_IMAGE = { url: `${SITE_URL}/og.png`, width: 1200, height: 630 } as const;
/** The dev server's port; sign-in returns to it, so Vite must not pick another. */
export const DEV_PORT = 5610;

export const TILE = 'ing.dasl.masl';
export const INSTALL = 'ing.dasl.install';

/** The loading server every mini-app runs on: DASL's public one, Kit's default. */
export const LOAD_DOMAIN = 'load.webtil.es';

/** What the loader takes (`DEFAULT_LIMITS` in @dasl/tile-loader): more would never run. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TILE_BYTES = 25 * 1024 * 1024;
export const MAX_FILES = 256;

/** Writing and deleting install records. */
export const INSTALL_SCOPE = `repo:${INSTALL}?action=create&action=delete`;
/**
 * Publishing: the mini-app's record, and its files. Files are uploaded as
 * `application/octet-stream`, as `@dasl/atile` uploads them, so that is the only kind asked for.
 */
export const PUBLISH_SCOPES = [`repo:${TILE}`, 'blob:application/octet-stream'] as const;
/** What every sign-in asks for: installing and publishing. */
export const requiredScopes = ['atproto', INSTALL_SCOPE, ...PUBLISH_SCOPES];

export const POST = 'app.bsky.feed.post';
/** Bluesky's own set for writing posts, and the link card's picture. Optional, on by default. */
export const BLUESKY_SCOPE = 'include:app.bsky.authCreatePosts';
export const BLUESKY_SCOPES = [BLUESKY_SCOPE, 'blob:image/jpeg'] as const;

/** Everything the app may ask for: what the client metadata declares. */
export const scopes = [...requiredScopes, ...BLUESKY_SCOPES];

/**
 * What a sign-in asks for, given the optional scopes the person left switched on: the required
 * ones always, and posting only when chosen. Nothing else, whatever is passed in.
 */
export function getLoginScopes(selected: readonly string[] = []): string[] {
	return [...requiredScopes, ...(selected.includes(BLUESKY_SCOPE) ? BLUESKY_SCOPES : [])];
}

export const CAN_INSTALL = { type: 'repo', collection: INSTALL, action: 'create' } as const;
export const CAN_PUBLISH = [
	{ type: 'repo', collection: TILE, action: 'create' },
	{ type: 'repo', collection: TILE, action: 'update' },
	{ type: 'repo', collection: TILE, action: 'delete' },
	{ type: 'blob', mimeType: 'application/octet-stream' }
] as const;
/** Posting. The card's picture is a bonus: a post goes out without it if its upload is refused. */
export const CAN_POST = { type: 'repo', collection: POST, action: 'create' } as const;

export const DID = /^did:(?:plc:[a-z2-7]{24}|web:[a-z0-9.-]{1,253})$/;
export const RKEY = /^[A-Za-z0-9._:~-]{1,512}$/;
export const CID = /^b[a-z2-7]{50,120}$/;

export const tileUri = (did: string, rkey: string) => `at://${did}/${TILE}/${rkey}`;
export const tilePath = (did: string, rkey: string) => `/app/${did}/${rkey}`;
export const profilePath = (actor: string) => `/profile/${actor}`;

type Preset = 'feed_thumbnail' | 'feed_fullsize' | 'avatar_thumbnail' | 'avatar';

/**
 * Where a picture among a mini-app's files loads from: Bluesky's image CDN, which serves any
 * account's image blobs resized and cached. Nothing is loaded from the author's own server.
 */
export const imageUrl = (did: string, cid: string, preset: Preset, format = 'webp') =>
	`https://cdn.bsky.app/img/${preset}/plain/${did}/${cid}@${format}`;
