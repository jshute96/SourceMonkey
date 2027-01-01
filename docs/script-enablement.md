# Script enablement

How SourceMonkey keeps one copy of each script active, and which copy
it offers when none is.

- Toggles: [`src/extension/script-enablement.ts`](../src/extension/script-enablement.ts)
- Which copies compete: [`src/extension/copy-rivals.ts`](../src/extension/copy-rivals.ts)
- Preference order: [`src/extension/copy-preference.ts`](../src/extension/copy-preference.ts)
- Active times: `writeEnablement` in [`src/extension/script-store.ts`](../src/extension/script-store.ts)
- "Copies of one script" means what [script-identity.md](script-identity.md)
  says: the same location, or the same `@namespace` + `@name`.

## Terms

- **Enabled**: one flag, the script's own or its collection's.
- **Ticked**: the copy's own flag is on, whatever its collection's is.
- **Active**: the copy's own flag and its collection's flag are both on,
  so it fires on the pages it matches.
  - Whether it loaded (`ok` or `invalid`) doesn't count here.
  - Nor does [the global switch](#the-global-switch): it stops active
    copies running without changing which copies are active.
  - A copy whose collection is gone, or is
    [missing from the collection index](storage.md#collections-missing-from-the-index),
    is never active.
- **Running**: actually running in a page. A copy can be active without
  running anywhere: no page it matches is open, it failed to load, or
  the page hasn't reloaded since.

## The invariant

In normal use, at most one copy of a script is active.

- Every action that makes a copy active turns the other active copies
  off.
- **Ctrl/Cmd-click** opts out, on any enable checkbox or the "Enable
  all" button. It changes only what was clicked, so two copies can be
  active together on purpose (say, two `@match`-disjoint edits).
- A copy in a disabled collection is never turned off by a copy
  elsewhere. It isn't active, and its flag is the person's intent for
  when that collection comes back.
- **Inside one collection, at most one copy of a script is ticked**,
  even while the collection is disabled. So turning it on later starts
  one copy, not two.
  - Ticking a copy in a disabled collection (a click, an install, a
    local copy or a move into it) unticks the other ticked copies of
    its script in that collection.
  - It turns off nothing elsewhere, so the copy that runs now keeps
    running. A collection view acts on what it shows: changes in an
    enabled collection reach the other enabled ones, and changes in a
    disabled collection stay in it.
  - The exception is a pick from the list of every copy (the versions
    menu, the script page's Other versions panel). There, picking a
    copy in a disabled collection turns every other copy off, so the
    script stops running until that collection is turned on.
  - The rules are in `copy-rivals.ts` (see [The rules in code](#the-rules-in-code)).
  - A refresh that finds a new file in a disabled collection follows
    the same rule (see [New copies](#new-copies)).
- An sm-dev run's test collection is left out both ways (see
  [script-identity.md](script-identity.md#enabling-is-exclusive-disabling-is-not)).
- A refresh checks only files it finds for the first time. One whose
  `@name` changes to match another ticked copy's stays ticked; the next
  enable of either sorts it out.

### Where it applies

- Script checkboxes: the collections page, the viewer (controls row and
  "Other versions" panel), the toolbar popup. A copy in a disabled
  collection keeps a working, dimmed checkbox.
- The versions menu in the popup and on the collections page
  ([script-identity.md](script-identity.md#the-versions-menu)).
- Collection toggles: the collections page, the popup's collection
  menu.
- "Enable all" on the collections page.
- Installs, local copies and moves
  ([script-identity.md](script-identity.md#enabling-is-exclusive-disabling-is-not)).
- sm-dev's `script enable`, `collection enable`, `install` and `move`.
- Adding a collection, and a refresh that finds a new file (see
  [New copies](#new-copies)).

### The rules in code

`src/extension/copy-rivals.ts` holds them, for every path that turns a
copy on or brings one in:

- **Taking over** (`copiesToTurnOff`): a copy someone ticks in a
  collection view, installs, copies or moves wins.
  - In an enabled collection, every other active copy goes off.
  - In a disabled collection, only the other ticked copies in that
    collection go off, so the copy that runs now keeps running.
  - Used by the checkboxes on the collections page, in the popup and in
    the script page's controls row, and by installs, local copies,
    moves and sm-dev's `script enable`, `install` and `move`.
- **Picking from the versions list** (`copiesToTurnOffFromVersions`): a
  copy picked from a list of every copy.
  - In an enabled collection, as taking over: every other active copy
    goes off.
  - In a disabled collection, every other ticked copy goes off,
    wherever it is. The list shows every copy, so the pick names the
    one wanted, and the script stops running until that collection is
    turned on.
  - Used by the versions menu and the Other versions panel.
  - `copiesToTurnOffFrom` picks between the two by where the click
    came from (`EnableFrom`).
- **Yielding** (`copiesThatKeepOff`): a copy a refresh or an import
  brings in loses to one already there.
  - An active copy elsewhere, or a ticked copy in its own collection,
    keeps it off.
  - Used by refreshes, imported new scripts, and an import that turns
    an existing script on.
- Collection toggles and "Enable all" use `otherActiveCopies` from the
  same module.
- An sm-dev run's collection is left out of all of them.

### Decided at write time

Which copies to turn off is decided inside the store's write lock, from
their stored state at that moment (`writeEnablementFrom` in
`script-store.ts`).

- Two quick clicks on two copies: the second one's write waits for the
  first, sees that copy on, and turns it off.
- Which copies are related comes from the worker's index of the rows
  (by location and by `@namespace` + `@name`), looked up before the
  lock. Only those copies are re-read inside it.
- The viewer's versions table passes every copy it shows, so a click
  there turns off the copies it showed as turned off.

### A copy that can't run

A copy that becomes active (an install, a local copy, a move, a
collection turned on, "Enable all") may have landed `invalid`. It
still turns the other copies off, working ones included.

- **One rule everywhere.** It is the copy asked for, as with a click on
  its checkbox. Leaving a working copy on beside it would make two
  active copies, and each retry of a failing local copy one more.
- **Nothing runs until it is fixed.** The page shows it as invalid, and
  once a refresh loads it, it runs without another click.

### Turning things off

- **Unchecking a script** turns off only that copy. Nothing is
  promoted in its place.
- **Turning a collection off** brings back what its copies displaced
  (see [Bringing copies back](#bringing-copies-back)).
- **"Disable all"** turns every script in the collection off.

## The global switch

One switch turns script injection off, from the toolbar popup's header, the
collections page's, and a button on the welcome page (`src/welcome.html`).
Its code is in `src/extension/scripts-switch.ts`.

- **Stored** as `smScriptsOn` in `chrome.storage.local`: `false` when
  off, absent when on. Written by the worker (`setScriptsOn`).
- **It overrides the other switches without changing them.** Each
  collection and script keeps its own flag, and turning the switch back
  on brings back exactly what ran before.
- **sm-dev's test collections follow it** too, as they follow their own
  collection switch, so it can be part of testing in a browser a run
  started.
- **Manual scripts ignore it**: they run only on request, and the
  popup's **Manual script: Run now** still works.
- **Where it applies**: the collection rows the registration sync reads
  (`asSynced` in `injector.ts`) and the match index's page-load matches
  (`findMatchesForUrl`).
  - Off, every collection reads as off, so its scripts are
    unregistered and no page load expects them.
  - The match index reports every collection as changed
    when it turns over, and the sync reconsiders them all when it reads
    a value other than its last.
  - The collection fingerprints in the registration record are taken
    through the switch, so a worker that restarts after a change syncs
    those collections.
- **Reloads with only or without one script** need that script
  registered, so they are grayed while the switch is off.
- **The toolbar popup**: [status-popup.md](status-popup.md#the-global-switch).
- **The collections page**: the switch sits in the header bar.
  - While it's off, a yellow banner above the Add field says so, with a
    **Turn on** button.
  - Every collection dims, as a collection that's off does, but its
    switches and checkboxes stay usable.
- **Collections' own switches** are drawn as switches on both pages
  (`.switch` in `styles.css`): a checkbox with `role="switch"`. Script
  rows keep checkboxes.

## Pauses on install and update

Some installs and updates turn the global switch off, until the user turns
it back on (`src/extension/install-pause.ts`).

| Reason | When | Turns off |
|--------|------|-----------|
| `preloaded` | A new install with data already in storage | The switch, and each collection |
| `admin`, `sideload` | Each install and update of a copy that Chrome reports as installed by a policy or by other software | The switch |
| `update` | An update from a version before `PAUSE_UPDATES_FROM_BEFORE` | The switch |

- The first row that applies is the one used.
- **The trigger** is `chrome.runtime.onInstalled`, whose event has the
  reason and the previous version. The install type comes from
  `chrome.management.getSelf()`, which needs no permission.
- **Unpacked copies never pause** (`development`): reloading one sends
  `install` again. sm-dev and the tests use unpacked copies.
- **No stored value prevents a pause.**
- **`admin` and `sideload` copies are also [blocked](#blocked-copies)**, so
  turning the switch back on doesn't run scripts there.
- **Data in storage** means the `firstRunComplete` flag, a collection or a
  script. It's checked before the first-run code sets the flag.
- **`preloaded` turns collections off** with the plain flag write
  (`setCollectionEnabled`), which doesn't bring back other copies of their
  scripts.
- A script can still run in a page that loads just after an update, before
  the switch goes off.

### Uninstalling on install and update

After the pause, `uninstallOnInstall` uninstalls the extension when all of
these are true:

- The event is an install or an update.
- Chrome reports the install type as `admin` or `sideload`.
- The platform and language settings are a combination that looks like
  a bot install (`isBotInstall` in `src/extension/install-block.ts`).

How it works:

- **Stored data doesn't matter**: a copy with scripts is uninstalled too,
  which deletes them.
- **A copy the user installed can match too.** Chrome changes the install
  type of an installed copy when a policy or other software later adds the
  same extension, so the next update uninstalls it.
- **It uses `chrome.management.uninstallSelf()`**, which needs no
  permission and shows no prompt.
- **Chrome doesn't let an extension that a policy installed uninstall
  itself.** Such a copy stays installed, [blocked](#blocked-copies) from
  running scripts, and tries again on the next update.
- No page opens when Chrome accepts.

## Blocked copies

Installing SourceMonkey by a policy or by another program isn't supported.
Such a copy never runs scripts (`isInjectionBlocked` in
`src/extension/install-block.ts`).

- **Which copies**: Chrome reports the install type as `admin` or
  `sideload`, on any platform.
- **Unpacked copies aren't blocked**: Chrome reports `development` for
  them, including the ones sm-dev and the tests load.
- **No stored value lifts it.** The check asks only Chrome, once for each
  worker or page.
  - If Chrome doesn't answer, the copy isn't blocked, and the next check
    asks again.

### What is blocked

Each way to start a script checks the block:

| Way to start a script | What happens in a blocked copy |
|---|---|
| Page loads, from scripts registered with Chrome | The sync treats every collection as off, so it registers no scripts and unregisters any it finds. `applyPlan`, which makes all registrations, checks the block again. |
| A registered script asking the worker whether to run (`handleCheckPending`) | The worker tells it not to run. This includes reloads with only one script. |
| **Run now** on a manual script | The run is refused with an error (`tryManualRun`). |
| Injecting code into an open page (`executeManualRun`) | Throws an error. Manual runs and the fallback for sandboxed pages use this. |

A new way to start a script needs to use one of these, or call
`isInjectionBlocked` itself.

**A normal copy can become blocked**, when a policy or another program adds
the same extension later:

- Its scripts stay registered until the worker next starts and syncs.
- Until then, a `document-start` script that doesn't ask the worker first
  can still run.
- Scripts already running in open pages keep running until those pages
  reload.

### What the pages show

A red "Script injection is blocked." banner says why, and how to get a copy
that runs scripts. No other notice about running scripts matters until
that's fixed, so this banner replaces them:

- **The popup** shows it in place of everything below the header.
- **The collections page** hides the suggested scripts, and its banners about
  Chrome settings to turn on and collections that couldn't be saved. The
  collections stay listed.
- **The welcome page** shows it in place of the script injection status and
  its **Turn on** button, and hides the banner about allowing user scripts
  in Chrome's settings.
- **The script install page and the pages for installed scripts** show it at
  the top. Everything else on them stays, and scripts can still be installed.
- **The toolbar tooltip** has `Script injection is blocked.` as its only
  status line.

The [global switch](#the-global-switch) in the header of the popup and the
collections page is disabled.

## Active times

Each copy records when it last became active and last went inactive:
`activeSince` and `inactiveSince`.

- Kept in one storage key, `enablementTimes` (script id → times), not
  on the script rows. A collection toggle changes the times of every
  copy in it, and stamping them on the rows would rewrite each full row,
  bodies included.
- Removing a script or a collection drops its entries. The membership
  check on each collections-page render drops any left behind for rows
  that no longer exist.
- Stamped by `writeEnablement`, the one store write behind every enable
  change: it compares active state before and after, and stamps each
  copy that changed. A refresh's new copies are stamped too
  ([New copies](#new-copies)).
- **One time per change.** Everything a change activates or
  deactivates gets the same timestamp. So when A displaces B,
  `B.inactiveSince === A.activeSince`.
  - An install or move is two writes: the row lands, then the sweep.
    The sweep re-stamps the new copy (`started`) so the two times
    still match.
  - Each stamp is later than the previous one in the same context, so
    two writes in one millisecond never share a time.
- Rows written before this existed have neither. That gives no signal,
  and the tiebreakers below decide.

## Turning a collection on

- Each ticked copy in it turns off the other active copies of its
  script in other collections (see
  [A copy that can't run](#a-copy-that-cant-run)).
- Two ticked copies of one script inside the collection both stay
  ticked, as their own boxes say.
  - They come from a Ctrl/Cmd-click, which skips the rule that keeps
    one ticked copy per collection, from a refresh that changed a file's
    `@name` to match another's, or from rows stored before that rule.

## New copies

Copies a collection's scan finds for the first time. Settled inside the
refresh's write (`settleNewCopies` in script-store.ts), so they never
register first and get turned off after.

- **Adding a collection** counts as turning it on: each new active copy
  turns off the other active copies of its script elsewhere, stamped
  with one time, so turning the new collection off brings them back.
- **A later refresh** that finds a new file: if its script already has
  an active copy (here or elsewhere), the new copy lands unticked and
  the active one stays active. Otherwise it lands ticked, as before.
  - A ticked copy in the same collection counts even while that
    collection is disabled.
- Two new copies of one script in the same scan: only the first by
  `@version` (highest), then location, stays ticked.
- The full scan for copies elsewhere runs before the refresh takes its
  lock; inside it, only those rows are re-read.
- Installs and moves of single files have their own sweep
  ([script-identity.md](script-identity.md#enabling-is-exclusive-disabling-is-not)).
- The collection flag and every change land in one write.

## Bringing copies back

When a collection is turned off, each of its active copies A brings
back each copy B that:

- is unticked, in an enabled collection;
- went inactive at the moment A became active
  (`B.inactiveSince === A.activeSince`): A displaced it, and it hasn't
  been active since;
- and no other copy of the script is still active.

Notes:

- This applies whatever activated A: the collection toggle, a
  checkbox, an install. What matters is that A displaced B.
- A copy B that was active again in between has a later
  `inactiveSince`, so it stays off. The person has touched it since.
- Unchecking A on its own doesn't do this. Turning a single copy off is
  an ordinary thing to want.
- A later sweep by A (a re-enable through sm-dev, say) re-stamps
  `A.activeSince`. Copies A displaced before that no longer match, so
  they aren't brought back.

## "Enable all"

The collections page's bulk button. It works while the collection is
off too, dimmed like the script boxes there.

- Turns on **one copy per script** in the collection, the first by the
  [in-collection order](#within-one-collection). Other copies of that
  script in the collection go off.
  - That includes a second copy someone Ctrl/Cmd-clicked on.
- Each copy turned on then turns off the script's active copies in
  other collections. Not while this collection is off: then only its
  own boxes change, as a click on each would.
- The button reads "Disable all" (`−`) once every script has a copy
  on, counting copies of one script together.
- Ctrl/Cmd-click turns every script on, with no sweep.

## Preference order

Two orders, in `copy-preference.ts`.

### Within one collection

`compareInCollection`, used by "Enable all":

1. Most recently active: an active copy first (later `activeSince`
   first), then by latest `inactiveSince`. No times = no signal.
2. Highest `@version` (`compareVersions`); a copy without one last.
3. Location (`fileUrl`), lowest first.

### Anywhere

`comparePreferred`, used by the popup:

1. Closest to active:
   - in an enabled collection (only its own box is off);
   - ticked in a disabled collection;
   - unticked in a disabled collection.
2. Most recently active, as above.
3. Collection name, lowest first.
4. The in-collection order.

## The popup's copy

The toolbar popup lists one row per script
([status-popup.md](status-popup.md)). When no copy of a script is
active or running on the page, it shows the first by
`comparePreferred`.

- So the copy someone just turned off is the one they see, and can
  turn back on from the same row.
- Only copies whose rules match the page are considered.
- An `invalid` copy can be the one shown. Its `Invalid` pill says that
  turning it on won't make it run.

## Limitations

- **Removing a copy brings nothing back.** Only turning a collection
  off does.
- **A fresh install that displaced nothing has no `activeSince`**, nor
  does a move into an enabled collection.
- **Moving a copy out of an enabled collection** into a disabled one
  doesn't stamp `inactiveSince`.
- **A copy that appears mid-write is missed.** One installed between
  an enable's lookup of related copies and its lock isn't turned off.
- Every enable runs in the service worker, under the store's one lock
  ([worker-writes.md](worker-writes.md)), so enables from different
  pages no longer race, and the active-time stamps come from one
  context.
- **The collections page's tooltips don't mention Ctrl/Cmd-click.** The
  viewer and the popup do, where other copies match the page.
