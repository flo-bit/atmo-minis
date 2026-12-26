import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';

// Readers do not download the post composer: no page reaches its text editor except through
// `PostButton`'s dynamic import.
const client = resolve('.svelte-kit/output/client/_app/immutable');
const read = (file: string) => readFileSync(file, 'utf8');
const scripts = (dir: string) =>
	readdirSync(join(client, dir))
		.filter((name) => name.endsWith('.js'))
		.map((name) => join(client, dir, name));
const isEditor = (file: string) => read(file).includes('ProseMirror-');

/** The file and everything it imports statically. */
function loaded(entry: string, seen = new Set<string>()) {
	if (seen.has(entry)) return seen;
	seen.add(entry);
	for (const [, path] of read(entry).matchAll(/(?:from|import)\s*["'](\.[^"']+\.js)["']/g))
		loaded(resolve(dirname(entry), path), seen);
	return seen;
}

it('no page loads the post editor up front', () => {
	expect(scripts('chunks').some(isEditor)).toBe(true);
	const entries = [...scripts('nodes'), ...scripts('entry')];
	expect(entries.length).toBeGreaterThan(10);
	const early = entries.filter((entry) => [...loaded(entry)].some(isEditor));
	expect(early).toEqual([]);
});
