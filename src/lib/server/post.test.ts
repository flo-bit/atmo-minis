import { describe, expect, it, vi } from 'vitest';
import type { Verdict } from '../moderation.js';
import type { TileDetail } from '../tile.js';
import { linkCard, postText } from '../post.js';
import { cardPicture, mayPost, writePost } from './post.js';
import type { Repo } from './repo.js';

const CID = 'bafkreiepkcd7lc5sf5omduagi4war4yi5hg4k4jazghfewjt3mzf62arx4';
const did = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
const tile = {
	uri: `at://${did}/ing.dasl.masl/3aaa`,
	cid: null,
	did,
	rkey: '3aaa',
	name: 'Paper Aces',
	description: 'Fly a paper plane.',
	categories: [],
	installs: 0,
	screenshots: [],
	files: 1,
	bytes: 1,
	preview: `https://cdn.bsky.app/img/feed_thumbnail/plain/${did}/${CID}@jpeg`
} satisfies TileDetail;
const allow: Verdict = { action: 'allow' };
const link = `https://apps.atmo.tools/app/${did}/3aaa`;

function account({ post = true } = {}) {
	return {
		did: 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb',
		can: vi.fn(async (what: string) => what !== 'post' || post),
		uploadImage: vi.fn(async (bytes: Uint8Array) => ({
			$type: 'blob',
			ref: { $link: CID },
			mimeType: 'image/jpeg',
			size: bytes.length
		})),
		create: vi.fn(async (collection: string) => ({ uri: `at://x/${collection}/3p`, cid: 'c' }))
	} as unknown as Repo & {
		create: ReturnType<typeof vi.fn>;
		uploadImage: ReturnType<typeof vi.fn>;
	};
}
const picture = async () => new Uint8Array([0xff, 0xd8, 1]);
const input = { text: postText(tile), facets: [], languages: ['en'], card: true };

describe('the composer starts with', () => {
	it('the name and the link, and the card with its title and description', () => {
		expect(postText(tile)).toBe(`Paper Aces\n${link}`);
		expect(linkCard(tile)).toEqual({
			uri: link,
			title: 'Paper Aces',
			description: 'Fly a paper plane.'
		});
	});
});

describe('posting a mini-app', () => {
	it('writes a post with the card and its picture, uploaded as a JPEG', async () => {
		const repo = account();
		await writePost(repo, input, { tile, verdict: allow }, picture);
		expect(repo.uploadImage).toHaveBeenCalledWith(expect.any(Uint8Array), 'image/jpeg');
		const [collection, record] = repo.create.mock.calls[0];
		expect(collection).toBe('app.bsky.feed.post');
		expect(record).toMatchObject({
			$type: 'app.bsky.feed.post',
			text: `Paper Aces\n${link}`,
			langs: ['en'],
			embed: {
				$type: 'app.bsky.embed.external',
				external: {
					uri: link,
					title: 'Paper Aces',
					description: 'Fly a paper plane.',
					thumb: { $type: 'blob', ref: { $link: CID }, mimeType: 'image/jpeg' }
				}
			}
		});
	});

	it('a card the author removed is not added back; a picture that fails leaves it out', async () => {
		const repo = account();
		await writePost(repo, { ...input, card: false }, { tile, verdict: allow }, picture);
		expect(repo.create.mock.calls[0][1].embed).toBeUndefined();
		expect(repo.uploadImage).not.toHaveBeenCalled();
		repo.uploadImage.mockRejectedValueOnce(new Error('refused'));
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		await writePost(repo, input, { tile, verdict: allow }, picture);
		expect(repo.create.mock.calls[1][1].embed.external.thumb).toBeUndefined();
	});

	it('without the permission, says to sign in again to post, and writes nothing', async () => {
		const repo = account({ post: false });
		await expect(writePost(repo, input, { tile, verdict: allow }, picture)).rejects.toMatchObject({
			status: 403,
			body: { message: 'Sign in again to post to Bluesky.', reauth: 'post' }
		});
		expect(repo.create).not.toHaveBeenCalled();
	});

	it('a covered or locked mini-app is not posted from here', async () => {
		const covered: Verdict = { action: 'warn', warning: 'x', labels: ['!warn'], override: true };
		const locked: Verdict = { action: 'warn', warning: 'x', labels: ['porn'], override: false };
		for (const verdict of [covered, locked, { action: 'cover' } as Verdict]) {
			expect(mayPost(verdict)).toBe(false);
			const repo = account();
			await expect(writePost(repo, input, { tile, verdict }, picture)).rejects.toMatchObject({
				status: 403
			});
			expect(repo.create).not.toHaveBeenCalled();
		}
		expect(mayPost(allow)).toBe(true);
	});

	it('refuses an empty post without a card, and one over 300 characters', async () => {
		const repo = account();
		const found = { tile, verdict: allow };
		await expect(
			writePost(repo, { ...input, text: ' ', card: false }, found, picture)
		).rejects.toMatchObject({ status: 400 });
		await expect(
			writePost(repo, { ...input, text: 'é'.repeat(301) }, found, picture)
		).rejects.toMatchObject({ status: 400 });
		await writePost(repo, { ...input, text: '' }, found, picture);
		expect(repo.create).toHaveBeenCalledTimes(1);
	});
});

describe('the card picture', () => {
	it('is the CDN JPEG, and nothing from elsewhere or too large', async () => {
		const jpeg = (size: number, type = 'image/jpeg') =>
			vi.fn(
				async () =>
					new Response(new Uint8Array(size), {
						headers: { 'content-type': type, 'content-length': String(size) }
					})
			);
		expect(await cardPicture(tile.preview, jpeg(10))).toHaveLength(10);
		expect(await cardPicture('https://example.com/x.jpg', jpeg(10))).toBeUndefined();
		expect(await cardPicture(undefined, jpeg(10))).toBeUndefined();
		expect(await cardPicture(tile.preview, jpeg(1_000_001))).toBeUndefined();
		expect(await cardPicture(tile.preview, jpeg(10, 'image/webp'))).toBeUndefined();
	});
});
