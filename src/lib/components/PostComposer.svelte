<script lang="ts">
	import { PostComposerDialog, createActorSearch, type PostComposerProps } from '@atmo-dev/kit';
	import type { Viewer } from '../../routes/+layout.server.js';
	import { linkCard, postText } from '../post.js';
	import type { TileDetail } from '../tile.js';

	// Kit's composer with a mini-app's name, link and card. Only `PostButton` uses it, by dynamic
	// import, for accounts that may post: its text editor is nearly as much script as the rest of
	// a page.
	let {
		open = $bindable(false),
		tile,
		viewer,
		onsubmit
	}: {
		open?: boolean;
		tile: Pick<TileDetail, 'did' | 'rkey' | 'name' | 'description' | 'preview'>;
		viewer: Viewer;
		onsubmit: PostComposerProps['onsubmit'];
	} = $props();

	const searchActors = createActorSearch();
	let link = $derived({ ...linkCard(tile), image: tile.preview });
</script>

<PostComposerDialog
	bind:open
	title="Post to Bluesky"
	author={{ name: viewer.displayName || viewer.handle || 'You', avatar: viewer.avatar }}
	text={postText(tile)}
	{link}
	features={{
		images: false,
		video: false,
		gifs: false,
		interactions: false,
		contentWarnings: false,
		linkPreviews: false,
		drafts: false
	}}
	limits={{ posts: 1 }}
	labels={{ submit: 'Post' }}
	notice="This will be posted on Bluesky."
	{searchActors}
	{onsubmit}
/>
