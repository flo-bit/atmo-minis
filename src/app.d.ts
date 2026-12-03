import type { OAuthSession, Client, Did } from '@svelte-atproto/oauth/server';

declare global {
	namespace App {
		interface Locals {
			session: OAuthSession | null;
			client: Client | null;
			did: Did | null;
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
		interface Platform {
			env: Env;
			ctx: ExecutionContext;
		}
	}
}

export {};
