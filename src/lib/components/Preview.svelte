<script lang="ts" module>
	export type PreviewFile = {
		resource: string;
		contentType: string;
		read: () => Promise<Uint8Array>;
	};
</script>

<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Button, Icon } from '@atmo-dev/kit';
	import { tileProblem, tileSupport } from '@atmo-dev/kit/tiles-data';
	import { Play, Square } from '@sketchyicons/svelte';
	import type { TileMothership } from '@dasl/tile-loader';
	import { readScope, type Protocols } from '../publish/protocols.js';
	import { publicReadsEnabled } from '../public-reads.js';
	import { guardPreview } from '../publish/guards.js';
	import { LOAD_DOMAIN } from '../site.js';
	import type { Sizing } from '../tile.js';

	// Runs a folder before it is published, in the runtime a published mini-app runs in: the
	// same loading server, throwaway origin, service worker and content policy, so a mini-app
	// that needs the network fails here as it would once published. The one difference: its
	// files are handed over from this page's memory, where a published one's are fetched from
	// its author's server and checked against the record.

	let {
		files,
		name,
		sizing,
		protocols,
		viewerDid,
		running = $bindable(false)
	}: {
		files: PreviewFile[];
		protocols?: Protocols;
		viewerDid?: string;
		name: string;
		sizing?: Sizing;
		running?: boolean;
	} = $props();

	let reads = $derived(publicReadsEnabled ? protocols?.atproto : undefined);
	let disclosure = $derived.by(() => {
		if (!reads) return 'Runs your folder as it will run once published.';
		const repos = reads.scopes.map((scope) => readScope(scope)?.repo);
		return [
			repos.some((repo) => repo?.startsWith('did:')) &&
				'Run can load public data from accounts named in the folder.',
			viewerDid
				? 'This preview sees your public account ID as both publisher and viewer.'
				: repos.includes('author') && 'Sign in to preview with your public data.'
		]
			.filter(Boolean)
			.join(' ');
	});
	let box = $state<HTMLDivElement>();
	let prompts = $state<HTMLDivElement>();
	let phase = $state<'idle' | 'loading' | 'running'>('idle');
	let problem = $state<string>();
	let mothership: TileMothership | undefined;
	let end: (() => void) | undefined;
	let attempt = 0;

	$effect(() => void (running = phase === 'running'));

	export function stop(message?: string) {
		attempt++;
		end?.();
		end = undefined;
		phase = 'idle';
		problem = message;
	}

	export async function start(again = false) {
		stop();
		const mine = ++attempt;
		phase = 'loading';
		if (!tileSupport().supported) return stop(tileProblem('unsupported'));
		try {
			const [core, memory, size, link, guard, bridge] = await Promise.all([
				import('@dasl/tile-loader'),
				import('@dasl/tile-loader/memory'),
				import('@dasl/tile-loader/size'),
				import('@dasl/tile-loader/link'),
				import('@dasl/tile-loader/guard'),
				reads ? import('../mini-protocol/index.js') : undefined
			]);
			const resources: Record<string, { src: Uint8Array; 'content-type': string }> = {};
			for (const file of files)
				resources[file.resource] = { src: await file.read(), 'content-type': file.contentType };
			if (mine !== attempt || !box) return;
			if (!mothership) {
				mothership = new core.TileMothership({ loadDomain: LOAD_DOMAIN, startDeadline: 20_000 });
				mothership.init();
			}
			const loader = new memory.MemoryTileLoader();
			loader.addTile('preview', {
				name,
				...(protocols && { protocols }),
				...(sizing ? { sizing } : {}),
				resources
			});
			mothership.addLoader(loader);
			const tile = await mothership.loadTile('memory://preview').finally(() => {
				mothership?.removeLoader(loader);
			});
			if (!tile) throw new Error('No preview');
			if (mine !== attempt || !box) return void tile.close();
			const events = new AbortController();
			end = () => {
				events.abort();
				void tile.close();
			};
			bridge?.attachPreviewReads(tile, events.signal, viewerDid);
			const most = Math.max(240, Math.round(window.innerHeight * 0.8));
			const frame = tile.renderContent(Math.min(sizing?.height ?? 480, most), {
				refuse: core.REFUSABLE
			});
			frame.title = 'Preview';
			// The frame is the loader's own element, in a box Svelte renders nothing into.
			// eslint-disable-next-line svelte/no-dom-manipulating
			box.appendChild(frame);
			const sizer = size.tileSize(tile, frame, { limits: { maxHeight: most } });
			// A link out is a request, shown with its whole address, as on a published mini-app.
			const links = link.tileLinks(tile, {
				frame,
				open: link.linkPrompt(prompts!, { label: 'This mini-app wants to open', dismiss: 'Cancel' })
			});
			// Kit's guards, as on a published mini-app: a folder from anywhere is a stranger's code.
			const unguard = guardPreview(guard, tile, frame, {
				name,
				onHidden: () => mine === attempt && stop()
			});
			tile.addEventListener('load', () => mine === attempt && (phase = 'running'), events);
			tile.addEventListener(
				'error',
				(event) => {
					const { error, reason, stage } = event as Event & {
						error?: { code?: string };
						reason?: string;
						stage?: string;
					};
					// Chromium sometimes refuses a worker once right after another was closed.
					if (!again && (reason === 'worker' || reason === 'frame')) {
						end?.();
						end = undefined;
						phase = 'loading';
						return void setTimeout(() => mine === attempt && start(true), 1500);
					}
					stop(tileProblem(error ? error.code : reason, stage));
				},
				events
			);
			tile.addEventListener(
				'stopped',
				(event) => stop(tileProblem((event as Event & { reason?: string }).reason)),
				events
			);
			end = () => {
				events.abort();
				unguard();
				sizer.stop();
				links.stop();
				void tile.close();
			};
		} catch (error) {
			if (mine === attempt) stop(tileProblem((error as { code?: string })?.code));
		}
	}

	/** Whether this browser can take a picture of the running preview. */
	export const canCapture = () =>
		typeof window !== 'undefined' &&
		'CropTarget' in window &&
		!!navigator.mediaDevices?.getDisplayMedia;

	/**
	 * A picture of the running preview. The frame is another origin's, so the page cannot read
	 * its pixels: the browser is asked to share this tab, cropped to the preview, for one frame.
	 */
	export async function capture(): Promise<Blob | undefined> {
		if (!box || phase !== 'running' || !canCapture()) return undefined;
		box.scrollIntoView({ block: 'center' });
		const stream = await navigator.mediaDevices.getDisplayMedia({
			video: { displaySurface: 'browser' },
			audio: false,
			preferCurrentTab: true
		} as DisplayMediaStreamOptions);
		try {
			const [track] = stream.getVideoTracks();
			const crop = window as unknown as {
				CropTarget: { fromElement(element: Element): Promise<unknown> };
			};
			// Only works when this tab is the one shared; anything else is refused here.
			await (track as unknown as { cropTo(target: unknown): Promise<void> }).cropTo(
				await crop.CropTarget.fromElement(box)
			);
			const video = document.createElement('video');
			video.muted = true;
			video.srcObject = stream;
			await video.play();
			await new Promise((resolve) => setTimeout(resolve, 400));
			const canvas = document.createElement('canvas');
			canvas.width = video.videoWidth;
			canvas.height = video.videoHeight;
			canvas.getContext('2d')!.drawImage(video, 0, 0);
			return await new Promise((resolve) =>
				canvas.toBlob((blob) => resolve(blob ?? undefined), 'image/jpeg', 0.86)
			);
		} finally {
			for (const track of stream.getTracks()) track.stop();
		}
	}

	onDestroy(() => {
		stop();
		mothership?.destroy();
	});
</script>

<div class="overflow-hidden rounded-ui border border-base-300 dark:border-base-800">
	<div
		class="flex min-h-12 items-center justify-between gap-3 border-b border-base-300 px-3 dark:border-base-800"
	>
		<span class="text-sm text-base-600 dark:text-base-400">
			{phase === 'loading' ? 'Starting…' : phase === 'running' ? 'Running' : 'Preview'}
		</span>
		{#if phase === 'idle'}
			<Button size="sm" variant="secondary" onclick={() => start()}>
				<Icon img={Play} size={15} /> Run
			</Button>
		{:else}
			<Button size="sm" variant="ghost" onclick={() => stop()}>
				<Icon img={Square} size={14} /> Stop
			</Button>
		{/if}
	</div>
	<div
		bind:this={box}
		class={['bg-base-100 dark:bg-base-950', phase === 'idle' && 'hidden']}
		style:min-height={phase === 'loading' ? '160px' : undefined}
	></div>
	{#if phase === 'idle'}
		<div class="space-y-1 px-3 py-3 text-sm text-base-600 dark:text-base-400">
			{#if problem}<p role="alert">{problem}</p>{/if}
			{#if !problem || reads}<p>{disclosure}</p>{/if}
		</div>
	{/if}
	<div bind:this={prompts}></div>
</div>
