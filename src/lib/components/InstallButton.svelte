<script lang="ts">
	import { page } from '$app/state';
	import { Button, Icon } from '@atmo-dev/kit';
	import { Check, Download } from '@sketchyicons/svelte';
	import { setInstalled } from '../apps.remote.js';
	import { ui } from '../ui.svelte.js';

	let {
		uri,
		installed = false,
		onchange
	}: {
		/** The mini-app's at-URI. */
		uri: string;
		installed?: boolean;
		/** Called at once with the new state, and again with the old one when the write failed. */
		onchange?: (installed: boolean) => void;
	} = $props();

	// Follows the server's answer; resets for another mini-app.
	let on = $derived.by(() => (void uri, installed));
	let problem = $derived.by(() => (void uri, ''));
	let busy = $state(false);

	async function toggle() {
		if (!page.data.viewer) return void (ui.login = true);
		// A second click while the first is under way does nothing.
		if (busy) return;
		busy = true;
		problem = '';
		const next = !on;
		on = next;
		onchange?.(next);
		try {
			await setInstalled({ uri, on: next });
		} catch (error) {
			on = !next;
			onchange?.(!next);
			const message = (error as { body?: { message?: string } })?.body?.message;
			problem = message ?? (next ? 'Could not install.' : 'Could not uninstall.');
		} finally {
			busy = false;
		}
	}
</script>

<span class="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
	<Button variant={on ? 'secondary' : 'primary'} aria-pressed={on} onclick={toggle}>
		<Icon img={on ? Check : Download} size={18} />
		{on ? 'Installed' : 'Install'}
	</Button>
	{#if problem}<span role="alert" class="text-sm text-red-700 dark:text-red-400">
			{problem}
		</span>{/if}
</span>
