<script lang="ts">
	import { Button, Icon, type IconNode } from '@atmo-dev/kit';
	import { Check } from '@sketchyicons/svelte';

	// A button that copies and says so for a moment (Kit's copy pattern): a mini-app's link, or
	// its at-URI to paste into a post or a chat, where it shows as a tile card.
	let {
		text,
		label,
		icon,
		size,
		variant = 'secondary'
	}: {
		text: string;
		label: string;
		icon: IconNode;
		size?: 'sm';
		variant?: 'secondary' | 'ghost';
	} = $props();

	let copied = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => () => clearTimeout(timer));

	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			return;
		}
		copied = true;
		clearTimeout(timer);
		timer = setTimeout(() => (copied = false), 1500);
	}
</script>

<Button {size} {variant} onclick={copy}>
	<Icon img={copied ? Check : icon} size={size ? 15 : 18} />
	{copied ? 'Copied' : label}
</Button>
<span role="status" class="sr-only">{copied ? 'Copied' : ''}</span>
