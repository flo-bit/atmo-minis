<script lang="ts">
	// Categories as a row of chips, each a link. One row that scrolls sideways on a phone.
	let { label, items }: { label: string; items: { name: string; href: string; on: boolean }[] } =
		$props();

	let row = $state<HTMLUListElement>();
	// The chosen one may be past the edge of a phone's row.
	$effect(() => {
		void items;
		const chosen = row?.querySelector<HTMLElement>('[aria-current]');
		if (row && chosen)
			row.scrollLeft = Math.max(0, chosen.offsetLeft - (row.clientWidth - chosen.offsetWidth) / 2);
	});
</script>

<ul
	bind:this={row}
	class="relative -mx-5 flex [scrollbar-width:none] gap-2 overflow-x-auto px-5 py-0.5 sm:mx-0 sm:flex-wrap sm:px-0"
	aria-label={label}
>
	{#each items as item (item.href)}
		<li class="shrink-0">
			<a
				href={item.href}
				aria-current={item.on ? 'true' : undefined}
				class={[
					'inline-flex min-h-9 items-center rounded-full border px-3.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 dark:focus-visible:outline-accent-300',
					item.on
						? 'border-accent-700 bg-accent-700 text-white dark:border-accent-400 dark:bg-accent-400 dark:text-base-950'
						: 'border-base-300 hover:border-base-400 dark:border-base-800 dark:hover:border-base-700'
				]}
			>
				{item.name}
			</a>
		</li>
	{/each}
</ul>
