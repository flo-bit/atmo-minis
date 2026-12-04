<script lang="ts">
	import { Button, Icon } from '@atmo-dev/kit';
	import { Download, EyeOff } from '@sketchyicons/svelte';
	import { uncover } from '../apps.remote.js';
	import { tilePath } from '../site.js';
	import { isCovered, type Listed, type Shown } from '../tile.js';
	import { count, openPreview } from '../ui.svelte.js';
	import AppIcon from './AppIcon.svelte';
	import InstallButton from './InstallButton.svelte';

	let { tile: given }: { tile: Listed } = $props();

	// A covered card has nothing of the mini-app but who made it and why it is covered. "Show"
	// asks for the rest of this one card, and only then are its name and pictures shown.
	let revealed = $state<Shown>();
	let tile = $derived(
		isCovered(given) ? (revealed?.uri === given.uri ? revealed : undefined) : given
	);
	let busy = $state(false);
	let problem = $state('');

	async function show() {
		if (busy || !isCovered(given)) return;
		const { uri } = given;
		busy = true;
		problem = '';
		try {
			revealed = await uncover(uri);
		} catch {
			problem = 'Could not show it.';
		} finally {
			busy = false;
		}
	}

	let failed = $state<string>();
	let image = $state<HTMLImageElement>();
	// A picture that failed before the page came alive never says so again.
	$effect(() => {
		if (image && tile?.screenshot && image.complete && image.naturalWidth === 0)
			failed = tile.screenshot;
	});
	let picture = $derived(tile?.screenshot !== failed ? tile?.screenshot : undefined);
	let byline = $derived(given.author.handle ? `@${given.author.handle}` : given.author.did);
</script>

{#snippet installs(n: number)}
	{#if n}
		<span
			class="flex shrink-0 items-center gap-1 text-xs text-base-600 tabular-nums dark:text-base-400"
			title="{n} {n === 1 ? 'install' : 'installs'}"
		>
			<Icon img={Download} size={13} />
			<span>{count(n)}</span>
			<span class="sr-only">{n === 1 ? 'install' : 'installs'}</span>
		</span>
	{/if}
{/snippet}

{#if tile}
	{@const href = tilePath(tile.did, tile.rkey)}
	<div class="flex flex-col gap-2">
		<!-- A press looks first: the sheet, with the page one more press away. -->
		<a
			{href}
			onclick={(event) => openPreview(event, href)}
			class="group flex flex-col gap-2.5 rounded-ui focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-700 dark:focus-visible:outline-accent-300"
		>
			<span
				class="relative flex aspect-[16/10] items-center justify-center overflow-hidden rounded-ui border border-base-200 bg-base-100 transition-colors group-hover:border-base-400 motion-reduce:transition-none dark:border-base-800 dark:bg-base-900 dark:group-hover:border-base-600"
				style:background-color={picture ? undefined : tile.colour}
			>
				{#if picture}
					<img
						bind:this={image}
						src={picture}
						alt=""
						loading="lazy"
						decoding="async"
						class="size-full object-cover object-top"
						onerror={() => (failed = tile?.screenshot)}
					/>
				{:else}
					<AppIcon name={tile.name} src={tile.icon} class="size-2/5" />
				{/if}
			</span>
			<span class="flex min-w-0 items-center gap-2.5">
				{#if picture}<AppIcon name={tile.name} src={tile.icon} class="size-9" />{/if}
				<span class="flex min-w-0 flex-1 flex-col">
					<span class="truncate text-sm font-semibold">{tile.name}</span>
					<span class="truncate text-xs text-base-600 dark:text-base-400">{byline}</span>
				</span>
			</span>
			<!-- Two lines' worth with or without, so that the cards of a row line up. -->
			<span
				class="line-clamp-2 min-h-8 text-xs leading-4 wrap-anywhere text-base-600 dark:text-base-400"
			>
				{tile.description}
			</span>
		</a>
		<span class="flex items-center justify-between gap-2">
			<InstallButton uri={tile.uri} name={tile.name} mark />
			{@render installs(tile.installs)}
		</span>
	</div>
{:else if isCovered(given)}
	<div class="flex flex-col gap-2.5">
		<div
			class="flex aspect-[16/10] flex-col items-center justify-center gap-3 rounded-ui border border-base-200 bg-base-100 px-3 text-center dark:border-base-800 dark:bg-base-900"
		>
			<Icon img={EyeOff} size={20} class="text-base-500" />
			<Button size="sm" variant="secondary" loading={busy} onclick={show}>Show</Button>
			{#if problem}<span role="alert" class="text-xs text-red-700 dark:text-red-400">
					{problem}
				</span>{/if}
		</div>
		<span class="flex min-w-0 items-center gap-2.5">
			<span class="flex min-w-0 flex-1 flex-col">
				<span class="truncate text-sm font-semibold text-base-600 dark:text-base-400">
					{given.covered.reason}
				</span>
				<span class="truncate text-xs text-base-600 dark:text-base-400">{byline}</span>
			</span>
			{@render installs(given.installs)}
		</span>
	</div>
{/if}
