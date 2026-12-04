<script lang="ts">
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import {
		Button,
		Icon,
		Modal,
		PostComposerDialog,
		createActorSearch,
		type ComposerContent
	} from '@atmo-dev/kit';
	import { MessageCircle } from '@sketchyicons/svelte';
	import type { Viewer } from '../../routes/+layout.server.js';
	import { postTile } from '../apps.remote.js';
	import { reauthOf, signInAgain } from '../auth.js';
	import { facetsFor, linkCard, postText, type Facet } from '../post.js';
	import { tileUri } from '../site.js';
	import type { TileDetail } from '../tile.js';

	// "Post to Bluesky" for a mini-app: Kit's composer, with the name, the link and its card. An
	// account that switched posting off at sign-in is offered to sign in again with it on.
	let {
		tile,
		viewer,
		label = 'Post to Bluesky',
		size,
		onposted
	}: {
		tile: Pick<TileDetail, 'did' | 'rkey' | 'name' | 'description' | 'preview'>;
		viewer: Viewer;
		label?: string;
		size?: 'sm';
		onposted?: () => void;
	} = $props();

	const searchActors = createActorSearch();
	// Back from signing in again for posting: the composer opens, once, unless sign-in failed.
	let open = $state(page.url.searchParams.has('post') && !page.url.searchParams.has('error'));
	$effect(() => {
		if (!page.url.searchParams.has('post')) return;
		const url = new URL(location.href);
		url.searchParams.delete('post');
		replaceState(url.pathname + url.search, {});
	});
	let posted = $state(false);
	let signingIn = $state(false);
	let problem = $state('');
	let allowed = $derived(viewer.canPost);
	let link = $derived({ ...linkCard(tile), image: tile.preview });

	async function again() {
		if (signingIn) return;
		signingIn = true;
		problem = '';
		// Back to this page with the composer open.
		const back = new URL(page.url.href);
		back.searchParams.set('post', '1');
		try {
			await signInAgain(true, back.pathname + back.search);
		} catch (cause) {
			problem = cause instanceof Error ? cause.message : 'Could not sign in.';
		} finally {
			signingIn = false;
		}
	}

	async function submit({ posts, languages }: ComposerContent) {
		const [post] = posts;
		try {
			await postTile({
				uri: tileUri(tile.did, tile.rkey),
				text: post.text,
				// Kit's composer has none for the text it opened with until it is edited.
				facets: facetsFor(post.text, post.facets as Facet[]) as never,
				languages,
				card: !!post.link
			});
		} catch (cause) {
			// Signed in without posting since the page loaded: offered to sign in again instead.
			if (reauthOf(cause)) {
				allowed = false;
				open = true;
			}
			throw new Error(
				(cause as { body?: { message?: string } })?.body?.message ?? 'Posting failed. Try again.',
				{ cause }
			);
		}
		posted = true;
		onposted?.();
	}
</script>

<Button {size} variant={size ? 'primary' : 'secondary'} onclick={() => (open = true)}>
	{#if !size}<Icon img={MessageCircle} size={18} />{/if}
	{posted ? 'Posted' : label}
</Button>

{#if allowed}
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
		onsubmit={submit}
	/>
{:else}
	<Modal bind:open title="Post to Bluesky" description="Posting isn’t enabled for this sign-in.">
		{#if problem}<p role="alert" class="mb-3 text-sm text-red-700 dark:text-red-400">
				{problem}
			</p>{/if}
		<div class="flex justify-end gap-2">
			<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
			<Button loading={signingIn} onclick={again}>Sign in again</Button>
		</div>
	</Modal>
{/if}
