import { legalDocuments } from '#lib/legal.js';
import { SITE_NAME } from '#lib/site.js';
import type { PageLoad } from './$types';

export const load: PageLoad = () => ({
	pageTitle: legalDocuments.imprint.title,
	pageDescription: `${legalDocuments.imprint.title} for ${SITE_NAME}.`,
	document: legalDocuments.imprint
});
