import { MAX_FILE_BYTES, MAX_TILE_BYTES } from '../site.js';
import { stripRoot } from './files.js';

// A folder as the browser hands it over: dropped, picked, or as a zip. Nothing is read until
// asked for, and nothing leaves the browser here.

export type Source = { path: string; size: number; read: () => Promise<Uint8Array> };

const fromFile = (path: string, file: File): Source => ({
	path,
	size: file.size,
	read: async () => new Uint8Array(await file.arrayBuffer())
});

/** More entries than any mini-app can have: a dropped home folder is given up on early. */
const MAX_ENTRIES = 5000;

type Entry = {
	isFile: boolean;
	isDirectory: boolean;
	name: string;
	fullPath: string;
	file?: (ok: (file: File) => void, fail: (error: unknown) => void) => void;
	createReader?: () => {
		readEntries: (ok: (entries: Entry[]) => void, fail: (error: unknown) => void) => void;
	};
};

async function walk(entry: Entry, out: Source[]) {
	if (out.length > MAX_ENTRIES) throw new Error('That folder has too many files.');
	if (entry.isFile && entry.file) {
		const file = await new Promise<File>((ok, fail) => entry.file!(ok, fail));
		out.push(fromFile(entry.fullPath.replace(/^\//, ''), file));
	} else if (entry.isDirectory && entry.createReader) {
		// Whatever is in these is never published, and can be very large.
		if (entry.name === 'node_modules' || entry.name === '.git') {
			out.push({
				path: `${entry.fullPath.replace(/^\//, '')}/…`,
				size: 0,
				read: async () => new Uint8Array()
			});
			return;
		}
		const reader = entry.createReader();
		for (;;) {
			// A reader hands out its entries a batch at a time, and an empty batch at the end.
			const batch = await new Promise<Entry[]>((ok, fail) => reader.readEntries(ok, fail));
			if (!batch.length) break;
			for (const child of batch) await walk(child, out);
		}
	}
}

const isZip = (file: File) => /\.zip$/i.test(file.name) || file.type === 'application/zip';

/** What was dropped: a folder, a zip, or loose files. */
export async function fromDrop(data: DataTransfer): Promise<Source[]> {
	const entries = [...data.items].flatMap((item) => {
		const entry = (item as { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry?.();
		return entry ? [entry] : [];
	});
	const files = [...data.files];
	if (files.length === 1 && isZip(files[0]) && !entries.some((entry) => entry.isDirectory))
		return fromZip(files[0]);
	if (!entries.length) return stripRoot(files.map((file) => fromFile(file.name, file)));
	const out: Source[] = [];
	for (const entry of entries) await walk(entry, out);
	return stripRoot(out);
}

/** What a folder picker (`webkitdirectory`) or a file picker gave. */
export async function fromInput(list: FileList): Promise<Source[]> {
	const files = [...list];
	if (files.length === 1 && isZip(files[0])) return fromZip(files[0]);
	if (files.length > MAX_ENTRIES) throw new Error('That folder has too many files.');
	return stripRoot(files.map((file) => fromFile(file.webkitRelativePath || file.name, file)));
}

export async function fromZip(file: File): Promise<Source[]> {
	// A zip is at most a little larger than what it may hold.
	if (file.size > MAX_TILE_BYTES * 1.5) throw new Error('That zip is too large for a mini-app.');
	const { unzipSync } = await import('fflate');
	const sizes = new Map<string, number>();
	let total = 0;
	const unpacked = unzipSync(new Uint8Array(await file.arrayBuffer()), {
		// Decided from the sizes the archive declares, before anything is unpacked: a file that
		// is too large is listed and left out, and an archive that unpacks to too much is refused.
		filter(entry) {
			if (entry.name.endsWith('/') || entry.name.startsWith('__MACOSX/')) return false;
			if (sizes.size > MAX_ENTRIES) throw new Error('That zip has too many files.');
			sizes.set(entry.name, entry.originalSize);
			if (entry.originalSize > MAX_FILE_BYTES) return false;
			total += entry.originalSize;
			if (total > MAX_TILE_BYTES * 2) throw new Error('That zip is too large for a mini-app.');
			return true;
		}
	});
	return stripRoot(
		[...sizes].map(([path, size]) => ({
			path,
			size,
			read: async () => unpacked[path] ?? new Uint8Array()
		}))
	);
}
