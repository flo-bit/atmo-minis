import { parseTilePointer } from '@atmo-dev/kit/tiles-data';
import { installRecord } from '../publish/record.js';
import { INSTALL } from '../site.js';
import type { Repo } from './repo.js';

// Installing and uninstalling, apart from where the account and the index come from.

export class NotAvailable extends Error {}

/** What is known of the mini-app being installed: its current CID, and whether it is shown. */
export type Lookup = (did: string, rkey: string) => Promise<{ cid: string | null } | null>;

/**
 * Install records read before deciding: every one an account could have, so that an uninstall
 * leaves no second record behind (a hundred requests to its server at the very most).
 */
export const MAX_INSTALL_RECORDS = 10_000;

/** One write at a time for each account and mini-app in this isolate. */
const writing = new Map<string, Promise<{ installed: boolean }>>();

/**
 * Installs or uninstalls a mini-app for an account: the record mu writes, one for each
 * mini-app. Asked twice at once (a double click), it writes once; already installed, it
 * writes nothing. Uninstalling deletes every record for the mini-app, since two devices can
 * each have written one. The index is told after each change.
 */
export function setInstall(
	repo: Pick<Repo, 'did' | 'list' | 'create' | 'remove' | 'changed'>,
	uri: string,
	on: boolean,
	lookup: Lookup
): Promise<{ installed: boolean }> {
	const pointer = parseTilePointer(uri);
	if (!pointer) return Promise.reject(new NotAvailable('Not a mini-app'));
	const key = `${repo.did}\n${pointer.uri}\n${on}`;
	const current = writing.get(key);
	if (current) return current;
	const started = (async () => {
		const mine = (await repo.list(INSTALL, MAX_INSTALL_RECORDS)).filter(
			(record) => (record.value.subject as { uri?: unknown } | undefined)?.uri === pointer.uri
		);
		if (!on) {
			const removed: string[] = [];
			try {
				for (const record of mine) {
					await repo.remove(INSTALL, record.uri.split('/').pop()!);
					removed.push(record.uri);
				}
			} finally {
				if (removed.length) await repo.changed(removed);
			}
			return { installed: false };
		}
		if (mine.length) return { installed: true };
		const found = await lookup(pointer.did, pointer.rkey);
		// What cannot be shown or played here is not installed here either.
		if (!found?.cid) throw new NotAvailable('This mini-app is not available.');
		const written = await repo.create(INSTALL, installRecord({ uri: pointer.uri, cid: found.cid }));
		await repo.changed([written.uri]);
		return { installed: true };
	})().finally(() => writing.delete(key));
	writing.set(key, started);
	return started;
}
