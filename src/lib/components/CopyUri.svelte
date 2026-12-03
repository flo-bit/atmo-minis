<script lang="ts">
	import { Icon, IconButton } from '@atmo-dev/kit';
	import { Check, Copy } from '@sketchyicons/svelte';

	// A mini-app's at-URI to paste into a post or a chat, where it shows as a tile card. Kit's
	// copy pattern: the icon and the label say "Copied" for a moment.
	let { uri }: { uri: string } = $props();

	let copied = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => () => clearTimeout(timer));

	async function copy() {
		try {
			await navigator.clipboard.writeText(uri);
		} catch {
			return;
		}
		copied = true;
		clearTimeout(timer);
		timer = setTimeout(() => (copied = false), 1500);
	}
</script>

<IconButton label={copied ? 'Copied' : 'Copy at-URI'} onclick={copy}>
	<Icon img={copied ? Check : Copy} size={18} />
</IconButton>
<span role="status" class="sr-only">{copied ? 'at-URI copied' : ''}</span>
