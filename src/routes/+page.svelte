<script lang="ts">
	import Chips from '#lib/components/Chips.svelte';
	import TileGrid from '#lib/components/TileGrid.svelte';
	import { PICKS } from '#lib/picks.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let chips = $derived([
		{ name: 'All', href: '/', on: !data.category },
		...PICKS.map(({ id, name }) => ({
			name,
			href: `/?category=${id}`,
			on: id === data.category
		}))
	]);
</script>

<div class="flex w-full flex-col gap-10 px-5 py-8 sm:px-8">
	<h1 class="sr-only">Mini-apps</h1>
	<Chips label="Categories" items={chips} />
	{#if data.picked}
		<TileGrid list={data.picked} sort="popular" />
	{:else if data.trending}
		<!-- Nothing installed lately: no Trending, rather than an empty one. -->
		{#if data.trending.tiles.length || data.trending.incomplete}
			<section aria-labelledby="trending">
				<h2 id="trending" class="mb-5 text-xl font-semibold">Trending</h2>
				<TileGrid list={data.trending} sort="trending" />
			</section>
		{/if}
		<section aria-labelledby="top">
			<h2 id="top" class="mb-5 text-xl font-semibold">Top</h2>
			<TileGrid list={data.top} sort="popular" />
		</section>
		<section aria-labelledby="new">
			<h2 id="new" class="mb-5 text-xl font-semibold">New</h2>
			<TileGrid list={data.fresh} sort="new" />
		</section>
	{/if}
</div>
