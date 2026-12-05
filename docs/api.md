# Public API

GET only, any origin, no cookies, at `/xrpc/{method}`. Lexicons in `lexicons/tools/atmo/apps/`.

| Method                         | Parameters                         | Edge cache |
| ------------------------------ | ---------------------------------- | ---------- |
| `tools.atmo.apps.listTrending` | `limit`, `cursor`, `category`      | 5 min      |
| `tools.atmo.apps.listPopular`  | `limit`, `cursor`, `category`      | 5 min      |
| `tools.atmo.apps.listNew`      | `limit`, `cursor`, `category`      | 1 min      |
| `tools.atmo.apps.listByAuthor` | `actor` (a DID), `limit`, `cursor` | 1 min      |
| `tools.atmo.apps.getApp`       | `uri`                              | 1 min      |
| `tools.atmo.apps.search`       | `q`, `limit`, `cursor`, `category` | 2 min      |

`listPopular` is Top, by installs of all time; `listTrending` is [Trending](index.md#trending), with the same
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

**Labels.** A mini-app that a label covers (the covering and adult-only rows of the table in
[Moderation](moderation.md)) comes with `labels`. In a list it is a stub with `covered: true` and nothing of its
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
