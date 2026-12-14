import type { TileHost } from '@atmo-dev/kit/tiles';
import type { Tile } from '@dasl/tile-loader';
import { checkedProtocols } from './publish/protocols.js';
import { publicReadsEnabled } from './public-reads.js';

type Pins = { cid: string; manifestCid: string };
type Attach = typeof import('./mini-protocol/index.js').attachPublicReads;

// Kit retries by closing and rendering the *same* Tile without loading it again.
// Keep the real instance (including its private fields) and scope each listener to one mount.
function bindReadMounts(tile: Tile, author: string, attach: Attach) {
	const render = tile.renderContent.bind(tile);
	const close = tile.close.bind(tile);
	let run: AbortController | undefined;
	tile.renderContent = (...args) => {
		run?.abort();
		run = new AbortController();
		try {
			attach(tile, run.signal, author);
			return render(...args);
		} catch (cause) {
			run.abort();
			throw cause;
		}
	};
	tile.close = () => {
		run?.abort();
		return close();
	};
}

/** A page-specific load hook. Running limits, navigation, guards and cleanup stay with Kit. */
export function publicReadHost(
	host: TileHost,
	manifestCid: string | null,
	check: (uri: string) => Promise<Pins>
): TileHost {
	const adapted: TileHost = Object.create(host);
	// This adapter belongs to one player. Stop during the moderation check must
	// not start a new PDS fetch when that check eventually finishes.
	let attempt = 0;
	adapted.end = (key) => {
		attempt++;
		host.end(key);
	};
	adapted.load = async (pointer) => {
		const mine = ++attempt;
		const changed = Object.assign(new Error('Mini-app changed'), { code: 'record-changed' });
		if (!publicReadsEnabled || !manifestCid || !pointer.cid || pointer.cid === manifestCid)
			throw changed;
		const pins = await check(pointer.uri);
		if (mine !== attempt || pins.cid !== pointer.cid || pins.manifestCid !== manifestCid)
			throw changed;
		const [loaded, bridge] = await Promise.all([
			host.load(pointer, { pinned: true }),
			import('./mini-protocol/index.js')
		]);
		const { tile } = loaded;
		// The AT loader computes both hashes from the current PDS record. Its two-pin
		// option accepts either hash, so require both here against the moderated record.
		if (
			mine !== attempt ||
			!tile.pinned ||
			tile.url !== pointer.uri ||
			tile.cid !== pointer.cid ||
			tile.manifestCid !== manifestCid ||
			!checkedProtocols((tile.manifest as { protocols?: unknown })?.protocols)?.atproto
		)
			throw changed;
		bindReadMounts(tile, pointer.did, bridge.attachPublicReads);
		return loaded;
	};
	return adapted;
}
