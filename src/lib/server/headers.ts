import { LOAD_DOMAIN } from '../site.js';

/**
 * Defence in depth for the pages (nothing user-written is ever HTML here): pictures only from
 * the image CDN and the page itself (and what the publish form makes in the browser), frames
 * only from the dock (the dock sets its own policy for the isolated mini-app frame),
 * no plugins, no other base, framed by nobody. Scripts and connections are left alone: a
 * mini-app's loader fetches its record and files from its author's own server, wherever that is.
 */
export const CONTENT_SECURITY_POLICY = [
	"img-src 'self' https://cdn.bsky.app data: blob:",
	`frame-src https://${LOAD_DOMAIN}`,
	"object-src 'none'",
	"base-uri 'self'",
	"frame-ancestors 'none'"
].join('; ');
