import { beforeEach, expect, it, vi } from 'vitest';
import type { buildRecord } from './record.js';
import { fileCid, manifestCid } from './record.js';

type Stored = Awaited<ReturnType<typeof buildRecord>>;
type Version = { cid: string; value: Stored };
type Put = {
	repo: string;
	collection: string;
	rkey: string;
	record: Stored;
	swapRecord: string | null;
};
const state = vi.hoisted(() => ({
	did: 'did:web:fixture.invalid',
	enabled: true,
	stored: undefined as Version | undefined,
	concurrent: undefined as Version | undefined,
	post: vi.fn(),
	notify: vi.fn()
}));
vi.mock('$app/server', async () => {
	const { parse } = await import('valibot');
	const remote =
		(type: string) => (schema: Parameters<typeof parse>[0], run?: (input: unknown) => unknown) =>
			Object.assign((input: unknown) => run?.(parse(schema, input)), { __: { type } });
	return {
		command: remote('command'),
		query: remote('query'),
		getRequestEvent: () => ({
			locals: {
				did: state.did,
				client: {
					get: async () =>
						state.stored ? { ok: true, data: state.stored } : { ok: false, status: 404 },
					post: state.post
				}
			}
		})
	};
});
vi.mock('../atproto/index.js', () => ({ getAuth: () => ({ api: { can: async () => true } }) }));
vi.mock('../server/contrail/runtime.js', () => ({ notify: state.notify }));
vi.mock('../server/mock.js', () => ({ MOCK_DID: '', mockActive: () => false }));
vi.mock('../public-reads.js', () => ({
	get publicReadsEnabled() {
		return state.enabled;
	}
}));
import { publishTile } from '../apps.remote.js';
import { load } from '../../routes/app/[did]/[rkey]/edit/+page.server.js';

// Exercise the real edit loader, command schema, viewer and putRecord request. Only
// the network and index are simulated, including the PDS's atomic version check.
const publish = publishTile as unknown as (input: unknown) => Promise<{ rkey: string }>;
const edit = (rkey: string) =>
	load({ params: { did: state.did, rkey } } as never) as Promise<{
		existing: { recordCid: string; tile: Stored['tile'] };
	}>;
const version = async (value: Stored) => ({ cid: await manifestCid(value), value });
const current = () => state.stored!;
const atproto = { scopes: ['repo:app.bsky.actor.profile?action=read&repos=author&rkey=self'] };
const protocols = { atproto, other: { nested: [true, null, 4] } };
const link = await fileCid(new Uint8Array([0]));
const resources = {
	'/': {
		src: { $type: 'blob', ref: { $link: link }, size: 1, mimeType: 'text/html' },
		'content-type': 'text/html'
	}
};
const manifest = { name: 'Example', resources, protocols };

beforeEach(() => {
	state.enabled = true;
	state.stored = state.concurrent = undefined;
	state.notify.mockReset();
	state.post.mockReset().mockImplementation(async (method: string, { input }: { input: Put }) => {
		if (method !== 'com.atproto.repo.putRecord') throw Error('Unexpected request');
		if (state.concurrent) state.stored = state.concurrent;
		if ((state.stored?.cid ?? null) !== input.swapRecord)
			return { ok: false, status: 400, data: { error: 'InvalidSwap' } };
		state.stored = await version(input.record);
		return {
			ok: true,
			data: { uri: `at://${input.repo}/${input.collection}/${input.rkey}`, cid: state.stored.cid }
		};
	});
});

it('gates declared reads on create and edit, including declarations retained from the prior record', async () => {
	const { rkey } = await publish({ manifest });
	expect(state.post.mock.calls[0][1].input.swapRecord).toBeNull();
	const first = current().value;
	expect(first.tile).toEqual(manifest);
	expect(first.cid).toEqual(await manifestCid(manifest));
	await publish({
		rkey,
		recordCid: current().cid,
		manifest: { name: 'Renamed', resources, protocols: { atproto } }
	});
	expect(current().value.tile.protocols).toEqual(protocols);
	expect(current().value.createdAt).toBe(first.createdAt);
	expect(current().value.cid).toEqual(await manifestCid({ ...manifest, name: 'Renamed' }));
	const edited = current();
	await expect(
		publish({ manifest: { ...manifest, protocols: { atproto: { scopes: ['invalid'] } } } })
	).rejects.toMatchObject({ status: 400 });
	state.enabled = false;
	await expect(publish({ manifest })).rejects.toMatchObject({ status: 400 });
	await expect(edit(rkey)).rejects.toMatchObject({ status: 422 });
	await expect(
		publish({ rkey, recordCid: edited.cid, manifest: { name: 'No declaration', resources } })
	).rejects.toMatchObject({ status: 400 });
	expect(current()).toBe(edited);
});

it('keeps ordinary creation and edits working without allowing an unpinned update', async () => {
	state.enabled = false;
	const legacy = { name: 'Legacy', resources };
	const { rkey } = await publish({ manifest: legacy });
	await expect(publish({ rkey, manifest: legacy })).rejects.toMatchObject({ status: 400 });
	await expect(publish({ recordCid: current().cid, manifest: legacy })).rejects.toMatchObject({
		status: 400
	});
	const { existing } = await edit(rkey);
	await publish({
		rkey,
		recordCid: existing.recordCid,
		manifest: { ...legacy, name: 'Updated legacy' }
	});
	await expect(publish({ rkey, recordCid: current().cid, manifest })).rejects.toMatchObject({
		status: 400
	});
	expect(current().value.tile).toEqual({ name: 'Updated legacy', resources });
	expect(state.post).toHaveBeenCalledTimes(2);
});

it.each(['before save', 'during save'])(
	'refuses a stale rename if permissions changed %s',
	async (when) => {
		const broad = {
			...manifest,
			protocols: {
				...protocols,
				atproto: { scopes: [...atproto.scopes, 'repo:app.bsky.feed.post?action=read&repos=author'] }
			}
		};
		const { rkey } = await publish({ manifest: broad });
		const { existing: a } = await edit(rkey);
		const { existing: b } = await edit(rkey);
		expect(b.recordCid).toBe(current().cid);
		expect(b.recordCid).not.toBe(current().value.cid);
		const old = current();
		const narrow = { ...manifest, protocols: { atproto, other: { nested: ['revised'] } } };
		await publish({ rkey, recordCid: a.recordCid, manifest: narrow });
		const newer = current();
		if (when === 'during save') {
			state.stored = old;
			state.concurrent = newer;
		}
		state.post.mockClear();
		state.notify.mockClear();
		await expect(
			publish({ rkey, recordCid: b.recordCid, manifest: { ...b.tile, name: 'Stale rename' } })
		).rejects.toMatchObject({ status: 409, body: { message: expect.stringMatching(/reload/i) } });
		expect(state.post).toHaveBeenCalledTimes(when === 'during save' ? 1 : 0);
		if (when === 'during save')
			expect(state.post.mock.calls[0][1].input.swapRecord).toBe(b.recordCid);
		expect(state.notify).not.toHaveBeenCalled();
		expect(current()).toBe(newer);
		expect(current().value.tile).toEqual(narrow);
	}
);
