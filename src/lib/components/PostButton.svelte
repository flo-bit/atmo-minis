<script module lang="ts">
	// Fetched once for all buttons, by whoever is about to post (see PostComposer.svelte).
	let Composer = $state.raw<typeof import('./PostComposer.svelte').default>();
	let fetching: Promise<void> | undefined;

	async function fetchComposer() {
		// Nothing is asked for offline: WebKit remembers a failed import, and would not ask again.
		if (!navigator.onLine) throw new Error('Offline');
		Composer = (await import('./PostComposer.svelte')).default;
	}
	function loadComposer() {
		return (fetching ??= fetchComposer().finally(() => (fetching = undefined)));
	}
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { Button, Icon, Modal, type ComposerContent } from '@atmo-dev/kit';
	import { MessageCircle } from '@sketchyicons/svelte';
	import type { Viewer } from '../../routes/+layout.server.js';
	import { postTile } from '../apps.remote.js';
	import { reauthOf, signInAgain } from '../auth.js';
	import { facetsFor, postText, type Facet } from '../post.js';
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

	let open = $state(false);
	let opening = $state(false);
	// Back from signing in again for posting: the composer opens, once, unless sign-in failed.
	onMount(() => {
		if (!page.url.searchParams.has('post')) return;
		if (!page.url.searchParams.has('error')) void show();
		const url = new URL(location.href);
		url.searchParams.delete('post');
		replaceState(url.pathname + url.search, {});
	});
	let posted = $state(false);
	let signingIn = $state(false);
	let problem = $state('');
	let allowed = $derived(viewer.canPost);
	let elsewhere = $derived(
		`https://bsky.app/intent/compose?text=${encodeURIComponent(postText(tile))}`
	);

	function warm() {
		if (allowed && !Composer) loadComposer().catch(() => {});
	}

	async function show() {
		if (opening) return;
		if (allowed && !Composer) {
			const uri = tileUri(tile.did, tile.rkey);
			opening = true;
			// Without it, what opens says so and offers to try again.
			await loadComposer().catch(() => {});
			opening = false;
			// Another mini-app's page by now: it was not asked for there.
			if (uri !== tileUri(tile.did, tile.rkey)) return;
		}
		open = true;
	}

	function retry() {
		// Closed first, so that the focus is back on the button when the composer takes it.
		open = false;
		void show();
	}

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

<!-- Not disabled while it opens: that would drop the keyboard's focus. -->
<Button
	{size}
	variant={size ? 'primary' : 'secondary'}
	aria-busy={opening}
	onpointerenter={warm}
	onfocus={warm}
	onclick={show}
>
	{#if !size}<Icon img={MessageCircle} size={18} />{/if}
	{opening ? 'Opening…' : posted ? 'Posted' : label}
</Button>

{#if allowed && Composer}
	<Composer bind:open {tile} {viewer} onsubmit={submit} />
{:else if allowed}
	<Modal
		bind:open
		title="Post to Bluesky"
		description="The composer didn’t load. Check your connection and try again."
	>
		<div class="flex justify-end gap-2">
			<Button variant="ghost" href={elsewhere} target="_blank" rel="noopener">Open Bluesky</Button>
			<Button data-autofocus onclick={retry}>Try again</Button>
		</div>
	</Modal>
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
