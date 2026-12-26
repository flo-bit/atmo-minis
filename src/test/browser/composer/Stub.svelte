<script lang="ts">
	let { open = $bindable(false) }: { open?: boolean } = $props();
</script>

{#if open}<div role="dialog" aria-label="Composer"></div>{/if}
