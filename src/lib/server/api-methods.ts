/** The public read API's methods, served at `/xrpc/{method}`. */
export const API_METHODS = [
	'tools.atmo.apps.listTrending',
	'tools.atmo.apps.listPopular',
	'tools.atmo.apps.listNew',
	'tools.atmo.apps.listByAuthor',
	'tools.atmo.apps.getApp',
	'tools.atmo.apps.search'
] as const;
export type ApiMethod = (typeof API_METHODS)[number];
