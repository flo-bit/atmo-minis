<script lang="ts">
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import { beforeNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import {
		AccountMenu,
		Button,
		Icon,
		IconRail,
		LegalFooter,
		LoginDialog,
		PageTitle,
		createActorSearch,
		type IconRailItem
	} from '@atmo-dev/kit';
	import { House, LayoutGrid, LogIn, Plus, Search } from '@sketchyicons/svelte';
	import { logout } from '@svelte-atproto/oauth/client';
	import { signIn } from '#lib/auth.js';
	import TileSheet from '#lib/components/TileSheet.svelte';
	import { legalFooterLinks } from '#lib/legal.js';
	import { loginPermissions } from '#lib/permissions.js';
	import { SITE_NAME, SITE_OG_IMAGE, profilePath } from '#lib/site.js';
	import { tileHost, ui } from '#lib/ui.svelte.js';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();
	const searchActors = createActorSearch();
	let viewer = $derived(data.viewer);
	let path = $derived(page.url.pathname);
	let title = $derived(page.error ? `${page.status} ${page.error.message}` : page.data.pageTitle);
	let ogTitle = $derived(title ? `${title} · ${SITE_NAME}` : SITE_NAME);
	let description = $derived(page.error ? undefined : page.data.pageDescription);
	let ogImage = $derived(page.error ? undefined : page.data.ogImage);
	let noindex = $derived(!!page.error || !!page.data.noindex);

	// A mini-app stops when the app goes to another page: nothing runs on under the next one.
	beforeNavigate(({ willUnload }) => {
		if (!willUnload) void tileHost.stopAll();
	});

	let items = $derived<IconRailItem[]>([
		{ label: 'Home', icon: House, href: '/', active: path === '/' },
		{ label: 'Search', icon: Search, href: '/search', active: path === '/search' },
		{ label: 'Library', icon: LayoutGrid, href: '/library', active: path === '/library' },
		{
			label: 'New mini-app',
			icon: Plus,
			href: '/new',
			active: path === '/new',
			primary: true,
			variant: 'primary',
			// On a phone it is on your own profile instead: the bar keeps to browsing.
			class: 'max-sm:hidden'
		}
	]);
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	{#if description}<meta name="description" content={description} />{/if}
	{#if noindex}<meta name="robots" content="noindex" />{/if}
	<meta property="og:site_name" content={SITE_NAME} />
	<meta property="og:type" content="website" />
	<meta property="og:title" content={ogTitle} />
	{#if description}<meta property="og:description" content={description} />{/if}
	<meta property="og:url" content="{page.url.origin}{path}" />
	{#if ogImage}
		<meta property="og:image" content={ogImage} />
		<meta property="og:image:alt" content={page.data.ogImageAlt ?? title ?? SITE_NAME} />
	{:else}
		<meta property="og:image" content={SITE_OG_IMAGE.url} />
		<meta property="og:image:width" content={String(SITE_OG_IMAGE.width)} />
		<meta property="og:image:height" content={String(SITE_OG_IMAGE.height)} />
		<meta property="og:image:alt" content="{SITE_NAME}: Mini-apps for the Atmosphere." />
	{/if}
	<meta name="twitter:card" content="summary_large_image" />
</svelte:head>

<PageTitle {title} siteName={SITE_NAME} />

<a
	href="#main"
	class="sr-only fixed top-3 left-4 z-50 rounded-ui bg-base-50 p-3 text-accent-700 focus:not-sr-only sm:left-20 dark:bg-base-925 dark:text-accent-300"
>
	Skip to content
</a>
<IconRail label="Site" {items}>
	{#snippet footer({ expanded, close })}
		{#if viewer}
			<AccountMenu
				name={viewer.displayName || viewer.handle || 'Account'}
				handle={viewer.handle}
				avatar={viewer.avatar}
				profileHref={profilePath(viewer.handle ?? viewer.did)}
				label="Your mini-apps"
				{expanded}
				onprofile={close}
				onsignout={() => {
					close();
					void logout();
				}}
			/>
		{:else}
			<Button
				variant="ghost"
				title="Sign in"
				onclick={() => {
					close();
					ui.login = true;
				}}
				class={expanded ? 'min-h-11 w-full justify-start gap-3 px-3 text-sm' : 'size-11 p-0'}
			>
				<Icon img={LogIn} size={22} />
				<span class={expanded ? '' : 'sr-only'}>Sign in</span>
			</Button>
		{/if}
	{/snippet}
</IconRail>

<main
	id="main"
	tabindex="-1"
	class="flex min-h-dvh flex-col bg-base-50 text-base-950 outline-none max-sm:pb-[calc(62px+env(safe-area-inset-bottom))] sm:ml-18 dark:bg-base-925 dark:text-base-50"
>
	{@render children()}
	<LegalFooter links={legalFooterLinks} class="mt-auto px-5" />
</main>

{#if page.state.preview}<TileSheet data={page.state.preview} />{/if}

<LoginDialog
	bind:open={ui.login}
	{searchActors}
	persistRecentAccounts
	permissions={loginPermissions}
	login={(handle, _actor, options) => signIn(handle, options)}
/>
