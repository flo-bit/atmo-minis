import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES, MAX_TILE_BYTES } from '../site.js';
import { contentType, resourceKey, selectFiles, stripRoot } from './files.js';
import {
	PublishError,
	buildManifest,
	buildRecord,
	fileCid,
	installRecord,
	manifestCid,
	verifyUploaded
} from './record.js';

// Florian's published "Pencil Marks" (at://did:plc:257wekqxg4hyapkq6k47igmp/ing.dasl.masl/
// 3n3nf7zys5c2k), written by @dasl/atile 3.0.1 from the folder whose manifest.json and file
// list are beside it. What this app would write for the same folder has to be the same record.
const fixture = (name: string) =>
	readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url), 'utf8');
const published = JSON.parse(fixture('pencil-marks.record.json')) as {
	value: { $type: string; cid: string; createdAt: string; tile: Record<string, unknown> };
};
const folderManifest = JSON.parse(fixture('pencil-marks.manifest.json'));
const folder = fixture('pencil-marks.files.txt')
	.trim()
	.split('\n')
	.map((row) => {
		const [size, ...path] = row.split(' ');
		return { path: path.join(' '), size: Number(size) };
	});
const theirs = published.value.tile.resources as Record<
	string,
	{ src: { ref: { $link: string }; size: number; mimeType: string }; 'content-type': string }
>;

describe('the publish record against a real one', () => {
	it('takes the same files under the same paths and content types', () => {
		const selection = selectFiles(folder);
		expect(selection.problems).toEqual([]);
		expect(selection.leftOut).toEqual([]);
		expect(selection.files.map((f) => f.resource).sort()).toEqual(Object.keys(theirs).sort());
		for (const file of selection.files) {
			expect(file.contentType, file.path).toBe(theirs[file.resource]['content-type']);
			expect(file.size, file.path).toBe(theirs[file.resource].src.size);
		}
	});

	it('builds the same manifest, with the same CID, and so the same record', async () => {
		const selection = selectFiles(folder);
		const manifest = buildManifest({
			...folderManifest,
			// What the account's server answered for each upload: its own reference, sniffed type
			// included (`image/png` for a PNG, `application/octet-stream` for a script).
			resources: Object.fromEntries(
				selection.files.map((file) => [
					file.resource,
					{ src: { $type: 'blob', ...theirs[file.resource].src }, 'content-type': file.contentType }
				])
			)
		});
		expect(manifest).toEqual(published.value.tile);
		const record = await buildRecord(manifest, new Date(published.value.createdAt));
		expect(record.cid).toBe(published.value.cid);
		// Byte for byte: records are stored as canonical CBOR, which sorts keys.
		expect(record).toEqual(published.value);
		expect(await manifestCid(record)).toBe(await manifestCid(published.value));
	});

	it('names a file by the CID of its bytes, as a blob does', async () => {
		expect(await fileCid(new TextEncoder().encode('hello'))).toBe(
			'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
		);
	});
});

describe('paths and types, as atile has them', () => {
	it('keys', () => {
		expect(resourceKey('index.html')).toBe('/');
		expect(resourceKey('sub/index.html')).toBe('/sub/index.html');
		expect(resourceKey('my file.png')).toBe('/my%20file.png');
		expect(resourceKey('100%.txt')).toBe('/100%25.txt');
		expect(resourceKey('a#b?c.js')).toBe('/a%23b%3Fc.js');
		expect(resourceKey('ünï.js')).toBe('/%C3%BCn%C3%AF.js');
	});

	it('content types from the name, octet-stream when unknown', () => {
		expect(contentType('index.html')).toBe('text/html');
		expect(contentType('A.JS')).toBe('text/javascript');
		expect(contentType('a.css')).toBe('text/css');
		expect(contentType('a.wasm')).toBe('application/wasm');
		expect(contentType('a.woff2')).toBe('font/woff2');
		expect(contentType('a.svg')).toBe('image/svg+xml');
		expect(contentType('a.unknownthing')).toBe('application/octet-stream');
		expect(contentType('LICENSE')).toBe('application/octet-stream');
	});
});

describe('what is left out, and the limits', () => {
	const file = (path: string, size = 10) => ({ path, size });

	it('leaves out dotfiles, hidden folders, node_modules, bundles and source maps', () => {
		const selection = selectFiles([
			file('index.html'),
			file('app.js'),
			file('app.js.map'),
			file('.env'),
			file('.git/config'),
			file('.git/HEAD'),
			file('node_modules/x/index.js'),
			file('old.tile'),
			file('.DS_Store'),
			file('manifest.json')
		]);
		expect(selection.files.map((f) => f.path)).toEqual(['app.js', 'index.html']);
		expect(selection.leftOut).toEqual([
			{ path: '.env', why: 'a dotfile', size: 10 },
			{ path: 'app.js.map', why: 'a source map', size: 10 },
			{ path: 'old.tile', why: 'a .tile bundle', size: 10 },
			{ path: '.git/', why: '2 hidden files' },
			{ path: 'node_modules/', why: '1 hidden file' }
		]);
		expect(selection.problems).toEqual([]);
	});

	it('needs index.html at the top', () => {
		expect(selectFiles([file('app.js'), file('sub/index.html')]).problems).toEqual([
			'There is no index.html at the top of this folder.'
		]);
		expect(selectFiles([file('index.html', 0)]).problems).toEqual(['index.html is empty.']);
	});

	it('refuses a file over 10 MiB, and says which', () => {
		const selection = selectFiles([file('index.html'), file('big.wasm', MAX_FILE_BYTES + 1)]);
		expect(selection.files.map((f) => f.path)).toEqual(['index.html']);
		expect(selection.problems).toEqual([
			'big.wasm is 10.0 MiB. A file can be 10.0 MiB at most: make it smaller or take it out.'
		]);
		expect(selectFiles([file('index.html'), file('ok.wasm', MAX_FILE_BYTES)]).problems).toEqual([]);
	});

	it('refuses more than 25 MiB together', () => {
		const three = [file('index.html'), file('a.bin', 9e6), file('b.bin', 9e6), file('c.bin', 9e6)];
		expect(selectFiles(three).problems).toEqual([
			'These files are 25.7 MiB together. A mini-app can be 25.0 MiB at most.'
		]);
		expect(
			selectFiles([file('index.html', 1), file('a.bin', MAX_TILE_BYTES - 1)].map((f) => f)).problems
		).toEqual([
			'a.bin is 25.0 MiB. A file can be 10.0 MiB at most: make it smaller or take it out.'
		]);
	});

	it('refuses more than 256 files', () => {
		const many = Array.from({ length: 257 }, (_, i) => file(`f${i}.js`));
		expect(selectFiles([file('index.html'), ...many]).problems).toEqual([
			'There are 258 files. A mini-app can have 256 at most.'
		]);
	});

	it('takes the one folder everything is in as the top', () => {
		expect(stripRoot([file('game/index.html'), file('game/a/b.js')]).map((f) => f.path)).toEqual([
			'index.html',
			'a/b.js'
		]);
		expect(stripRoot([file('index.html'), file('game/b.js')]).map((f) => f.path)).toEqual([
			'index.html',
			'game/b.js'
		]);
		expect(stripRoot([file('a/index.html'), file('b/x.js')]).map((f) => f.path)).toEqual([
			'a/index.html',
			'b/x.js'
		]);
	});

	it('never takes a path that climbs out', () => {
		expect(selectFiles([file('index.html'), file('../secret')]).files).toHaveLength(1);
	});
});

describe('the manifest, checked on the server', () => {
	const blob = (
		size = 10,
		cid = 'bafkreiepkcd7lc5sf5omduagi4war4yi5hg4k4jazghfewjt3mzf62arx4'
	) => ({
		$type: 'blob',
		ref: { $link: cid },
		mimeType: 'application/octet-stream',
		size
	});
	const resources = (extra: Record<string, unknown> = {}) => ({
		'/': { src: blob(), 'content-type': 'text/html' },
		...extra
	});
	const refuses = (input: Record<string, unknown>, message: RegExp) =>
		expect(() => buildManifest({ name: 'A', resources: resources(), ...input })).toThrow(message);

	it('needs a name and a start page', () => {
		refuses({ name: '  ' }, /name/);
		refuses(
			{ resources: { '/a.js': { src: blob(), 'content-type': 'text/javascript' } } },
			/index\.html/
		);
		refuses({ resources: [] }, /no files/);
	});

	it('enforces the limits again, whatever the browser sent', () => {
		refuses(
			{
				resources: resources({ '/big': { src: blob(MAX_FILE_BYTES + 1), 'content-type': 'a/b' } })
			},
			/10 MiB/
		);
		const parts = Object.fromEntries(
			['/a', '/b', '/c'].map((p) => [p, { src: blob(9e6), 'content-type': 'a/b' }])
		);
		refuses({ resources: resources(parts) }, /25 MiB/);
	});

	it('refuses anything that is not a blob reference, a path or a content type', () => {
		refuses(
			{
				resources: resources({
					'/x': { src: { ...blob(), ref: { $link: 'nope' } }, 'content-type': 'a/b' }
				})
			},
			/not uploaded/
		);
		refuses(
			{ resources: resources({ 'x.js': { src: blob(), 'content-type': 'a/b' } }) },
			/Not a file path/
		);
		refuses(
			{ resources: resources({ '/a/../b': { src: blob(), 'content-type': 'a/b' } }) },
			/Not a file path/
		);
		refuses(
			{ resources: resources({ '/x': { src: blob(), 'content-type': 'text/html\r\nx: y' } }) },
			/content type/
		);
		refuses({ icons: [{ src: '/missing.png' }] }, /icon is not among the files/);
		refuses({ sizing: { width: 1.5 } }, /whole numbers/);
		refuses({ sizing: { minWidth: 500, maxWidth: 400 } }, /minimum/);
		refuses({ name: 'x'.repeat(101) }, /Too long/);
	});

	it('keeps only the fields of the lexicon', () => {
		const manifest = buildManifest({
			name: ' A ',
			description: '',
			categories: ['Games', ' Games ', 7],
			resources: resources(),
			...{ start_url: '/evil', prev: 'x' }
		});
		expect(manifest).toEqual({ name: 'A', categories: ['Games'], resources: resources() });
		expect(manifest).toBeInstanceOf(Object);
		expect(PublishError.name).toBe('PublishError');
	});

	it('takes the server’s reference only when it names what was sent', () => {
		const ours = { cid: blob().ref.$link, size: 10 };
		expect(verifyUploaded('/', ours, { ...blob(), mimeType: 'text/html', extra: 1 })).toEqual({
			...blob(),
			mimeType: 'text/html'
		});
		expect(() => verifyUploaded('/', ours, blob(11))).toThrow(/something else/);
		expect(() =>
			verifyUploaded(
				'/',
				{ ...ours, cid: 'bafkreifzpy2ffc3gma7tntlsryqtj5zhaod6y4ra3poxnt2dpqm75oc6pa' },
				blob()
			)
		).toThrow(/something else/);
		expect(() => verifyUploaded('/', ours, null)).toThrow(/did not store/);
	});
});

describe('the install record', () => {
	it('is the record mu writes', () => {
		// As in Florian's account (written by mu): at://did:plc:257wekqxg4hyapkq6k47igmp/ing.dasl.install/3n3nh7ibrp22k
		const theirs = {
			$type: 'ing.dasl.install',
			subject: {
				cid: 'bafyreifyrb6vrumqrerspo6jq2cukizpfs2n6poivxjv7tkjlcxtpcyceu',
				uri: 'at://did:plc:257wekqxg4hyapkq6k47igmp/ing.dasl.masl/3n3nf64gs422s'
			},
			createdAt: '2026-12-01T23:57:44.461Z'
		};
		expect(installRecord(theirs.subject, new Date(theirs.createdAt))).toEqual(theirs);
	});
});
