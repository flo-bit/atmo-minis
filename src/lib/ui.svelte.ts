import { createTileHost } from '@atmo-dev/kit/tiles';
import { LOAD_DOMAIN } from './site.js';

export const ui = $state({ login: false });

/** One loader for the app, and one mini-app running at a time. */
export const tileHost = createTileHost({ loadDomain: LOAD_DOMAIN, maxRunning: 1 });

export const count = (n: number) =>
	n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
