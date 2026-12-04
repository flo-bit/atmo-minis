<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '@atmo-dev/kit';
	import { moreTiles } from '../apps.remote.js';
	import { loadInstalls } from '../installs.svelte.js';
	import type { Listed, Sort } from '../server/tiles.js';
	import TileCard from './TileCard.svelte';

	type Page = { tiles: Listed[]; cursor?: string; incomplete?: boolean };
	let {
		list,
		sort,
		did,
		search,
		category,
		empty = 'Nothing here yet.'
	}: {
		list: Page;
		sort: Sort;
		did?: string;
		search?: string;
		category?: string;
		empty?: string;
	} = $props();

	// Which of these the reader installed: lists are the same for everyone, so it is asked for.
	$effect(() => {
		const did = page.data.viewer?.did;
		if (did) loadInstalls(did);
	});

	// What was loaded with the page, and what "Show more" added to it since. Raw: a deep proxy
	// of `of` would never be the `list` it was made from, and nothing added would show.
	let added = $state.raw<{ of: Page; tiles: Listed[]; cursor?: string }>();
	let more = $derived(added?.of === list ? added : undefined);
	let tiles = $derived([...list.tiles, ...(more?.tiles ?? [])]);
	let cursor = $derived(more ? more.cursor : list.cursor);
	// Both belong to the list they were for: another list (a new search, another category or
	// author) starts without them.
	let pending = $state.raw<Page>();
	let busy = $derived(pending === list);
	let failed = $state.raw<Page>();
	let problem = $derived(failed === list ? 'Could not load more.' : '');

	async function load() {
		if (busy || !cursor) return;
		const target = list;
		const before = more;
		const shown = tiles;
		pending = target;
		failed = undefined;
		try {
			const next = await moreTiles({ sort, cursor, did, search, category });
			// The list changed while this was on its way: the answer was for the old one.
			if (list !== target) return;
			const seen = new Set(shown.map((tile) => tile.uri));
			added = {
				of: target,
				tiles: [...(before?.tiles ?? []), ...next.tiles.filter((tile) => !seen.has(tile.uri))],
				cursor: next.cursor
			};
		} catch {
			failed = target;
		} finally {
			if (pending === target) pending = undefined;
		}
	}
</script>

{#if tiles.length}
	<ul class="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
		{#each tiles as tile (tile.uri)}
			<li class="min-w-0"><TileCard {tile} /></li>
		{/each}
	</ul>
{:else if list.incomplete}
	<p class="text-sm text-base-600 dark:text-base-400">
		Mini-apps cannot be shown right now. Try again in a moment.
	</p>
{:else}
	<p class="text-sm text-base-600 dark:text-base-400">{empty}</p>
{/if}
{#if cursor}
	<div class="mt-8 flex items-center gap-3">
		<Button variant="secondary" loading={busy} onclick={load}>Show more</Button>
		{#if problem}<span role="alert" class="text-sm text-red-700 dark:text-red-400">
				{problem}
			</span>{/if}
	</div>
{/if}
