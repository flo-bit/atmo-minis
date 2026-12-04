<script lang="ts">
	import { Button, Input } from '@atmo-dev/kit';
	import Chips from '#lib/components/Chips.svelte';
	import TileGrid from '#lib/components/TileGrid.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	// A category reached from a mini-app's page may be one too rare for the filter: shown while on.
	let chips = $derived(
		data.category && !data.categories.shown.includes(data.category)
			? [...data.categories.shown, data.category]
			: data.categories.shown
	);

	const href = (category: string) => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- made and used here
		const query = new URLSearchParams();
		if (data.q) query.set('q', data.q);
		if (category) query.set('category', category);
		return `/search${query.size ? `?${query}` : ''}`;
	};
</script>

<div class="flex w-full flex-col gap-6 px-5 py-8 sm:px-8">
	<h1 class="sr-only">Search</h1>
	<form action="/search" role="search" class="flex max-w-xl gap-2">
		<label for="q" class="sr-only">Search mini-apps</label>
		<Input
			id="q"
			name="q"
			type="search"
			value={data.q}
			placeholder="Search mini-apps"
			maxlength={100}
			autocomplete="off"
		/>
		{#if data.category}<input type="hidden" name="category" value={data.category} />{/if}
		<Button type="submit">Search</Button>
	</form>

	{#if chips.length}
		<Chips
			label="Categories"
			items={chips.map((name) => {
				const on = name === data.category;
				return {
					name: name.charAt(0).toUpperCase() + name.slice(1),
					href: href(on ? '' : name),
					on
				};
			})}
		/>
	{/if}

	{#if data.list}
		<TileGrid
			list={data.list}
			sort="popular"
			search={data.q || undefined}
			category={data.category || undefined}
			empty="No mini-apps found."
		/>
	{/if}
</div>
