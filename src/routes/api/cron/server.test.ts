import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
	ingested: 0,
	capped: 0,
	ranked: 0,
	asked: 0,
	pruned: 0,
	ingestFails: false,
	pruneFails: false,
	rankFails: false
}));
vi.mock('#lib/server/contrail/runtime.js', () => ({
	ingest: async () => {
		state.ingested++;
		if (state.ingestFails) throw new Error('Backfill the index first');
	},
	capIndexNow: async () => {
		state.capped++;
		return { removed: [] };
	},
	rankTrendingNow: async (_: unknown, due: boolean) => {
		state.asked++;
		if (!due) return { ranked: 0, changed: false };
		state.ranked++;
		if (state.rankFails) throw new Error('D1 is down');
		return { ranked: 0, changed: false };
	}
}));
vi.mock('@svelte-atproto/oauth/server/stores/cloudflare', () => ({
	pruneD1Sessions: async () => {
		state.pruned++;
		if (state.pruneFails) throw new Error('D1 is down');
		return 3;
	}
}));

import { env } from 'cloudflare:workers';
import { POST } from './+server.js';

const bindings = env as unknown as Record<string, unknown>;
const cron = (secret = 'cron-secret') =>
	POST({
		request: new Request('http://localhost/api/cron', {
			method: 'POST',
			headers: { 'x-cron-secret': secret }
		})
	} as never) as Promise<Response>;

beforeEach(() => {
	Object.assign(state, {
		ingested: 0,
		capped: 0,
		ranked: 0,
		asked: 0,
		pruned: 0,
		ingestFails: false,
		pruneFails: false,
		rankFails: false
	});
	Object.assign(bindings, { CRON_SECRET: 'cron-secret', DB: {}, OAUTH_DB: {} });
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.spyOn(console, 'info').mockImplementation(() => {});
	vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('the scheduled run', () => {
	it('takes only its secret', async () => {
		expect((await cron('wrong')).status).toBe(401);
		expect(state.ingested).toBe(0);
	});

	it('ingests every minute, and prunes old sessions once a day', async () => {
		vi.setSystemTime(new Date('2026-12-04T02:59:00Z'));
		expect((await cron()).status).toBe(200);
		vi.setSystemTime(new Date('2026-12-04T03:00:00Z'));
		expect((await cron()).status).toBe(200);
		vi.setSystemTime(new Date('2026-12-04T03:01:00Z'));
		expect((await cron()).status).toBe(200);
		expect(state).toMatchObject({ ingested: 3, pruned: 1 });
	});

	it('caps what one account adds every ten minutes', async () => {
		for (const minute of ['00', '05', '07', '15']) {
			vi.setSystemTime(new Date(`2026-12-04T10:${minute}:00Z`));
			await cron();
		}
		expect(state).toMatchObject({ ingested: 4, capped: 2 });
	});

	it('ranks Trending every ten minutes, after the cap; a failed ranking fails nothing', async () => {
		for (const minute of ['00', '05', '07', '15']) {
			vi.setSystemTime(new Date(`2026-12-04T10:${minute}:00Z`));
			await cron();
		}
		expect(state.ranked).toBe(2);
		// Every run asks, so that an overdue ranking is done at once.
		expect(state.asked).toBe(4);
		state.rankFails = true;
		vi.setSystemTime(new Date('2026-12-04T10:25:00Z'));
		expect((await cron()).status).toBe(200);
		expect(state.ranked).toBe(3);
	});

	it('prunes even when ingestion failed, and a failed pruning fails nothing', async () => {
		vi.setSystemTime(new Date('2026-12-04T03:00:20Z'));
		state.ingestFails = true;
		expect((await cron()).status).toBe(503);
		expect(state.pruned).toBe(1);
		state.ingestFails = false;
		state.pruneFails = true;
		expect((await cron()).status).toBe(200);
	});
});
