<script lang="ts">
	import { Icon } from '@atmo-dev/kit';
	import { Download } from '@sketchyicons/svelte';
	import type { Listed } from '../server/tiles.js';
	import { tilePath } from '../site.js';
	import { count } from '../ui.svelte.js';
	import AppIcon from './AppIcon.svelte';

	let { tile }: { tile: Listed } = $props();
	let failed = $state<string>();
	let image = $state<HTMLImageElement>();
	// A picture that failed before the page came alive never says so again.
	$effect(() => {
		if (image && tile.screenshot && image.complete && image.naturalWidth === 0)
			failed = tile.screenshot;
	});
	let picture = $derived(tile.screenshot !== failed ? tile.screenshot : undefined);
</script>

<a
	href={tilePath(tile.did, tile.rkey)}
	class="group flex flex-col gap-2.5 rounded-ui focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-700 dark:focus-visible:outline-accent-300"
>
	<span
		class="relative flex aspect-[16/10] items-center justify-center overflow-hidden rounded-ui border border-base-200 bg-base-100 dark:border-base-800 dark:bg-base-900"
	>
		{#if picture}
			<img
				bind:this={image}
				src={picture}
				alt=""
				loading="lazy"
				decoding="async"
				class="size-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.02] motion-reduce:transition-none"
				onerror={() => (failed = tile.screenshot)}
			/>
		{:else}
			<AppIcon name={tile.name} src={tile.icon} class="size-2/5" />
		{/if}
	</span>
	<span class="flex min-w-0 items-center gap-2.5">
		{#if picture}<AppIcon name={tile.name} src={tile.icon} class="size-9" />{/if}
		<span class="flex min-w-0 flex-1 flex-col">
			<span class="truncate text-sm font-semibold">{tile.name}</span>
			<span class="truncate text-xs text-base-600 dark:text-base-400">
				{tile.author.handle ? `@${tile.author.handle}` : tile.author.did}
			</span>
		</span>
		{#if tile.installs}
			<span
				class="flex shrink-0 items-center gap-1 text-xs text-base-600 tabular-nums dark:text-base-400"
				title="{tile.installs} {tile.installs === 1 ? 'install' : 'installs'}"
			>
				<Icon img={Download} size={13} />
				<span>{count(tile.installs)}</span>
				<span class="sr-only">{tile.installs === 1 ? 'install' : 'installs'}</span>
			</span>
		{/if}
	</span>
</a>
