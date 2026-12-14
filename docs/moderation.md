# Moderation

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

## Taking something down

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
and the image CDN, frames only from the dock at `https://load.atmotiles.party`.
