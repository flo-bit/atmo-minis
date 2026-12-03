<script lang="ts">
	import { page } from '$app/state';
</script>

<div class="m-auto px-6 py-24 text-center">
	<h1 class="text-2xl font-semibold">{page.status}</h1>
	<p class="mt-2 text-base-600 dark:text-base-400">{page.error?.message}</p>
</div>
