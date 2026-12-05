<script lang="ts">
	import { Button, Modal, Textarea } from '@atmo-dev/kit';
	import { REPORT_EMAIL, reportEmailHref } from '../legal.js';

	let {
		open = $bindable(false),
		subjectUrl,
		kind = 'mini-app'
	}: {
		open?: boolean;
		subjectUrl: string;
		kind?: 'mini-app' | 'account';
	} = $props();

	const id = $props.id();
	const reasons = [
		'Malware or deception',
		'Harmful or illegal content',
		'Copyright or impersonation',
		'Spam',
		'Other'
	];
	let reason = $state(reasons[0]);
	let details = $state('');

	$effect(() => {
		void open;
		void subjectUrl;
		reason = reasons[0];
		details = '';
	});

	let mailto = $derived(
		reportEmailHref(subjectUrl, details.trim() ? `${reason}\n\n${details.trim()}` : reason, kind)
	);
</script>

<Modal
	bind:open
	title="Report {kind}"
	description="Reports are sent by email and reviewed privately. Do not attach illegal imagery."
	class="max-w-md"
>
	<div class="space-y-4">
		<div class="grid gap-1.5">
			<label for="{id}-reason" class="text-sm font-medium">Reason</label>
			<select
				id="{id}-reason"
				bind:value={reason}
				class="w-full rounded-ui border border-base-300 bg-base-50 px-3 py-2 text-sm text-base-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 dark:border-base-700 dark:bg-base-900 dark:text-base-50 dark:focus-visible:outline-accent-300"
			>
				{#each reasons as option (option)}
					<option value={option}>{option}</option>
				{/each}
			</select>
		</div>
		<div class="grid gap-1.5">
			<label for="{id}-details" class="text-sm font-medium">Details (optional)</label>
			<Textarea id="{id}-details" bind:value={details} maxlength={2000} rows={4} />
		</div>
		<p class="text-xs text-base-500">
			Opens your email app addressed to <a href={mailto} class="underline">{REPORT_EMAIL}</a> with the
			link included.
		</p>
		<div class="flex justify-end gap-2">
			<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
			<Button href={mailto} onclick={() => (open = false)}>Open email</Button>
		</div>
	</div>
</Modal>
