<script lang="ts">
	import { Button, Icon } from '@atmo-dev/kit';
	import { Ban, EyeOff, X } from '@sketchyicons/svelte';
	import { uncover } from '#lib/apps.remote.js';
	import AppIcon from '#lib/components/AppIcon.svelte';
	import { setInstall } from '#lib/installs.svelte.js';
	import { tilePath } from '#lib/site.js';
	import { isCovered, isUnavailable, type Shown } from '#lib/tile.js';
	import { ui } from '#lib/ui.svelte.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let editing = $state(false);
	// Removed at once; put back when the account's server refused.
	let removed = $state<string[]>([]);
	let problem = $state('');
	let apps = $derived(data.apps.filter((app) => !removed.includes(app.uri)));
	// Covered ones the reader asked to see, by address.
	let revealed = $state<Record<string, Shown>>({});
	let revealing = $state<string>();

	async function uninstall(uri: string) {
		if (removed.includes(uri)) return;
		problem = '';
		removed = [...removed, uri];
		if (await setInstall(uri, false)) {
			removed = removed.filter((other) => other !== uri);
			problem = 'Could not uninstall. Try again.';
		}
	}

	async function reveal(uri: string) {
		if (revealing) return;
		problem = '';
		revealing = uri;
		try {
			revealed[uri] = await uncover(uri);
		} catch {
			problem = 'Could not show it.';
		} finally {
			revealing = undefined;
		}
	}

	const label = 'line-clamp-2 w-full text-center text-xs leading-tight wrap-anywhere';
	const placeholder =
		'flex size-16 shrink-0 items-center justify-center rounded-[22%] sm:size-18 text-base-500';
</script>

{#snippet remove(uri: string, what: string)}
	<button
		type="button"
		aria-label="Uninstall {what}"
		title="Uninstall"
		onclick={() => uninstall(uri)}
		class="absolute -top-2 left-1/2 ml-5 flex size-7 cursor-pointer items-center justify-center rounded-full bg-base-950 text-base-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 sm:ml-6 dark:bg-base-50 dark:text-base-950 dark:focus-visible:outline-accent-300"
	>
		<Icon img={X} size={15} />
	</button>
{/snippet}

<div class="flex w-full flex-col gap-6 px-5 py-8 sm:px-8">
	<div class="flex min-h-11 items-center justify-between gap-4">
		<h1 class="text-xl font-semibold">Library</h1>
		{#if data.viewer && (apps.length || editing)}
			<Button variant="ghost" aria-pressed={editing} onclick={() => (editing = !editing)}>
				{editing ? 'Done' : 'Edit'}
			</Button>
		{/if}
	</div>

	{#if !data.viewer}
		<div class="flex flex-col items-start gap-4">
			<p class="text-base-600 dark:text-base-400">Sign in to see the mini-apps you installed.</p>
			<Button onclick={() => (ui.login = true)}>Sign in</Button>
		</div>
	{:else if !apps.length}
		<p class="text-base-600 dark:text-base-400">
			Nothing installed yet. <a href="/" class="text-accent-700 underline dark:text-accent-300">
				Find a mini-app
			</a>
		</p>
	{:else}
		{#if problem}<p role="alert" class="text-sm text-red-700 dark:text-red-400">{problem}</p>{/if}
		<ul class="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-x-3 gap-y-6">
			{#each apps as app (app.uri)}
				{@const shown = isUnavailable(app) ? undefined : isCovered(app) ? revealed[app.uri] : app}
				<li class="relative flex justify-center">
					{#if isUnavailable(app)}
						<!-- Deleted, taken down, or hidden: nothing of it is left but the install. -->
						<div class="flex w-22 flex-col items-center gap-2">
							<span
								class="{placeholder} border border-dashed border-base-300 dark:border-base-700"
								aria-hidden="true"
							>
								<Icon img={Ban} size={22} />
							</span>
							<span class="{label} text-base-600 dark:text-base-400">Not available</span>
						</div>
						{@render remove(app.uri, 'a mini-app that is not available')}
					{:else if shown}
						<a
							href={tilePath(shown.did, shown.rkey)}
							class="flex w-22 flex-col items-center gap-2 rounded-ui focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-700 dark:focus-visible:outline-accent-300"
						>
							<AppIcon name={shown.name} src={shown.icon} class="size-16 sm:size-18" />
							<span class={label}>{shown.shortName ?? shown.name}</span>
						</a>
						{#if editing}{@render remove(app.uri, shown.name)}{/if}
					{:else if isCovered(app)}
						<button
							type="button"
							onclick={() => reveal(app.uri)}
							aria-busy={revealing === app.uri}
							class="flex w-22 cursor-pointer flex-col items-center gap-2 rounded-ui focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-700 dark:focus-visible:outline-accent-300"
						>
							<span class="{placeholder} bg-base-200 dark:bg-base-800" aria-hidden="true">
								<Icon img={EyeOff} size={22} />
							</span>
							<span class="{label} text-base-600 dark:text-base-400">
								{app.covered.reason}<span class="sr-only">: show</span>
							</span>
						</button>
						{#if editing}{@render remove(app.uri, app.covered.reason)}{/if}
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>
