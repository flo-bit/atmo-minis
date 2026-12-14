# atmo minis

A small store for mini-apps ([DASL web tiles](https://dasl.ing/tiles.html)) on the Atmosphere, live at [apps.atmo.tools](https://apps.atmo.tools): browse, play, install, and publish one by dropping a folder. Installs are the same `ing.dasl.install` records mu and atmo.social use.

SvelteKit on Cloudflare Workers, with [`@atmo-dev/kit`](https://github.com/flo-bit/atmo-kit), `@svelte-atproto/oauth` and an embedded `@atmo-dev/contrail` index in D1.

```sh
pnpm install && cp .env.example .env && pnpm atproto:setup && pnpm backfill && pnpm dev
```

Then open http://127.0.0.1:5610. More in [`docs/`](docs): [development](docs/development.md), [browsing](docs/browsing.md), [the index](docs/index.md), [moderation](docs/moderation.md), [publishing](docs/publishing.md), [API](docs/api.md), [deploying](docs/deploying.md).

[Build a connected mini](docs/connected-minis.md) or [preview Lately](docs/field-preview.md), a personal dashboard for Bluesky, Grain and Standard.site. Public reads are experimental and opt-in (`VITE_PUBLIC_MINI_READS=1`); folder preview needs no sign-in or publishing.

[MIT](LICENSE)
