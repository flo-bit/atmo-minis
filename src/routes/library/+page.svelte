<script lang="ts">
	import { Button, Icon } from '@atmo-dev/kit';
	import { X } from '@sketchyicons/svelte';
	import { setInstalled } from '#lib/apps.remote.js';
	import AppIcon from '#lib/components/AppIcon.svelte';
	import { tilePath } from '#lib/site.js';
	import { ui } from '#lib/ui.svelte.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let editing = $state(false);
	// Removed at once; put back when the account's server refused.
	let removed = $state<string[]>([]);
	let problem = $state('');
	let apps = $derived(data.apps.filter((app) => !removed.includes(app.uri)));

	async function uninstall(uri: string) {
		if (removed.includes(uri)) return;
		problem = '';
		removed = [...removed, uri];
		try {
			await setInstalled({ uri, on: false });
		} catch {
			removed = removed.filter((other) => other !== uri);
			problem = 'Could not uninstall. Try again.';
		}
	}
</script>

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
				<li class="relative flex justify-center">
					<a
						href={tilePath(app.did, app.rkey)}
						class="flex w-22 flex-col items-center gap-2 rounded-ui focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-700 dark:focus-visible:outline-accent-300"
					>
						<AppIcon name={app.name} src={app.icon} class="size-16 sm:size-18" />
						<span class="line-clamp-2 w-full text-center text-xs leading-tight wrap-anywhere">
							{app.shortName ?? app.name}
						</span>
					</a>
					{#if editing}
						<button
							type="button"
							aria-label="Uninstall {app.name}"
							title="Uninstall"
							onclick={() => uninstall(app.uri)}
							class="absolute -top-2 left-1/2 ml-5 flex size-7 cursor-pointer items-center justify-center rounded-full bg-base-950 text-base-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 sm:ml-6 dark:bg-base-50 dark:text-base-950 dark:focus-visible:outline-accent-300"
						>
							<Icon img={X} size={15} />
						</button>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>
