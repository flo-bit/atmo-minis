<script lang="ts">
	import { Link } from '@sketchyicons/svelte';
	import type { Viewer } from '../../routes/+layout.server.js';
	import { SITE_URL, tilePath } from '../site.js';
	import type { TileDetail } from '../tile.js';
	import Copy from './Copy.svelte';
	import InstallButton from './InstallButton.svelte';
	import PostButton from './PostButton.svelte';

	// What can be done with a mini-app besides playing it, as buttons that each say what they do.
	// The same row is on its sheet and under it on its page.
	let {
		tile,
		installed,
		viewer,
		quiet = false
	}: {
		tile: TileDetail;
		/** As the page was loaded. */
		installed: boolean;
		/** The signed-in account, when it may post this mini-app to Bluesky. */
		viewer?: Viewer | null;
		/** Beside a primary button of the sheet's own: Install is not a second one. */
		quiet?: boolean;
	} = $props();
</script>

<InstallButton uri={tile.uri} {installed} {quiet} />
{#if viewer}<PostButton {tile} {viewer} label="Post" />{/if}
<Copy text="{SITE_URL}{tilePath(tile.did, tile.rkey)}" label="Copy link" icon={Link} />
