import { CID, TILE, imageUrl, tileUri } from './site.js';

// What the app shows of a mini-app's record. Everything here is its author's writing: plain
// text, cut to length, and pictures only by the CID of a bitmap among its own files.

type Json = Record<string, unknown>;
const object = (value: unknown): Json | undefined =>
	value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : undefined;

/** One line of plain text, at most `max` characters. */
export function line(value: unknown, max: number): string | undefined {
	if (typeof value !== 'string') return undefined;
	const text = value.replace(/\s+/g, ' ').trim();
	if (!text) return undefined;
	const points = Array.from(text);
	return points.length > max ? `${points.slice(0, max - 1).join('')}…` : text;
}

const integer = (value: unknown) =>
	typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 16384
		? value
		: undefined;

export type Sizing = Partial<
	Record<'width' | 'height' | 'minWidth' | 'minHeight' | 'maxWidth' | 'maxHeight', number>
>;

function sizingOf(value: unknown): Sizing | undefined {
	const given = object(value);
	if (!given) return undefined;
	const sizing: Sizing = {};
	for (const key of [
		'width',
		'height',
		'minWidth',
		'minHeight',
		'maxWidth',
		'maxHeight'
	] as const) {
		const number = integer(given[key]);
		if (number) sizing[key] = number;
	}
	return Object.keys(sizing).length ? sizing : undefined;
}

/** The blob of a bitmap among the tile's files, by the path the manifest gives. */
function pictureCid(resources: Json, src: unknown): string | undefined {
	if (typeof src !== 'string' || src.length > 512) return undefined;
	const path = src.startsWith('/') ? src : `/${src.replace(/^\.\//, '')}`;
	if (!Object.hasOwn(resources, path)) return undefined;
	const resource = object(resources[path]);
	const blob = object(resource?.src);
	const cid = object(blob?.ref)?.$link;
	const type = [resource?.['content-type'], blob?.mimeType].find(
		(value) => typeof value === 'string' && value.startsWith('image/')
	);
	return typeof cid === 'string' && CID.test(cid) && type && type !== 'image/svg+xml'
		? cid
		: undefined;
}

/** The manifest's own colour (`theme_color`, else `background_color`), when it is a plain hex one. */
function colourOf(tile: Json): string | undefined {
	for (const value of [tile.theme_color, tile.background_color]) {
		const colour = typeof value === 'string' ? value.trim() : '';
		if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(colour)) return colour.toLowerCase();
	}
	return undefined;
}

export const MAX_CATEGORIES = 8;
/** The same category under another spelling: lists and the filter treat them as one. */
const SAME: Record<string, string> = {
	game: 'games',
	tool: 'tools',
	utility: 'utilities',
	toy: 'toys'
};
/** A category as it is shown and filtered by: lower case, one spelling. */
export const category = (value: unknown) => {
	const text = line(value, 32)?.toLowerCase();
	if (!text || !/^[\p{L}\p{N}][\p{L}\p{N} &+-]*$/u.test(text)) return undefined;
	return SAME[text] ?? text;
};
/** Every spelling a record may have for a category. */
export const spellings = (name: string) => [
	name,
	...Object.keys(SAME).filter((other) => SAME[other] === name)
];

/** A mini-app as a card shows it. Small: lists and the public API carry these. */
export type TileCard = {
	uri: string;
	cid: string | null;
	did: string;
	rkey: string;
	name: string;
	shortName?: string;
	description?: string;
	categories: string[];
	/** Through the image CDN, square and small. */
	icon?: string;
	/** Through the image CDN, at most 1000px on the long side. */
	screenshot?: string;
	/** Its own colour, a plain hex one: what stands behind its icon where it has no screenshot. */
	colour?: string;
	/** What there is to download: all of its files together. */
	bytes: number;
	installs: number;
	createdAt?: string;
};

export type AuthorView = { did: string; handle?: string; displayName?: string; avatar?: string };
/** A mini-app on a list. */
export type Shown = TileCard & { author: AuthorView };
/**
 * A mini-app a label covers: who published it and why it is covered, and nothing of its own (no
 * name, no picture) until the reader asks for it.
 */
export type Covered = Pick<TileCard, 'uri' | 'cid' | 'did' | 'rkey' | 'installs' | 'createdAt'> & {
	author: Pick<AuthorView, 'did' | 'handle'>;
	covered: { reason: string; labels: string[] };
};
export type Listed = Shown | Covered;
export const isCovered = (tile: Listed): tile is Covered => 'covered' in tile;

/** An installed mini-app that is not there any more: deleted, taken down, or hidden by a label. */
export type Unavailable = { uri: string; unavailable: true };
export type LibraryEntry = Listed | Unavailable;
export const isUnavailable = (entry: LibraryEntry): entry is Unavailable => 'unavailable' in entry;

export type TileDetail = TileCard & {
	/** Only on a declared participant. Null means the MASL lacks a usable manifest pin. */
	readManifestCid?: string | null;
	screenshots: { url: string; label?: string }[];
	sizing?: Sizing;
	files: number;
	/** The first screenshot as a JPEG, for link previews. */
	preview?: string;
};

export type TileRow = {
	uri: string;
	did: string;
	rkey: string;
	cid?: string | null;
	value: unknown;
	installs?: number;
};

/** Null for anything that is not a mini-app that can run: no manifest, name or start page. */
export function tileDetail(row: TileRow): TileDetail | null {
	const record = object(row.value);
	const tile = object(record?.tile);
	const resources = object(tile?.resources);
	if (!tile || !resources || row.uri !== tileUri(row.did, row.rkey)) return null;
	if (record?.$type !== undefined && record.$type !== TILE) return null;
	const name = line(tile.name, 120);
	if (!name || !object(object(resources['/'])?.src)) return null;

	const icons = (Array.isArray(tile.icons) ? tile.icons : [])
		.slice(0, 16)
		.flatMap((icon) => pictureCid(resources, object(icon)?.src) ?? []);
	const shots = (Array.isArray(tile.screenshots) ? tile.screenshots : [])
		.slice(0, 8)
		.flatMap((shot) => {
			const cid = pictureCid(resources, object(shot)?.src);
			return cid ? [{ cid, label: line(object(shot)?.label, 200) }] : [];
		});
	const categories = [
		...new Set(
			(Array.isArray(tile.categories) ? tile.categories : []).flatMap((c) => category(c) ?? [])
		)
	].slice(0, MAX_CATEGORIES);
	let bytes = 0;
	const entries = Object.values(resources);
	for (const entry of entries) {
		const size = object(object(entry)?.src)?.size;
		if (typeof size === 'number' && size > 0) bytes += size;
	}
	const createdAt =
		typeof record?.createdAt === 'string' && Number.isFinite(Date.parse(record.createdAt))
			? record.createdAt
			: undefined;
	const shortName = line(tile.short_name, 40);
	const description = line(tile.description, 300);
	const sizing = sizingOf(tile.sizing);
	const colour = colourOf(tile);
	return {
		uri: row.uri,
		cid: row.cid ?? null,
		did: row.did,
		rkey: row.rkey,
		name,
		...(shortName ? { shortName } : {}),
		...(description ? { description } : {}),
		categories,
		...(icons[0] ? { icon: imageUrl(row.did, icons[0], 'avatar_thumbnail') } : {}),
		...(shots[0] ? { screenshot: imageUrl(row.did, shots[0].cid, 'feed_thumbnail') } : {}),
		...(colour ? { colour } : {}),
		bytes,
		installs: row.installs ?? 0,
		...(createdAt ? { createdAt } : {}),
		screenshots: shots.map(({ cid, label }) => ({
			url: imageUrl(row.did, cid, 'feed_fullsize'),
			...(label ? { label } : {})
		})),
		...(sizing ? { sizing } : {}),
		...(object(tile.protocols)?.atproto !== undefined && {
			readManifestCid: typeof record?.cid === 'string' && CID.test(record.cid) ? record.cid : null
		}),
		files: entries.length,
		...(shots[0] ? { preview: imageUrl(row.did, shots[0].cid, 'feed_thumbnail', 'jpeg') } : {})
	};
}

export function tileCard(row: TileRow): TileCard | null {
	const detail = tileDetail(row);
	if (!detail) return null;
	// eslint-disable-next-line @typescript-eslint/no-unused-vars
	const { screenshots, sizing, files, preview, readManifestCid, ...card } = detail;
	return card;
}

export function bytesLabel(size: number): string {
	if (size < 1024) return `${size} B`;
	if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10240 ? 1 : 0)} KB`;
	return `${(size / 1024 / 1024).toFixed(1)} MB`;
}
