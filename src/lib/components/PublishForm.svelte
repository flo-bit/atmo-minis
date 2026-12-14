<script lang="ts" module>
	import { editProtocols, type Protocols } from '../publish/protocols.js';
	import type { BlobRef } from '../publish/record.js';

	/** A published mini-app being changed: its record as the account has it. */
	export type Existing = {
		did: string;
		rkey: string;
		recordCid: string;
		tile: {
			protocols?: Protocols;
			name?: string;
			short_name?: string;
			description?: string;
			categories?: string[];
			icons?: { src: string; sizes?: string; purpose?: string }[];
			screenshots?: { src: string; sizes?: string; label?: string }[];
			sizing?: Record<string, number>;
			background_color?: string;
			theme_color?: string;
			resources: Record<string, { src: BlobRef; 'content-type': string }>;
		};
	};
</script>

<script lang="ts">
	import { goto } from '$app/navigation';
	import { Button, Icon, Input, Label, Select, Textarea } from '@atmo-dev/kit';
	import { Camera, FolderOpen, ImagePlus } from '@sketchyicons/svelte';
	import { existingBlobs, haveBlob, publishTile } from '../apps.remote.js';
	import { reauthOf, signInAgain } from '../auth.js';
	import { publicReadsEnabled } from '../public-reads.js';
	import { selectFiles } from '../publish/files.js';
	import { fromDrop, fromInput, type Source } from '../publish/folder.js';
	import { MANIFEST_NAMES, parseManifest } from '../publish/manifest.js';
	import { extensionOf, isPicture, letterIcon, sizesOf } from '../publish/pictures.js';
	import { uploadAll, type Pending, type Progress } from '../publish/upload.js';
	import { MAX_FILE_BYTES, imageUrl, tilePath } from '../site.js';
	import { bytesLabel, category as cleanCategory } from '../tile.js';
	import AppIcon from './AppIcon.svelte';
	import { page } from '$app/state';
	import Preview from './Preview.svelte';

	let {
		canPublish,
		previewOnly = false,
		canPost = true,
		existing: initial
	}: {
		previewOnly?: boolean;
		canPublish: boolean;
		canPost?: boolean;
		existing?: Existing;
	} = $props();

	type Picture = { src: string; sizes?: string; purpose?: string; label?: string };
	type Upload = { bytes: Uint8Array; type: string; url: string };
	type Entry = {
		resource: string;
		contentType: string;
		size: number;
		read?: () => Promise<Uint8Array>;
		blob?: BlobRef;
	};

	const CATEGORIES = [
		'games',
		'entertainment',
		'music',
		'social',
		'utilities',
		'education',
		'productivity'
	];
	const PRESETS = {
		portrait: { label: 'Portrait', width: 400, height: 600, minWidth: 280, minHeight: 420 },
		square: { label: 'Square', width: 480, height: 480, minWidth: 280, minHeight: 280 },
		landscape: { label: 'Landscape', width: 800, height: 500, minWidth: 320, minHeight: 200 }
	} as const;
	type Preset = keyof typeof PRESETS | 'custom';
	/** The choice of a picture that was uploaded here; file paths start with a slash. */
	const OWN = 'upload';
	const GENERATED = /^\/atmo-(?:icon|cover)(?:-\d+)?\.[a-z]+$/;

	// Keep the form and its original record pin together across page data refreshes.
	// svelte-ignore state_referenced_locally
	const existing = initial;
	const start = existing?.tile;
	let protocols = $state.raw(start?.protocols);
	let sources = $state.raw<Source[]>();
	let selection = $derived(sources ? selectFiles(sources) : undefined);
	let reading = $state(false);
	let over = $state(false);
	let dropProblem = $state('');

	let name = $state(start?.name ?? '');
	let shortName = $state(start?.short_name ?? '');
	let description = $state(start?.description ?? '');
	let category = $state(cleanCategory(start?.categories?.[0]) ?? '');
	/** Categories the form has no field for, kept as the record has them. */
	const moreCategories = start?.categories?.slice(1) ?? [];
	let icons = $state.raw<Picture[]>(start?.icons ?? []);
	let screenshots = $state.raw<Picture[]>(start?.screenshots ?? []);
	let iconUpload = $state.raw<Upload>();
	let coverUpload = $state.raw<Upload>();
	let colors = $state.raw({
		background_color: start?.background_color,
		theme_color: start?.theme_color
	});
	const number = (value: unknown) => (typeof value === 'number' ? String(value) : '');
	let sizing = $state({
		width: number(start?.sizing?.width ?? (start ? undefined : PRESETS.portrait.width)),
		height: number(start?.sizing?.height ?? (start ? undefined : PRESETS.portrait.height)),
		minWidth: number(start?.sizing?.minWidth ?? (start ? undefined : PRESETS.portrait.minWidth)),
		minHeight: number(start?.sizing?.minHeight ?? (start ? undefined : PRESETS.portrait.minHeight))
	});
	/** Limits the form has no fields for, kept as the record or the folder's manifest has them. */
	let otherSizing = $state.raw<Record<string, number>>(
		Object.fromEntries(
			Object.entries(start?.sizing ?? {}).filter(([key]) => /^max(Width|Height)$/.test(key))
		)
	);
	let preset = $derived<Preset>(
		(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).find((key) =>
			(['width', 'height', 'minWidth', 'minHeight'] as const).every(
				(field) => String(sizing[field] ?? '') === String(PRESETS[key][field])
			)
		) ?? 'custom'
	);

	/** The files as they will be published: the folder's, or the ones already there. */
	let entries = $derived.by<Entry[]>(() => {
		if (selection && sources) {
			const byPath = new Map(sources.map((source) => [source.path, source]));
			return selection.files.map((file) => ({
				resource: file.resource,
				contentType: file.contentType,
				size: file.size,
				read: byPath.get(file.path)!.read
			}));
		}
		return Object.entries(start?.resources ?? {}).map(([resource, entry]) => ({
			resource,
			contentType: entry['content-type'],
			size: entry.src.size,
			blob: entry.src
		}));
	});
	let pictures = $derived(entries.filter((entry) => isPicture(entry.contentType)));
	let iconSrc = $derived(icons[0]?.src);
	let coverSrc = $derived(screenshots[0]?.src);

	// Pictures among the folder's files are shown from memory; published ones from the CDN.
	let thumbs = $state.raw<Record<string, string>>({});
	$effect(() => {
		const made: string[] = [];
		let stale = false;
		const next: Record<string, string> = {};
		void Promise.all(
			pictures.map(async (entry) => {
				if (entry.blob && existing) {
					next[entry.resource] = imageUrl(existing.did, entry.blob.ref.$link, 'feed_thumbnail');
				} else if (entry.read && entry.size <= MAX_FILE_BYTES) {
					const bytes = await entry.read();
					const url = URL.createObjectURL(
						new Blob([bytes as Uint8Array<ArrayBuffer>], { type: entry.contentType })
					);
					made.push(url);
					next[entry.resource] = url;
				}
			})
		).then(() => !stale && (thumbs = next));
		return () => {
			stale = true;
			for (const url of made) URL.revokeObjectURL(url);
		};
	});
	let iconShown = $derived(iconUpload?.url ?? (iconSrc ? thumbs[iconSrc] : undefined));
	let coverShown = $derived(coverUpload?.url ?? (coverSrc ? thumbs[coverSrc] : undefined));

	async function take(read: () => Promise<Source[]>) {
		if (reading || busy) return;
		preview?.stop();
		reading = true;
		dropProblem = '';
		try {
			const found = await read();
			if (!found.length) throw new Error('Nothing was found in there.');
			await prefill(found);
			sources = found;
			done.clear();
		} catch (cause) {
			dropProblem = cause instanceof Error ? cause.message : 'That could not be read.';
		} finally {
			reading = false;
		}
	}

	/** Fills in what the folder's manifest says, where the form has nothing yet. */
	async function prefill(found: Source[]) {
		const keys = new Set(selectFiles(found).files.map((file) => file.resource));
		const manifest = MANIFEST_NAMES.map((path) => found.find((s) => s.path === path)).find(Boolean);
		if (manifest && manifest.size >= 1_000_000) throw Error('Use a manifest smaller than 1 MB.');
		const json = manifest
			? new TextDecoder('utf-8', { fatal: true }).decode(await manifest.read())
			: undefined;
		const said = parseManifest(json, keys);
		const next = editProtocols(start?.protocols, said.protocols);
		if (next?.atproto && !publicReadsEnabled) throw new Error('Public data reads are disabled.');
		protocols = next;
		name ||= said.name ?? '';
		shortName ||= said.short_name ?? '';
		description ||= said.description ?? '';
		category ||= cleanCategory(said.categories?.[0]) ?? '';
		// Pictures have to be files of this folder: the ones chosen before, if they still are.
		const here = (list: Picture[]) => list.length > 0 && list.every((item) => keys.has(item.src));
		if (!here(icons)) icons = said.icons ?? [];
		if (!here(screenshots)) screenshots = said.screenshots ?? [];
		if (!existing && said.sizing) {
			for (const field of ['width', 'height', 'minWidth', 'minHeight'] as const)
				sizing[field] = number(said.sizing[field]);
			otherSizing = Object.fromEntries(
				Object.entries(said.sizing).filter(([key]) => /^max(Width|Height)$/.test(key))
			);
		}
		colors = {
			background_color: colors.background_color ?? said.background_color,
			theme_color: colors.theme_color ?? said.theme_color
		};
	}

	function ondrop(event: DragEvent) {
		event.preventDefault();
		over = false;
		const data = event.dataTransfer;
		if (data) void take(() => fromDrop(data));
	}
	function onpick(event: Event & { currentTarget: HTMLInputElement }) {
		const list = event.currentTarget.files;
		if (list?.length) void take(() => fromInput(list));
		event.currentTarget.value = '';
	}

	async function pickPicture(file: File | Blob | undefined, kind: 'icon' | 'cover') {
		if (!file) return;
		problem = '';
		if (!isPicture(file.type)) return void (problem = 'Use a PNG, JPEG, WebP or GIF picture.');
		if (file.size > MAX_FILE_BYTES) return void (problem = 'That picture is over 10 MiB.');
		const upload = {
			bytes: new Uint8Array(await file.arrayBuffer()),
			type: file.type,
			url: URL.createObjectURL(file)
		};
		if (kind === 'icon') iconUpload = upload;
		else coverUpload = upload;
	}
	function choose(kind: 'icon' | 'cover', src: string) {
		if (kind === 'icon') {
			iconUpload = undefined;
			icons = src ? [{ src, purpose: 'any' }] : [];
		} else {
			coverUpload = undefined;
			screenshots = src ? [{ src }] : [];
		}
	}

	let preview = $state<ReturnType<typeof Preview>>();
	let previewRunning = $state(false);
	async function capture() {
		problem = '';
		try {
			await pickPicture(await preview?.capture(), 'cover');
		} catch {
			problem = 'No picture was taken. Share this tab when the browser asks.';
		}
	}

	// A session from before sign-in asked for everything cannot publish: it signs in again,
	// keeping its choice about posting to Bluesky.
	let reauth = $state<App.Error>();
	let signingIn = $state(false);
	async function again() {
		if (signingIn) return;
		signingIn = true;
		try {
			await signInAgain(reauth?.posting ?? canPost);
		} catch (cause) {
			problem = cause instanceof Error ? cause.message : 'Could not sign in.';
		} finally {
			signingIn = false;
		}
	}

	// What is on the account's server already, by resource: kept across attempts, so that a
	// run that failed part-way continues where it stopped.
	// Not shown, so not reactive.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const done = new Map<string, BlobRef>();
	let uploaded = $state(false);
	let busy = $state(false);
	let progress = $state.raw<Progress>();
	let total = $state({ files: 0, bytes: 0 });
	let problem = $state('');
	let failed = $state(false);
	let stale = $state(false);

	/** A number field holds text, a number or nothing, depending on who last wrote it. */
	const pixels = (value: unknown) => {
		const number = value === '' || value == null ? NaN : Number(value);
		return Number.isInteger(number) && number >= 1 && number <= 16384 ? number : undefined;
	};
	const freeKey = (base: string, extension: string, taken: Set<string>) => {
		for (let n = 1; ; n++) {
			const key = `/${base}${n > 1 ? `-${n}` : ''}.${extension}`;
			if (!taken.has(key)) return key;
		}
	};

	let ready = $derived(
		!previewOnly &&
			!stale &&
			!reading &&
			!dropProblem &&
			!!name.trim() &&
			(selection ? !selection.problems.length : !!existing) &&
			entries.some((entry) => entry.resource === '/')
	);

	async function publish() {
		if (!canPublish || busy || !ready) return;
		busy = true;
		problem = '';
		failed = false;
		try {
			/* eslint-disable svelte/prefer-svelte-reactivity -- local to this run */
			const types = new Map<string, string>();
			const pending: Pending[] = [];
			const kept = new Map<string, BlobRef>();
			for (const entry of entries) {
				types.set(entry.resource, entry.contentType);
				if (entry.read)
					pending.push({ resource: entry.resource, size: entry.size, read: entry.read });
				else if (entry.blob) kept.set(entry.resource, entry.blob);
			}
			const taken = new Set(types.keys());
			/* eslint-enable svelte/prefer-svelte-reactivity */
			const add = async (base: string, bytes: Uint8Array, type: string) => {
				const key = freeKey(base, extensionOf(type), taken);
				taken.add(key);
				types.set(key, type);
				// Made again each time: what it holds may have changed since a failed attempt.
				done.delete(key);
				pending.push({ resource: key, size: bytes.length, read: async () => bytes });
				return { src: key, sizes: await sizesOf(bytes, type) };
			};
			let iconList = icons.filter((icon) => types.has(icon.src));
			if (iconUpload || !iconList.length) {
				const bytes = iconUpload?.bytes ?? (await letterIcon(name));
				const made = await add('atmo-icon', bytes, iconUpload?.type ?? 'image/png');
				iconList = [{ ...made, purpose: 'any' }];
			}
			let shots = screenshots.filter((shot) => types.has(shot.src));
			if (coverUpload) shots = [await add('atmo-cover', coverUpload.bytes, coverUpload.type)];
			// A picture this form made earlier that nothing names any more is not published again.
			const named = [...iconList, ...shots].map((picture) => picture.src);
			for (const key of [...types.keys()])
				if (GENERATED.test(key) && !named.includes(key)) types.delete(key);

			total = {
				files: pending.length,
				bytes: pending.reduce((sum, file) => sum + file.size, 0)
			};
			await uploadAll(pending, done, {
				existing: await existingBlobs(),
				confirm: (cid) => haveBlob(cid),
				onprogress: (next) => (progress = next)
			});

			const resources: Existing['tile']['resources'] = {};
			for (const [resource, type] of types) {
				const src = done.get(resource) ?? kept.get(resource);
				if (src) resources[resource] = { src, 'content-type': type };
			}
			const written = await publishTile({
				rkey: existing?.rkey,
				recordCid: existing?.recordCid,
				manifest: {
					protocols,
					name,
					short_name: shortName || undefined,
					description: description || undefined,
					categories: category ? [category, ...moreCategories] : moreCategories,
					icons: iconList,
					screenshots: shots,
					sizing: {
						...otherSizing,
						width: pixels(sizing.width),
						height: pixels(sizing.height),
						minWidth: pixels(sizing.minWidth),
						minHeight: pixels(sizing.minHeight)
					},
					background_color: colors.background_color,
					theme_color: colors.theme_color,
					resources
				}
			});
			// "Published. Post it?" after a first publish, not after an edit.
			await goto(`${tilePath(written.did, written.rkey)}${existing ? '' : '?published=1'}`, {
				refreshAll: true
			});
		} catch (cause) {
			failed = true;
			stale = !!existing && (cause as { status?: number })?.status === 409;
			uploaded = done.size > 0;
			reauth = reauthOf(cause);
			problem =
				(cause as { body?: { message?: string } })?.body?.message ||
				(cause instanceof Error && cause.message) ||
				'Publishing failed.';
		} finally {
			busy = false;
		}
	}
</script>

{#snippet pictureField(kind: 'icon' | 'cover', label: string, current: string | undefined)}
	{@const upload = kind === 'icon' ? iconUpload : coverUpload}
	<div class="grid gap-1.5">
		<Label for="{kind}-choice">{label}</Label>
		<div class="flex flex-wrap items-center gap-2">
			<Select
				id="{kind}-choice"
				wrapperClass="min-w-40 flex-1"
				value={upload ? OWN : (current ?? '')}
				onchange={(event) => choose(kind, event.currentTarget.value)}
			>
				<option value="">{kind === 'icon' ? 'First letter of the name' : 'None'}</option>
				{#each pictures as entry (entry.resource)}
					<option value={entry.resource}>
						{GENERATED.test(entry.resource) ? 'Your picture' : decodeURI(entry.resource).slice(1)}
					</option>
				{/each}
				{#if upload}<option value={OWN}>New picture</option>{/if}
			</Select>
			<label
				class="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-ui border border-base-300 px-3 text-sm font-medium focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent-700 hover:border-base-400 dark:border-base-800 dark:hover:border-base-700"
			>
				<Icon img={ImagePlus} size={17} /> Upload
				<input
					type="file"
					accept="image/png,image/jpeg,image/webp,image/gif"
					class="sr-only"
					onchange={(event) => {
						void pickPicture(event.currentTarget.files?.[0], kind);
						event.currentTarget.value = '';
					}}
				/>
			</label>
			{#if kind === 'cover' && previewRunning && preview?.canCapture()}
				<Button variant="secondary" onclick={capture}>
					<Icon img={Camera} size={17} /> From preview
				</Button>
			{/if}
		</div>
	</div>
{/snippet}

{#if !canPublish && !previewOnly}
	<div class="flex max-w-xl flex-col items-start gap-4">
		<Button loading={signingIn} onclick={again}>Sign in again to publish</Button>
		{#if problem}<p role="alert" class="text-sm text-red-700 dark:text-red-400">{problem}</p>{/if}
	</div>
{:else}
	<div class="grid items-start gap-8 lg:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]">
		<div class="flex flex-col gap-6">
			<div
				role="group"
				aria-label="Folder"
				ondragover={(event) => {
					event.preventDefault();
					over = true;
				}}
				ondragleave={() => (over = false)}
				{ondrop}
				class={[
					'flex flex-col items-start gap-3 rounded-ui border border-dashed p-5 transition-colors motion-reduce:transition-none',
					over
						? 'border-accent-600 bg-accent-50 dark:border-accent-400 dark:bg-accent-950'
						: 'border-base-400 dark:border-base-700'
				]}
			>
				<p class="text-sm text-base-600 dark:text-base-400">
					{#if reading}
						Reading…
					{:else if existing && !sources}
						Drop a folder or a zip to replace the files.
					{:else}
						Drop a folder or a zip with <code>index.html</code> at its top.
					{/if}
				</p>
				<div class="flex flex-wrap gap-2">
					<label
						class="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-ui border border-base-300 px-3 text-sm font-medium focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent-700 hover:border-base-400 dark:border-base-800 dark:hover:border-base-700"
					>
						<Icon img={FolderOpen} size={17} /> Choose folder
						<input type="file" webkitdirectory multiple class="sr-only" onchange={onpick} />
					</label>
					<label
						class="inline-flex min-h-11 cursor-pointer items-center rounded-ui border border-base-300 px-3 text-sm font-medium focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent-700 hover:border-base-400 dark:border-base-800 dark:hover:border-base-700"
					>
						Choose zip
						<input type="file" accept=".zip,application/zip" class="sr-only" onchange={onpick} />
					</label>
				</div>
				{#if dropProblem}
					<p role="alert" class="text-sm text-red-700 dark:text-red-400">{dropProblem}</p>
				{/if}
			</div>

			{#if selection}
				<div class="flex flex-col gap-3 text-sm">
					{#each selection.problems as line (line)}
						<p role="alert" class="font-medium text-red-700 dark:text-red-400">{line}</p>
					{/each}
					<details>
						<summary class="cursor-pointer font-medium">
							{selection.files.length}
							{selection.files.length === 1 ? 'file' : 'files'}, {bytesLabel(selection.total)}
						</summary>
						<ul class="mt-2 max-h-64 overflow-auto font-mono text-xs">
							{#each selection.files as file (file.path)}
								<li class="flex justify-between gap-4 py-0.5">
									<span class="truncate">{file.path}</span>
									<span class="shrink-0 text-base-600 tabular-nums dark:text-base-400">
										{bytesLabel(file.size)}
									</span>
								</li>
							{/each}
						</ul>
					</details>
					{#if selection.leftOut.length}
						<div>
							<p class="font-medium">Left out</p>
							<ul class="mt-1 font-mono text-xs text-base-600 dark:text-base-400">
								{#each selection.leftOut as file (file.path)}
									<li class="flex justify-between gap-4 py-0.5">
										<span class="truncate">{file.path}</span>
										<span class="shrink-0">{file.why}</span>
									</li>
								{/each}
							</ul>
						</div>
					{/if}
				</div>
			{/if}

			{#if !previewOnly && (selection || existing)}
				<form
					class="flex flex-col gap-5"
					onsubmit={(event) => {
						event.preventDefault();
						void publish();
					}}
				>
					<div class="grid gap-1.5">
						<Label for="name">Name</Label>
						<Input id="name" bind:value={name} maxlength={100} required />
					</div>
					<div class="grid gap-1.5">
						<Label for="short-name">Short name (optional)</Label>
						<Input id="short-name" bind:value={shortName} maxlength={40} />
					</div>
					<div class="grid gap-1.5">
						<Label for="description">Description</Label>
						<Textarea id="description" bind:value={description} maxlength={300} rows={3} />
					</div>
					<div class="grid gap-1.5">
						<Label for="category">Category</Label>
						<Select id="category" bind:value={category}>
							<option value="">None</option>
							{#each CATEGORIES.includes(category) || !category ? CATEGORIES : [category, ...CATEGORIES] as option (option)}
								<option value={option} class="capitalize">{option}</option>
							{/each}
						</Select>
					</div>

					<div class="flex items-end gap-4">
						<AppIcon name={name || '?'} src={iconShown} class="size-16" />
						<div class="min-w-0 flex-1">{@render pictureField('icon', 'Icon', iconSrc)}</div>
					</div>
					{@render pictureField('cover', 'Cover picture', coverSrc)}
					{#if coverShown}
						<img
							src={coverShown}
							alt="Cover"
							class="max-h-64 self-start rounded-ui border border-base-300 dark:border-base-800"
						/>
					{/if}

					<fieldset class="grid gap-3">
						<legend class="mb-1.5 text-sm font-medium">Size</legend>
						<Select
							aria-label="Size preset"
							value={preset}
							onchange={(event) => {
								const chosen = event.currentTarget.value as Preset;
								if (chosen === 'custom') return;
								for (const field of ['width', 'height', 'minWidth', 'minHeight'] as const)
									sizing[field] = String(PRESETS[chosen][field]);
							}}
						>
							{#each Object.entries(PRESETS) as [key, option] (key)}
								<option value={key}>{option.label}, {option.width} × {option.height}</option>
							{/each}
							<option value="custom">Custom</option>
						</Select>
						<div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
							{#each [['width', 'Width'], ['height', 'Height'], ['minWidth', 'Min. width'], ['minHeight', 'Min. height']] as const as [field, label] (field)}
								<div class="grid gap-1.5">
									<Label for="size-{field}" class="text-xs">{label}</Label>
									<Input
										id="size-{field}"
										type="number"
										inputmode="numeric"
										min={1}
										max={16384}
										step={1}
										bind:value={sizing[field]}
									/>
								</div>
							{/each}
						</div>
					</fieldset>

					{#if busy && progress}
						<div class="grid gap-1.5 text-sm" role="status">
							<progress
								class="h-2 w-full accent-accent-600"
								max={Math.max(total.bytes, 1)}
								value={progress.bytes}
							></progress>
							<span class="text-base-600 dark:text-base-400">
								{progress.files} of {total.files} files
							</span>
						</div>
					{/if}
					{#if problem && !reauth}
						<p role="alert" class="text-sm text-red-700 dark:text-red-400">
							{problem}
							{#if failed && uploaded && !stale}What was uploaded is kept.{/if}
						</p>
					{/if}
					<div class="flex items-center gap-3">
						{#if stale}
							<Button type="button" onclick={() => location.reload()}>Reload</Button>
						{:else if reauth}
							<Button loading={signingIn} onclick={again}>{reauth.message}</Button>
						{:else}
							<Button type="submit" loading={busy} disabled={!ready}>
								{failed ? 'Try again' : existing ? 'Save' : 'Publish'}
							</Button>
						{/if}
						{#if existing}
							<Button variant="ghost" href={tilePath(existing.did, existing.rkey)}>Cancel</Button>
						{/if}
					</div>
				</form>
			{/if}
		</div>

		{#if !reading && !dropProblem && selection && sources && !selection.problems.length}
			<div class="lg:sticky lg:top-6">
				{#key page.data.viewer?.did}
					<Preview
						viewerDid={page.data.viewer?.did}
						{protocols}
						bind:this={preview}
						bind:running={previewRunning}
						name={name || 'Preview'}
						sizing={{
							width: pixels(sizing.width),
							height: pixels(sizing.height),
							minWidth: pixels(sizing.minWidth),
							minHeight: pixels(sizing.minHeight)
						}}
						files={entries.flatMap((entry) =>
							entry.read
								? [{ resource: entry.resource, contentType: entry.contentType, read: entry.read }]
								: []
						)}
					/>
				{/key}
			</div>
		{/if}
	</div>
{/if}
