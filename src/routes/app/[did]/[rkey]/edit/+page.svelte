<script lang="ts">
	import PublishForm from '#lib/components/PublishForm.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<div class="flex w-full flex-col gap-6 px-5 py-8 sm:px-8">
	<h1 class="text-xl font-semibold">Edit mini-app</h1>
	{#key data.existing.rkey}
		<PublishForm canPublish={data.canPublish} existing={data.existing} />
	{/key}
</div>
