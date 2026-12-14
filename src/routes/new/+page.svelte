<script lang="ts">
	import { Button } from '@atmo-dev/kit';
	import PublishForm from '#lib/components/PublishForm.svelte';
	import { publicReadsEnabled } from '#lib/public-reads.js';
	import { ui } from '#lib/ui.svelte.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<div class="flex w-full flex-col gap-6 px-5 py-8 sm:px-8">
	<h1 class="text-xl font-semibold">New mini-app</h1>
	{#if data.viewer}
		<PublishForm canPublish={data.canPublish} canPost={data.viewer.canPost} />
	{:else if publicReadsEnabled}
		<PublishForm canPublish={false} previewOnly />
	{:else}
		<div class="flex flex-col items-start gap-4">
			<p class="text-base-600 dark:text-base-400">Sign in to publish a mini-app.</p>
			<Button onclick={() => (ui.login = true)}>Sign in</Button>
		</div>
	{/if}
</div>
