import { error } from '@sveltejs/kit';
import { dev } from '$app/env';
import { command, getRequestEvent, query } from '$app/server';
import { parseTilePointer } from '@atmo-dev/kit/tiles-data';
import { createTID } from '@svelte-atproto/oauth/helper';
import * as v from 'valibot';
import { editProtocols } from './publish/protocols.js';
import {
	PublishError,
	buildManifest,
	buildRecord,
	isBlobRef,
	type BlobRef
} from './publish/record.js';
import { index, notify } from './server/contrail/runtime.js';
import { NotAvailable, setInstall } from './server/installs.js';
import { cardPicture, writePost } from './server/post.js';
import { MOCK_DID } from './server/mock.js';
import { publicReadsEnabled } from './public-reads.js';
import { moreTiles as more } from './server/more.js';
import { needsSignIn } from './server/reauth.js';
import { viewer, viewerDid } from './server/repo.js';
import { readerChoices } from './server/choices.js';
import { overLimit, pageLimited, readerLimited } from './server/rate-limit.js';
import { getTile, listInstalls, uncovered, type Shown } from './server/tiles.js';
import { CID, DID, RKEY, TILE, tileUri } from './site.js';

const tile = v.pipe(
	v.string(),
	v.maxLength(600),
	v.check((uri) => !!parseTilePointer(uri))
);

/**
 * Installs or uninstalls a mini-app for the signed-in account (`server/installs.ts`). The
 * account is the session's; nothing in the request names one.
 */
export const setInstalled = command(v.object({ uri: tile, on: v.boolean() }), async (input) => {
	const repo = viewer();
	try {
		return await setInstall(repo, input.uri, input.on, async (did, rkey) => {
			// The record as its author has it now, so that what is recorded is its current version.
			// (The pretend account's records are in the index already; a build has no such account.)
			if (!(dev && did === MOCK_DID)) await notify(`at://${did}/${TILE}/${rkey}`);
			const found = await getTile(await index(), did, rkey, {
				signedIn: true,
				choices: await readerChoices(repo.did)
			});
			// Only what this reader may see: covered is fine, adult content they switched off is not.
			const decision = found?.verdict;
			const shown =
				decision?.action === 'allow' || (decision?.action === 'warn' && decision.override);
			return found && shown ? { cid: found.tile.cid } : null;
		});
	} catch (cause) {
		if (cause instanceof NotAvailable) error(404, 'This mini-app is not available.');
		throw cause;
	}
});

/**
 * The addresses of the mini-apps the signed-in account installed, for the cards of a list: lists
 * are kept for every reader alike, so what one reader installed is asked for beside them.
 */
export const installedUris = query(async (): Promise<string[]> => {
	const did = viewerDid();
	if (!did) return [];
	if (await readerLimited(did)) error(429, 'Too many at once. Try again in a minute.');
	return [...new Set((await listInstalls(await index(), did)).map((install) => install.subject))];
});

/** More of a list, for "Show more". The same rules as the page it continues. */
export const moreTiles = query(
	v.object({
		sort: v.picklist(['trending', 'popular', 'new']),
		cursor: v.pipe(v.string(), v.maxLength(512)),
		did: v.optional(v.pipe(v.string(), v.maxLength(300))),
		search: v.optional(v.pipe(v.string(), v.maxLength(100))),
		category: v.optional(v.pipe(v.string(), v.maxLength(32)))
	}),
	async (input) => {
		const viewer = viewerDid();
		return more(await index(), input, {
			address: getRequestEvent().getClientAddress(),
			signedIn: !!viewer,
			choices: await readerChoices(viewer)
		});
	}
);

/**
 * A mini-app a label covers on a list, once the reader asked to see it: the card the list left
 * out. Nothing a list would leave out for this reader.
 */
export const uncover = query(tile, async (uri): Promise<Shown> => {
	if (await pageLimited(getRequestEvent().getClientAddress()))
		error(429, 'Too many at once. Try again in a minute.');
	const pointer = parseTilePointer(uri)!;
	const viewer = viewerDid();
	const card = await uncovered(await index(), pointer.did, pointer.rkey, {
		signedIn: !!viewer,
		choices: await readerChoices(viewer)
	});
	if (!card) error(404, 'Not found');
	return card;
});

/** Recheck the page's moderation and both pins at Play, not just at preload time. */
export const checkPlayback = command(
	v.object({ uri: tile, warning: v.optional(v.pipe(v.string(), v.maxLength(1024))) }),
	async ({ uri, warning }) => {
		if (!publicReadsEnabled) error(404, 'Not found');
		if (await pageLimited(getRequestEvent().getClientAddress()))
			error(429, 'Too many at once. Try again in a minute.');
		const { did, rkey } = parseTilePointer(uri)!;
		const viewer = viewerDid();
		const found = await getTile(await index(), did, rkey, {
			signedIn: !!viewer,
			choices: await readerChoices(viewer)
		});
		const decision = found?.verdict;
		if (
			!found?.tile.readManifestCid ||
			!found.tile.cid ||
			found.author.did !== did ||
			!(
				decision?.action === 'allow' ||
				(decision?.action === 'warn' &&
					(decision.override || viewer === did) &&
					decision.warning === warning)
			)
		)
			error(404, 'Mini-app not available.');
		return { cid: found.tile.cid, manifestCid: found.tile.readManifestCid };
	}
);

function build<T>(make: () => T): T {
	try {
		return make();
	} catch (cause) {
		if (cause instanceof PublishError) error(400, cause.message);
		throw cause;
	}
}

async function mayPublish(repo: ReturnType<typeof viewer>) {
	if (!(await repo.can('publish'))) needsSignIn('publish', await repo.can('post'));
}

/**
 * The files the account's mini-apps already consist of, by CID, with the reference its server
 * gave for each: a file that is there is not sent again.
 */
export const existingBlobs = query(async () => {
	const repo = viewer();
	const blobs: Record<string, BlobRef> = {};
	for (const record of await repo.list(TILE, 300)) {
		const resources = (record.value.tile as { resources?: unknown } | undefined)?.resources;
		if (!resources || typeof resources !== 'object') continue;
		for (const entry of Object.values(resources as Record<string, { src?: unknown }>)) {
			if (isBlobRef(entry?.src))
				blobs[entry.src.ref.$link] = {
					$type: 'blob',
					ref: { $link: entry.src.ref.$link },
					mimeType: entry.src.mimeType,
					size: entry.src.size
				};
		}
	}
	return blobs;
});

/**
 * Whether the account's server has a file one of its mini-apps names, before it is left out of
 * an upload. Counted with the uploads.
 */
export const haveBlob = query(v.pipe(v.string(), v.regex(CID)), async (cid) => {
	const repo = viewer();
	if (await overLimit('UPLOAD_LIMIT', repo.did))
		error(429, 'Too many files at once. Try again in a minute.');
	return repo.hasBlob(cid);
});

const picture = v.object({
	src: v.pipe(v.string(), v.maxLength(1024)),
	sizes: v.optional(v.pipe(v.string(), v.maxLength(16))),
	purpose: v.optional(v.pipe(v.string(), v.maxLength(40))),
	label: v.optional(v.pipe(v.string(), v.maxLength(1000)))
});
const size = v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(16384)));
const blobRef = v.object({
	$type: v.literal('blob'),
	ref: v.object({ $link: v.pipe(v.string(), v.regex(CID)) }),
	mimeType: v.pipe(v.string(), v.maxLength(255)),
	size: v.pipe(v.number(), v.integer(), v.minValue(0))
});

const manifestInput = v.object({
	// buildManifest validates the complete map without stripping sibling properties.
	protocols: v.optional(v.unknown()),
	name: v.pipe(v.string(), v.maxLength(1000)),
	short_name: v.optional(v.pipe(v.string(), v.maxLength(400))),
	description: v.optional(v.pipe(v.string(), v.maxLength(3000))),
	categories: v.optional(v.pipe(v.array(v.pipe(v.string(), v.maxLength(64))), v.maxLength(8))),
	icons: v.optional(v.pipe(v.array(picture), v.maxLength(8))),
	screenshots: v.optional(v.pipe(v.array(picture), v.maxLength(8))),
	sizing: v.optional(
		v.object({
			width: size,
			height: size,
			minWidth: size,
			minHeight: size,
			maxWidth: size,
			maxHeight: size
		})
	),
	background_color: v.optional(v.pipe(v.string(), v.maxLength(16))),
	theme_color: v.optional(v.pipe(v.string(), v.maxLength(16))),
	resources: v.record(
		v.pipe(v.string(), v.maxLength(1024)),
		v.object({ src: blobRef, 'content-type': v.pipe(v.string(), v.maxLength(127)) })
	)
});

/**
 * Writes the mini-app's record to the signed-in account: a new one, or with `rkey` the one
 * there already, whose address (and so every install of it) stays the same.
 */
export const publishTile = command(
	v.object({
		rkey: v.optional(v.pipe(v.string(), v.regex(RKEY))),
		recordCid: v.optional(v.pipe(v.string(), v.regex(CID))),
		manifest: manifestInput
	}),
	async (input) => {
		const repo = viewer();
		await mayPublish(repo);
		// Never merge a stale form with a newer record, even on a metadata-only save.
		const conflict = 'This mini-app changed or was deleted. Reload before editing it again.';
		if (!!input.rkey !== !!input.recordCid) error(400, 'Reload the mini-app before saving.');
		const before = input.rkey ? await repo.get(TILE, input.rkey) : undefined;
		if (input.rkey && before?.cid !== input.recordCid) error(409, conflict);
		const prior = before?.value.tile as { protocols?: unknown } | undefined;
		const manifest = build(() =>
			buildManifest({
				...input.manifest,
				protocols: editProtocols(prior?.protocols, input.manifest.protocols)
			})
		);
		if (manifest.protocols?.atproto && !publicReadsEnabled)
			error(400, 'Publishing mini-apps that read public data is disabled.');
		const rkey = input.rkey ?? createTID();
		// A change keeps the date it was first published: saving again does not make it new.
		const first = Date.parse(String(before?.value.createdAt ?? ''));
		const record = await buildRecord(
			manifest,
			Number.isFinite(first) ? new Date(first) : undefined
		);
		// Only the PDS can atomically check for a change after the read above.
		const written = await repo.put(TILE, rkey, record, input.recordCid ?? null);
		if (!written) error(409, input.rkey ? conflict : 'This address is taken. Try again.');
		await repo.changed([written.uri]);
		return { uri: written.uri, did: repo.did, rkey };
	}
);

/** Deletes one of the signed-in account's own mini-apps. Installs of it lead nowhere after. */
export const deleteTile = command(
	v.object({ rkey: v.pipe(v.string(), v.regex(RKEY)) }),
	async (input) => {
		const repo = viewer();
		await mayPublish(repo);
		if (!(await repo.get(TILE, input.rkey))) error(404, 'Mini-app not found');
		await repo.remove(TILE, input.rkey);
		await repo.changed([tileUri(repo.did, input.rkey)]);
	}
);

const facet = v.object({
	index: v.object({
		byteStart: v.pipe(v.number(), v.integer(), v.minValue(0)),
		byteEnd: v.pipe(v.number(), v.integer(), v.minValue(0))
	}),
	features: v.pipe(
		v.array(
			v.variant('$type', [
				v.object({
					$type: v.literal('app.bsky.richtext.facet#link'),
					uri: v.pipe(v.string(), v.maxLength(3000), v.regex(/^https?:\/\//))
				}),
				v.object({
					$type: v.literal('app.bsky.richtext.facet#tag'),
					tag: v.pipe(v.string(), v.maxLength(640))
				}),
				v.object({
					$type: v.literal('app.bsky.richtext.facet#mention'),
					did: v.pipe(v.string(), v.regex(DID))
				})
			])
		),
		v.maxLength(3)
	)
});

/** Accounts with a post under way in this isolate. */
const posting = new Set<string>();

/**
 * A Bluesky post about a mini-app from the signed-in account, with its link card, written by
 * this server as every other write is. Not for a mini-app a label covers.
 */
export const postTile = command(
	v.object({
		uri: tile,
		text: v.pipe(v.string(), v.maxBytes(3000)),
		facets: v.pipe(v.array(facet), v.maxLength(50)),
		languages: v.optional(
			v.pipe(
				v.array(v.pipe(v.string(), v.regex(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{1,8})*$/))),
				v.maxLength(3)
			)
		),
		/** Whether the post has the mini-app's card: the author may have removed it. */
		card: v.boolean()
	}),
	async ({ uri, ...input }) => {
		const repo = viewer();
		// Each post reads the index, a profile, and a picture of up to 1 MB: one at a time for an
		// account in an isolate, and 60 a minute (the API's namespace, under a key of its own).
		if (posting.has(repo.did) || (await overLimit('API_LIMIT', `post:${repo.did}`)))
			error(429, 'Too many posts at once. Try again in a minute.');
		posting.add(repo.did);
		try {
			const { did, rkey } = parseTilePointer(uri)!;
			const found = await getTile(await index(), did, rkey, {
				signedIn: true,
				choices: await readerChoices(repo.did)
			});
			if (!found || found.verdict.action === 'hide') error(404, 'This mini-app is not available.');
			const { fetch } = getRequestEvent();
			const written = await writePost(repo, input, found, () =>
				cardPicture(found.tile.preview, fetch)
			);
			return { uri: written.uri };
		} finally {
			posting.delete(repo.did);
		}
	}
);
