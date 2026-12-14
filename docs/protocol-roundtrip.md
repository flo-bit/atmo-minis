# Local publication and edit test

With Node 24 and pnpm 12.18.0, from the Minis root with its locked dependencies installed:

```sh
CLOUDFLARE_CF_FETCH_ENABLED=false WRANGLER_SEND_METRICS=false pnpm exec vitest run src/lib/publish/record-command.test.ts
cd scripts/protocol-roundtrip
pnpm install --frozen-lockfile
pnpm test
```

The command test uses an in-memory repository and mocks `publicReadsEnabled` both ways. It checks that an edit cannot bypass the disabled gate by omitting the previous declaration, and that ordinary mini-apps remain editable. The app flag is `VITE_PUBLIC_MINI_READS=1`. The separate integration test calls the publication helpers directly, so it needs neither the flag nor a running app.

The integration test creates a disposable Terrarium Cirrus account and a fresh Miniflare D1 database. It reads `fixture/` through the folder and manifest helpers, uploads the start page, builds an `ing.dasl.masl` record and writes it to Cirrus. A rename reuses the stored blob and creation date, merges the declaration with the stored opaque sibling and writes with `swapRecord`. Both raw public reads must match the submitted record, including `repo:app.bsky.actor.profile?action=read&repos=author&rkey=self` and the sibling. Both CIDs must change on edit.

For each write, the test subscribes to Terrarium's in-process Jetstream, checks the commit against the public read, then passes it through Contrail's `createIngestEvent` and `ingestRecords` with the Minis collections and indexes. Contrail stores the full record. The detail projection (`getTile`) exposes the record CID and `readManifestCid` for playback. The DASL loader resolves the DID, checks the record pin, recomputes the manifest CID and reads the start page from Cirrus. The previous record pin must fail with `record-changed`.

The test prints both versions. It supplies local author metadata instead of calling a hosted profile service. It does not exercise OAuth, scheduled ingestion, index notification, browser rendering or the broker. No backfill, persistent index, app credentials or deployment are needed. Both runtimes are disposed on exit. On macOS with Node 24.15.0, a non-fatal RPC stub disposal warning appeared during the test; no owned workerd process remained after exit.
