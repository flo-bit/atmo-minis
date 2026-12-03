import { ext_to_mime } from 'mime-detect/mime.types.js';
import { MAX_FILES, MAX_FILE_BYTES, MAX_TILE_BYTES } from '../site.js';

// Which files of a folder become a mini-app, under which paths and types: as `@dasl/atile`
// 3.0.1 decides it (`loadFromDirectory` in its tile-at.ts), so that a folder published here and
// with the CLI gives the same record. Two things are stricter here and said so in the list:
// source maps are left out, and the loader's size limits are enforced before anything is sent.

/** A path as a URL parser writes it: what a loader matches a request against. */
const pathname = (path: string) => new URL(`fake:${path}`).pathname;

/**
 * The key a file gets in `resources`, from its path in the folder: the pathname of a request
 * for it (`my file.png` is `/my%20file.png`). `index.html` at the top is `/`.
 */
export function resourceKey(file: string): string {
	if (file === 'index.html') return '/';
	return pathname(
		`/${file.replace(
			// eslint-disable-next-line no-control-regex
			/[\x00-\x20\x7f%?#\\]/g,
			(char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`
		)}`
	);
}

/** The `content-type` a file is served with, from its name: atile's table (mime-detect 1.3.0). */
export function contentType(file: string): string {
	const extension = file.toLowerCase().split('.').pop() ?? '';
	const mime = (ext_to_mime as Record<string, string | undefined>)[extension];
	return mime && /^[\w.+-]+\/[\w.+-]+/.test(mime) ? mime : 'application/octet-stream';
}

export type Picked = { path: string; size: number };
export type Taken = Picked & { resource: string; contentType: string };
export type LeftOut = { path: string; why: string; size?: number };
export type Selection = {
	files: Taken[];
	leftOut: LeftOut[];
	total: number;
	/** Why this folder cannot be published as it is; empty when it can. */
	problems: string[];
};

const mib = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

/**
 * Drops the one folder everything is in, when there is one: a picked folder, or a zip made of
 * a folder, lists `game/index.html`, and it is `index.html` that has to be at the top.
 */
export function stripRoot<T extends { path: string }>(files: T[]): T[] {
	const clean = files.map((file) => ({ ...file, path: file.path.replace(/^\/+/, '') }));
	if (clean.some((file) => file.path === 'index.html')) return clean;
	const first = clean[0]?.path.split('/')[0];
	if (!first || !clean.every((file) => file.path.startsWith(`${first}/`))) return clean;
	return clean.map((file) => ({ ...file, path: file.path.slice(first.length + 1) }));
}

export function selectFiles(picked: Picked[]): Selection {
	const files: Taken[] = [];
	const leftOut: LeftOut[] = [];
	const inDirs = new Map<string, number>();
	const problems: string[] = [];
	const seen = new Set<string>();
	for (const { path, size } of [...picked].sort((a, b) => (a.path < b.path ? -1 : 1))) {
		const parts = path.split('/');
		const name = parts[parts.length - 1];
		if (!name || parts.some((part) => part === '..' || part === '')) continue;
		// Read for the form, never part of the mini-app (as in atile).
		if (path === 'manifest.json') continue;
		if (name === '.DS_Store') continue;
		const hidden = parts.findIndex(
			(part, i) => part.startsWith('.') || (part === 'node_modules' && i < parts.length - 1)
		);
		if (hidden >= 0 && hidden < parts.length - 1) {
			const dir = `${parts.slice(0, hidden + 1).join('/')}/`;
			inDirs.set(dir, (inDirs.get(dir) ?? 0) + 1);
			continue;
		}
		if (hidden >= 0) {
			leftOut.push({ path, why: 'a dotfile', size });
			continue;
		}
		if (/\.tile$/i.test(name)) {
			leftOut.push({ path, why: 'a .tile bundle', size });
			continue;
		}
		if (/\.map$/i.test(name)) {
			leftOut.push({ path, why: 'a source map', size });
			continue;
		}
		if (size > MAX_FILE_BYTES) {
			leftOut.push({ path, why: `over ${mib(MAX_FILE_BYTES)}`, size });
			problems.push(
				`${path} is ${mib(size)}. A file can be ${mib(MAX_FILE_BYTES)} at most: make it smaller or take it out.`
			);
			continue;
		}
		const resource = resourceKey(path);
		if (seen.has(resource)) {
			leftOut.push({ path, why: 'another file has the same address', size });
			continue;
		}
		seen.add(resource);
		files.push({ path, size, resource, contentType: contentType(path) });
	}
	for (const [dir, count] of inDirs)
		leftOut.push({ path: dir, why: `${count} hidden file${count === 1 ? '' : 's'}` });
	const total = files.reduce((sum, file) => sum + file.size, 0);
	if (!files.some((file) => file.resource === '/'))
		problems.unshift('There is no index.html at the top of this folder.');
	if (files.some((file) => file.resource === '/' && file.size === 0))
		problems.push('index.html is empty.');
	if (total > MAX_TILE_BYTES)
		problems.push(
			`These files are ${mib(total)} together. A mini-app can be ${mib(MAX_TILE_BYTES)} at most.`
		);
	if (files.length > MAX_FILES)
		problems.push(`There are ${files.length} files. A mini-app can have ${MAX_FILES} at most.`);
	return { files, leftOut, total, problems };
}
