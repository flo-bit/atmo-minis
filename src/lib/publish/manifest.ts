import { checkedProtocols, PublishError, type Protocols } from './protocols.js';
import { resourceKey } from './files.js';

// What a `manifest.json` (atile's, or a web app manifest) in the folder says, for filling in
// the form. Only what names a file that is really there is kept.

export type Prefill = {
	protocols?: Protocols;
	name?: string;
	short_name?: string;
	description?: string;
	categories?: string[];
	/** Resource keys of pictures among the files, largest icon first. */
	icons?: { src: string; sizes?: string; purpose?: string }[];
	screenshots?: { src: string; sizes?: string; label?: string }[];
	sizing?: Partial<
		Record<'width' | 'height' | 'minWidth' | 'minHeight' | 'maxWidth' | 'maxHeight', number>
	>;
	background_color?: string;
	theme_color?: string;
};

/** The names a manifest goes by, in the order they are looked for. */
export const MANIFEST_NAMES = ['manifest.json', 'manifest.webmanifest', 'site.webmanifest'];

const text = (value: unknown, max: number) =>
	typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;

const area = (sizes?: string) => {
	const match = /^(\d+)x(\d+)/.exec(sizes ?? '');
	return match ? Number(match[1]) * Number(match[2]) : 0;
};

export function parseManifest(json: string | undefined, resources: ReadonlySet<string>): Prefill {
	if (json === undefined) return {}; // No file is different from an empty or broken one.
	let manifest: Record<string, unknown>;
	try {
		manifest = JSON.parse(json);
	} catch {
		throw new PublishError('Invalid JSON in the manifest. Fix it and choose the folder again.');
	}
	if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
		throw new PublishError('The manifest must be a JSON object.');

	/** The file a `src` names: as a key already (`/icons/a.png`), or as a path in the folder. */
	const fileOf = (src: unknown) => {
		if (typeof src !== 'string' || !src || /^[a-z][a-z0-9+.-]*:/i.test(src)) return undefined;
		const path = src.split(/[?#]/)[0].replace(/^\.?\//, '');
		for (const key of [src, resourceKey(path)]) if (resources.has(key)) return key;
	};
	const pictures = (list: unknown) =>
		(Array.isArray(list) ? list : []).flatMap((item: Record<string, unknown>) => {
			const src = fileOf(item?.src);
			if (!src) return [];
			const sizes = text(item.sizes, 16)?.split(/\s+/)[0];
			return [
				{
					src,
					...(sizes && /^\d{1,5}x\d{1,5}$/.test(sizes) ? { sizes } : {}),
					...(text(item.purpose, 40) ? { purpose: text(item.purpose, 40) } : {}),
					...(text(item.label, 200) ? { label: text(item.label, 200) } : {})
				}
			];
		});

	const sizing: NonNullable<Prefill['sizing']> = {};
	const given = (manifest.sizing ?? {}) as Record<string, unknown>;
	for (const key of [
		'width',
		'height',
		'minWidth',
		'minHeight',
		'maxWidth',
		'maxHeight'
	] as const) {
		const value = given[key];
		if (Number.isInteger(value) && (value as number) > 0 && (value as number) <= 16384)
			sizing[key] = value as number;
	}
	const categories = (Array.isArray(manifest.categories) ? manifest.categories : [])
		.flatMap((c) => text(c, 32) ?? [])
		.slice(0, 8);
	const icons = pictures(manifest.icons)
		.map(({ label: _, ...icon }) => icon)
		.sort((a, b) => area(b.sizes) - area(a.sizes));
	const screenshots = pictures(manifest.screenshots).map(({ purpose: _, ...shot }) => shot);
	const color = (value: unknown) =>
		typeof value === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(value.trim())
			? value.trim()
			: undefined;

	const protocols = checkedProtocols(manifest.protocols);
	return {
		...(protocols && { protocols }),
		name: text(manifest.name, 100),
		short_name: text(manifest.short_name, 40),
		description: text(manifest.description, 300),
		...(categories.length ? { categories } : {}),
		...(icons.length ? { icons } : {}),
		...(screenshots.length ? { screenshots } : {}),
		...(Object.keys(sizing).length ? { sizing } : {}),
		background_color: color(manifest.background_color),
		theme_color: color(manifest.theme_color)
	};
}
