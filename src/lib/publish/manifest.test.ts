import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseManifest } from './manifest.js';

const files = new Set([
	'/',
	'/icons/512.png',
	'/icons/192.png',
	'/icons/tile.jpg',
	'/my%20shot.png'
]);

describe('filling in the form from a manifest in the folder', () => {
	it('reads the manifest atile reads', () => {
		const json = readFileSync(
			new URL('../../test/fixtures/pencil-marks.manifest.json', import.meta.url),
			'utf8'
		);
		expect(parseManifest(json, files)).toEqual({
			name: 'Pencil Marks',
			short_name: undefined,
			description: 'Fill in the sudoku grid so every row, column and box holds 1 to 9 once.',
			categories: ['game'],
			icons: [
				{ src: '/icons/512.png', sizes: '512x512', purpose: 'any' },
				{ src: '/icons/192.png', sizes: '192x192', purpose: 'any' }
			],
			screenshots: [
				{ src: '/icons/tile.jpg', sizes: '800x1200', label: 'Pencil Marks, being played' }
			],
			sizing: { width: 400, height: 600, minWidth: 280, minHeight: 420, maxHeight: 1440 },
			background_color: '#e6e2da',
			theme_color: '#f1eee8'
		});
	});

	it('reads a web app manifest: relative paths, the largest icon first', () => {
		const prefill = parseManifest(
			JSON.stringify({
				name: 'App',
				short_name: 'A',
				start_url: '/?source=pwa',
				icons: [
					{ src: 'icons/192.png', sizes: '192x192', type: 'image/png' },
					{ src: './icons/512.png?v=2', sizes: '512x512 1024x1024' },
					{ src: 'https://example.com/elsewhere.png', sizes: '2048x2048' },
					{ src: 'icons/missing.png', sizes: '4096x4096' }
				],
				screenshots: [{ src: 'my shot.png' }],
				theme_color: 'red; background: url(x)'
			}),
			files
		);
		expect(prefill.icons).toEqual([
			{ src: '/icons/512.png', sizes: '512x512' },
			{ src: '/icons/192.png', sizes: '192x192' }
		]);
		expect(prefill.screenshots).toEqual([{ src: '/my%20shot.png' }]);
		expect(prefill.theme_color).toBeUndefined();
		expect(prefill).not.toHaveProperty('start_url');
	});

	it('allows a folder without any manifest file', () => {
		expect(parseManifest(undefined, files)).toEqual({});
	});

	it.each(['', 'not json', '{"protocols":{"atproto":{"scopes":[]}},}', '[]', 'null'])(
		'rejects a present but invalid manifest: %j',
		(json) => expect(() => parseManifest(json, files)).toThrow(/manifest/i)
	);

	it('allows a manifest with no declarations and ignores invalid optional metadata', () => {
		expect(parseManifest('{}', files)).not.toHaveProperty('protocols');
		expect(
			parseManifest('{"name": 5, "icons": "x", "sizing": {"width": -1}}', files).name
		).toBeUndefined();
	});
});
