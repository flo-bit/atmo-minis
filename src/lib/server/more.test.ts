import { beforeEach, describe, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { authorsOf, setup, tile } from '../../test/index.js';
import { moreTiles } from './more.js';

const limiter = { allowed: true, keys: [] as string[] };
const bindings = env as unknown as { API_LIMIT?: unknown };

beforeEach(() => {
	limiter.allowed = true;
	limiter.keys.length = 0;
	bindings.API_LIMIT = {
		limit: async ({ key }: { key: string }) => {
			limiter.keys.push(key);
			return { success: limiter.allowed };
		}
	};
});

const authors = authorsOf();
const categories = async () => ({ shown: [], all: ['games'] });
const events = [
	tile('alice', '3aaa', 'One', { start: 'bafkreia', day: 1 }),
	tile('alice', '3aab', 'Two', { start: 'bafkreib', day: 2 })
];
// Contrail's cursor for "everything older than now".
const cursor = btoa(JSON.stringify({ t: Date.parse('2027-01-01') * 1000, u: 'at://~', k: 'time' }))
	.replaceAll('+', '-')
	.replaceAll('/', '_')
	.replace(/=+$/, '');

describe('"Show more"', () => {
	it('is limited for each client address, apart from the API', async () => {
		const index = await setup(events);
		const at = { address: '2001:db8:1:2:aaaa::1', signedIn: false };
		await moreTiles(index, { sort: 'new', cursor }, at, { authors, categories });
		expect(limiter.keys).toEqual(['page:2001:db8:1:2::/64']);
		limiter.allowed = false;
		await expect(
			moreTiles(index, { sort: 'new', cursor }, at, { authors, categories })
		).rejects.toMatchObject({ status: 429 });
	});

	it('lists nothing for a category nobody uses, without a query for it', async () => {
		const index = await setup(events);
		const failing = { ...index, contrail: { query: () => Promise.reject(new Error('queried')) } };
		const at = { address: '203.0.113.7', signedIn: false };
		expect(
			await moreTiles(failing as never, { sort: 'new', cursor, category: 'zzzz' }, at, {
				authors,
				categories
			})
		).toEqual({ tiles: [] });
		const found = await moreTiles(index, { sort: 'new', cursor, category: 'Game' }, at, {
			authors,
			categories
		});
		expect(found.tiles.map((t) => ('name' in t ? t.name : ''))).toEqual(['Two', 'One']);
	});
});
