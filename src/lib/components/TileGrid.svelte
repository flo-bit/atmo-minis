<script lang="ts">
	import { Button } from '@atmo-dev/kit';
	import { moreTiles } from '../apps.remote.js';
	import type { Listed } from '../server/tiles.js';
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
		sort: 'popular' | 'new';
		did?: string;
		search?: string;
		category?: string;
		empty?: string;
	} = $props();

	// What was loaded with the page, and what "Show more" added to it since. Raw: a deep proxy
	// of `of` would never be the `list` it was made from, and nothing added would show.
	let added = $state.raw<{ of: Page; tiles: Listed[]; cursor?: string }>();
	let more = $derived(added?.of === list ? added : undefined);
	let tiles = $derived([...list.tiles, ...(more?.tiles ?? [])]);
	let cursor = $derived(more ? more.cursor : list.cursor);
	let busy = $state(false);
	let problem = $state('');

	async function load() {
		if (busy || !cursor) return;
		busy = true;
		problem = '';
		try {
			const next = await moreTiles({ sort, cursor, did, search, category });
			const seen = new Set(tiles.map((tile) => tile.uri));
			added = {
				of: list,
				tiles: [...(more?.tiles ?? []), ...next.tiles.filter((tile) => !seen.has(tile.uri))],
				cursor: next.cursor
			};
		} catch {
			problem = 'Could not load more.';
		} finally {
			busy = false;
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
