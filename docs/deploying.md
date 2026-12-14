# Deploying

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

 before the first deploy; with a moderator, its DID as in wrangler.jsonc (see docs/moderation.md, "Taking something down")
MODERATOR_DIDS= pnpm exec contrail backfill --config src/lib/contrail.config.ts --alluvium --remote
VITE_PUBLIC_MINI_READS=1 pnpm build && pnpm exec wrangler deploy
```

- Public reads are a build-time option, not a Worker binding. Set `VITE_PUBLIC_MINI_READS=0` when rebuilding to disable connected playback and publishing. Existing records stay on their publishers’ PDSs.
- Backfill the remote index before the Worker and its cron first run: the cron refuses to
  start on an empty database, and a live writer must not run during the bootstrap.
- `apps.atmo.tools` is a custom domain on the `atmo.tools` zone (`routes` in `wrangler.jsonc`).
- `ORIGIN` is a plain variable (`https://apps.atmo.tools`); the OAuth client id follows from it.
- The rate limits (`API_LIMIT`, namespace `1004`; `UPLOAD_LIMIT`, namespace `1005`) need no
  resource of their own (1005 is free on the account; 1006 is the next free one).
- `MODERATOR_DIDS` (a variable in `wrangler.jsonc`): empty for now, so taking something down
  needs a deploy. [Taking something down](moderation.md#taking-something-down) says how to add a moderator later.
- Sessions are in `atmo-apps-oauth`, which holds nothing else. The cron prunes sessions unused
  for 400 days once a day, at 03:00 UTC.
- The scheduled run needs only `CRON_SECRET` and the index: it does not go through sign-in.
- Lexicons: the API's are in `lexicons/tools/atmo/apps/` and are not published; publish them
  under `tools.atmo.apps.*` if other apps should resolve them. `ing.dasl.masl` and
  `ing.dasl.install` are DASL's and mu's, not this app's.

# Left to do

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
- The reader's own label settings are not read (see [Moderation](moderation.md)).
- Labels are Bluesky's moderation service's and the records' own. Contrail can subscribe to
  labelers (`labels.sources`) if other labelers are wanted.
- No in-app moderator queue: reports are email.
