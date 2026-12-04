<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { Button, Icon, Modal } from '@atmo-dev/kit';
	import { Play } from '@sketchyicons/svelte';
	import type { PageData } from '../../routes/app/[did]/[rkey]/$types.js';
	import { profilePath, tilePath } from '../site.js';
	import { bytesLabel } from '../tile.js';
	import AppIcon from './AppIcon.svelte';
	import TileActions from './TileActions.svelte';

	// A mini-app before it is played, over the list it was found in: its picture, all of what it
	// says of itself, what there is to download and who made it. Nothing of it is loaded here but
	// its pictures; Open leads to its page, where it runs.
	let { data }: { data: PageData } = $props();
	let tile = $derived(data.tile);
	let author = $derived(data.author);
	let href = $derived(tilePath(tile.did, tile.rkey));
	// The card's own picture, which is there already.
	let picture = $derived(tile.screenshot);
</script>

<!-- The sheet is a step of the history at the mini-app's address: closing it goes back. -->
<Modal bind:open={() => true, (open) => !open && history.back()} title={tile.name}>
	<div class="flex flex-col gap-5">
		<div class="-mt-2 flex items-center gap-3">
			<AppIcon name={tile.name} src={tile.icon} class="size-11" />
			<div class="flex min-w-0 flex-col text-sm">
				<a
					href={profilePath(author.handle ?? author.did)}
					class="truncate text-accent-700 hover:underline dark:text-accent-300"
				>
					{author.handle ? `@${author.handle}` : author.did}
				</a>
				{#if tile.bytes}
					<span class="text-base-600 dark:text-base-400">{bytesLabel(tile.bytes)}</span>
				{/if}
			</div>
		</div>
		{#if picture}
			<img
				src={picture}
				alt={tile.screenshots[0]?.label ?? `Screenshot of ${tile.name}`}
				class="aspect-[16/10] w-full rounded-ui border border-base-200 bg-base-100 object-contain dark:border-base-800 dark:bg-base-900"
			/>
		{/if}
		{#if tile.description}
			<p class="text-sm wrap-anywhere text-base-700 dark:text-base-300">{tile.description}</p>
		{/if}
		<div class="flex flex-col gap-2">
			<!-- Its page takes the sheet's place in the history: Back is the list again. -->
			<Button
				size="lg"
				{href}
				data-autofocus
				onclick={(event) => {
					event.preventDefault();
					void goto(href, { replaceState: true });
				}}
			>
				<Icon img={Play} size={18} /> Open
			</Button>
			<div class="flex flex-wrap gap-2">
				<TileActions
					{tile}
					installed={data.installed}
					viewer={data.postable ? page.data.viewer : null}
					quiet
				/>
			</div>
		</div>
	</div>
</Modal>
