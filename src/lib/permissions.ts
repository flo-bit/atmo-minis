import type { LoginPermission } from '@atmo-dev/kit';
import LayoutGrid from '@sketchyicons/svelte/icons/layout-grid';
import MessageCircle from '@sketchyicons/svelte/icons/message-circle';
import { BLUESKY_SCOPES, requiredScopes } from './site.js';

/** What the sign-in dialog lists: mini-apps always, posting to Bluesky unless switched off. */
export const loginPermissions: readonly LoginPermission[] = [
	{
		id: 'apps',
		icon: LayoutGrid,
		label: 'Mini-apps',
		description: 'Install mini-apps and publish your own.',
		scopes: requiredScopes.filter((scope) => scope !== 'atproto'),
		required: true
	},
	{
		id: 'bluesky',
		icon: MessageCircle,
		label: 'Post to Bluesky',
		description: 'Share mini-apps from your account.',
		scopes: [...BLUESKY_SCOPES],
		defaultSelected: true
	}
];
