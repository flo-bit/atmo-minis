import { beforeEach, expect, it, vi } from 'vitest';
import type { TileHost } from '@atmo-dev/kit/tiles';
import { parseTilePointer } from '@atmo-dev/kit/tiles-data';
import { publicReadHost } from './public-read-host.js';
import { tileCard, tileDetail } from './tile.js';

const state = vi.hoisted(() => ({ enabled: true, attach: vi.fn() }));
vi.mock('./public-reads.js', () => ({
	get publicReadsEnabled() {
		return state.enabled;
	}
}));
vi.mock('./mini-protocol/index.js', () => ({ attachPublicReads: state.attach }));

const uri = 'at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/ing.dasl.masl/example';
const cid = 'b' + 'a'.repeat(58);
const manifestCid = 'b' + 'b'.repeat(58);
const pointer = parseTilePointer({ uri, cid })!;
const protocols = { atproto: { scopes: ['repo:social.grain.photo?action=read&repos=author'] } };

function setup() {
	const check = vi.fn(async () => ({ cid, manifestCid }));
	const tile = {
		url: uri,
		cid,
		manifestCid,
		pinned: true,
		manifest: { protocols },
		renderContent: vi.fn(),
		close: vi.fn(async () => true)
	};
	const load = vi.fn(async () => ({ tile, kit: {} }));
	const base = { load, end: vi.fn() } as unknown as TileHost;
	return { host: publicReadHost(base, manifestCid, check), check, tile, load };
}

beforeEach(() => {
	state.enabled = true;
	state.attach.mockReset();
});

it('takes the two pins from different fields and leaves cards alone', () => {
	const tile = { name: 'Mini', resources: { '/': { src: {} } }, protocols };
	const row = { ...pointer, value: { tile, cid: manifestCid } };
	expect(tileDetail(row)).toMatchObject({ cid, readManifestCid: manifestCid });
	expect(tileCard(row)).not.toHaveProperty('readManifestCid');
	expect(tileDetail({ ...row, value: { tile } })?.readManifestCid).toBeNull();
	expect(tileDetail({ ...row, value: { tile: { ...tile, protocols: {} } } })).not.toHaveProperty(
		'readManifestCid'
	);
});

it('waits for Play, binds before each render and aborts synchronously on close, retry or failure', async () => {
	const { host, check, tile, load } = setup();
	expect(check).not.toHaveBeenCalled();
	expect(load).not.toHaveBeenCalled();
	const render = tile.renderContent;
	const loaded = await host.load(pointer);
	expect(check).toHaveBeenCalledWith(uri);
	expect(load).toHaveBeenCalledWith(pointer, { pinned: true });
	expect(state.attach).not.toHaveBeenCalled();
	loaded.tile.renderContent();
	expect(state.attach).toHaveBeenCalledWith(tile, expect.any(AbortSignal), pointer.did);
	expect(state.attach).toHaveBeenCalledBefore(render);
	const signal = (i: number) => state.attach.mock.calls[i][1] as AbortSignal;
	expect(signal(0).aborted).toBe(false);
	const closing = loaded.tile.close();
	expect(signal(0).aborted).toBe(true);
	await closing;
	loaded.tile.renderContent();
	expect(signal(1).aborted).toBe(false);
	render.mockImplementationOnce(() => {
		throw Error('failed');
	});
	expect(() => loaded.tile.renderContent()).toThrow('failed');
	expect(signal(1).aborted).toBe(true);
	expect(signal(2).aborted).toBe(true);
});

it('does not contact the publisher after Stop during the moderation check', async () => {
	const { host, load } = setup();
	const pending = host.load(pointer);
	host.end({});
	await expect(pending).rejects.toMatchObject({ code: 'record-changed' });
	expect(load).not.toHaveBeenCalled();
});

it('never loads a missing, disabled, newly hidden or stale pin', async () => {
	const { host, check, load } = setup();
	state.enabled = false;
	await expect(host.load(pointer)).rejects.toMatchObject({ code: 'record-changed' });
	state.enabled = true;
	await expect(host.load(parseTilePointer(uri)!)).rejects.toMatchObject({ code: 'record-changed' });
	expect(check).not.toHaveBeenCalled();
	check.mockRejectedValueOnce(Error('hidden'));
	await expect(host.load(pointer)).rejects.toThrow('hidden');
	check.mockResolvedValueOnce({ cid: 'newer', manifestCid });
	await expect(host.load(pointer)).rejects.toMatchObject({ code: 'record-changed' });
	expect(load).not.toHaveBeenCalled();
});

it.each([
	{ cid: manifestCid },
	{ manifestCid: cid },
	{ url: uri + '2' },
	{ pinned: false },
	{ manifest: {} },
	{ manifest: { protocols: { atproto: { scopes: ['invalid'] } } } }
])('refuses mismatched identity or declaration %j', async (override) => {
	const { host, tile } = setup();
	Object.assign(tile, override);
	await expect(host.load(pointer)).rejects.toBeDefined();
	expect(state.attach).not.toHaveBeenCalled();
});
