# Installing, publishing, posting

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
sign-in, are untried (see [Left to do](deploying.md#left-to-do)). The reference server also takes at most 1,000 uploads a day from an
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
   the running preview. The manifest is optional. If present, it must be a valid JSON object;
   correct any errors and select the folder again before publishing.
3. **A preview** that runs the folder in the real runtime: our loading server
   (`load.atmotiles.party`), its throwaway origin, service worker and content policy, with the files
   handed over from the page's memory (`MemoryTileLoader`) instead of fetched from an account.
   Files are not checked against a record's CIDs, and nothing is on the author's server yet.
   With `VITE_PUBLIC_MINI_READS=1` at development or build time, the host can fetch declared
   public records and cited images after **Run** or **Play**, without using the visitor's account.
   A signed-in [preview](field-preview.md) uses your public DID as publisher and viewer. Signed-out previews can read only explicit DIDs.
   Published playback can also bind `author` to the verified publisher. This does not grant
   the mini-app general network access. Kit's focus and scroll guards run on it as on a published one (a folder from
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
this app differs from atile: source maps are left out and the size limits are enforced.
The manifest can also include the experimental `protocols` extension, covered by its CID.
[Public reads](connected-minis.md) require the opt-in above for publishing and editing.
Unsupported declarations are rejected rather than dropped. An edit keeps existing protocol
entries unless the replacement manifest explicitly supplies the same keys; unrelated safe
entries are preserved without being executed.

Updating keeps the record key and `createdAt`, so installs keep pointing at it. The editor
pins the original **record** CID, not the manifest CID. Save checks it against the current
record and sends it as `swapRecord` to the account server. If another edit or deletion wins,
copy any changes you want to keep, reload and reapply them to the latest version. There is
no unconditional retry. Deleting removes the record.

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

The composer (`src/lib/components/PostComposer.svelte`) is a dynamic import: its text editor is
nearly as much script as the rest of a page. It is fetched once, as soon as the button is on a
live page for an account that may post, so a post can also be written offline and sent later.
Nobody else downloads it. Offline nothing is requested; it is tried again when the connection is
back. If it did not arrive, a dialog offers to try again, or to write the post on Bluesky, where
it has no pointer to the mini-app. WebKit fails a file that failed once for as long as the page
is open, so after a second failure the dialog offers to reload the page instead, which comes back
with the composer open (`?post=1`). `pnpm test:built` checks that no page loads the editor up
front.
