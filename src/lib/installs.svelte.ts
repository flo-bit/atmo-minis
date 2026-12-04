import { SvelteMap } from 'svelte/reactivity';
import { installedUris, setInstalled } from './apps.remote.js';

// What the signed-in account has installed, as every card, sheet and page of this tab shows it:
// one answer, so that installing on a card is seen on the sheet and the page too.

/** By the mini-app's at-URI: what was last read or asked for. */
const known = new SvelteMap<string, boolean>();
/** Writes under way: a second press does nothing, and a late list does not undo the first. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing is shown from it
const writing = new Set<string>();
let reader: string | undefined;

/** Reads the account's installs once; another account starts over. */
export function loadInstalls(did: string) {
	if (reader === did) return;
	reader = did;
	known.clear();
	void (async () => {
		try {
			const uris = await installedUris();
			if (reader !== did) return;
			for (const uri of uris) if (!writing.has(uri) && !known.has(uri)) known.set(uri, true);
		} catch {
			// Cards then offer Install for what is installed already, which writes nothing twice.
			if (reader === did) reader = undefined;
		}
	})();
}

/** Whether it is installed: what a press or the list said, else what the page was loaded with. */
export const isInstalled = (uri: string, loaded = false) => known.get(uri) ?? loaded;

/**
 * Installs or uninstalls: shown at once, and taken back when the write failed. Answers with what
 * went wrong, if anything.
 */
export async function setInstall(uri: string, on: boolean): Promise<string | undefined> {
	if (writing.has(uri)) return undefined;
	const before = known.get(uri);
	writing.add(uri);
	known.set(uri, on);
	try {
		await setInstalled({ uri, on });
		return undefined;
	} catch (error) {
		if (before === undefined) known.set(uri, !on);
		else known.set(uri, before);
		const message = (error as { body?: { message?: string } })?.body?.message;
		return message ?? (on ? 'Could not install.' : 'Could not uninstall.');
	} finally {
		writing.delete(uri);
	}
}
