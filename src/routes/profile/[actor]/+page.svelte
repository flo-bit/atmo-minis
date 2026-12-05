<script lang="ts">
	import { page } from '$app/state';
	import { Avatar, Button, Icon } from '@atmo-dev/kit';
	import { Plus } from '@sketchyicons/svelte';
	import ReportModal from '#lib/components/ReportModal.svelte';
	import TileGrid from '#lib/components/TileGrid.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let profile = $derived(data.profile);
	let name = $derived(profile.displayName || (profile.handle ? `@${profile.handle}` : profile.did));
	let report = $state(false);
</script>

<div class="flex w-full flex-col gap-8 px-5 py-8 sm:px-8">
	<header class="flex items-center gap-4">
		<Avatar {name} src={data.covered ? undefined : profile.avatar} size={56} />
		<div class="flex min-w-0 flex-1 flex-col">
			<h1 class="truncate text-xl font-semibold">{name}</h1>
			{#if profile.handle && profile.displayName}
				<span class="truncate text-sm text-base-600 dark:text-base-400">@{profile.handle}</span>
			{/if}
		</div>
		{#if data.mine}
			<!-- The rail has it on wider screens; the phone's bar does not. -->
			<Button href="/new" class="sm:hidden"><Icon img={Plus} size={18} /> New mini-app</Button>
		{:else}
			<Button variant="ghost" size="sm" onclick={() => (report = true)}>Report</Button>
		{/if}
	</header>

	{#if data.unlisted}
		<p class="text-sm text-base-600 dark:text-base-400">
			This account’s mini-apps are not listed: {data.unlisted.toLowerCase()}.
		</p>
	{:else}
		<TileGrid
			list={data.list}
			sort="new"
			did={profile.did}
			empty={data.mine ? 'You have not published a mini-app yet.' : 'No mini-apps yet.'}
		/>
	{/if}
</div>

<ReportModal bind:open={report} subjectUrl={page.url.href} kind="account" />
