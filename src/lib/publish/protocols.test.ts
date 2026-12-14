import { decode, encode } from '@atcute/cbor';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseManifest } from './manifest.js';
import { checkedProtocols, editProtocols, readScope } from './protocols.js';
import { buildManifest, buildRecord, fileCid, manifestCid, PublishError } from './record.js';

const folder = new URL('../../../examples/field-card/', import.meta.url);
const source = readFileSync(new URL('manifest.json', folder), 'utf8');
const parsed = parseManifest(source, new Set(['/']));
const siblings = {
	data: { version: 1, names: ['theme'], enabled: false },
	'some-other': [null, 23]
};

it('imports Field card, binds declarations into the manifest CID, and keeps siblings on edit', async () => {
	const bytes = readFileSync(new URL('index.html', folder));
	const resources = {
		'/': {
			src: {
				$type: 'blob',
				mimeType: 'text/html',
				size: bytes.length,
				ref: { $link: await fileCid(bytes) }
			},
			'content-type': 'text/html'
		}
	};
	const input = { ...parsed, name: 'Field card', resources };
	expect(parsed.protocols).toEqual(JSON.parse(source).protocols);
	const protocols = editProtocols(siblings, parsed.protocols);
	const before = await buildRecord(buildManifest({ ...input, protocols }));
	expect(before.cid).toEqual(
		await manifestCid({ ...input, protocols: { ...siblings, ...JSON.parse(source).protocols } })
	);
	expect(before.cid).not.toEqual(await manifestCid(input));
	expect(before.cid).not.toEqual(await manifestCid({ ...input, protocols: siblings }));
	const stored = decode(encode(before)) as typeof before;
	const edit = buildManifest({
		...stored.tile,
		protocols: editProtocols(stored.tile.protocols, undefined)
	});
	expect(edit.protocols).toEqual({ ...siblings, ...parsed.protocols });
	expect((await buildRecord(edit)).cid).toEqual(before.cid);
	expect(buildManifest({ ...edit, name: 'Renamed' }).protocols).toEqual(protocols);
});

it('keeps literal and author reads exact without admitting visitor, wildcard or write scopes', () => {
	const prefix = 'repo:org.example.note?';
	const author = prefix + 'action=read&repos=author&rkey=note:1';
	const scopes = [author, prefix + 'action=read&repos=did:web:example.org'];
	expect(checkedProtocols({ atproto: { scopes } })?.atproto?.scopes).toEqual(scopes);
	expect(readScope(author)).toEqual({
		collection: 'org.example.note',
		repo: 'author',
		rkey: 'note:1'
	});
	for (const query of [
		'action=read&repos=self',
		'action=read&repos=*',
		'action=create&repos=author',
		'action=read&repos=author&rkey=*',
		'action=read&repos=author&rkey=..',
		'action=read&repos=author&repos=did:web:example.org',
		'repos=author&action=read'
	]) {
		expect(() => checkedProtocols({ atproto: { scopes: [prefix + query] } })).toThrow(PublishError);
	}
});

it('refuses malformed declarations and lossy extension edits at import and build', () => {
	for (const protocols of [
		null,
		[],
		{ atproto: null },
		{ atproto: { scopes: 'bad' } },
		{ atproto: { scopes: ['repo:*'] } },
		{ atproto: { signIn: 'silent', scopes: [] } },
		{ atproto: { signIn: 'required', scopes: [] } },
		{ atproto: { extra: true, scopes: [] } },
		{ data: { $link: 'invalid' } },
		{ data: 1.5 },
		{ a: 'a'.repeat(2049) },
		{ data: Array(65).fill(true) },
		{ data: JSON.parse('{"__proto__":1}') }
	]) {
		expect(() => parseManifest(JSON.stringify({ protocols }), new Set())).toThrow(PublishError);
		expect(() => buildManifest({ name: 'invalid', resources: {}, protocols })).toThrow(/protocol/i);
		expect(() => editProtocols(protocols, parsed.protocols)).toThrow(PublishError);
	}
	const cycle: Record<string, unknown> = {};
	cycle.data = cycle;
	expect(() => checkedProtocols(cycle)).toThrow(PublishError);
});
