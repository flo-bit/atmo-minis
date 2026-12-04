import { parseTilePointer } from '@atmo-dev/kit/tiles-data';
import picked from './picks.json' with { type: 'json' };

// Home's categories: each a list of mini-apps picked by hand, in the order they are shown
// (`picks.json`; an entry's `note` is for whoever keeps the list). A category a mini-app's own
// manifest names is another thing: the search page filters by those.

export type Pick = { id: string; name: string; uris: string[] };

/** The lists as they are used: every address a mini-app's by DID, each once. */
export const PICKS: Pick[] = picked.map(({ id, name, tiles }) => ({
	id,
	name,
	uris: [
		...new Set(
			tiles.flatMap(({ uri }) => {
				const pointer = parseTilePointer(uri);
				return pointer?.did.startsWith('did:') ? [pointer.uri] : [];
			})
		)
	]
}));

export const pickOf = (id: string | null | undefined) => PICKS.find((pick) => pick.id === id);
