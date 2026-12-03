<script lang="ts">
	import TileGrid from '#lib/components/TileGrid.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<div class="flex w-full flex-col gap-12 px-5 py-8 sm:px-8">
	<section aria-labelledby="popular">
		<h1 id="popular" class="mb-5 text-xl font-semibold">Popular</h1>
		<TileGrid list={data.popular} sort="popular" />
	</section>
	<section aria-labelledby="new">
		<h2 id="new" class="mb-5 text-xl font-semibold">New</h2>
		<TileGrid list={data.fresh} sort="new" />
	</section>
</div>
