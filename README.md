# atmo apps

A small store for mini-apps at `apps.atmo.tools`: browse what is trending, the top and the new
ones, play, install, your library, and publish one by dropping a folder.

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

**Signing in uses real accounts and writes real records.** To try installing, publishing and
posting without one, set `MOCK_ACCOUNT=1` in `.env`: "Sign in" then signs in a pretend account
(`@you.test`) whose records and files are kept in the dev server's memory and written straight
into the local index. It is granted what the sign-in asked for (posting only with its switch
on), so both paths can be tried; a post it writes goes nowhere. It exists only under `vite dev` (`src/lib/server/mock.ts`); a build has
no such account. A mini-app it publishes cannot be played, since its files are on no server.
Re-run `pnpm backfill` on a fresh database (`rm -rf .wrangler/state/v3/d1`) to clear what it
wrote. Snowglobe (`../../SNOWGLOBE.md`) is the way to test against real account servers; it is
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

## Browsing

The cards, the sheet and the categories follow mu's Minis tab (which was modelled on this app).

- **A card** (`TileCard.svelte`): the screenshot, or the icon on the mini-app's own colour
  (`theme_color`, else `background_color`, only a plain hex one), then name, author, two lines of
  its description, and Install or an "Installed" mark. Uninstalling is on the sheet and the
  page, not on a card. Lists are kept for every reader alike, so which of them a reader
  installed is asked for beside them (`installedUris`, once a visit; `installs.svelte.ts`).
- **A press on a card opens the mini-app's sheet** (`TileSheet.svelte`) over the list, at the
  mini-app's own address (shallow routing: Back closes it, a reload or a new tab is the page).
  It is made of what the page loads, shows the whole description, the download size and the
  author, and has Open (the page, in the sheet's place in the history), Install or Uninstall,
  Post and Copy link. A covered mini-app, or one that cannot be loaded, goes straight to its
  page. An installed one in the library opens its page at once.
- **Home's categories** are lists picked by hand in `src/lib/picks.json` (Games, Entertainment,
  Music and art, Tools, Learn; started from mu's own lists), shown in the order picked, under
  `/?category={id}`. To change one, edit the file (an entry is the mini-app's at-URI by DID; its
  `note` is for whoever keeps the list) and deploy. A pick that is gone, hidden, labelled out of
  lists or without an icon is left out. They are not the categories a manifest names, which the
  search page filters by.
- **Home's lists leave out mini-apps with no icon of their own** (Trending, Top, New and their
  "Show more"): a first experiment does not sit beside the ones worth keeping. Search, a
  category filter, an author's page and the public API list them all the same.

## The index

`src/lib/contrail.config.ts`. Two collections:

- `tile` (`ing.dasl.masl`): only records that can run are stored, those with a name and a start
  page (`/` in `resources`). Searchable by name and description.
- `install` (`ing.dasl.install`): only records that point at a mini-app by DID. The install
  count of a mini-app is a relation count with `countDistinct: 'did'`: accounts, not records,
  since an account can have one record a device.

Lists leave out all but the newest of the records one account published for the same mini-app
(same start-page CID and name), newest by record key, as atmo.social's profile grid does. Older
copies keep their page while the cap below leaves them in the index: the newest 3, and any that
another account installed. An index of the app's own
(`idx_tile_dedupe`, made after Contrail's schema in `initIndex`) answers that comparison; without
it, an account with a thousand records costs a list a million rows read.

**What one account can add** (`src/lib/server/contrail/cap.ts`). Lists still pass over the
records they leave out, so every ten minutes the cron removes from the index all but the newest
3 copies of one mini-app by one account, and all but the newest 200 records of an account,
keeping any record another account installed (an author's installs of its own copies keep none
of them). Its count of an account's records leaves out the copies it removes, so a flood of
copies pushes out no other mini-app. It logs a warning (`[index] did:… is over the cap`) for
each account it trims. The records stay in their authors' accounts; the pages of the copies it
removes answer 404. On the index of 3 December the first run removes 182 records, all older
copies of a mini-app whose newest copies stay (no mini-app loses its last copy): 173 from one
account that has 202 records for 22 mini-apps, and 9 from three others. A run with nothing to
remove reads about eight rows for each mini-app (3,464 today), 144 times a day. The same run
removes whatever `EXCLUDED_DIDS` and `HIDDEN_TILES` name (their install records too).

## Trending

`src/lib/server/contrail/trending.ts`. Contrail's install counts are all-time (Top). Trending is
what accounts installed lately, so a new mini-app people are installing now rises above old
totals. Every ten minutes, after the cap, the cron ranks it into a small table of the app's own
(`app_trending`: rank, mini-app, accounts; at most 200 rows, made with the app's indexes and
`app_state`, which says when it was ranked; no migration), and Home and `listTrending` read that
table, never the install records.

- **Window:** installs of the last 7 days, each weighing half as much a day older (a one-day
  half-life). With only the window, Trending today would be Top: every install in the index is
  from the last four days. The half-life is what lifts a mini-app ten accounts installed today
  (Proud Run, third) above those installed by more accounts three days ago.
- **Who counts:** each account once for a mini-app, by its first install record (another
  device's record of an earlier install is not a new install). Not the author's own installs.
  Not an account the index hides (a moderator's takedown; `EXCLUDED_DIDS` lose their install
  records to the cap), labelled spam or the like, or hidden. Installing accounts are looked up on
  Bluesky's API as authors are: up to 1,000 a run (40 requests of 25, six at a time, out of the
  10,000 subrequests a paid Worker may make), kept five minutes in the isolate and not through
  the Cache API (1,000 calls a request), those who installed what ranks highest first. One made
  less than a week before
  it installed weighs a quarter, as does one the API does not show (not on Bluesky, or taken
  down there) or one that could not be looked up. An account that installed more than ten
  mini-apps in the window has its weight spread over all of them.
- **Thin data:** a mini-app needs two accounts in the window. With none, Home leaves Trending out
  rather than show an empty list, and `listTrending` answers `[]`; it does not fill in with New
  (Top and New are right under it). Ties go to more accounts, then the latest install.
- **An install's time** is its record's `time_us`: Contrail takes `createdAt`, but never later
  than when it saw the record (stream, backfill or notify), so a backdated install only counts
  less, and a future date counts as now. For backfilled records that is their own `createdAt`,
  so a fresh backfill ranks the same as the live index.
- **Only what the index shows is ranked,** each mini-app under its newest copy: installs of a
  republished mini-app's older records count for the copy lists show (Top still counts each
  record's own), and an install of an address nobody published, or of a deleted or taken-down
  mini-app, takes no place in the table.
- **Moderation** of the mini-apps is otherwise the lists' own, as for Top: what `listed()` leaves
  out (the operator's lists) is left out by the query that reads the table, labels by `verdict`,
  and the cap removes what it removes. The table may hold what a list then leaves out; that costs
  a few rows read.
- **What is left:** a ring of a few hundred older, unlabelled accounts that all install one
  mini-app can still put it on top for a week; that is a takedown (of the mini-app or the
  accounts). Accounts that are not on Bluesky (most mu users' are) cannot be told apart from
  fresh ones, so they weigh a quarter. More than 1,000 installing accounts in a week all count,
  but those beyond the first 1,000 a run are not looked up and weigh a quarter. When Bluesky's
  API is down every installer weighs a quarter, so the order holds. Uninstalling and installing
  again makes an account's install new again (once, at most a full weight). Ranked every ten
  minutes (the edge keeps answers five more), so a new trend shows within fifteen; a cursor kept
  across a new ranking can skip or repeat a mini-app (Show more drops repeats).

Profiles are not indexed (`profiles: []`): handles, avatars and labels are read from Bluesky's
API when needed, so the profile traffic of the whole network does not pass through the index.

Ingestion is a minute cron (`contrail append-scheduled` patches the built Worker to call
`/api/cron`) with atmo.blog's budget of 3,000 candidates a cycle. The two collections carry a
few commits an hour.

After the backfill of 3 December 2026: 595 runnable mini-apps by 116 accounts (381 after
collapsing republished ones), 310 installs by 101 accounts, in a 5.6 MB database. Rows read
(`scripts/d1-cost.ts`, one query each unless said), today and with one account flooding the
index through the stream with 1,624 records, before the cap runs and after:

| Request                      | Today | Today, capped | 1,624 copies of one mini-app | capped | 1,624 different ones, account labelled spam | capped |
| ---------------------------- | ----: | ------------: | ---------------------------: | -----: | ------------------------------------------: | -----: |
| Home Trending (12)           |    80 |            80 |                           80 |     80 |                             220 (3 queries) |    220 |
| API `listTrending` (50)      |   220 |           220 |                          225 |    225 |                             750 (3 queries) |    750 |
| Home New (12)                |    90 |            90 |                        9,828 |    102 |                             254 (3 queries) |    254 |
| API `listNew` (50)           |   260 |           260 |                        9,998 |    272 |                             764 (3 queries) |    764 |
| The rarest category (50)     | 3,180 |         2,084 |                       12,922 |  2,100 |                                       9,676 |  2,884 |
| Search "an" (50)             | 1,413 |         1,413 |                        1,413 |  1,413 |                                       1,413 |  1,413 |
| That account's own list (24) |     – |             – |                        9,744 |     18 |                          24,027 (3 queries) |  2,667 |

Home Top 84, an author 106, one mini-app 3, a library about 200. A flood costs its full
price for at most ten minutes, until the next capping run. Trending's flood columns add 2,000
fresh accounts installing the flood's mini-apps (`--installs 2000`): its lists do not grow with
installs or records. Home's lists pass over
mini-apps with no icon in the database, at about the same cost (82, 85 and 85 rows for
Trending, Top and New on a local copy of 5 December), and a picked category reads about five
rows a pick (125 for the 25 games), by key.

Ranking Trending (each ten minutes, and on any minute when it has not run for ten, as right
after the deploy that makes its table) reads about three rows for each install record of the
last week (Contrail's time index, and `idx_install_did_subject` for an account's earlier
install of the same mini-app: one row, however many older installs the mini-app has), and a few
for each mini-app installed that week (about seven, by key): about 1,500 today (live on 4
December: 1,032 for the installs and 427 for 61 mini-apps), 3,000 after 5,000 accounts installed
one mini-app weeks ago and 500 of them again this week (`--old-installs 5000`; 2.56 million
without that index), 7,550 with 2,000 more installs in the week (`--installs 2000`). It writes
when it ran (one row), and the table (one row a ranked mini-app, 44 today) only when the order
or a count changed. On other minutes the cron reads one row to see whether it is due. The list filtered by the rarest
category passes over the whole index, so its cost grows with the index, by about four rows a
record.

What keeps that bounded:

- A list takes only a category some listed mini-app has (the 100 most used, kept ten minutes);
  any other word lists nothing, without a query. Words of one letter are left out of a search,
  and a search reads one page of matches.
- The API, search, author pages, "Show more" and "Show" are limited to 60 requests a minute for
  each client address (`API_LIMIT`, namespace 1004; pages under keys of their own); signed-in
  Home and the library to 60 a minute for each account.
- Home is kept a minute at the edge, for signed-out readers under one key and for signed-in
  readers under one key for each set of label settings (one, while everyone has Bluesky's
  defaults). Search and author pages are kept a minute for signed-out readers.
- When Bluesky's API is down and nobody on a page could be checked, one page is read, not three,
  and the answer is kept ten seconds at the edge (and by no client).
- The cap above.

## Moderation

Any mini-app that carries no label may run: there is no allowlist. A mini-app is moderated by
the labels on its author's account and on the record itself (`src/lib/moderation.ts`, one
function every list, page and API method goes by). Labels come from Bluesky's public API
(`app.bsky.actor.getProfiles`, 25 accounts a request, kept five minutes) and from the record's
self-labels. An account the API leaves out (taken down, deactivated, deleted) is gone, not clean;
a failed lookup is never kept, and never treated as "no labels".

Covering follows Bluesky, with Bluesky's defaults for every reader, signed in or not: adult
content off, so what Bluesky counts as adult (graphic media among it) is never shown:

| Label (account or record)                                                                                       | Lists, library                       | Its own page                   | The public API                     |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------ | ---------------------------------- |
| none                                                                                                            | shown                                | shown                          | shown                              |
| `!warn`, `intolerant`, `misinformation`, `rumor`                                                                | covered card, "Show" uncovers it     | covered until "Show"           | a stub in lists, whole in `getApp` |
| `porn`, `sexual`, `nudity`, `graphic-media`, `gore`, `self-harm`, `sensitive`, `sexual-figurative` (adult only) | not shown                            | covered, no "Show"             | a stub in lists, whole in `getApp` |
| `rude`, `engagement-farming`                                                                                    | not shown                            | covered until "Show"           | a stub in lists, whole in `getApp` |
| `spam`, `impersonation`, `misleading`, `inauthentic`                                                            | not shown                            | covered until "Show"           | not there                          |
| `scam`, `security`, `unsafe-link`, `illicit`, `threat`, `extremist`                                             | not shown                            | covered, no "Show", no Install | not there                          |
| `!hide`, `!takedown`, `!suspend`, `dmca-violation`, `doxxing`, the account is gone, taken down here             | not shown (library: "Not available") | 404                            | not there                          |
| `!no-unauthenticated` (account or record)                                                                       | signed-in readers only               | signed-in readers only         | not there                          |
| **the lookup failed**                                                                                           | not shown                            | 503: nothing is shown          | 503, or left out of lists          |

These are Bluesky's own defaults for its moderation service's labels (a test checks the table
against that service's record, `src/lib/fixtures/bluesky-moderation-labeler.json`), stricter in
two places: `nudity` is adult only here (Bluesky shows it), and `spam`, `impersonation`,
`misleading`, `inauthentic`, `scam`, `security`, `unsafe-link`, `illicit`, `threat` and
`extremist` keep a mini-app off every list and out of the API whatever a reader chose, since a
mini-app is code that runs.

A covered card keeps its place with the reason and the author's handle, and nothing of the
mini-app (no name, no picture is sent or requested) until "Show" asks for that one card. A
covered mini-app's author is named by DID and handle only, in pages and in the API: no avatar,
no display name. A labelled mini-app has no link preview of its own. Its author always sees
their own.

A label on an account's profile record (its avatar, banner and name) is about those, as in
Bluesky: it hides the avatar everywhere here, and leaves the account's mini-apps alone, apart
from hiding labels and `!no-unauthenticated`, which count wherever they are.

**The reader's own label settings** are in their Bluesky preferences, which the app does not
read: that needs one more permission at sign-in (`rpc:app.bsky.actor.getPreferences?aud=*`),
which hands over the whole preferences blob, birth date and muted words included. The one place
to plug them in is `readerChoices` (`src/lib/server/choices.ts`); `verdict` already goes by
them (adult content on, a label set to hide, warn or show).

Contrail's own moderation applies under all of this: account deactivation seen on the stream,
and moderators' takedowns. Reports go by email (`reports@atmo.social`) from the report link on a
mini-app's or an account's page.

### Taking something down

**Now (no moderator account): a code change and a deploy.** `MODERATOR_DIDS` is empty, so the
only takedown is the operator's lists in `src/lib/contrail.config.ts`:

1. Add the account's DID to `EXCLUDED_DIDS`, or a mini-app's at-URI to `HIDDEN_TILES`.
   For a mini-app published several times, take down the account, or every copy: hiding only
   the newest lists the one before it again.
2. Build and deploy. From then on the account's new records are not ingested, and its mini-apps
   (or that one) are in no list, page or API answer.
3. The stored rows go by themselves: the cron's capping run removes them within ten minutes,
   install records of an excluded account included (`[index]` lines in the Worker's logs).
4. Caches let it linger at most a minute on Home, search and author pages, five minutes in the
   API's `listTrending` and `listPopular`, 30 seconds in browsers.

**One account flooding the index** (thousands of records): the cap trims it within ten minutes
and logs `[index] did:… is over the cap`. If it is abuse rather than a prolific author, take the
account down as above, and with a moderator as below.

**Later, with a moderator account: no deploy.** A public `tools.atmo.moderation.action` record
in a moderator's account takes something down within a minute.

- To add a moderator: set `MODERATOR_DIDS` to its DID (comma-separated for several) in
  `wrangler.jsonc` `vars`, or with `wrangler secret put MODERATOR_DIDS`, and deploy. Each cron
  cycle then reads that account's action records (and the stream brings new ones). Adding one
  to an index that already exists needs no new backfill. For a fresh backfill, give the CLI the
  same value: `MODERATOR_DIDS=did:plc:… pnpm exec contrail backfill --config
src/lib/contrail.config.ts --alluvium --remote`. A value that is not a `did:plc` or `did:web`
  is logged and left out. Removing or replacing a moderator does not undo what it took down:
  per Contrail's docs, that needs a fresh index.
- To take something down, create a record of the collection `tools.atmo.moderation.action`
  in the moderator's account (with pdsls.dev, goat, or `createModerationAction` from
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
  are refused. The next minute's cron takes it in; from then on it is in no list, page, count or
  API answer (caches as above). The rows stay; for a flood, also add the account to
  `EXCLUDED_DIDS`, so that the capping run removes them.

- To undo it, delete the record.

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

**Sign-in asks for everything at once** (`requiredScopes`, `getLoginScopes` in `src/lib/site.ts`):
`atproto`, `repo:ing.dasl.install?action=create&action=delete`, `repo:ing.dasl.masl` and
`blob:application/octet-stream`. The sign-in dialog lists them as "Mini-apps (required)" and
"Post to Bluesky" (`include:app.bsky.authCreatePosts` and `blob:image/jpeg`, for the post's card
picture), a switch that is on by default (`src/lib/permissions.ts`, Kit's `LoginPermission`, as
atmo.rsvp does it). The client metadata declares all six. No permission is asked for later.

An account that signed in before this, or with posting off, lacks a permission. A write it is
refused (the app's own check, or the account server's `insufficient_scope`) answers 403 with
`reauth: 'publish' | 'post'` (`src/lib/server/reauth.ts`), and the page offers one "Sign in
again to publish" (or "Sign in again" from the post dialog), which signs in with everything,
keeping posting as the session had it for publishing and turning it on for posting.

The reference account server checks a blob permission against the type an upload declares, not
the one it then detects (`uploadBlob.ts` in `@atproto/pds`: `parseReqEncoding`), so that covers
pictures and fonts sent as `application/octet-stream`. Other server software, and a real
sign-in, are untried (see "Left to do"). The reference server also takes at most 1,000 uploads a day from an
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
browser holds no token to upload with. A request must say its length and is at most 10 MiB.
The Worker holds only what has arrived, stops at the first byte past the length, gives up on a
body not all there within 60 seconds, and passes the bytes on (sending them copies them once
more, so a 10 MiB file needs about 20 MiB while it is sent). One isolate takes four uploads at
once, three of them from one account; another is asked to come back in two seconds, which the
browser does, and that costs nothing of the account's 300 files a minute (`UPLOAD_LIMIT`,
namespace 1005). Nothing is kept here.

**The record** is the one `@dasl/atile` 3.0.1 writes (`src/lib/publish/record.ts`,
`files.ts`): `{ $type, cid, tile, createdAt }`, `tile` the manifest with each file under
`resources` as `{ src: <the server's blob reference>, "content-type" }`, keys as atile makes
them (`/` for `index.html`, the URL pathname otherwise), content types from the same table
(`mime-detect`), and `cid` the DRISL CID of `tile`. `publish.test.ts` builds the record for
Florian's published "Pencil Marks" from its folder and gets the same record and CID. Where
this app differs from atile: source maps are left out, the size limits are enforced, and the
manifest holds only the lexicon's fields.

Updating keeps the record key and `createdAt`, so installs keep pointing at it. Deleting
removes the record.

## Posting to Bluesky

"Post to Bluesky" on a mini-app's page, and "Published. Post it?" right after publishing, open
Kit's `PostComposerDialog` (`src/lib/components/PostButton.svelte`) with the mini-app's name and
address, and its link card (name, description, picture). The post is written by this app's
server (`postTile` in `src/lib/apps.remote.ts`, `src/lib/server/post.ts`), as an
`app.bsky.feed.post` with an `app.bsky.embed.external` card that also carries the pointer mu
writes on its own tile posts, `external.tile = { uri, cid }` (the mini-app record's at-URI by
DID and its current CID), so mu and atmo.social play the mini-app in the post; its picture is the first
screenshot's JPEG from Bluesky's image CDN (from that host only, no redirect followed, read up
to 1,000,000 bytes), uploaded to the account, and left out if that fails. A card the author
removed is not added back. Kit's composer sends no facets for the text it opened with until it
is edited, so links and hashtags are found in the text (`facetsFor` in `src/lib/post.ts`, Kit's
`detectTokens`), in the browser and again on the server. Shown only to a signed-in account, and
only for a mini-app nothing covers and anybody may see: a covered or locked one, or one shown
to signed-in readers only (`!no-unauthenticated`), is refused by the server too. One post at a
time for an account in an isolate, and 60 a minute (`API_LIMIT`, key `post:{did}`). With posting
switched off at sign-in, the button opens "Sign in again", which comes back with the composer
open (`?post=1`, then taken off the address).

## Public API

GET only, any origin, no cookies, at `/xrpc/{method}`. Lexicons in `lexicons/tools/atmo/apps/`.

| Method                         | Parameters                         | Edge cache |
| ------------------------------ | ---------------------------------- | ---------- |
| `tools.atmo.apps.listTrending` | `limit`, `cursor`, `category`      | 5 min      |
| `tools.atmo.apps.listPopular`  | `limit`, `cursor`, `category`      | 5 min      |
| `tools.atmo.apps.listNew`      | `limit`, `cursor`, `category`      | 1 min      |
| `tools.atmo.apps.listByAuthor` | `actor` (a DID), `limit`, `cursor` | 1 min      |
| `tools.atmo.apps.getApp`       | `uri`                              | 1 min      |
| `tools.atmo.apps.search`       | `q`, `limit`, `cursor`, `category` | 2 min      |

`listPopular` is Top, by installs of all time; `listTrending` is "Trending" above, with the same
items (`installs` is still the all-time count) and a cursor of its own. `limit` is 1 to 50 (25).
Unknown or repeated parameters are refused. A `category` no listed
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

**Labels.** A mini-app that a label covers (the covering and adult-only rows of the table under
"Moderation") comes with `labels`. In a list it is a stub with `covered: true` and nothing of its
own: `uri`, `cid`, `author` (`did` and `handle` only), `installs`, `createdAt`, `url`, `labels`. `getApp` gives all of it, with
`labels`. The rule for apps that use the API: **cover such a mini-app or leave it out by your
reader's own label settings, and never show its name, description or pictures before the reader
chose to see it.** Hidden and taken-down mini-apps, accounts that ask for signed-in readers only,
and anything labelled spam, a scam and the like are not in the API at all.

An answer that is missing something because an author could not be checked is sent with
`no-store`, and kept ten seconds at the edge only. Browsers keep an answer 30 seconds. 60
requests a minute for each client address (an IPv6 /64 counts as one), rate-limit namespace
`1004`; Contrail's own generated methods are not exposed. An app that calls the API from its own
server shares that limit across all its readers: call it from the browser, or keep its answers
for as long as they say.

## Deploying

Deployed on 3 December 2026 to the `flo-bit` account: D1 `atmo-apps-index` and `atmo-apps-oauth`,
KV `atmo-apps-oauth-states` (their ids are in `wrangler.jsonc`), the three secrets, the custom
domain. These are the steps that made it; for a new deploy only the last line is needed.

```sh
pnpm exec wrangler d1 create atmo-apps-index          # → d1_databases[DB].database_id
pnpm exec wrangler d1 create atmo-apps-oauth          # → d1_databases[OAUTH_DB].database_id
pnpm exec wrangler kv namespace create atmo-apps-oauth-states   # → kv_namespaces[OAUTH_STATES].id
pnpm exec wrangler d1 migrations apply atmo-apps-oauth --remote

pnpm atproto-oauth secret | pnpm exec wrangler secret put COOKIE_SECRET
pnpm atproto-oauth keygen | pnpm exec wrangler secret put CLIENT_ASSERTION_KEY
openssl rand -hex 32 | pnpm exec wrangler secret put CRON_SECRET

# before the first deploy; with a moderator, its DID as in wrangler.jsonc (see "Taking something down")
MODERATOR_DIDS= pnpm exec contrail backfill --config src/lib/contrail.config.ts --alluvium --remote
pnpm build && pnpm exec wrangler deploy
```

- Backfill the remote index before the Worker and its cron first run: the cron refuses to
  start on an empty database, and a live writer must not run during the bootstrap.
- `apps.atmo.tools` is a custom domain on the `atmo.tools` zone (`routes` in `wrangler.jsonc`).
- `ORIGIN` is a plain variable (`https://apps.atmo.tools`); the OAuth client id follows from it.
- The rate limits (`API_LIMIT`, namespace `1004`; `UPLOAD_LIMIT`, namespace `1005`) need no
  resource of their own (1005 is free on the account; 1006 is the next free one).
- `MODERATOR_DIDS` (a variable in `wrangler.jsonc`): empty for now, so taking something down
  needs a deploy. "Taking something down" says how to add a moderator later.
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
  `blob:*/*` (or the types `mime-detect` can give). Posting to Bluesky with a link card, and
  signing in again from a session without publishing, are tried only with the pretend account.
- No moderator account yet (`MODERATOR_DIDS`): a takedown needs a deploy until there is one.
- The legal texts are drafts (`legalReviewNeeded` in `src/lib/legal.ts`).
- No sitemap.
- The reader's own label settings are not read (see "Moderation").
- Labels are Bluesky's moderation service's and the records' own. Contrail can subscribe to
  labelers (`labels.sources`) if other labelers are wanted.
- No in-app moderator queue: reports are email.
