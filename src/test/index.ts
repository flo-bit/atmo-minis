import { Contrail, createIngestEvent, ingestRecords, recordTimeUs } from '@atmo-dev/contrail';
import { createSqliteDatabase } from '@atmo-dev/contrail/sqlite';
import config, { createAppIndexes } from '../lib/contrail.config.js';
import type { Author } from '../lib/moderation.js';
import { INSTALL, TILE } from '../lib/site.js';

// An index in memory, filled as ingestion fills it, for tests.

export const did = (name: string) => `did:plc:${name.padEnd(24, 'a').slice(0, 24)}`;
export const CID_A = 'bafkreiepkcd7lc5sf5omduagi4war4yi5hg4k4jazghfewjt3mzf62arx4';
export const CID_B = 'bafkreifzpy2ffc3gma7tntlsryqtj5zhaod6y4ra3poxnt2dpqm75oc6pa';
export const CID_PIC = 'bafkreih6pzqg3r65eskgve7md5pf4i6ebmqe6vlkfu7z4jxfoums4sxmp4';
const now = Date.parse('2026-12-03T00:00:00Z') * 1000;

export const blob = (cid: string, mimeType = 'application/octet-stream', size = 100) => ({
	$type: 'blob',
	ref: { $link: cid },
	mimeType,
	size
});

export function tileRecord(
	name: string | undefined,
	{
		start = CID_A as string | null,
		day = 1,
		extra = {} as Record<string, unknown>,
		labels = undefined as string[] | undefined
	} = {}
) {
	return {
		$type: TILE,
		cid: 'bafyreier64k67dctmccuklg4s26pqpyi6erztabdclpbz2yto63f4qa6hq',
		createdAt: `2026-11-${String(day).padStart(2, '0')}T00:00:00.000Z`,
		...(labels
			? {
					labels: {
						$type: 'com.atproto.label.defs#selfLabels',
						values: labels.map((val) => ({ val }))
					}
				}
			: {}),
		tile: {
			...(name === undefined ? {} : { name }),
			description: `${name} is a game`,
			categories: ['game'],
			icons: [{ src: '/icons/512.png', sizes: '512x512', purpose: 'any' }],
			screenshots: [{ src: '/shot.jpg', sizes: '800x1200', label: 'Being played' }],
			resources: {
				...(start ? { '/': { src: blob(start), 'content-type': 'text/html' } } : {}),
				'/icons/512.png': { src: blob(CID_B, 'image/png'), 'content-type': 'image/png' },
				'/shot.jpg': { src: blob(CID_PIC, 'image/jpeg'), 'content-type': 'image/jpeg' }
			},
			...extra
		}
	};
}

export const tileAt = (actor: string, rkey: string) => `at://${did(actor)}/${TILE}/${rkey}`;

function event(actor: string, collection: string, rkey: string, value: Record<string, unknown>) {
	return createIngestEvent({
		did: did(actor),
		collection,
		rkey,
		operation: 'create',
		cid: `cid-${actor}-${rkey}`,
		value,
		timeUs: recordTimeUs(value, collection, config, now)
	});
}

export const tile = (actor: string, rkey: string, ...rest: Parameters<typeof tileRecord>) =>
	event(actor, TILE, rkey, tileRecord(...rest));

/** An install on a day of November 2026, or at a time (ISO); the index's clock is 3 December. */
export const install = (actor: string, rkey: string, subject: string, day: number | string = 2) =>
	event(actor, INSTALL, rkey, {
		$type: INSTALL,
		subject: { uri: subject, cid: 'bafyreifhvvk4nma7f26h5dg4usmqwnprddehmbnwlvtkqmrnwomhljny2u' },
		createdAt:
			typeof day === 'string' ? day : `2026-11-${String(day).padStart(2, '0')}T12:00:00.000Z`
	});

/** An install record deleted, as the stream says it. */
export const uninstall = (actor: string, rkey: string) =>
	createIngestEvent({
		did: did(actor),
		collection: INSTALL,
		rkey,
		operation: 'delete',
		timeUs: now + 1
	});

/** The index's clock (ms): what `recordTimeUs` caps record times at. */
export const NOW = now / 1000;

/** The operator's moderator account in tests. */
export const MODERATOR = did('moderator');

/** A takedown (or another action) on an account or a record, by the operator's moderator. */
export const takedown = (subject: string, rkey = '3maa', action = '!takedown') =>
	createIngestEvent({
		did: MODERATOR,
		collection: 'tools.atmo.moderation.action',
		rkey,
		operation: 'create',
		cid: `cid-moderator-${rkey}`,
		value: {
			$type: 'tools.atmo.moderation.action',
			subject,
			action,
			createdAt: '2026-12-02T00:00:00.000Z'
		},
		timeUs: now
	});

export async function setup(events: ReturnType<typeof event>[] = []) {
	const db = createSqliteDatabase(':memory:');
	const contrail = new Contrail({
		...config,
		moderation: { moderators: [MODERATOR], reports: false },
		db
	});
	await contrail.init();
	await createAppIndexes(db);
	if (events.length) await ingestRecords(db, events, contrail.config);
	return { db, contrail, add: (more: typeof events) => ingestRecords(db, more, contrail.config) };
}

/** Authors as the lookup would give them: everyone clean unless named here. */
export function authorsOf(special: Record<string, Partial<Author> | 'gone' | 'unknown'> = {}) {
	const byDid = new Map(Object.entries(special).map(([name, value]) => [did(name), value]));
	return async (dids: readonly string[]) =>
		new Map(
			dids.map((d): [string, Author] => {
				const given = byDid.get(d);
				if (given === 'gone') return [d, { did: d, state: 'gone' }];
				if (given === 'unknown') return [d, { did: d, state: 'unknown' }];
				return [
					d,
					{
						did: d,
						state: 'known',
						handle: `${d.slice(8, 14)}.test`,
						labels: [],
						...given
					} as Author
				];
			})
		);
}
