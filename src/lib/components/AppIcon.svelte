<script lang="ts">
	let {
		name,
		src,
		class: className = 'size-12'
	}: { name: string; src?: string; class?: string } = $props();

	let failed = $state<string>();
	let image = $state<HTMLImageElement>();
	// A picture that failed before the page came alive never says so again.
	$effect(() => {
		if (image && src && image.complete && image.naturalWidth === 0) failed = src;
	});
	let letter = $derived(Array.from(name.trim())[0]?.toUpperCase() ?? '?');
</script>

<!-- An app icon; a mini-app without one gets its first letter. -->
<span
	class={[
		'flex shrink-0 items-center justify-center overflow-hidden rounded-[22%] bg-base-200 font-semibold text-base-600 select-none dark:bg-base-800 dark:text-base-300',
		className
	]}
	style="container-type: inline-size"
	aria-hidden="true"
>
	{#if src && src !== failed}
		<img
			bind:this={image}
			{src}
			alt=""
			loading="lazy"
			decoding="async"
			class="size-full object-cover"
			onerror={() => (failed = src)}
		/>
	{:else}
		<span style="font-size: 46cqw">{letter}</span>
	{/if}
</span>
