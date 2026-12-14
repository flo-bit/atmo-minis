import { checkedProtocols, PublishError, type Protocols } from './protocols.js';
import { encode } from '@atcute/cbor';
import { CODEC_DCBOR, CODEC_RAW, create, toString } from '@atcute/cid';
import { CID, MAX_FILES, MAX_FILE_BYTES, MAX_TILE_BYTES, TILE } from '../site.js';

// The `ing.dasl.masl` record, in the shape `@dasl/atile` 3.0.1 writes (`publish` in its
// tile-at.ts): `{ $type, cid, tile, createdAt }`, where `tile` is the manifest with every file
// under `resources` as the blob reference the account's server answered with, and `cid` is the
// CID of that manifest alone (DRISL: deterministic CBOR, SHA-256, codec 0x71).

export type BlobRef = { $type: 'blob'; ref: { $link: string }; mimeType: string; size: number };
export type Resource = { src: BlobRef; 'content-type': string };
export type Picture = { src: string; sizes?: string; purpose?: string; label?: string };
export type SizingInput = Partial<
	Record<'width' | 'height' | 'minWidth' | 'minHeight' | 'maxWidth' | 'maxHeight', number>
>;

export type Manifest = {
	protocols?: Protocols;
	name: string;
	short_name?: string;
	description?: string;
	categories?: string[];
	icons?: { src: string; sizes?: string; purpose?: string }[];
	screenshots?: { src: string; sizes?: string; label?: string }[];
	sizing?: SizingInput;
	background_color?: string;
	theme_color?: string;
	resources: Record<string, Resource>;
};

export { PublishError };

/** The CID of a file's bytes, as its blob has it (raw, SHA-256). */
export async function fileCid(bytes: Uint8Array): Promise<string> {
	return toString(await create(CODEC_RAW, bytes as Uint8Array<ArrayBuffer>));
}

/** The CID of a manifest: what the record's top-level `cid` says, and what loaders compare. */
export async function manifestCid(manifest: unknown): Promise<string> {
	return toString(await create(CODEC_DCBOR, encode(manifest) as Uint8Array<ArrayBuffer>));
}

export const isBlobRef = (value: unknown): value is BlobRef => {
	const blob = value as BlobRef | null;
	return (
		!!blob &&
		typeof blob === 'object' &&
		blob.$type === 'blob' &&
		typeof blob.ref?.$link === 'string' &&
		CID.test(blob.ref.$link) &&
		typeof blob.mimeType === 'string' &&
		blob.mimeType.length <= 255 &&
		Number.isSafeInteger(blob.size) &&
		blob.size >= 0
	);
};

const text = (value: unknown, max: number, graphemes: number) => {
	if (typeof value !== 'string') return undefined;
	const trimmed = value.trim();
	if (!trimmed) return undefined;
	if (Array.from(trimmed).length > graphemes || new TextEncoder().encode(trimmed).length > max)
		throw new PublishError(`Too long: at most ${graphemes} characters.`);
	return trimmed;
};
const color = (value: unknown) =>
	typeof value === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(value.trim()) ? value.trim() : undefined;
const SIZING = ['width', 'height', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight'] as const;

/**
 * A manifest as it is published, from what the form and the uploads gave: checked, with
 * only known fields and bounded protocol extensions. Throws `PublishError` with a message for the
 * author. Key order does not matter: the record is stored, and its CID computed, sorted.
 */
export function buildManifest(input: {
	name: unknown;
	protocols?: unknown;
	short_name?: unknown;
	description?: unknown;
	categories?: unknown;
	icons?: unknown;
	screenshots?: unknown;
	sizing?: unknown;
	background_color?: unknown;
	theme_color?: unknown;
	resources: unknown;
}): Manifest {
	const protocols = checkedProtocols(input.protocols);
	const name = text(input.name, 1000, 100);
	if (!name) throw new PublishError('Give it a name.');
	if (!input.resources || typeof input.resources !== 'object' || Array.isArray(input.resources))
		throw new PublishError('There are no files.');
	const resources: Record<string, Resource> = {};
	let total = 0;
	const entries = Object.entries(input.resources as Record<string, unknown>);
	if (entries.length > MAX_FILES)
		throw new PublishError(`A mini-app can have ${MAX_FILES} files at most.`);
	for (const [path, value] of entries) {
		const entry = value as { src?: unknown; 'content-type'?: unknown } | null;
		let canonical: string | undefined;
		try {
			canonical = new URL(`fake:${path}`).pathname;
		} catch {
			// Not a path.
		}
		if (!path.startsWith('/') || canonical !== path || path.length > 1024)
			throw new PublishError(`Not a file path: ${path}`);
		if (!entry || !isBlobRef(entry.src)) throw new PublishError(`${path} was not uploaded.`);
		const type = entry['content-type'];
		if (typeof type !== 'string' || !/^[\w.+-]+\/[\w.+-]+$/.test(type) || type.length > 127)
			throw new PublishError(`${path} has no content type.`);
		if (entry.src.size > MAX_FILE_BYTES)
			throw new PublishError(`${path} is over 10 MiB, which is the most a file can be.`);
		total += entry.src.size;
		resources[path] = {
			src: {
				$type: 'blob',
				ref: { $link: entry.src.ref.$link },
				mimeType: entry.src.mimeType,
				size: entry.src.size
			},
			'content-type': type
		};
	}
	if (!resources['/']) throw new PublishError('There is no index.html at the top.');
	if (total > MAX_TILE_BYTES)
		throw new PublishError('These files are over 25 MiB together, which is the most there can be.');

	const pictures = (list: unknown, kind: 'icon' | 'screenshot') =>
		(Array.isArray(list) ? list : []).slice(0, 8).map((item: Picture) => {
			if (typeof item?.src !== 'string' || !resources[item.src])
				throw new PublishError(`The ${kind} is not among the files.`);
			const sizes =
				typeof item.sizes === 'string' && /^\d{1,5}x\d{1,5}$/.test(item.sizes)
					? item.sizes
					: undefined;
			return { src: item.src, sizes };
		});
	const icons = pictures(input.icons, 'icon').map((icon, i) => {
		const purpose = (input.icons as Picture[])[i].purpose;
		return {
			src: icon.src,
			...(icon.sizes ? { sizes: icon.sizes } : {}),
			...(typeof purpose === 'string' && /^[a-z ]{1,40}$/.test(purpose) ? { purpose } : {})
		};
	});
	const screenshots = pictures(input.screenshots, 'screenshot').map((shot, i) => {
		const label = text((input.screenshots as Picture[])[i].label, 1000, 200);
		return {
			src: shot.src,
			...(shot.sizes ? { sizes: shot.sizes } : {}),
			...(label ? { label } : {})
		};
	});

	const categories = [
		...new Set(
			(Array.isArray(input.categories) ? input.categories : [])
				.filter((c): c is string => typeof c === 'string')
				.map((c) => c.trim())
				.filter((c) => c && c.length <= 32)
		)
	].slice(0, 8);

	const sizing: SizingInput = {};
	const given = (input.sizing ?? {}) as Record<string, unknown>;
	for (const key of SIZING) {
		const value = given[key];
		if (value === undefined || value === null || value === '') continue;
		if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 16384)
			throw new PublishError('Sizes are whole numbers of pixels.');
		sizing[key] = value as number;
	}
	for (const [min, max] of [
		['minWidth', 'maxWidth'],
		['minHeight', 'maxHeight']
	] as const)
		if (sizing[min] && sizing[max] && sizing[min]! > sizing[max]!)
			throw new PublishError('A minimum size is larger than its maximum.');

	const short = text(input.short_name, 400, 40);
	const description = text(input.description, 3000, 300);
	const background = color(input.background_color);
	const theme = color(input.theme_color);
	return {
		name,
		...(protocols && { protocols }),
		...(short ? { short_name: short } : {}),
		...(description ? { description } : {}),
		...(categories.length ? { categories } : {}),
		...(icons.length ? { icons } : {}),
		...(screenshots.length ? { screenshots } : {}),
		...(Object.keys(sizing).length ? { sizing } : {}),
		...(background ? { background_color: background } : {}),
		...(theme ? { theme_color: theme } : {}),
		resources
	};
}

/** The record as it is written. */
export async function buildRecord(manifest: Manifest, now = new Date()) {
	return {
		$type: TILE,
		cid: await manifestCid(manifest),
		tile: manifest,
		createdAt: now.toISOString()
	};
}

/**
 * The reference to put in the record for a file: the server's own answer, once it is known to
 * name the bytes that were sent (same CID, same size). atile's `verifyUploadedBlob`.
 */
export function verifyUploaded(path: string, ours: { cid: string; size: number }, theirs: unknown) {
	if (!isBlobRef(theirs)) throw new PublishError(`Your account server did not store ${path}.`);
	if (theirs.ref.$link !== ours.cid || theirs.size !== ours.size)
		throw new PublishError(`Your account server stored something else for ${path}.`);
	return {
		$type: 'blob',
		ref: { $link: theirs.ref.$link },
		mimeType: theirs.mimeType,
		size: theirs.size
	} satisfies BlobRef;
}

/** The install record mu writes (`lexicons/ing/dasl/install.json`). */
export const installRecord = (subject: { uri: string; cid: string }, now = new Date()) => ({
	$type: 'ing.dasl.install',
	subject: { uri: subject.uri, cid: subject.cid },
	createdAt: now.toISOString()
});
