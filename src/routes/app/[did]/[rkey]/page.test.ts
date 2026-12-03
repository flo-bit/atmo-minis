import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authorsOf, did, install, setup, takedown, tile, tileAt } from '../../../../test/index.js';

// The pages themselves: what a labelled, hidden or unchecked author's mini-app answers with.
const state = vi.hoisted(() => ({
	index: undefined as unknown,
	viewer: null as string | null,
	authors: undefined as unknown
}));
vi.mock('#lib/server/contrail/runtime.js', () => ({ index: async () => state.index }));
vi.mock('#lib/server/repo.js', () => ({ viewerDid: () => state.viewer }));
vi.mock('#lib/server/authors.js', () => ({
	loadAuthors: (dids: string[]) => (state.authors as (d: string[]) => unknown)(dids),
	loadAuthor: async (d: string) =>
		(await (state.authors as (d: string[]) => Promise<Map<string, unknown>>)([d])).get(d)
}));

import { env } from 'cloudflare:workers';
import { load as loadApp } from './+page.server.js';
import { load as loadProfile } from '../../../profile/[actor]/+page.server.js';

const app = (name: string, rkey = '3aaa') =>
	loadApp({
		params: { did: did(name), rkey },
		fetch,
		url: new URL(`https://apps.atmo.tools/app/${did(name)}/${rkey}`)
	} as never) as Promise<Record<string, unknown>>;
const profile = (name: string) =>
	loadProfile({
		params: { actor: did(name) },
		fetch,
		getClientAddress: () => '203.0.113.7'
	} as never) as Promise<Record<string, unknown>>;
const status = async (run: Promise<unknown>) =>
	run.then(
		() => 200,
		(cause) => (cause as { status?: number }).status
	);

beforeEach(async () => {
	state.viewer = null;
	state.authors = authorsOf({
		hidden: { labels: ['!hide'] },
		takendown: { labels: ['!takedown'] },
		adult: { labels: ['porn'] },
		graphic: { labels: ['graphic-media'] },
		warned: {
			labels: ['!warn'],
			displayName: 'Warned',
			avatar: 'https://cdn.bsky.app/img/avatar/plain/x/y'
		},
		spam: { labels: ['spam'] },
		scam: { labels: ['scam'] },
		gone: 'gone',
		unknown: 'unknown',
		private: { labels: ['!no-unauthenticated'] }
	});
	state.index = await setup([
		...[
			'clean',
			'hidden',
			'takendown',
			'adult',
			'graphic',
			'warned',
			'spam',
			'scam',
			'gone',
			'unknown',
			'private',
			'removed'
		].map((name) => tile(name, '3aaa', `${name} game`)),
		takedown(did('removed')),
		tile('clean', '3aab', 'Labels itself', { start: 'bafkreib', labels: ['nudity'] }),
		tile('clean', '3aac', 'Hides itself', { start: 'bafkreic', labels: ['!hide'] }),
		install('bob', '3baa', tileAt('clean', '3aaa'))
	]);
});

describe('a mini-app’s page', () => {
	it('shows a clean one, with its link preview', async () => {
		const data = await app('clean');
		expect(data.pageTitle).toBe('clean game');
		expect(data.pageDescription).toBe('clean game is a game');
		expect(data.ogImage).toMatch(/^https:\/\/cdn\.bsky\.app\/img\/feed_thumbnail\/plain\/.+@jpeg$/);
		expect(data.warning).toBeUndefined();
		expect((data.tile as { installs: number }).installs).toBe(1);
		expect(data.installed).toBe(false);
	});

	it.each(['hidden', 'takendown', 'gone', 'private', 'removed'])(
		'is not found for a %s author',
		async (name) => {
			expect(await status(app(name))).toBe(404);
		}
	);

	it('is not found for a mini-app that hides itself, or does not exist', async () => {
		expect(await status(app('clean', '3aac'))).toBe(404);
		expect(await status(app('clean', '3zzz'))).toBe(404);
		expect(await status(app('clean', 'not a key'))).toBe(404);
	});

	it('shows nothing while the author could not be checked', async () => {
		expect(await status(app('unknown'))).toBe(503);
	});

	it.each([
		['adult', '3aaa', 'Adult content', true],
		['clean', '3aab', 'Nudity', true],
		['graphic', '3aaa', 'Graphic media', true],
		['warned', '3aaa', 'Content warning', false],
		['spam', '3aaa', 'Spam', false],
		['scam', '3aaa', 'Scam', true]
	])(
		'covers a labelled one (%s/%s) and keeps it out of link previews',
		async (name, rkey, warning, locked) => {
			const data = await app(name, rkey);
			expect(data.warning).toBe(warning);
			expect(data.locked).toBe(locked);
			expect(data.pageTitle).toBe('Mini-app');
			expect(data.pageDescription).toBeUndefined();
			expect(data.ogImage).toBeUndefined();
			expect(data.noindex).toBe(true);
		}
	);

	it('sends nothing of adult content to a reader who has it off, but its author sees their own', async () => {
		const tileOf = async () =>
			(await app('adult')).tile as { name: string; screenshots: unknown[]; icon?: string };
		expect(await tileOf()).toMatchObject({ name: '', screenshots: [] });
		expect((await tileOf()).icon).toBeUndefined();
		expect((await app('graphic')).tile).toMatchObject({ name: '', screenshots: [] });
		expect((await app('warned')).tile).toMatchObject({ name: 'warned game' });
		// Who made a covered one: no avatar or display name.
		expect((await app('warned')).author).toEqual({
			did: did('warned'),
			handle: `${did('warned').slice(8, 14)}.test`
		});
		state.viewer = did('adult');
		const own = await app('adult');
		expect(own.locked).toBe(false);
		expect(own.tile).toMatchObject({ name: 'adult game' });
	});

	it('shows a signed-in-only account to a signed-in reader, and their install', async () => {
		state.viewer = did('bob');
		expect((await app('private')).pageTitle).toBe('private game');
		expect((await app('clean')).installed).toBe(true);
	});
});

describe('an author’s page', () => {
	it('is limited for each client address', async () => {
		const keys: string[] = [];
		const bindings = env as unknown as { API_LIMIT?: unknown };
		bindings.API_LIMIT = {
			limit: async ({ key }: { key: string }) => (keys.push(key), { success: keys.length < 2 })
		};
		try {
			expect(await status(profile('clean'))).toBe(200);
			expect(await status(profile('clean'))).toBe(429);
			expect(keys).toEqual(['page:203.0.113.7', 'page:203.0.113.7']);
		} finally {
			delete bindings.API_LIMIT;
		}
	});

	it('lists a clean author’s mini-apps, without the ones that label themselves', async () => {
		const data = await profile('clean');
		const { tiles } = data.list as { tiles: { name: string }[] };
		expect(tiles.map((t) => t.name)).toEqual(['clean game']);
	});

	it.each(['hidden', 'takendown', 'gone', 'private', 'removed'])(
		'is not found for a %s account',
		async (name) => {
			expect(await status(profile(name))).toBe(404);
		}
	);

	it('shows nothing while the account could not be checked', async () => {
		expect(await status(profile('unknown'))).toBe(503);
	});

	it.each([
		['adult', 'Adult content'],
		['graphic', 'Graphic media']
	])(
		'lists nothing of an account whose label keeps it off lists (%s), and says why',
		async (name, why) => {
			const data = await profile(name);
			expect(data.unlisted).toBe(why);
			expect(data.covered).toBe(true);
			expect(data.list).toEqual({ tiles: [] });
			expect(data.noindex).toBe(true);
		}
	);

	it('covers each mini-app of an account whose label covers it, and its picture', async () => {
		const data = await profile('warned');
		expect(data.unlisted).toBeUndefined();
		expect(data.covered).toBe(true);
		expect((data.profile as { avatar?: string }).avatar).toBeUndefined();
		const { tiles } = data.list as { tiles: { covered?: { reason: string }; name?: string }[] };
		expect(tiles).toHaveLength(1);
		expect(tiles[0].covered?.reason).toBe('Content warning');
		expect(tiles[0].name).toBeUndefined();
	});
});
