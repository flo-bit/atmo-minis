import { viewer, viewerDid } from '#lib/server/repo.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => ({
	pageTitle: 'New mini-app',
	noindex: true,
	canPublish: viewerDid() ? await viewer().can('publish') : false
});
