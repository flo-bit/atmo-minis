import type { LegalDocumentData, LegalFooterLinks } from '@atmo-dev/kit/legal';
import { SITE_NAME } from './site.js';

export const REPORT_EMAIL = 'reports@atmo.social';

const contact = [{ label: REPORT_EMAIL, href: `mailto:${REPORT_EMAIL}` }];

/** A mailto link with the reported page and the reason in it. */
export function reportEmailHref(
	subjectUrl: string,
	reason?: string,
	kind: 'mini-app' | 'account' = 'mini-app'
): string {
	const subject = `Report ${kind} on ${SITE_NAME}`;
	const lines = [`Link: ${subjectUrl}`];
	if (reason?.trim()) lines.push('', 'Reason:', reason.trim());
	const query = new URLSearchParams({ subject, body: lines.join('\n') });
	return `mailto:${REPORT_EMAIL}?${query.toString().replace(/\+/g, '%20')}`;
}

// App-owned policy text. Drafts until the operator has read them: see `legalReviewNeeded`.
export const legalDocuments: Record<'terms' | 'privacy' | 'imprint', LegalDocumentData> = {
	terms: {
		title: 'Terms of service',
		status: 'published',
		updated: '2026-12-03',
		sections: [
			{
				id: 'service',
				title: `Using ${SITE_NAME}`,
				paragraphs: [
					`${SITE_NAME} lists mini-apps that people published with their Atmosphere accounts. You can browse and play without an account. Installing a mini-app or publishing one requires signing in with an Atmosphere account.`
				]
			},
			{
				id: 'mini-apps',
				title: 'Mini-apps are other people’s software',
				paragraphs: [
					'A mini-app is code written by its author, not by us. We do not review mini-apps before they are listed. A mini-app runs only after you press Play, in an isolated frame that cannot read this site, your account or your session.',
					'Do not type passwords or other secrets into a mini-app. In Firefox and Safari a mini-app can still contact servers its author chose, for example over WebRTC.'
				]
			},
			{
				id: 'your-content',
				title: 'What you publish',
				paragraphs: [
					'You keep your rights to what you publish. Only publish code, text and pictures you have the right to share. A published mini-app, every file in it, and every install are public records stored with your account provider. Other Atmosphere services may list, run or keep them.',
					'Deleting a mini-app removes its record from your account. We cannot remove copies held by independent services. Changes may take a moment to show here.'
				]
			},
			{
				id: 'conduct',
				title: 'Rules',
				items: [
					'Do not publish illegal content, or anything that violates copyright, privacy or other rights.',
					'Do not publish mini-apps that deceive people, collect what they type under false pretences, or pretend to be another app or service.',
					'Do not publish malware, or use mini-apps or this site to attack people or services.',
					'Do not use the service for spam.'
				]
			},
			{
				id: 'reporting',
				title: 'Reports and restrictions',
				paragraphs: [
					'To report a mini-app or an account, use the report link on its page or email us with the link and your reason. You do not need an account. Do not attach illegal imagery.',
					'We may hide a mini-app or an account from this site to address abuse or legal obligations. Labels from Bluesky’s moderation service on an account hide or cover its mini-apps here too. Hiding does not delete records from an account provider or other apps. Email us if you believe a restriction is mistaken.'
				],
				links: contact
			},
			{
				id: 'availability',
				title: 'Availability and changes',
				paragraphs: [
					'The service may change or be interrupted, and a mini-app may stop working at any time. Nothing in these terms limits rights or liability that cannot lawfully be limited. Changes to these terms will be reflected on this page.'
				]
			}
		]
	},
	privacy: {
		title: 'Privacy policy',
		status: 'published',
		updated: '2026-12-14',
		sections: [
			{
				id: 'contact',
				title: 'Who operates this app',
				paragraphs: [
					`${SITE_NAME} is operated by Florian Killius. Contact us about privacy, access, correction or deletion requests using the email below.`
				],
				links: contact
			},
			{
				id: 'authentication',
				title: 'Signing in',
				paragraphs: [
					'Your account provider handles sign-in directly; we never receive your password. We store your account identifier and session tokens in a Cloudflare D1 database to keep you signed in and to do what you ask for. Temporary sign-in state is kept in Cloudflare KV for ten minutes. Signing out deletes your session, and a session not used for 400 days is deleted.',
					'Sign-in asks for permission to create and delete install records, to publish mini-app records and upload their files, and, unless you switch it off, to post to Bluesky and upload a post’s link picture. We post only when you press Post.'
				]
			},
			{
				id: 'public-records',
				title: 'The index of public records',
				paragraphs: [
					'We keep a copy of two kinds of public records from all Atmosphere accounts in a Cloudflare D1 database: published mini-apps (their names, descriptions, categories and file lists, not the files) and installs (which account installed which mini-app, and when). Install counts and your library are read from it.',
					'An install is a public record in your account: anyone can see which mini-apps an account installed. To remove one, uninstall the mini-app here or delete the record with your account provider. To remove a mini-app you published, delete it on its page. The index follows within about a minute; other Atmosphere services may keep their own copies.'
				]
			},
			{
				id: 'publishing',
				title: 'Publishing',
				paragraphs: [
					'A folder you choose stays in your browser until you press Publish. Its preview runs from your browser’s memory. On Publish, each file passes through our server to your account provider, where it is stored as a public file; we keep no copy.',
					'A Bluesky post you write here passes through our server to your account provider with the mini-app’s link card, whose picture our server takes from cdn.bsky.app; we keep no copy.'
				]
			},
			{
				id: 'device-storage',
				title: 'Cookies and browser storage',
				paragraphs: [
					'We use strictly necessary cookies to keep you signed in. The sign-in dialog stores recent handles in your browser so you can sign back in quickly. There are no analytics or advertising cookies.'
				]
			},
			{
				id: 'external-services',
				title: 'Hosting and external services',
				paragraphs: [
					'Cloudflare hosts the app, the index, session storage and short-lived caches. Delivering and securing the service can involve processing request metadata such as IP addresses.',
					'Icons, screenshots and avatars load from Bluesky’s public image CDN (cdn.bsky.app), which receives your IP address. Our server reads authors’ names, handles and moderation labels from Bluesky’s public API. Account suggestions as you type a handle come from Bluesky’s public API (public.api.bsky.app): your browser sends it what you typed, and its answers’ avatars load from cdn.bsky.app.',
					'When you press Play, your browser connects to our loading service on load.atmotiles.party and a temporary subdomain of atmotiles.party. It finds the author’s account provider through plc.directory or the author’s own domain and downloads the mini-app’s files directly from that provider. These services receive your IP address. The mini-app runs in an isolated frame. When you stop it or leave the page, we ask your browser to clear its temporary storage. In Firefox and Safari a mini-app can also contact servers its author chose.',
					'When a mini-app says it can load public data, pressing Run or Play lets this site fetch public records and files for it. Your browser looks up the requested accounts through plc.directory or their own domains and contacts their account providers directly. They receive your IP address and the requested lookup. These requests never include your sign-in credentials. When you run a connected folder preview while signed in, the preview receives your public account identifier as both publisher and viewer. Published mini-apps do not receive your viewer identity.',
					'The public API of this site (under /xrpc) answers anyone with the same public data and sets no cookies. To limit abuse, requests to it, searches and some pages are counted per IP address, and uploads per account, for a minute.'
				]
			},
			{
				id: 'reports',
				title: 'Email reports',
				paragraphs: [
					'If you email us a report, your email address, message and any links you include are used to handle the request. Contact us at the same address about handling or deleting correspondence.'
				],
				links: contact
			}
		]
	},
	imprint: {
		title: 'Imprint',
		status: 'published',
		updated: '2026-12-03',
		sections: [
			{ id: 'operator', title: 'Operator', address: ['Florian Killius'], links: contact },
			{
				id: 'contact',
				title: 'Contact and reports',
				paragraphs: [
					`For questions about ${SITE_NAME}, privacy requests or content reports, email us with the relevant link.`
				],
				links: contact
			}
		]
	}
};

export const legalFooterLinks: LegalFooterLinks = {
	terms: '/terms',
	privacy: '/privacy',
	imprint: '/imprint',
	report: { label: REPORT_EMAIL, href: `mailto:${REPORT_EMAIL}` }
};

// These are drafts, not a determination of legal compliance or legal advice.
export const legalReviewNeeded = [
	'Confirm operator details; the imprint has no postal address.',
	'Review legal bases, processors, international transfers and retention periods.',
	'Confirm the reporting and appeal procedure before launch.'
] as const;
