# Browsing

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
