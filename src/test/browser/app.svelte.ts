// What `$app/state` and `$app/navigation` give a component, for browser specs.
export const page = $state({
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole by a spec
	url: new URL('http://127.0.0.1/'),
	data: {} as Record<string, unknown>,
	state: {} as Record<string, unknown>
});
/**
 * What `goto` and `preloadData` do, for a spec to replace with its own (and put back): mocking
 * the module in one spec would give every spec that runs beside it the mock's shape.
 */
export const nav = {
	goto: async (..._: unknown[]): Promise<void> => {},
	preloadData: async (..._: unknown[]): Promise<unknown> => ({ type: 'redirect', location: '/' })
};
export const goto = (...args: unknown[]) => nav.goto(...args);
export const preloadData = (...args: unknown[]) => nav.preloadData(...args);
export const invalidateAll = async () => {};
export const beforeNavigate = () => {};
export const replaceState = () => {};
