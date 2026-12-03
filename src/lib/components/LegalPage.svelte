<script lang="ts">
	import { LegalDocument } from '@atmo-dev/kit';
	import type { LegalDocumentData } from '@atmo-dev/kit/legal';

	let { document }: { document: LegalDocumentData } = $props();
</script>

<svelte:head>
	{#if document.status !== 'published'}
		<meta name="robots" content="noindex, nofollow" />
	{/if}
</svelte:head>

<div class="w-full py-6">
	<LegalDocument {document} />
</div>
