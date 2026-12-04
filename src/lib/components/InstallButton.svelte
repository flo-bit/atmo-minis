<script lang="ts">
	import { page } from '$app/state';
	import { Button, Icon } from '@atmo-dev/kit';
	import { Check, Download, Trash2 } from '@sketchyicons/svelte';
	import { isInstalled, setInstall } from '../installs.svelte.js';
	import { ui } from '../ui.svelte.js';

	let {
		uri,
		name,
		installed = false,
		mark = false,
		quiet = false
	}: {
		/** The mini-app's at-URI. */
		uri: string;
		/** Its name, for a card's button: there are many on a page. */
		name?: string;
		/** As the page was loaded; cards go by the reader's list (`installs.svelte.ts`). */
		installed?: boolean;
		/**
		 * On a card: a small button, and a plain mark once installed. Uninstalling is left to the
		 * sheet and the page, where a slip of the thumb cannot do it.
		 */
		mark?: boolean;
		/** Beside another primary button: Install is not a second one. */
		quiet?: boolean;
	} = $props();

	let on = $derived(isInstalled(uri, installed));
	let problem = $derived.by(() => (void uri, ''));

	async function toggle() {
		if (!page.data.viewer) return void (ui.login = true);
		problem = '';
		problem = (await setInstall(uri, !on)) ?? '';
	}
</script>

{#if mark}
	<span class="inline-flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1">
		{#if on}
			<span
				class="inline-flex items-center gap-1 text-xs font-semibold text-accent-700 dark:text-accent-300"
			>
				<Icon img={Check} size={14} /> Installed
			</span>
		{:else}
			<Button
				size="sm"
				variant="secondary"
				aria-label={name ? `Install ${name}` : undefined}
				onclick={toggle}
			>
				<Icon img={Download} size={15} /> Install
			</Button>
		{/if}
		{#if problem}<span role="alert" class="text-xs text-red-700 dark:text-red-400">
				{problem}
			</span>{/if}
	</span>
{:else}
	<span class="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
		<Button variant={on || quiet ? 'secondary' : 'primary'} onclick={toggle}>
			<Icon img={on ? Trash2 : Download} size={18} />
			{on ? 'Uninstall' : 'Install'}
		</Button>
		{#if problem}<span role="alert" class="text-sm text-red-700 dark:text-red-400">
				{problem}
			</span>{/if}
	</span>
{/if}
