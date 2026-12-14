<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { MediaQuery } from 'svelte/reactivity';
	import { Button, Icon, Modal } from '@atmo-dev/kit';
	import { TilePlayer, parseTilePointer } from '@atmo-dev/kit/tiles';
	import { Copy as CopyIcon, Download, Flag, Pencil, Trash2 } from '@sketchyicons/svelte';
	import { checkPlayback, deleteTile } from '#lib/apps.remote.js';
	import { publicReadsEnabled } from '#lib/public-reads.js';
	import { publicReadHost } from '#lib/public-read-host.js';
	import { reauthOf, signInAgain } from '#lib/auth.js';
	import AppIcon from '#lib/components/AppIcon.svelte';
	import Copy from '#lib/components/Copy.svelte';
	import PostButton from '#lib/components/PostButton.svelte';
	import ReportModal from '#lib/components/ReportModal.svelte';
	import TileActions from '#lib/components/TileActions.svelte';
	import { isInstalled } from '#lib/installs.svelte.js';
	import { SITE_URL, profilePath, tilePath } from '#lib/site.js';
	import { bytesLabel } from '#lib/tile.js';
	import { count, tileHost } from '#lib/ui.svelte.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let tile = $derived(data.tile);
	let author = $derived(data.author);
	let byline = $derived(author.handle ? `@${author.handle}` : author.did);
	let authorHref = $derived(profilePath(author.handle ?? author.did));
	let reads = $derived(publicReadsEnabled && tile.readManifestCid !== undefined);
	let pointer = $derived(parseTilePointer(reads ? { uri: tile.uri, cid: tile.cid } : tile.uri));
	let host = $derived.by(() => {
		const warning = data.warning;
		if (!reads || tile.readManifestCid === undefined) return tileHost;
		return publicReadHost(tileHost, tile.readManifestCid, (uri) => checkPlayback({ uri, warning }));
	});
	let link = $derived(`${SITE_URL}${tilePath(tile.did, tile.rkey)}`);

	// A labelled mini-app stays covered until the reader asks for it.
	let shown = $derived.by(() => (void tile.uri, !data.warning));
	// The count was taken with the reader's install as it was when the page loaded.
	let installed = $derived(isInstalled(tile.uri, data.installed));
	let installs = $derived(Math.max(0, tile.installs + Number(installed) - Number(data.installed)));

	// Warm only Kit's local modules. Play still creates the loader and starts resolution.
	let warming = false;
	function warmPlayer() {
		if (warming) return;
		warming = true;
		void Promise.all([
			import('@dasl/tile-loader'),
			import('@dasl/tile-loader/at'),
			import('@dasl/tile-loader/size'),
			import('@dasl/tile-loader/link'),
			import('@dasl/tile-loader/guard')
		]).catch(() => {
			warming = false;
		});
	}

	const phone = new MediaQuery('max-width: 39.999rem');
	let report = $state(false);
	let confirming = $state(false);
	let deleting = $state(false);
	let problem = $state('');
	let posted = $state(false);
	let reauth = $state<App.Error>();
	let signingIn = $state(false);
	async function again() {
		if (signingIn) return;
		signingIn = true;
		try {
			await signInAgain(reauth?.posting ?? data.viewer?.canPost ?? true);
		} catch (cause) {
			problem = cause instanceof Error ? cause.message : 'Could not sign in.';
			reauth = undefined;
		} finally {
			signingIn = false;
		}
	}
	async function remove() {
		if (deleting) return;
		deleting = true;
		problem = '';
		try {
			await deleteTile({ rkey: tile.rkey });
			await goto(authorHref, { refreshAll: true });
		} catch (error) {
			reauth = reauthOf(error);
			problem = (error as { body?: { message?: string } })?.body?.message ?? 'Could not delete it.';
			deleting = false;
		}
	}
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-7 px-5 py-8">
	{#if page.url.searchParams.has('published') && data.mine}
		<div
			class="flex flex-wrap items-center justify-between gap-3 rounded-ui border border-base-300 px-4 py-3 dark:border-base-800"
		>
			{#if data.postable && data.viewer}
				<span class="text-sm font-medium">
					{posted ? 'Published and posted.' : 'Published. Post it?'}
				</span>
				<PostButton
					{tile}
					viewer={data.viewer}
					label="Post it"
					size="sm"
					onposted={() => (posted = true)}
				/>
			{:else}
				<span class="text-sm font-medium">Published.</span>
			{/if}
		</div>
	{/if}

	{#if !shown}
		<div class="flex flex-col items-start gap-4">
			<h1 class="text-xl font-semibold">Mini-app by {byline}</h1>
			<p class="text-base-600 dark:text-base-400">{data.warning}</p>
			{#if !data.locked}
				<Button variant="secondary" onclick={() => (shown = true)}>Show</Button>
			{/if}
		</div>
	{:else}
		<header class="flex items-center gap-4">
			<AppIcon name={tile.name} src={tile.icon} class="size-16 sm:size-20" />
			<div class="flex min-w-0 flex-1 flex-col gap-0.5">
				<h1 class="text-xl leading-tight font-semibold wrap-anywhere sm:text-2xl">{tile.name}</h1>
				<a
					href={authorHref}
					class="truncate text-sm text-accent-700 hover:underline dark:text-accent-300"
				>
					{byline}
				</a>
				<span class="flex items-center gap-1 text-sm text-base-600 dark:text-base-400">
					<Icon img={Download} size={14} />
					{count(installs)}
					{installs === 1 ? 'install' : 'installs'}
					{#if tile.bytes}<span>· {bytesLabel(tile.bytes)}</span>{/if}
				</span>
			</div>
		</header>

		{#if pointer}
			<!-- Nothing of the mini-app is loaded until Play is pressed; its picture is the CDN's. -->
			<!-- The description is the page's: the player's card would only repeat it. -->
			<div role="presentation" onpointerenter={warmPlayer} onfocusin={warmPlayer}>
				{#key reads ? `${tile.uri}:${tile.cid}:${tile.readManifestCid}` : tile.uri}
					<TilePlayer
						{pointer}
						{host}
						pin={reads}
						title={tile.name}
						image={tile.screenshot ?? tile.icon}
						author={{ did: author.did, handle: author.handle, href: authorHref }}
						chrome={phone.current ? 62 : 0}
					/>
				{/key}
				{#if reads}
					<p class="mt-2 text-sm text-base-600 dark:text-base-400">
						Play can load public data. Your account isn’t shared.
					</p>
				{/if}
			</div>
		{/if}

		<!-- Under the mini-app, as buttons that say what they do; what it says of itself below. -->
		<div class="-mt-2 flex flex-wrap items-center gap-2">
			<TileActions
				{tile}
				installed={data.installed}
				viewer={data.postable && !page.url.searchParams.has('published') ? data.viewer : null}
			/>
			{#if data.mine}
				<Button variant="secondary" href="{tilePath(tile.did, tile.rkey)}/edit">
					<Icon img={Pencil} size={18} /> Edit
				</Button>
				<Button variant="secondary" onclick={() => (confirming = true)}>
					<Icon img={Trash2} size={18} /> Delete
				</Button>
			{/if}
		</div>

		{#if tile.description}
			<p class="wrap-anywhere text-base-700 dark:text-base-300">{tile.description}</p>
		{/if}

		{#if tile.categories.length}
			<ul class="flex flex-wrap gap-2" aria-label="Categories">
				{#each tile.categories as name (name)}
					<li>
						<a
							href="/search?category={encodeURIComponent(name)}"
							class="inline-flex min-h-8 items-center rounded-full border border-base-300 px-3 text-sm capitalize hover:border-base-400 dark:border-base-800 dark:hover:border-base-700"
						>
							{name}
						</a>
					</li>
				{/each}
			</ul>
		{/if}

		<!-- One screenshot is the player's picture already. -->
		{#if tile.screenshots.length > 1}
			<ul class="flex gap-3 overflow-x-auto pb-2" aria-label="Screenshots">
				{#each tile.screenshots as shot (shot.url)}
					<li class="shrink-0">
						<img
							src={shot.url}
							alt={shot.label ?? `Screenshot of ${tile.name}`}
							loading="lazy"
							decoding="async"
							class="h-80 w-auto max-w-[80vw] rounded-ui border border-base-200 object-contain sm:h-96 dark:border-base-800"
						/>
					</li>
				{/each}
			</ul>
		{/if}

		<div class="-ml-3 flex flex-wrap gap-1">
			<Copy text={tile.uri} label="Copy at-URI" icon={CopyIcon} size="sm" variant="ghost" />
			{#if !data.mine}
				<Button size="sm" variant="ghost" onclick={() => (report = true)}>
					<Icon img={Flag} size={15} /> Report
				</Button>
			{/if}
		</div>
	{/if}
</div>

<ReportModal bind:open={report} subjectUrl={link} />

<Modal
	bind:open={confirming}
	title="Delete {tile.name}?"
	description="It is removed from your account. People who installed it can no longer open it."
>
	{#if problem && !reauth}<p role="alert" class="mb-3 text-sm text-red-700 dark:text-red-400">
			{problem}
		</p>{/if}
	<div class="flex justify-end gap-2">
		<Button variant="ghost" onclick={() => (confirming = false)}>Cancel</Button>
		{#if reauth}
			<Button loading={signingIn} onclick={again}>Sign in again</Button>
		{:else}
			<Button loading={deleting} onclick={remove}>Delete</Button>
		{/if}
	</div>
</Modal>
