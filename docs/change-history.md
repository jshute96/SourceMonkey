# Change history

> **Status:** built.

A persistent record of what changed in the collections: collections
added and removed, and scripts added, updated, moved and removed.

## Goals

- **See what background work changed.** The [daily background
  refresh](updates.md#daily-background-refresh) updates scripts with
  nobody watching. The history shows what it did, and a bell on the
  collections page counts its new changes.
- **Get removed things back.** A removed script or collection keeps its
  entry, with the location it came from, so it can be added again.
- **Look up a script's past.** When a version arrived, and from where.

Not covered:

- **Enable and disable toggles, and settings.** The history covers what
  is in the collections, not which scripts are active.
- **sm-dev runs.** Test collections and the scratch scripts sm-dev
  pushes are not logged. What sm-dev's commands change in other
  collections is.
- **Errors in general.** The history is about what changed. A collection
  that can't be read is shown on the collections page, not logged here.
- **Script bodies.** Entries hold versions and content hashes, never the
  code, so the history can't show a diff or restore a body.

## Entries

An entry lists script changes in one collection. Changes made soon after
each other [share an entry](#merging). An operation that touches multiple
collections (Update All, an import, a move) writes to one entry per
collection.

```ts
interface HistoryEntry {
  id: number;              // increasing; also marks what's been seen
  time: number;            // epoch ms of the latest change in it
  since?: number;          // of the first change, when others were merged in
  action?: HistoryAction;  // see Actions; usually left out
  collection: {
    id: string;
    name: string;          // display name at the time
    location: string;      // the collection's path or URL; its type bubble
                           //   is worked out from this

    // The collection's settings, recorded when it is removed. Re-add
    // collection restores the ones recorded here, and leaves any others
    // at their defaults.
    settings?: {
      enabled?: boolean;
      localFiles?: boolean;
      autoRefresh?: boolean;
    };
  };
  scripts: ScriptChange[]; // newest first; empty only for a collection
                           //   added or removed with no scripts
}

type ScriptChangeKind = 'added' | 'removed' | 'updated' | 'moved-to' | 'moved-from' | 'failed';

interface ScriptChange {
  change: ScriptChangeKind;
  operation: HistoryOperation; // see Operations
  trigger: HistoryTrigger;     // see Triggers
  triggerDetail?: string;      // the URL parameter, for `url`
  time: number;            // of the latest, when `count` is set
  count?: number;          // how many updates the row stands for, if more than one
  since?: number;          // epoch ms of the first of them, when `count` is set
  scriptId: string;
  name: string;
  namespace?: string;
  location: string;        // where the script was read from
  iconKeys?: string[];     // the icon cache rows its icon may be in
  enabled: boolean;        // after the change, or before it if removed
  oldVersion?: string;     // if removed, updated or moved to
  newVersion?: string;     // if added, updated or moved from
  oldHash?: string;        // if removed, updated or moved to: the contentHash
  newHash?: string;        // if added, updated or moved from: the contentHash
  otherCollection?: {...}; // if moved: the id, name and location of the
                           //   collection at the other end
  error?: string;          // if failed: the refreshError message
}
```

- `iconKeys` finds the icon of a script that has been removed, if it is
  still cached. A script with an inline `data:` icon gets its site's
  icon's keys: the history never stores images.
- The hashes show that a script changed when its `@version` didn't.

Example: auto-refreshes that updated one script twice and failed on another.

```json
{
  "id": 1850,
  "time": 1766012345678,
  "since": 1766010545678,
  "action": "background-refresh",
  "collection": {
    "id": "c12",
    "name": "jshute96/userscripts",
    "location": "https://github.com/jshute96/userscripts/blob/main/script_manifest.json"
  },
  "scripts": [
    { "change": "updated", "operation": "refresh", "trigger": "background",
      "time": 1766012345678, "count": 2, "scriptId": "s88", "name": "GitHub PR Tweaks", "enabled": true,
      "location": "https://raw.githubusercontent.com/jshute96/userscripts/main/github.com/pr-tweaks.user.js",
      "oldVersion": "1.2.0", "newVersion": "1.3.0", "oldHash": "9f2c…", "newHash": "a41e…" },
    { "change": "failed", "operation": "refresh", "trigger": "background",
      "time": 1766010545678, "scriptId": "s52", "name": "Reddit Cleanup", "enabled": true,
      "location": "https://raw.githubusercontent.com/jshute96/userscripts/main/reddit.com/cleanup.user.js",
      "error": "The server returned 404 for cleanup.user.js" }
  ]
}
```

### Actions

An entry has an action only when it is more than changes to some scripts.
The viewer shows only the script counts for the rest, such as an
install, a move, or a refresh someone asked for.

| `action` | Shown as | Script changes |
|----------|----------|----------------|
| *(none)* | *(counts only)* | All of them |
| `background-refresh` | Background update: a refresh nobody started | added, updated, removed, failed |
| `add-collection` | Collection added | added (every script in it) |
| `remove-collection` | Collection removed | removed (every script in it) |
| `import` | Import: scripts came in from a backup | added, updated |

### Operations

Each script change records the operation that made it, since an entry can
hold changes from different ones. The viewer shows it in the change
badge's tooltip.

| `operation` | What happened | Script changes |
|-------------|---------------|----------------|
| `refresh` | A refresh of the collection, or of some of its scripts | added, removed, updated, failed |
| `add-collection`, `remove-collection`, `import` | As the action of that name | |
| `install-script` | A script was installed into a collection | added, or updated when it replaced a copy |
| `remove-script` | A script was removed | removed |
| `move-script` | A script moved to another collection | `moved-to` in the collection it left, `moved-from` in the one it went into |
| `local-copy` | A local copy was made into Downloads | added, or updated when it replaced a copy |
| `delete-local` | A local copy's file was deleted | removed |

- **`local-copy` and `install-script` list everything their refresh
  found**, including other changed scripts in the same collection.
  - The first local copy creates the Downloads collection. The copy is
    recorded, with no `add-collection` entry.
- **`delete-local` covers the script only.** Dependency files deleted
  with it aren't listed.

### Triggers

| `trigger` | Started by |
|-----------|------------|
| `ui` | A click on an extension page or the popup |
| `background` | The [daily background refresh](updates.md#daily-background-refresh), including one started by `collections.html?auto_update`, and the recheck of some scripts after an extension update |
| `tab-focus` | A tab running a local script coming to the front ([updates.md](updates.md#focus-triggered-refresh)) |
| `page-load` | The local check when a page loads ([injection.md](injection.md#reload-fast-path)) |
| `url` | A URL launch from a script or skill: `collections.html?update`, `?update_local`, `?update_file=` |
| `sm-dev` | An sm-dev command that installs, uninstalls, moves or refreshes scripts outside a test collection ([sm-dev-managers.md](sm-dev-managers.md)) |

- Only `background` refreshes get an action and light the bell. The
  viewer shows the trigger in the change badge's tooltip.
- `triggerDetail` for `url` is the parameter that ran (`update_file`),
  shown in the same tooltip. A one-script refresh doesn't carry it.
- `?add=` isn't a `url` trigger: it opens the create dialog or the
  install page, and the change happens on a click there, so it's `ui`.
- The trigger travels with the worker op:
  - The refresh ops (`updateScript`, `updateCollection`,
    `updateAllCollections`) take it after the probe policy, defaulting
    to `ui`. The collections page passes `url` when it is acting on its
    query parameters.
  - Add, remove, install, move, import and local copies are always
    `ui`.
- In the worker, `script-updater.ts` takes an optional trigger:
  - Left out, an opportunistic check is `background` and a manual one
    isn't recorded.
  - sm-dev's commands pass `sm-dev` (`managed-changes.ts`).
  - The reload fast path passes `page-load`, and the tab-focus check
    passes `tab-focus`.

### Merging

A change joins its collection's latest entry, rather than starting a new
one, when that entry's latest change was within the past hour
(`HISTORY_MERGE_MS`) and either:

- **neither has an action**, whatever triggered them, or
- **both are background refreshes**, and the entry hasn't been seen. What
  a background refresh changes is then always marked new.

Adding or removing a collection and imports always get their own entry
(`canMerge`).

Within the entry (`mergeEntries`):

- **An update joins the script's latest row if that is an update too.**
  The row keeps the first old version, takes the latest new one, and
  counts the updates. The versions in between aren't kept.
- **A failure replaces the script's latest row if that is a failure too.**
- **Any other change gets a row of its own**, so a script can be in an
  entry more than once. Changes never cancel out: a script moved away and
  back has a row for each move.
- **Newest rows come first.** Those found together are in the collection's
  order, with removed scripts last.

The entry moves to the end of the history, since its time is now that of
the latest change:

- It takes a new id, unless it is already the last entry. Chunks go by
  id, so using an id for each edit would drop old history early.
- `since` keeps the time of its first change.

### What gets written

- **A refresh that changes nothing writes nothing.**
- **`failed` is written only when a script starts failing**, not on
  each later attempt that fails the same way. Otherwise a scheduled
  refresh of a dead URL would add an entry every time it runs.
  - Failures from a `ui` or `sm-dev` refresh aren't logged at all.
    Whoever ran it is already shown them.
- **Removal entries list every script** with its location, so each can
  be added back.
- **An operation records only what it changed** (`Touched`): the
  collections and scripts it reports while it runs. Something else that
  changes meanwhile is recorded by its own operation.
  - One that fails partway records what it had changed by then.
  - A refresh records a removal only for a script it dropped itself.
  - When two overlapping checks find the same update to a script, only
    the first is recorded.

## Retention

- **By age**: entries whose latest change is older than the **History**
  setting on the Options page (`smHistoryRetentionDays`, 180 days by
  default) are deleted.
  - This happens after each append, and when the browser starts.
  - Changing the setting deletes nothing right away.
- **By size**: whole old chunks are dropped once there are more than
  `HISTORY_MAX_CHUNKS` (20 chunks, up to about 2000 entries) or
  `HISTORY_MAX_BYTES` (1 MB, of the 10 MB all the extension's storage
  shares).
  - If the newest chunk alone is over the limit, its oldest entries are
    dropped.
- **On request**: the Options page has **Delete old history…**, which uses
  the number of days in the box, and **Delete all history…**.
  - Each shows how many script changes it would delete and asks first, or
    says there is nothing to delete. An entry with no scripts counts as one.
  - The worker deletes them (`deleteHistory`). `nextId` and `seenId` stay,
    so later entries still count as new.

## Storage

- **`chrome.storage.local`**, since the history has to outlive a browser
  restart (unlike the per-script Log in [script-log.md](script-log.md)).
- **Chunked rows**: `history:<n>`, each holding about 100 entries, so
  an append rewrites one small row.
- **`historyMeta`**: `{ nextId, firstChunk, seenId }`.
  - `seenId` is the last entry id shown in the viewer, and drives the
    bell.
- **Options shows its size**, as **Change history** in the storage usage
  table.
- **Written by the worker** after the change lands, from reads of the
  rows before and after it, so an entry can't describe a change that
  didn't happen ([worker-writes.md](worker-writes.md)).
  - A refresh uses the before and after reads the updater already makes
    for its Log entries.
  - Add, remove, install, move, import and local copies read all the
    collections and scripts before and after, from the worker's row cache
    (`recorded` in `history-recorder.ts`).
  - Appends go through a queue of their own in `change-history.ts`, so
    two can't take the same id. An error in recording is reported to the
    worker's console, and never fails the change.
- **Pages read the rows directly**, like other page reads, and ask the
  worker (`markHistorySeen`) to move `seenId`.

## Restoring

- **A removed collection** gets **Re-add collection**, which calls
  `createCollection` with its location and old name, while no
  collection has that location.
  - The collection's on/off, local files and automatic refresh settings
    come back too, and scripts that were off stay off.
  - If a directory or manifest can't be read, nothing is added. The page shows the
    reason beside the button, which can be used again.
  - A scripts collection has no location of its own. It is added with its
    old name and `container:` path, and its scripts are installed into it
    from their locations.
    - A script that can't be read now comes in showing its error, like any
      other whose first load fails.
    - `scratch:///` and `imported:///` scripts are left out.
    - If saving them fails, the collection is removed again, so the button
      stays and shows the reason.
    - The new copies turn off active copies elsewhere, as when adding any
      collection.
- **A removed script** gets **Install…**, which opens the install page
  for its location in a new tab. It shows while no script has that
  location.
  - The install page offers the choice of collection, starting with the
    one the script was removed from if it still exists. It turns off other
    copies of the script, as for any install
    ([script-identity.md](script-identity.md)).
- **Install… is only for scripts a person removed** (the `remove-script`
  and `remove-collection` operations). A script dropped by a refresh, or a
  deleted local copy, has no file to install.
- **No Install…** for `scratch:///` and `imported:///` scripts, since the
  history keeps no bodies and their locations can't be fetched again. Nor
  for a web location that isn't a `.user.js` file, which an import can link
  a script to: the install page doesn't take those.
- The copy added is whatever the location serves now, which may be
  a newer version than the one removed.

## Where the viewer opens from

- **Collections page header: a bell button**, left of Help.
  - It shows a count of the unseen script changes made by background
    refreshes. A refresh that updated 3 scripts and failed on 1 adds 4. The
    count is a badge at the bottom right, as on the toolbar icon, in the
    same colors (`BADGE_GREEN` and
    `BADGE_RED` in `src/extension/tab-status.ts`).
  - The badge is green, or red when the latest change to one of those
    scripts is `failed`.
  - With nothing unseen, the bell shows no badge.
  - Opening the viewer sets `seenId`, which clears it. The viewer waits
    while its tab is in the background or any filter is narrowed, since
    changes could be hidden. Clearing the filters then clears the bell.
- **A collection's ⋯ menu: Show history** opens the viewer filtered to
  that collection.
- **Script viewer: a History button** in the controls row, among the
  script's own actions between Make local copy… and the trash can. It
  opens the viewer filtered to that script.
  - It includes the script's copies, in any collection, installed or
    removed: a local copy, or one removed and added back
    (`scriptChangeMatcher`).
    - Copies are found as the versions menu finds them
      ([script-identity.md](script-identity.md)): the same location, or
      the same `@namespace` + `@name`.
  - The Collection dropdown shows the script's collection but doesn't
    limit the list.
- **After an update on the collections page**, the counts in its result
  link to the changes that update made
  ([storage.md](storage.md#update-results)). A single collection's link
  has the collection filter too.

## The viewer page

A full page, `history.html`, since there is no script metadata to show
beside it.

### Filters

The filters take two lines:

- **First line**: a search box, Collection and Script dropdowns, and a
  **Show other copies** checkbox.
  - The search matches script and collection names and locations, as
    shown or with their `%` escapes. The collection named on a move's row
    counts too.
  - The dropdowns list only the collections and scripts that exist now.
  - The Script dropdown grows to fill the rest of the first line; the
    other boxes have a fixed width. Both dropdowns cut a long name short
    with an ellipsis, like the Install into dropdown (`select.install-target`).
    Chrome sizes the open list to its longest option, so names show in
    full there.
  - Script stays disabled until a collection is chosen, then lists that
    collection's scripts.
  - A collection matches by location as well as id, so one that was
    removed and added back shows its older entries too.
  - A script matches with all its copies, as from the script viewer's
    **History** button, while **Show other copies** is checked.
    - It is checked by default, and disabled while no script is chosen.
    - Unchecked, only the script itself matches, including earlier
      installs of it from the same location.
- **Second line: checkbox menus** choose which kinds of change to include. Each is a
  button that opens a list of checkboxes, with All and None links.
  - Action: the actions in [Actions](#actions), and Other changes for
    entries with none.
  - Collection type: Directory, Manifest, Scripts. A GitHub collection
    is a Directory or Manifest one whose scripts come from GitHub.
  - Script change: Add, Update, Remove, Move (both directions), Error.
  - Script location: Local disk, Web, GitHub, Imported. Scratch
    scripts count as Imported, since neither has an update source.
- **Filters combine with AND**: an entry or script row has to pass all
  of them. Within one menu, any checked item can match.
- **Narrowed filters are marked.** A menu button with anything
  unchecked is highlighted and shows how many are checked (`Action:
  3 of 5`, or `Action: None`), and its tooltip names them. A search or
  dropdown in use is highlighted the same way.
- **Clear filters** sits at the right end of the second line, and is
  disabled while no filter is narrowed. It resets everything: the
  search box, both dropdowns and every menu.
- **When a filter changes the results**, the page goes back to the top.
  Otherwise it stays where it was scrolled.
- **One update**: an `Update at 14:32 ×` button at the end of the second
  line, only when a link asked for one update's changes. Using it clears
  that filter and keeps the others.
  - The filter is the time the update ran, `?update=<from>-<to>` in epoch
    ms (`inUpdate`).
  - A later update can [join the same row](#merging), which moves the
    row's time. Such a row still matches if its first update (`since`)
    was by the time the linked one ended.
  - So a script updated both before and after the linked update, in one
    row, is listed even if that update didn't change it.
- The page's URL carries the filters (`?collection=`, `?script=`,
  `?update=`, and `?copies=0` for **Show other copies** unchecked), so the
  launch points link straight to a filtered view.

### Entries

The entries are rows in columns, styled like the script viewer's Log
tab. There is no Save or Copy: the history isn't meant for processing
elsewhere.

- **Two levels of rows.** Each entry has a collection row, with its
  script changes nested below it.
  - The collection row shows the time, the collection, and a summary
    such as `2 scripts updated, 1 failed`. The summary starts with the
    entry's action if there is one: `Collection added: 3 scripts added`.
  - The summary counts a script once for each kind of change, even if it
    has more than one row for it.
  - The script rows are indented a little, and have their own columns:
    the time, the change, the script, its scheme chip, the version and
    details. The script lines up with the collection above it, and the
    details with the summary.
  - Collection rows are a darker gray than script rows. The script rows'
    color and left border start at their indent.
- **Two header rows** name the columns, one for each level of row. Each
  is a darker shade of the rows it describes, and shares their indent.
  The header bar, filters and column headers stay at the top of the window
  as the list scrolls.
- **Time** is `YYYY-MM-DD HH:MM`, newest first, in monospace so the
  times line up. The rest of the table uses the page's normal font.
  - A merged entry shows a range, from its first change to its latest, such
    as `2026-12-19 13:45 - 14:32`, unless both are in the same minute. The
    tooltip has both dates, for a range that passes midnight.
  - Entries are ordered by their latest change.
  - A script row shows only `HH:MM`, of its latest update if it stands for
    more than one. The tooltip has the date.
- **The collection** shows its name, then its type bubble in the
  collections page's colors.
  - The name links to the collection's section on the collections page
    while the collection exists, including one removed and added back.
    The other collection named on a move's row is linked the same way.
- **The change** is a badge in the Log's badge colors: green for added,
  blue for updated, gray for removed, orange for failed, and purple
  for moved. Its tooltip shows how the change was made and when, such as
  `Updated on page load`.
- **The script** shows its site icon and name, like a row on the
  collections page:
  - The name links to the script viewer while the script exists.
  - The icon comes from the shared icon cache
    ([site-icons.md](site-icons.md)), like the collections page's.
    - For a removed script it is looked up by the entry's `iconKeys`.
    - A removed script's icon is never fetched, so opening the history
      makes no requests to its sites. The page shows the cached icon even
      if it has expired, or a globe if none is cached.
    - Cached icons aren't deleted when a script is removed.
  - Once the script is removed, its name and version are struck through,
    and the name isn't a link, in every entry it appears in. The viewer checks each
    `scriptId` against the live rows to tell.
- **The scheme chip**, for a script in a scripts collection, is in its
  own column after the name.
- **The version**:
  - updated: `1.2.0 → 1.3.0`, or `2.4.1 → 2.4.1` when the content changed
    but the version didn't. A row for more than one update ends with the
    count, as in `1.2.0 → 1.2.3 (7 updates)`.
  - added, moved and removed: the version
- **The details**: the location the script was installed or updated
  from, the error message for a failed refresh, or where a move
  went, such as `Moved to Other Scripts`.
  - A location is shown as in the script viewer's Location row, by the
    same code (`location-cell.ts`): decoded, linked to the file or its
    GitHub page, and with a copy button.
- **Install…** appears on removed scripts, and Re-add collection on a
  removed collection's row, as described in [Restoring](#restoring).
- **New changes** are the ones the bell counts: background refreshes not
  seen before this visit (`isUnseenNews`).
  - They come under a `New changes` heading, with a green bar down their
    left side. The rest come under `Earlier changes`.
  - The new section runs down to the oldest of them, so it can include
    other changes made since. Those have a lighter green bar.
  - With no unseen background refresh in the list, there are no headings
    or bars.

### Collapsing

- `add-collection`, `remove-collection` and `import` entries with more
  than 5 scripts start collapsed: the collection row shows, with no
  script rows below it.
  - A Show link after its summary (`12 scripts removed Show`) lists
    the scripts, and the link becomes Hide.
- Every other entry starts expanded.
- A search or Script filter expands all entries. If the filter hides
  some of an entry's scripts, its summary still counts all of them, and
  ends with `(showing 2)`.
- The page draws the newest 200 entries that pass the filters, and
  **Show all** draws the rest. The whole new section is always drawn.
