# The index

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
