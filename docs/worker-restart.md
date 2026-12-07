# State that survives a worker restart

Chrome stops SourceMonkey's service worker after about 30 seconds with
no events, and starts a new one on the next event. This happens all the
time during ordinary browsing, not just on an update.

- The new worker starts with empty module memory.
- The pages are still open, and their scripts are still running with
  their callbacks in place.
- A page reports some things to the worker only once, when its script
  runs. Anything the worker keeps only in memory from such a report is
  gone after a restart, with nothing to send it again.

## The rule

State that a still-running page depends on goes in
`chrome.storage.session`, not only in worker memory. Session storage
outlives the worker, and Chrome clears it when the browser shuts down,
which is also when every tab closes.

These don't need it:

- caches the worker rebuilds from `chrome.storage.local` or from Chrome;
- work that lasts seconds or less, or that keeps the worker running
  while it lasts (an open port, a regular Chrome API call);
- state that pages send again by themselves, such as GM value openers
  through the startup resync hint
  ([GM-APIs-storage.md](GM-APIs-storage.md#resync-recovering-a-document-that-missed-one)).

## `session-mirror.ts`

`sessionMirror(key, table)` keeps one table of a worker source file
(such as `gm-menu.ts`) in session storage under one key. The file
still reads and changes its table in memory.

- **`ready()`** restores the stored table, once per worker. The module
  awaits it before every read or change, which is why these modules'
  exports are async.
- **`save()`** writes the whole table after a change. Writes are
  coalesced, and a change made while a write is in flight gets a write
  of its own.
- **The restore drops entries for closed tabs.** It gets the list of
  open tabs (one query per worker, shared by all the mirrors), so it
  can drop entries for tabs that closed while no worker was running.
  When it drops anything, it writes the trimmed table back.
- **`settleSessionMirrors()`** waits for every mirror's writes. The
  tests' state reset calls it before clearing session storage.

The GM openers table predates the helper and has its own copy of the
pattern ([GM-APIs-storage.md](GM-APIs-storage.md#the-openers-table-survives-a-worker-restart)).

## What uses it

Each table is filled by the pages themselves, so a document that starts
after a restart registers its own entries. The restore only has to drop
entries that are stale:

- A tab that closed while no worker was running: dropped by the restore.
- A tab that navigated while no worker was running: the navigation
  starts the worker, and its handler clears the tab's entries after the
  restore.
- A script removed or disabled while its page stays open: its entries
  stay, as they do without a restart. Its code is still running in the
  page, and the popup lists it as still running.
- A closed tab reopened (Ctrl+Shift+T): Chrome loads it again as a new
  document, so its scripts run and register again.

- **Menu commands** (`gm-menu.ts`): the registry the popup lists, and
  the document each command fires in.
- **Notifications** (`gm-notification.ts`): which page and request each
  shown notification belongs to, so a click or close still reaches the
  script's `onclick` and `ondone`.
  - A pending `setTimeout` doesn't keep the worker running, so an
    alarm backs up each `timeout`. A restore also sets the timers
    again.
- **`GM_openInTab`** (`gm-tab.ts`): the opened tabs, so the handle's
  `close()` and `onclose` still work.
  - The restore drops an entry only when the page that opened the tab
    has closed. A closed opened tab is often the event that started
    the new worker, and its `onclose` still has to run.
- **Skip reloads** (`background.ts`, `skipMirror`): which document the
  "Reload page with no userscripts" (and per-script) reload is
  skipping, for frames the page adds later.
  - The commit listener sets the marker synchronously, before the
    restore can finish. The restore skips the stored marker of a tab
    whose marker this worker has already set or cleared, and writes
    the table back so a later worker doesn't restore it either.

## Testing

`tests/fixtures/worker-stop.ts` stops the real worker with the Stop
button on `chrome://serviceworker-internals` (page-level CDP can't reach
an extension's worker). `wakeServiceWorker` then loads a page, whose
navigation events start a new worker.

`tests/e2e/worker-restart.spec.ts` covers each table above across a
stop.
