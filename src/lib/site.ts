export const SITE_URL = 'https://apps.atmo.tools';
export const SITE_NAME = 'atmo apps';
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

/** Writing and deleting install records, and nothing else. */
export const INSTALL_SCOPE = `repo:${INSTALL}?action=create&action=delete`;
/**
 * Asked for when someone first publishes. Files are uploaded as `application/octet-stream`, as
 * `@dasl/atile` uploads them, so that is the only kind of upload asked for.
 */
export const PUBLISH_SCOPES = [`repo:${TILE}`, 'blob:application/octet-stream'] as const;
/** What sign-in asks for. */
export const loginScopes = ['atproto', INSTALL_SCOPE];
/** Everything the app may ask for. */
export const scopes = [...loginScopes, ...PUBLISH_SCOPES];

export const CAN_INSTALL = { type: 'repo', collection: INSTALL, action: 'create' } as const;
export const CAN_PUBLISH = [
	{ type: 'repo', collection: TILE, action: 'create' },
	{ type: 'repo', collection: TILE, action: 'update' },
	{ type: 'repo', collection: TILE, action: 'delete' },
	{ type: 'blob', mimeType: 'application/octet-stream' }
] as const;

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

/** Where "Post it" opens a composer with the link in it. */
export const postIntents = (url: string, name: string) => {
	const text = encodeURIComponent(`${name} ${url}`);
	return [
		{ label: 'mu', href: `https://mu.social/intent/compose?text=${text}` },
		{ label: 'Bluesky', href: `https://bsky.app/intent/compose?text=${text}` }
	];
};
