// What `$app/state` and `$app/navigation` give a component, for browser specs.
export const page = $state({
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole by a spec
	url: new URL('http://127.0.0.1/'),
	data: {} as Record<string, unknown>,
	state: {} as Record<string, unknown>
});
export const goto = async () => {};
export const invalidateAll = async () => {};
export const beforeNavigate = () => {};
export const replaceState = () => {};
export const preloadData = async () => ({ type: 'redirect', location: '/' });
