# Updates

How an installed script gets newer, and how SourceMonkey reports a
newer copy it *won't* fetch.

## Refresh vs. probe

- **Refresh** — fetch the bytes we run, from the URL the user installed
  from. Re-stores the body, can change `status` / `refreshError`.
  Lives in `script-store.ts` + `script-updater.ts`.
- **Probe** — ask some other URL what `@version` it claims. Reads one
  header line, changes nothing but a display annotation. Lives in
  `src/version-probe.ts`.

The UI calls a refresh an **Update**: the buttons, chips, settings and
messages, and sm-dev's `update` verbs. The code and these docs keep
"refresh" for the operation, so it isn't confused with a probe.

Keeping them apart is the point of the design. A probe host that's down
must not disable a working script, and a URL the script names in its
own header must not silently become an update channel.

## Refresh: the collection is the update channel

Every collection kind already auto-updates from where it was installed:

- **`file://`** — the scan reports each file's size + mtime; a change
  refetches and re-stores.
- **`http(s)://`** — a conditional GET (`If-None-Match` /
  `If-Modified-Since`); a 304 skips the body, anything else re-stores.

Both run on manual Update and opportunistically when a matching page
loads (rate-limited; see `UPDATE_MIN_INTERVAL_MS` in
`script-updater.ts`), and once a day in the [background
refresh](#daily-background-refresh). So a local edit and a published update both land
without the user doing anything, unless automatic updates are off: then
only an Update loads a new copy ([below](#when-automatic-updates-are-off)).

## When automatic updates are off

Both settings that control the [daily refresh](#daily-background-refresh)
also cover the checks SourceMonkey starts on its own: a page load (with
the [reload fast path](injection.md#reload-fast-path)) and a tab switch.
Only an Update loads a new copy then.

- **The gate** is `automaticUpdatesOn` in `collection-settings.ts`: the
  global setting is on and the collection allows it. sm-dev's test
  collections are always on.
- **`refreshScript` checks it** for a call marked `automatic` (the
  `page-load` and `tab-focus` checks) after reading the collection row.
  - A local script isn't read at all. Its `update available` chip and
    the collection's already show edits, from a
    listing when the page is shown ([file-changes.md](file-changes.md)).
  - An http(s) script is checked for a new copy without loading it
    (`checkForNewCopy`). A copy that differs from ours, and has a
    metadata block, is saved on the row as `pendingUpdate`: its hash,
    `@version`, when it was found and its validators.
  - The next check's conditional GET sends the pending copy's
    validators, so a server that still has it answers 304.
- **It clears** when a refresh loads a copy, or when a check (or a
  refresh's 304) shows the server has our copy again.
- **The Log** gets an entry when a check or a refresh finds a new
  copy, and when one finds the server back on ours
  (`emitPendingLog`). Chrome's start restates a pending one.
  - A check that loaded nothing writes no "found no change" entry: it
    didn't look.
- **It is an annotation** (`ANNOTATION_FIELDS`): setting or clearing
  it doesn't register the script again.
- **The reload fast path** gets the stored row back, so the wrapper
  runs the copy it has.
- **What shows**: an `update available` chip after the script's name on
  the collections page and after its Location on the script page, the
  same chip a local file's edit gets. The status is unchanged. The
  collection's chip counts it (*Updates available online: 1 script
  updated*), and the Log has an `info` entry.
- **Not covered**:
  - Scripts that are new to an http(s) manifest, or gone from it, show
    only after an Update. A page load doesn't fetch the manifest.
  - A failed check changes nothing. Only a refresh reports one.
  - Version probes (`OUTDATED`) run as before.
- **The daily run and imports look for new copies the same way**, with
  `checkOnly` in place of `automatic`: see [Checking without
  loading](#checking-without-loading).

### Settings changes don't update scripts

A change to the local-file settings (the search paths on Options, a
collection's local-overrides option, a move between collections that
differ in it) decides which `@require` / `@resource` files a script
loads. So it resolves those files again, but reads no script:

- `resolveCollectionFiles` runs a refresh with `readOnly` empty: the
  collection isn't listed, and every script keeps its stored copy
  (`refreshScript`'s `filesOnly` for a single script).
- A local copy reads only the new file into the Downloads collection
  (`readOnly` with its name).
- **What a script it doesn't read keeps** (`notRead` in
  `rebuildCollection`):
  - Its copy, with that copy's size and modified time. The disk's
    would make the next refresh skip a changed file.
  - Its `refreshError` and `pendingUpdate`.
  - Its `@require` / `@resource` files, which aren't fetched again
    (`'preserve'`) unless where they resolve changed.
- **A script that couldn't load** is checked again from its stored
  copy. A `@require` it couldn't find may now resolve to a local file.
- **A pass writes only what it found.** A row a check replaced during
  the pass stays as the check wrote it.
- **It isn't an update check**: the Log gets what changed (a local file
  found, a script loading again), but no "found no change". Version
  probes don't run.
- **An Update clicked during the pass** waits for it, then runs.
- Deleting a script and adding it back installs from its location, so
  it gets the current copy. That is an install, not one of these.

## Focus-triggered refresh

Bringing a tab to the front also checks the **local** scripts running
on it. `installFocusRefresh` in `src/extension/background.ts`.

### Why

- The edit-and-reload loop is: edit the file somewhere else, come back
  to the browser, reload.
- Nothing noticed the edit until that reload, which then had to win the
  [reload fast path](injection.md#reload-fast-path)'s 500 ms race or
  ask for a second reload.
- Checking on focus moves the work into the seconds the user spends
  switching windows, so the RELOAD badge is already up and the new body
  already registered before they reach for the reload key.
- The fast path stays, as the backstop for an edit that lands while the
  tab is already in front.

### What signals a switch

Each covers a case the others don't, so all of them feed
`refreshLocalScriptsOnTab`:

- **`chrome.tabs.onActivated`** — another tab in this window came to
  the front. Silent when Chrome itself regains focus.
- **`chrome.windows.onFocusChanged`** — focus moved to a different
  Chrome window. Silent on a tab switch.
- **`sm:focus` from the page** — the injected prelude's own `focus` /
  `visibilitychange` listener, reported to the SW.

Why the page reports at all, when Chrome has events for this:

- Returning to Chrome from **another application** is the case the
  feature exists for — edit in an editor, alt-tab back.
- Measured on Linux/X11, that gesture raises **no** `chrome.*` event:
  not `onFocusChanged`, not `onActivated`.
- Whether it does is platform- and window-manager-dependent, so the
  page is the only signal that behaves the same everywhere.

Details of the page-side half (`installFocusSignal` in
`src/userscript-prelude.js`):

- One listener per execution world per document — the prelude IIFE is
  idempotent — armed only once some script has matched this URL. A page
  running scripts in both worlds therefore reports twice per gesture,
  each with its own floor. A frame running scripts reports too, with a
  floor of its own (see [frames.md](frames.md)).
- A 5 s floor per document, below the SW's own interval so it never
  becomes the binding limit. It exists to stop focus churn from waking
  the worker, not to rate-limit checks.
- MAIN-world scripts reach the SW through `wrapper-bridge.js`, so
  `sm:focus` is on its allowlist. A page can therefore forge one; what
  that buys is a check the tab's own navigation already does, bounded
  by the same 10 s interval, returning nothing to the page. See the
  bridge's trust-model comment.

Several signals can describe one gesture:

- A per-tab guard in the SW drops one that arrives while another is
  still reading. It is held only across those reads, so two signals a
  few milliseconds apart both get through.
- What actually collapses their *work* is the updater's gate — it
  coalesces onto a check already in flight, and skips one inside the
  interval.
- Deliberately no time-window debounce on the SW side: it would also
  swallow a genuine second switch, and the interval that should decide
  whether to re-check belongs in the updater.

`dlog` lines name each signal as it arrives (enable debug logging in
Options), so "the event never came" and "it came and we filtered it"
stay distinguishable — the distinction that found the Linux gap.

### What gets checked

- The scripts the tab's **current document** matched — the same set the
  badge is computed from. An older document in the tab is off screen.
- **Local rows only**, keyed on each script's own `fileUrl`, not on its
  collection's location: a container collection holds scripts of both
  kinds. `localScriptIds` in `src/extension/match-index.ts`.
  - An http(s) script would mean a conditional GET to a third party on
    every alt-tab, for a script the user is unlikely to be editing.
- `@require` / `@resource` follow the ordinary opportunistic policy: a
  local stand-in is re-read, a remote dependency keeps its cached copy
  until an explicit Update. See
  [requires.md](requires.md#refresh-policy).

### What it costs

- The two `chrome.*` listeners are registered at the top level, as MV3
  requires, so **every tab switch and window focus change now starts
  the service worker if it was idle** — on every profile, including one
  with no local scripts at all. That is the price of hearing about the
  switch; there is no way to register conditionally.
- So the handler answers the cheap question first: `hasLocalScripts()`
  reads the in-memory match index, and a profile with only http
  collections returns before touching `chrome.storage.session`.
- The page-side signal costs nothing on a page we run nothing on — no
  script matched, no listener installed.

### Rate limiting

`UPDATE_MIN_INTERVAL_MS` (10 s, per script) is the only limit — the
same gate every opportunistic check passes through. So a burst of
window switching costs one check per script per 10 s, and a switch back
inside that window is a no-op.

### What it doesn't do

- **A backgrounded tab is not checked.** Nothing polls; the trigger is
  the user arriving at the page. A tab they never switch to learns
  about the edit on its next navigation.
- **A page with no SourceMonkey scripts reports nothing**, so the
  page-side signal costs nothing where there is nothing to check.
- **It doesn't reload anything.** The page keeps running the old body
  until the user reloads — see [TODO.md](../TODO.md) for the auto-reload
  idea this is the conservative half of.

## Daily background refresh

`src/extension/auto-refresh.ts` refreshes collections once a day with
nobody watching.

- **Settings**: both are on unless turned off.
  - **Update scripts automatically** on the Options page (`smAutoRefresh`).
  - **Allow automatic updates** in each collection's dialog
    (`StoredCollection.autoRefresh`).
- **They also cover** the page-load and tab-switch checks: see [When
  automatic updates are off](#when-automatic-updates-are-off).
- **What it refreshes**: the collections that allow it, including ones
  that are turned off, like Update All. sm-dev's test collections are
  skipped. The others are [only checked](#checking-without-loading).
- **How**: the `scheduled` update mode.
  - It re-reads `@require` and `@resource` files, like Update All.
  - It makes an extension call every 20 seconds, so that Chrome doesn't
    stop the worker during a long download ([worker-writes.md](worker-writes.md)).
  - It stays quiet in the script Logs when nothing changed, like a
    page-load check.
- **What it changes** is recorded in the [change
  history](change-history.md) as a background refresh, which lights the
  bell.

### Checking without loading

`checkForNewVersions` in `script-updater.ts` looks for newer versions of
scripts and marks what it finds, but loads nothing.

- **For each script** it checks:
  - Its own http(s) location, for a new copy (`UPDATE AVAILABLE`).
  - Its download URL, when that is elsewhere (`OUTDATED`).
- **The daily run** uses it for the collections it doesn't refresh:
  all of them when **Update scripts automatically** is off, else the ones
  that don't allow automatic updates. Turned-off scripts are included.
  - Scripts added to a folder, manifest or repository aren't found.
  - Nothing is added to the change history, since nothing changed.
- **An import** uses it for the scripts it wrote, whose text came from the
  backup ([import.md](import.md)).
- **It doesn't use the per-script gate.** A page load's check would join
  it, and get a row nothing was loaded into.

### On the Options page

`src/extension/auto-refresh-options.ts` shows, under **Update scripts
automatically**:

- **The last run**: when it started, and how many scripts changed.
- **How many collections allow it**, with **Show collections** to open a
  table of them. Each row has:
  - A checkbox for the collection's **Allow automatic updates** setting.
  - When the collection was last refreshed automatically and what changed,
    linked to its history. A collection excluded since then keeps this.

The worker saves what these show when a run ends (`smAutoRefreshResult`).

- The counts match the history, so `failed` is scripts that started
  failing in that run. A script that was already failing is counted only
  in the table, as `still failing`.
- A run that updates nothing (automatic updates are off, no collection
  allows it, or there is no network) leaves the last result in place.

### When it runs

- **At a random time from 2 to 6 a.m.**, local time, chosen anew each
  day. One alarm (`auto-refresh`) holds the next run.
- **A missed run is made up** 5 minutes after Chrome starts or the
  computer wakes.
  - `smAutoRefreshLast` is the time the schedule last ran. If a window has
    started since then and there is no alarm, one was missed.
  - Chrome may also keep the alarm and fire it late. A late alarm is put
    off for 5 minutes.
- **With no network**, it tries again every 30 minutes. Otherwise every
  script from the web would be recorded as failed.
- **While automatic updates are off**, the alarm still fires and counts as
  a run. Turning it on later then doesn't look like a missed run.

### Running it now

`collections.html?auto_update` does what the scheduled run would do at
that moment, for debugging and tests.

- It only checks for newer versions if automatic updates are off or no
  collection allows it, and does nothing with no network. The outcome is
  logged to the page's console and the worker's.
- It doesn't change the schedule.

## Probe: what `@updateURL` / `@downloadURL` claim

### Why we don't update from them

- `@downloadURL` is a header line *inside the script*.
- Honoring it as a fetch target lets a script move its own update
  channel to an origin the user never approved: install from a site you
  trust, and the second version comes from somewhere else.
- Tampermonkey accepts that trade. We don't need to.
- How the other managers use `@updateURL` and `@downloadURL`:
  - TM fetches `@updateURL` for the latest metadata block.
  - VM's metadata-block docs don't list `@updateURL`, but its updater
    reads it: it fetches `@updateURL` for the metadata block, compares
    `@version`, then downloads the body from `@downloadURL` (falling
    back to the install URL).

**Report, never follow.** The URL the user installed from stays
authoritative; the only thing that crosses over from a probed copy is
its version number.

### What gets probed

One URL per script: its **download URL**, when that isn't the script's
own `fileUrl`. `probeTarget` picks it.

- **The download URL** is `@downloadURL`, or `@updateURL` when the script
  has only that. A script with one of the two uses it as both, so it
  has to name a whole `.user.js`.
- **A download URL that isn't a `.user.js` is rejected** with an error,
  unread, even when there is an `@updateURL`: we couldn't install it.
- **`@updateURL` is a shortcut** (`checkUrl`) when the script has both:
  usually a small `.meta.js` with the same `@version`, read in place of
  the whole script.
  - The two are assumed to describe one script, so their versions aren't
    compared with each other.
  - When it gives no version, the download URL is read instead.
- **Only absolute `http(s)` URLs count.** A relative one has no meaning
  for a fixed upstream home, and a `file://` one would turn a header line
  into a host-file read. `@downloadURL none` counts as not having one.
- **URLs are compared canonically**, so `https://h:443/x` and
  `https://h/x` are the same URL.

So the download URL decides what a newer version means:

| Download URL | A newer version is | Found by |
|---|---|---|
| The script's location | An update (`UPDATE AVAILABLE` until it's loaded) | The refresh, or its check for a new copy |
| Somewhere else | `OUTDATED` | The probe |

A script loaded from its download URL is never probed, even when it has
an `@updateURL`. This is the usual Greasy Fork install. Just after a
release, the site can serve the new `.meta.js` and the old `.user.js`.
Probing would then show OUTDATED for a script that the next refresh
updates.

### When it runs

Straight after a refresh, against the rows it produced, for `ok` rows
only.

Also straight after scripts are added, so an outdated copy says so
without an Update:

- **An install, a collection added or restored from the history, or a
  local copy** checks its scripts' download URLs (`checkNewScripts`).
- **An import** also checks their locations ([Checking without
  loading](#checking-without-loading)).
- **The add doesn't wait** (`inBackground` in `worker-ops.ts`). The chips
  appear as the results are saved.

How hard a check tries is a `ProbePolicy`, passed explicitly:

- **`force`** — an actual Update or Update All click,
  and the check after an add. Ignores the interval; the user asked.
- **`if-stale`** (the default) — everything else, including the
  opportunistic navigation check *and the reload fast path*. Probes
  only when the stored answer has aged past `PROBE_MIN_INTERVAL_MS`
  (6 h).

The policy is deliberately not derived from the refresh's `manual` /
`opportunistic` mode. `manual` means "not rate-limited as a refresh",
and the reload fast path uses it for every matched script on every
explicit tab reload — keying off it would fire a third-party request,
and a userscript re-registration pass, per script per reload.

Staleness rules:

- A new download URL or `@updateURL` makes the result stale regardless
  of age, so it is checked on the next pass.
- A stored row for a URL that is *no longer* the target is ignored
  (`storedProbe`) and removed by the next check. A dropped header then
  can't keep reporting OUTDATED.
- A failed probe still records `checkedAt`, so an unreachable host
  isn't retried on every navigation.
- `PROBE_SCRIPTS_CONCURRENCY` caps how many scripts probe at once, so
  Update All over a large collection doesn't open one request per
  script (see [storage.md](storage.md#fan-out-is-bounded)).
  - Sized for the callers that **await** the pass — an Update holds its
    spinner until the probes land, so the cap is wall-clock the user
    sees, not just background load. It was tuned much lower for the
    fire-and-forget per-script caller until measurement showed the
    collection paths paying for it.

Awaited by the collection-level entry points, not by the per-script one:

- The per-script check's promise is what the
  [reload fast path](injection.md#reload-fast-path) races against a
  500 ms window. A third-party fetch inside it would blow that budget
  and drop the reload back to running the old body.
- Its storage write repaints any open viewer when it lands, so nothing
  is lost by not waiting.
- The Update / Update All buttons do await — the user is watching a
  spinner and expects the row to be current when it stops.

### What it records

At most one `VersionProbe` in `StoredScript.versionProbes`:
`{url, kind, checkUrl?, version?, versionUrl?, error?, checkError?,
checkedAt}`. `kind` is the header that named `url`, and `versionUrl` is
the `@updateURL` when `version` came from there. Pages read it with
`scriptProbe`.

- `error` says why the latest attempt produced nothing new: the URL
  isn't a `.user.js`, the fetch failed, the response had no metadata
  block, or it had one with no `@version`.
- `checkError` is the same for the `@updateURL`, when it gave nothing.
- `version` survives a later failure, so the two fields can coexist.
  Retracting a verdict because the host 500'd this afternoon would flap
  the OUTDATED chip off and on and re-log the transition each time it
  recovered. The viewer keeps showing the version and moves the failure
  into the row's tooltip.
- **What `error` holds** is a message to show as it is:
  - `Unable to fetch: ` and the reason (`describeFetchFailure`, shared
    with `@require`), or that the server returned a web page.
  - `Invalid script: ` and the parser's error (`splitHeaderBody`), or
    that the URL isn't a `.user.js`, as the install page puts it.
  - `Script at URL has no @version` (`NO_PROBED_VERSION`).

The probe response may be a bare `.meta.js` or a whole `.user.js` —
managers accept either at an `@updateURL`, and `parseHeader` reads the
metadata block wherever it sits.

Split across two modules so display code stays off the fetch stack:
`src/version-probe.ts` is pure (target, stored result, staleness, types) and
is what `script-display.ts` / `collections.ts` / `script-details.ts`
import; `src/extension/version-probe-fetch.ts` does the fetching and is reached
only from `script-updater.ts`.

## Version comparison

`src/version-compare.ts`, pure and unit-tested:

- Dot-separated segments; numeric pairs compare as numbers (`1.10` >
  `1.9`), anything else by code-unit order.
- Missing trailing segments read as `0`, so `1.2` and `1.2.0` are the
  same version.
- An optional `-prerelease` tail sorts below its release (`1.0-rc` <
  `1.0`), and between prereleases the shorter prefix is lower.
- Always returns an ordering — there's no "incomparable" verdict,
  because every caller has to pick newer / older / same anyway.

`versionRelation(loaded, other)` is the display-facing wrapper. It
returns `unknown` when either side has no `@version`: with nothing to
compare, "same" would be a lie.

## What the user sees

### Collections page

A magenta **OUTDATED** chip after the script's name shows when a probe
found a newer version; hovering gives the version and the URL
(`updateChip`, `outdatedHint` in `script-display.ts`).

- **On a script's row, it links to the script page**, in a new tab as
  the script's name does. So does the row's `UPDATE AVAILABLE` chip. The
  page shows both versions, and offers `DIFF` and `Install…` or
  `Update`.
- **A chip, not a status**: the Status cell still shows how the script
  runs, so an outdated script logging errors still shows `ERROR`.
- **The same place as `UPDATE AVAILABLE`**, the teal chip for a newer
  copy an Update would load. A script gets one or the other:
  - A pending copy (`pendingUpdate`) wins, since it may be the newer
    version.
  - So does a local file's edit: the page's disk check
    (`markFileChanges`) hides the OUTDATED chip beside its own.
- **Only a running script** gets one: an `invalid` row keeps its probes
  but shows no chip.
- **Also shown** after the Location on the script page, after the
  location in the other-versions table, and as the versions menu's
  pill.
- **The Log entries** are plain `info`, with no `state`.
- Running *ahead* of the published version is normal for a local edit,
  so it gets no chip — only a details row.
- A probe *failure* isn't a status either, which is why the details row
  is load-bearing rather than supplementary — see the viewer section
  below.

### Script viewer

Under the `Version` row, two rows for the probe: the download URL, then
`Version at URL` under it.

- The URL row's label is `Download URL`, or `Update URL` when that is the
  only one the script has. It names the header, so the version row's
  label can stay short.
- **The probe only gets rows when it has something to say**, so any row
  present is one to act on. It gets none when its version matches ours
  **and** the latest check succeeded, the expected state of an up-to-date
  script.
- Otherwise, each of these earns a row:
  - **The versions differ** (`newer` / `older`).
  - **Ours is a local edit of theirs** (`edited`): our `@version` is
    theirs plus a `-local` tail, the mark a local copy gets (see
    [local-copy.md](local-copy.md#the--local-suffix)). By the
    prerelease rule alone their release would rank *above* us and the
    copy would read OUTDATED against the version it was copied from.
  - **Exactly one side declares a `@version`.** We can't rank them, but
    "they publish 2.0 and we declare nothing" is still a difference
    worth seeing. The `Version` row above then reads `<none>`, so both
    halves of the comparison are on screen.
  - **The latest check failed**, whatever the version says — see below.
- **Any probe carrying an `error` keeps its row**, because this row
  and a Log entry are all that show the failure: probes run downstream of
  the refresh and can't set a status or a `refreshError` (see
  `runVersionProbes`). Two shapes of that:
  - never resolved a version at all — a permanently broken
    download URL, which would otherwise read as up to date;
  - resolved one earlier and is failing now — the host went away after
    a good check, which is the more common way this breaks.
- Value and tooltip split by which of the two is the news:
  - versions differ → value `2.1 (Newer)` / `1.0 (Older)`.
  - a local edit → value `2.0 (Base of this local edit)`.
  - only they have a version → value is the bare number, no qualifier.
  - versions agree, check failed → value is the error, tooltip reads
    `Last known version: 2.0`.
  - no version at all → value is the error.
  - The tooltip reads `Last check failed: …` whenever there's an error
    the value isn't already showing.
- An error shown as the value is red, like the Status row's errors,
  except for a missing `@version`: that script was read.
- The `(Newer)` case is highlighted; nothing else is — an upstream we
  can't rank is not "newer".
- **The URL row's text and tooltip show the URL decoded.** Its copy
  button gives it with its `%` escapes, as the Location row's does.
- **A `(Newer)` probe is tinted like the OUTDATED chip**, in a lighter
  magenta: the URL, and the version under it.
- **Buttons after the value**, when the versions differ:
  - `DIFF` opens the compare page with that URL as the preview side
    (`compare.html?preview=<url>&other=<id>&as=<update|download>`),
    labeled with the row's own label.
  - `Install…`, on a `(Newer)` row only, opens the install preview for
    the URL. It installs as another copy: the copy on screen keeps
    updating from its own location.
  - Only a `.user.js` ever has a version here, so there is always a
    script to open.

Preview mode shows no probe rows. A not-yet-installed script hasn't
been probed, and rendering a row would imply we had checked.

## Deliberately not built

- **Auto-update from a probed URL.** That's the "report, never follow"
  rule above.
- **Probing our own source.** The refresh already covers it.
- **Notifications.** The status is the surface; a script being one
  version behind isn't worth interrupting anyone.
