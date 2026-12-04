import type { OAuthSession, Client, Did } from '@svelte-atproto/oauth/server';

declare global {
	namespace App {
		interface Locals {
			session: OAuthSession | null;
			client: Client | null;
			did: Did | null;
		}
		interface Error {
			message: string;
			/** A write was refused for want of a permission: signing in again asks for it. */
			reauth?: 'publish' | 'post';
			/** With `reauth`: whether the session can post to Bluesky now. */
			posting?: boolean;
		}
		interface PageData {
			pageTitle?: string;
			pageDescription?: string;
			/** The image of the page's link preview; the site's own without it. */
			ogImage?: string;
			ogImageAlt?: string;
			/** Keeps the page out of search engines. */
			noindex?: boolean;
		}
		interface PageState {
			/** A mini-app's sheet over a list: what its page loads (`openPreview`). */
			preview?: import('./routes/app/[did]/[rkey]/$types').PageData;
		}
		interface Platform {
			env: Env;
			ctx: ExecutionContext;
		}
	}
}

export {};
