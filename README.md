# atmo apps

A small store for mini-apps at `apps.atmo.tools`: browse by popularity, play, install, your
library, and publish one by dropping a folder.

A mini-app is a [DASL web tile](https://dasl.ing/tiles.html): an `ing.dasl.masl` record in its
author's account, with every file a blob on the author's server. Installing one writes an
`ing.dasl.install` record in your own account, the same one mu and atmo.social read and write.

## Stack

SvelteKit 3, Svelte 5, TypeScript, Tailwind CSS 4, pnpm, Node 24, Cloudflare Workers.

- `@atmo-dev/kit`: UI, and from `@atmo-dev/kit/tiles` the sandboxed `TilePlayer`.
- `@svelte-atproto/oauth`: server OAuth, sessions in a D1 database of their own.
- `@atmo-dev/contrail`: an embedded index of the two record types in D1. No separate service.
- `@dasl/tile-loader`: the tile runtime's loader, used directly only for the publish preview.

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

**Signing in uses real accounts and writes real records.** To try installing and publishing
without one, set `MOCK_ACCOUNT=1` in `.env`: "Sign in" then signs in a pretend account
(`@you.test`) whose records and files are kept in the dev server's memory and written straight
into the local index. It exists only under `vite dev` (`src/lib/server/mock.ts`); a build has
no such account. A mini-app it publishes cannot be played, since its files are on no server.
Re-run `pnpm backfill` on a fresh database (`rm -rf .wrangler/state/v3/d1`) to clear what it
wrote. Snowglobe (`../../SNOWGLOBE.md`) is the way to test against real account servers; it is
not wired up here.

```sh
pnpm check && pnpm lint && pnpm test && pnpm build
pnpm test:built                               # builds, then runs the built Worker's scheduled()
node scripts/screenshots.mjs <dir>            # every page, phone and desktop, light and dark
node scripts/try-publish.mjs <folder> <dir>   # install, library, publish, edit, delete (MOCK_ACCOUNT=1)
node scripts/try-play.mjs                     # what loads before and after Play
pnpm dlx tsx scripts/d1-cost.ts               # D1 rows read by each page, on a copy of the index
pnpm dlx tsx scripts/d1-cost.ts --inflate 1624  # the same with one account of 1,624 records more
```

## Routes

| Route                                  | Shows                                                  |
| -------------------------------------- | ------------------------------------------------------ |
| `/`                                    | Popular (by installs) and New                          |
| `/app/{did}/{rkey}`                    | A mini-app: play, install, share, report; edit, delete |
| `/app/{did}/{rkey}/edit`               | Changing your own mini-app                             |
| `/profile/{handle or did}`             | An account's mini-apps                                 |
| `/search?q=&category=`                 | Search by name and description, categories as a filter |
| `/library`                             | The mini-apps you installed                            |
| `/new`                                 | Publishing a mini-app                                  |
| `/terms`, `/privacy`, `/imprint`       | Legal pages                                            |
| `/xrpc/tools.atmo.apps.*`              | The public API                                         |
| `/api/upload`, `/api/cron`, `/oauth/*` | Uploading a file, scheduled ingestion, sign-in         |

A mini-app's address names its account by DID (a handle can change hands); a handle in its
place redirects.

## The index

`src/lib/contrail.config.ts`. Two collections:

- `tile` (`ing.dasl.masl`): only records that can run are stored, those with a name and a start
  page (`/` in `resources`). Searchable by name and description.
- `install` (`ing.dasl.install`): only records that point at a mini-app by DID. The install
  count of a mini-app is a relation count with `countDistinct: 'did'`: accounts, not records,
  since an account can have one record a device.

Lists leave out all but the newest of the records one account published for the same mini-app
(same start-page CID and name), newest by record key, as atmo.social's profile grid does. The
older record keeps its page, since installs and links point at it. An index of the app's own
(`idx_tile_dedupe`, made after Contrail's schema in `initIndex`) answers that comparison; without
it, an account with a thousand records costs a list a million rows read.

Profiles are not indexed (`profiles: []`): handles, avatars and labels are read from Bluesky's
API when needed, so the profile traffic of the whole network does not pass through the index.

Ingestion is a minute cron (`contrail append-scheduled` patches the built Worker to call
`/api/cron`) with atmo.blog's budget of 3,000 candidates a cycle. The two collections carry a
few commits an hour.

After the backfill of 3 December 2026: 595 runnable mini-apps by 116 accounts (381 after
collapsing republished ones), 310 installs by 101 accounts, in a 5.6 MB database. Rows read
(`scripts/d1-cost.ts`): Home 84 and 90, the API's lists of 50 about 260, an author 106, one
mini-app 3. The most expensive is a list filtered by the rarest category, which passes over the
whole index: about 3,200 rows (13,000 with one account of 1,624 junk records more; it grows with
the index, by about six rows a record). Search for a two-letter prefix reads about 1,400; words
of one letter are left out of a search.

What keeps that bounded:

- A list takes only a category some listed mini-app has (the 100 most used, kept ten minutes);
  any other word lists nothing, without a query.
- The API, search, author pages and "Show more" are limited to 60 requests a minute for each
  client address (`API_LIMIT`, namespace 1004; pages under keys of their own). Home, search and
  author pages are kept a minute at the edge for signed-out readers.
- When Bluesky's API is down and nobody on a page could be checked, one page is read, not three,
  and the answer is kept ten seconds at the edge (and by no client).

## Moderation

Any mini-app that carries no label may run: there is no allowlist. A mini-app is moderated by
the labels on its author's account and on the record itself (`src/lib/moderation.ts`, one
function every list, page and API method goes by). Labels come from Bluesky's public API
(`app.bsky.actor.getProfiles`, 25 accounts a request, kept five minutes) and from the record's
self-labels. An account the API leaves out (taken down, deactivated, deleted) is gone, not clean;
a failed lookup is never kept, and never treated as "no labels".

Covering follows Bluesky, with Bluesky's defaults for every reader, signed in or not: adult
content off, so what Bluesky counts as adult (graphic media among it) is never shown:

| Label (account or record)                                                                           | Lists, library                       | Its own page           | The public API                     |
| --------------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------------- | ---------------------------------- |
| none                                                                                                | shown                                | shown                  | shown                              |
| `!warn`                                                                                             | covered card, "Show" uncovers it     | covered until "Show"   | a stub in lists, whole in `getApp` |
| `porn`, `sexual`, `nudity`, `graphic-media`, `gore`                                                 | not shown                            | covered, no "Show"     | a stub in lists, whole in `getApp` |
| `spam`, `impersonation`, `scam`, `misleading`, `security`, `unsafe-link`, `inauthentic`             | not shown                            | covered until "Show"   | not there                          |
| `!hide`, `!takedown`, `!suspend`, `dmca-violation`, `doxxing`, the account is gone, taken down here | not shown (library: "Not available") | 404                    | not there                          |
| `!no-unauthenticated` (account or record)                                                           | signed-in readers only               | signed-in readers only | not there                          |
| **the lookup failed**                                                                               | not shown                            | 503: nothing is shown  | 503, or left out of lists          |

A covered card keeps its place with the reason and the author's handle, and nothing of the
mini-app (no name, no picture is sent or requested) until "Show" asks for that one card. A
labelled mini-app has no link preview of its own. Its author always sees their own.

**The reader's own label settings** are in their Bluesky preferences, which the app does not
read: that needs one more permission at sign-in (`rpc:app.bsky.actor.getPreferences?aud=*`),
which hands over the whole preferences blob, birth date and muted words included. The one place
to plug them in is `readerChoices` (`src/lib/server/choices.ts`); `verdict` already goes by
them (adult content on, a label set to hide, warn or show).

Contrail's own moderation applies under all of this: account deactivation seen on the stream,
and the operator's takedowns. The operator's lists in code are `EXCLUDED_DIDS` and
`HIDDEN_TILES` in the Contrail config (a deploy). Reports go by email (`reports@atmo.social`)
from the report link on a mini-app's or an account's page.

### Taking something down

No deploy: a public `tools.atmo.moderation.action` record in a moderator's account. The
moderators are the accounts in `MODERATOR_DIDS` (comma-separated, a variable of the Worker;
empty, nobody can). Set it before the first backfill.

1. In the moderator's account, create a record of the collection
   `tools.atmo.moderation.action` (with pdsls.dev, goat, or `createModerationAction` from
   `@atmo-dev/contrail/moderation`):

   ```json
   {
   	"$type": "tools.atmo.moderation.action",
   	"subject": "at://did:plc:…/ing.dasl.masl/3n…",
   	"action": "!takedown",
   	"createdAt": "2026-12-04T12:00:00.000Z"
   }
   ```

   `subject` is a mini-app's at-URI (that record) or an account's DID (all of its mini-apps and
   its page). Optional: `expiresAt`. No reason or note: the record is public, and extra fields
   are refused.

2. The next minute's cron takes it in (from the stream, and by reading the moderator's records
   every cycle). From then on it is in no list, page, count or API answer. Caches let it linger
   at most: a minute on Home, search and author pages, five minutes in the API's Popular, 30
   seconds in browsers.
3. To undo it, delete the record.

Nothing of a mini-app is fetched before Play except its pictures through Bluesky's image CDN.
It runs in Kit's `TilePlayer` (the loading server's throwaway origin and sandbox), one at a
time, and stops when the app navigates. Names and descriptions are plain text, cut to length;
SVG pictures are never used. Pages send a Content-Security-Policy: pictures only from the page
and the image CDN, frames only from `*.webtil.es`.

## Installing

`src/lib/server/installs.ts`. The record mu writes: `{ $type, subject: { uri, cid }, createdAt }`
with the mini-app's at-URI by DID and its current CID. Asked twice at once it writes once;
uninstalling deletes every record for the mini-app (it reads up to 10,000 install records to
find them). After a write the index is told (`notify`), so the count and the library are right
on the next load. The button changes at once and goes back if the write fails.

An install points at the mini-app's address, not at a version: its `subject.cid` is the
version installed, and goes stale when the author updates the mini-app (the address stays the
same, so the install keeps working). Load an installed mini-app by `subject.uri`. A mini-app
whose record is deleted, taken down or hidden stays in its readers' libraries as "Not
available", with Uninstall; their install records are theirs.

Sign-in asks for `atproto` and `repo:ing.dasl.install?action=create&action=delete`. Publishing
asks for `repo:ing.dasl.masl` and `blob:application/octet-stream` when first used. The reference
account server checks a blob permission against the type an upload declares, not the one it
then detects (`uploadBlob.ts` in `@atproto/pds`: `parseReqEncoding`), so that covers pictures and
fonts sent as `application/octet-stream`. Other server software, and a real sign-in, are
untried (see "Left to do"). The reference server also takes at most 1,000 uploads a day from an
account.

## Publishing

`/new`, `src/lib/publish/`, `src/lib/components/PublishForm.svelte`.

1. **A folder**, dropped, picked, or as a zip, read in the browser. `index.html` has to be at
   its top (one enclosing folder is taken off). The list shows what is taken and what is left
   out: dotfiles, hidden folders, `node_modules`, `.tile` bundles, source maps, and anything
   over the limits. 10 MiB a file, 25 MiB together and 256 files are enforced before anything
   is sent, and again on the server.
2. **A form**, filled in from a `manifest.json` or web app manifest in the folder: name, short
   name, description, category, icon, cover picture, size. Without an icon, one is made from
   the name's first letter. A cover can be a picture among the files, an upload, or taken from
   the running preview.
3. **A preview** that runs the folder in the real runtime: Kit's loading server
   (`load.webtil.es`), its throwaway origin, service worker and content policy, with the files
   handed over from the page's memory (`MemoryTileLoader`) instead of fetched from an account.
   So a mini-app that needs the network fails in the preview as it will once published. What
   differs: files are not checked against a record's CIDs, and nothing is on the author's
   server yet. Kit's focus and scroll guards run on it as on a published one (a folder from
   anywhere is a stranger's code), and it stops in a tab hidden for 30 seconds. Taking the cover from the preview uses the browser's tab capture cropped to the
   preview (Chromium only; the button is not shown elsewhere), because the frame is another
   origin's and cannot be read.
4. **Publish.** Each file is sent to `/api/upload`, which passes it to the author's own server
   as `application/octet-stream` and answers with that server's blob reference; the browser
   checks that the reference names the bytes it sent (same CID and size). Three at a time,
   with progress. A file the account already has in one of its mini-apps is not sent again,
   once its server confirms it has it (`com.atproto.sync.getBlob`: an account moved from
   another server can miss some), and after a failure "Try again" sends only what is missing.
   Then the record is written.

**Uploads go through this app's server**, one file a request: sign-in is server-side, so the
browser holds no token to upload with. A request must say its length and is at most 10 MiB; the
Worker reads it into one buffer of that length, stops at the first byte past it, and passes
the bytes on as they are. 300 files a minute for each account (`UPLOAD_LIMIT`, namespace
1005). Nothing is kept here.

**The record** is the one `@dasl/atile` 3.0.1 writes (`src/lib/publish/record.ts`,
`files.ts`): `{ $type, cid, tile, createdAt }`, `tile` the manifest with each file under
`resources` as `{ src: <the server's blob reference>, "content-type" }`, keys as atile makes
them (`/` for `index.html`, the URL pathname otherwise), content types from the same table
(`mime-detect`), and `cid` the DRISL CID of `tile`. `publish.test.ts` builds the record for
Florian's published "Pencil Marks" from its folder and gets the same record and CID. Where
this app differs from atile: source maps are left out, the size limits are enforced, and the
manifest holds only the lexicon's fields.

Updating keeps the record key and `createdAt`, so installs keep pointing at it. Deleting
removes the record. After publishing, "Post it" opens mu's composer with the link.

## Public API

GET only, any origin, no cookies, at `/xrpc/{method}`. Lexicons in `lexicons/tools/atmo/apps/`.

| Method                         | Parameters                         | Edge cache |
| ------------------------------ | ---------------------------------- | ---------- |
| `tools.atmo.apps.listPopular`  | `limit`, `cursor`, `category`      | 5 min      |
| `tools.atmo.apps.listNew`      | `limit`, `cursor`, `category`      | 1 min      |
| `tools.atmo.apps.listByAuthor` | `actor` (a DID), `limit`, `cursor` | 1 min      |
| `tools.atmo.apps.getApp`       | `uri`                              | 1 min      |
| `tools.atmo.apps.search`       | `q`, `limit`, `cursor`, `category` | 2 min      |

`limit` is 1 to 50 (25). Unknown or repeated parameters are refused. A `category` no listed
mini-app has lists nothing. Lists answer `{ apps, cursor? }`, `getApp` answers `{ app }`:

```json
{
	"uri": "at://did:plc:257wekqxg4hyapkq6k47igmp/ing.dasl.masl/3n3nbvmmxj22k",
	"cid": "bafyrei…",
	"name": "Paper Aces",
	"description": "Drag to fly a paper plane through waves of doodled enemies while it shoots by itself.",
	"categories": ["games"],
	"icon": "https://cdn.bsky.app/img/avatar_thumbnail/plain/did:plc:…/bafkrei…@webp",
	"screenshot": "https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:…/bafkrei…@webp",
	"author": {
		"did": "did:plc:…",
		"handle": "flo-bit.dev",
		"displayName": "flo-bit",
		"avatar": "https://cdn.bsky.app/…"
	},
	"installs": 16,
	"createdAt": "2026-12-01T23:21:01.640Z",
	"url": "https://apps.atmo.tools/app/did:plc:257wekqxg4hyapkq6k47igmp/3n3nbvmmxj22k"
}
```

`uri` and `cid` are what an install record's `subject` takes, and what `TilePlayer` runs. The
files are not listed.

**Labels.** A mini-app that a label covers (`porn`, `sexual`, `nudity`, `graphic-media`, `gore`,
`!warn`) comes with `labels`. In a list it is a stub with `covered: true` and nothing of its own:
`uri`, `cid`, `author`, `installs`, `createdAt`, `url`, `labels`. `getApp` gives all of it, with
`labels`. The rule for apps that use the API: **cover such a mini-app or leave it out by your
reader's own label settings, and never show its name, description or pictures before the reader
chose to see it.** Hidden and taken-down mini-apps, accounts that ask for signed-in readers only,
and anything labelled spam, a scam and the like are not in the API at all.

An answer that is missing something because an author could not be checked is sent with
`no-store`, and kept ten seconds at the edge only. Browsers keep an answer 30 seconds. 60
requests a minute for each client address (an IPv6 /64 counts as one), rate-limit namespace
`1004`; Contrail's own generated methods are not exposed.

## Deploying

Nothing exists on Cloudflare yet; the ids in `wrangler.jsonc` are placeholders.

```sh
pnpm exec wrangler d1 create atmo-apps-index          # → d1_databases[DB].database_id
pnpm exec wrangler d1 create atmo-apps-oauth          # → d1_databases[OAUTH_DB].database_id
pnpm exec wrangler kv namespace create atmo-apps-oauth-states   # → kv_namespaces[OAUTH_STATES].id
pnpm exec wrangler d1 migrations apply atmo-apps-oauth --remote

pnpm atproto-oauth secret | pnpm exec wrangler secret put COOKIE_SECRET
pnpm atproto-oauth keygen | pnpm exec wrangler secret put CLIENT_ASSERTION_KEY
openssl rand -hex 32 | pnpm exec wrangler secret put CRON_SECRET

pnpm exec contrail backfill --config src/lib/contrail.config.ts --alluvium --remote   # before the first deploy
pnpm build && pnpm exec wrangler deploy
```

- Backfill the remote index before the Worker and its cron first run: the cron refuses to
  start on an empty database, and a live writer must not run during the bootstrap.
- `apps.atmo.tools` is a custom domain on the `atmo.tools` zone (`routes` in `wrangler.jsonc`).
- `ORIGIN` is a plain variable (`https://apps.atmo.tools`); the OAuth client id follows from it.
- The rate limits (`API_LIMIT`, namespace `1004`; `UPLOAD_LIMIT`, namespace `1005`) need no
  resource of their own. Check that 1005 is free on the account first.
- `MODERATOR_DIDS` (a variable in `wrangler.jsonc`, empty now): the account(s) whose
  `tools.atmo.moderation.action` records take things down ("Taking something down"). Set it
  before the backfill.
- Sessions are in `atmo-apps-oauth`, which holds nothing else. The cron prunes sessions unused
  for 400 days once a day, at 03:00 UTC.
- The scheduled run needs only `CRON_SECRET` and the index: it does not go through sign-in.
- Lexicons: the API's are in `lexicons/tools/atmo/apps/` and are not published; publish them
  under `tools.atmo.apps.*` if other apps should resolve them. `ing.dasl.masl` and
  `ing.dasl.install` are DASL's and mu's, not this app's.

## Left to do

- Sign-in against a real account server has not been exercised: locally only the pretend
  account and the start of the real flow (the pushed authorization request) were run. Test
  install, uninstall, publish (with pictures and fonts among the files), edit, delete and
  playing the published mini-app with a test account, or Snowglobe, before launch. In
  particular: whether `blob:application/octet-stream` covers uploads the server detects as
  images or fonts, on bsky.social and on one other server software. If one refuses, ask for
  `blob:*/*` (or the types `mime-detect` can give).
- The legal texts are drafts (`legalReviewNeeded` in `src/lib/legal.ts`).
- No `og.png` for pages without a picture of their own, and no sitemap.
- The reader's own label settings are not read (see "Moderation").
- Labels are Bluesky's moderation service's and the records' own. Contrail can subscribe to
  labelers (`labels.sources`) if other labelers are wanted.
- No in-app moderator queue: reports are email.
