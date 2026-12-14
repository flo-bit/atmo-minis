# Development

## Stack

SvelteKit 3, Svelte 5, TypeScript, Tailwind CSS 4, pnpm, Node 24, Cloudflare Workers.

- `@atmo-dev/kit`: UI, and from `@atmo-dev/kit/tiles` the sandboxed `TilePlayer`.
- `@svelte-atproto/oauth`: server OAuth, sessions in a D1 database of their own.
- `@atmo-dev/contrail`: an embedded index of the two record types in D1. No separate service.
- `@dasl/tile-loader`: the publish preview uses it directly. The mini-app page warms the same
  first-party modules as Kit's `TilePlayer` on pointer entry or focus. Keep the imports in sync
  with Kit's `createTileHost` and check for import side effects when upgrading. Only Play starts
  the loader.

## Local development

```sh
corepack pnpm install --frozen-lockfile
cp .env.example .env
pnpm atproto:setup        # writes COOKIE_SECRET and CLIENT_ASSERTION_KEY into .env
pnpm backfill             # backfill.atmo.tools → local D1; a few seconds, about 600 records
pnpm dev
```

Open **http://127.0.0.1:5610**, not `localhost`: loopback sign-in needs the literal IPv4 host.
Leave `ORIGIN` empty locally. D1 and KV live in `.wrangler/state/`.

Vite dev runs no cron. To catch up with the network, set `CRON_SECRET` in `.env` and send
`POST /api/cron` with it in `X-Cron-Secret`. The first run after a backfill reads through the
stream since the export and can take the full 20 seconds; repeat until one returns at once.

**Signing in uses real accounts and writes real records.** To try installing, publishing and
posting without one, set `MOCK_ACCOUNT=1` in `.env`: "Sign in" then signs in a pretend account
(`@you.test`) whose records and files are kept in the dev server's memory and written straight
into the local index. It is granted what the sign-in asked for (posting only with its switch
on), so both paths can be tried; a post it writes goes nowhere. It exists only under `vite dev` (`src/lib/server/mock.ts`); a build has
no such account. A mini-app it publishes cannot be played, since its files are on no server.
Re-run `pnpm backfill` on a fresh database (`rm -rf .wrangler/state/v3/d1`) to clear what it
wrote. Snowglobe (`11-atproto/SNOWGLOBE.md`, outside this repo) is the way to test against real account servers; it is
not wired up here.

```sh
pnpm check && pnpm lint && pnpm test && pnpm build   # pnpm test runs pnpm test:browser too
pnpm test:built                               # builds, then runs the built Worker's scheduled()
node scripts/screenshots.mjs <dir>            # every page, phone and desktop, light and dark (SIGNED_IN=1: the pretend account's)
node scripts/try-publish.mjs <folder> <dir>   # install, library, publish, edit, delete (MOCK_ACCOUNT=1)
node scripts/try-play.mjs                     # what loads before and after Play
node scripts/try-post.mjs <dir>               # sign-in's permissions, posting, signing in again (MOCK_ACCOUNT=1)
pnpm og:generate                              # static/og.png, the preview of pages without a picture
pnpm dlx tsx scripts/d1-cost.ts               # D1 rows read by each page, on a copy of the index
pnpm dlx tsx scripts/d1-cost.ts --inflate 1624 [--distinct] [--label spam] [--cap] [--installs 2000]
                                              # one account floods the index first (see the script)
pnpm dlx tsx scripts/trending-preview.ts      # Trending as the cron would rank it now (reads Bluesky's API)
```

## Routes

| Route                                  | Shows                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------ |
| `/`, `/?category=`                     | Trending, Top (by installs) and New; a category picked by hand                 |
| `/app/{did}/{rkey}`                    | A mini-app: play, install, post, copy its link or at-URI, report; edit, delete |
| `/app/{did}/{rkey}/edit`               | Changing your own mini-app                                                     |
| `/profile/{handle or did}`             | An account's mini-apps                                                         |
| `/search?q=&category=`                 | Search by name and description, categories as a filter                         |
| `/library`                             | The mini-apps you installed                                                    |
| `/new`                                 | Publishing a mini-app                                                          |
| `/terms`, `/privacy`, `/imprint`       | Legal pages                                                                    |
| `/xrpc/tools.atmo.apps.*`              | The public API                                                                 |
| `/api/upload`, `/api/cron`, `/oauth/*` | Uploading a file, scheduled ingestion, sign-in                                 |

A mini-app's address names its account by DID (a handle can change hands); a handle in its
place redirects.
