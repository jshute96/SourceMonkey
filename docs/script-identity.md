# Script identity and other versions

How SourceMonkey decides that two installed rows are *the same script*,
and what the UI does with that.

- Lookup: [`src/extension/script-identity.ts`](../src/extension/script-identity.ts)
- Panel: [`src/extension/related-versions.ts`](../src/extension/related-versions.ts)

## Three separate notions, deliberately

- **Record identity** — the stored row's UUID. Ours alone. Minted by
  `crypto.randomUUID()`, kept stable across refreshes by looking the
  row up by `relativePath` (see [storage.md](storage.md)). Nothing in
  this doc changes it.
- **Same URL** — the canonicalized absolute location matches. Literally
  the same bytes.
- **Same identity** — `@namespace` + `@name` match. The userscript
  ecosystem's conventional unique ID.

A script can be all three at once, or only one.

## Same URL

- Key: `canonicalCollectionInput(script.fileUrl)`.
- **`fileUrl`, not `relativePath`.** A script inside a directory,
  manifest, or repo collection stores a path relative to its collection root.
  That shares no text with the full URL the same script carries when
  installed standalone, so comparing `relativePath` can never match a
  collection copy against a single-file copy.
- `fileUrl` is the absolute form the load pipeline already builds for
  every collection kind — `scriptFileUrl` in
  [`src/extension/directories.ts`](../src/extension/directories.ts) resolves manifest
  entries against the manifest URL, joins directory entries onto the
  collection root, and maps GitHub dirs to raw URLs.
- `canonicalCollectionInput` collapses a `file://` URL to its bare path, so
  a directory collection's `file://` URL and a container row's bare path
  land on the same key.

### Display is unaffected

- A collection copy still **shows** its relative path — that is the
  name the user recognizes from the collection's own listing.
- Only the comparison uses the absolute form. The row's tooltip carries
  it, per [names-and-paths.md](names-and-paths.md).

## Same identity

- Key: `@namespace` + `@name`, trimmed, joined by a NUL, spelled `\u0000`.
- This is the convention, not our invention:
  - Greasemonkey documents `@namespace` as the value that, combined
    with the name, forms a unique identifier.
  - Violentmonkey derives an internal `uri` from the pair —
    `<namespace>\n<name>\n` with a custom `-<hex>` escape (not
    percent-encoding), and it appends its own generated id when both
    parts are empty (`getNameURI`, `src/background/utils/script.js`).
  - Tampermonkey mints a UUID per installed entry, but decides
    install-vs-update on the pair. `docs/cross-manager-testing.md`
    relies on exactly this to find existing TM scripts.

### Rules and their reasons

- **No `@name` → no identity match.** With nothing to key on we decline
  rather than fold every nameless script together.
- **A missing `@namespace` is the empty namespace, not a decline.** Two
  scripts that both omit it and share a name are treated as the same
  script. That is the convention's known weak spot; diverging from it
  unilaterally would make our answer differ from the one the user sees
  in Tampermonkey.
- **Exact comparison after trimming.** No case folding, no URL
  normalization of the namespace — for the same reason.
- **The separator is spelled as the escape `'\u0000'`, never as a literal NUL byte.**
  A raw NUL makes `grep` treat the whole source file as binary and
  print nothing for every match in it.

## `findRelatedVersions`

Returns three things.

- **`sameLocation`** — rows at this URL.
- **`sameIdentity`** — rows that are this script but somewhere else.
  **Disjoint** from `sameLocation`: a row matching both is listed once,
  under location, the stronger claim. Its `sameIdentity` flag still
  reports the second relationship.
- **`installOptions`** — the entries of the install page's dropdown,
  present only when the location is a single-file input:
  - the built-in default for the location's scheme first, then every
    other container in page order — see
    [The "Install into" dropdown](#the-install-into-dropdown);
  - each marked `installed` when a `sameLocation` row already sits in
    it;
  - `collection: null` on the default means it does not exist yet.

Both lists sort by collection display name, then location, so the panel is
stable across renders.

## The panel

One table shape, both pages. What differs is only which actions each
row offers, which the caller supplies as callbacks.

| | Details page | Preview |
|---|---|---|
| Heading | Other versions of this script | none — the banner line above the table is the heading |
| Current row | highlighted, **(this page)**, not a link | — |
| Nothing installed anywhere | can't happen — its own row is always there | no panel at all |

Sections, each its own `<table>` under a bold heading:

- **This URL** — copies installed from the location on screen.
- **Same script from a different URL**, with a normal-weight gloss
  naming the match.
- **Install another copy of this script** — the install offer, preview
  only. See [the offer section](#the-install-offer-section).

The panel sits at the top of the page, under the title and above the
controls row — which copy you are looking at comes before anything that
acts on it. Green card rather than the gray of the details panel
further down: this is the one carrying live controls, so it has to read
as a different kind of thing at a glance. On a preview whose script is
already installed, the panel and the "already installed" banner are
drawn as one box.

### Folding it away

- A **triangle in the panel's top-right corner** folds the whole green
  box down to its heading line, and back.
- Details page only — the preview has no heading to fold into.
- Folded, the rows are **not drawn** rather than drawn and hidden:
  hidden rows would still be found by the keyboard walk and by the
  repaint's focus bookkeeping.
- **Open by default, and a fold lasts only for the page.** Module
  state, not storage: switching copies happens in place, so the fold
  survives that; a reload or another tab starts open. Nobody sets this
  on purpose, so it shouldn't follow them around.
- **A panel that appears opens**, whatever the fold said earlier on the
  page — a local copy or an install has just given the page a second
  row, and that row is the thing to look at.
- The **message line stays above the fold.** A refresh that just failed
  is the one time-sensitive thing in the panel, so folding must not
  hold it back.
- The toggle is restored after an unasked-for repaint, the same way a
  focused row is — it is where a fold parks focus.

On the details page, clicking a row anywhere that isn't a control opens
that copy **in place**: new history entry, same table. The row is the
control — `role="link"` and `tabindex="0"` with Enter / Space, and
Ctrl/Cmd- or middle-click for a new tab. Up / Down walk the table row by
row, and focus stays on the row you selected. The panel is anchored to
the script the page was opened with, so selecting a copy moves only the
highlight and never re-files the rows; the controls-row toggle keeps
sweeping from the copy on **screen**. See
[script-viewer.md](script-viewer.md#switching-copies-in-place).

### Enabling is exclusive; disabling is not

This section covers the viewer's checkboxes and installs. The rule as
it applies everywhere (collections page, popup, collection toggles,
"Enable all"), and the active times behind it, are in
[script-enablement.md](script-enablement.md).

The rule applies to **every** enable checkbox the viewer shows: each
panel row, on the details page and the preview alike, and the
controls-row toggle at the top of the details page. `enableChanges` +
`otherActiveCopies` are shared by all of them, so they cannot drift.
The controls-row toggle has no table around it to read the copies from,
so it runs its own lookup; if that read fails it still writes the copy
the user clicked rather than blocking on something it needs only for
the *other* rows.

- **Clicking an unchecked box enables that copy and disables every
  other copy that is active** — across both sections, since the point
  is that one copy of this script runs, not one per section. Two
  enabled copies at one URL both register and both run, which is almost
  never wanted.
- **Clicking a checked box just disables it.** That leaves none active,
  which is an ordinary thing to want, and there is no other copy that
  should be promoted in its place.
- **Installing counts as enabling.** A fresh install lands enabled, so
  it sweeps the other active copies off on its way to the new script's
  page. So does a **local copy** ([local-copy.md](local-copy.md)): the
  copy the user just made for editing is the one they want active.
  - Both Install controls do it — the preview's header button and the
    panel's offer section.
  - And so does the collections page's **Add** field, which previews any
    single-file location the user types rather than adding it directly.
  - **Copies in other collections go off only when the new copy is
    active**: its container collection must be enabled. In a disabled
    one, it unticks only the other ticked copies in that collection.
  - **Even when the new copy landed `invalid`**: it is the one asked
    for ([script-enablement.md](script-enablement.md#a-copy-that-cant-run)).
  - **A duplicate Install doesn't sweep.** Nothing new landed, so
    nothing was enabled; the message says the script is already
    installed and the panel in the same box is where to choose between
    copies.
  - **Fails open, and never blocks the navigation.** A sweep that
    can't run — or whose write fails — is not reported: the install
    itself succeeded, and the panel on the page it lands on shows the
    real enable state.
  - No ctrl/cmd opt-out here: the modifier belongs to the checkboxes,
    where the sweep is the whole effect of the click. Two copies that
    really are meant to run together are one checkbox away on the page
    Install lands on.
- **One sweep for a copy newly ticked.** Install, local copy, a move,
  and sm-dev's `script enable`, `install`
  and `move` ([sm-dev-managers.md](sm-dev-managers.md)) all call
  `turnOffOtherCopies` (`script-identity.ts`).
  - A run's test collection is left out both ways: the run keeps its
    scripts off other tabs itself, and only the run changes them.
  - A copy that lands in a disabled collection unticks only the
    other ticked copies in that collection (see
    [script-enablement.md](script-enablement.md#the-invariant)).
- **A copy under a disabled collection is spared** by a copy
  elsewhere. It isn't active, so it isn't competing. Turning it off
  would silently destroy the user's stored intent for whenever they
  re-enable that collection.
  - A copy in the same disabled collection is the exception: the
    collection keeps one ticked copy of the script, so turning it on
    later starts one.
- **A copy under a disabled collection keeps a working checkbox**,
  dimmed, with a second tooltip line saying it won't run.
  - The panel lists every copy, so ticking it turns every other copy
    off, wherever it is (`copiesToTurnOffFromVersions`). The script
    stops running until that collection is turned on. The versions menu
    does the same.
  - The viewer's controls-row toggle and the collections page act on
    one collection: ticking there changes only that collection's copies
    ([script-enablement.md](script-enablement.md#the-rules-in-code)).
- **Ctrl/Cmd-click opts out** and toggles only that box, for the rare
  case where two copies really are meant to run together (say, two
  `@match`-disjoint edits of one script). Read from the `click` event,
  not `change`, which carries no modifier state; keyboard activation
  fires a click too, with the modifier simply false.
- The action takes the whole list of changes at once, so the caller
  applies them as one batch and one rejection reverts the clicked box.
- **The panel repaints after the write, on success as well as failure.**
  Each row's handler closes over the row list as it was drawn, so
  without it the *second* click would compute "the others" from
  pre-first-click data and sweep nothing — two enabled copies, the
  exact state the rule exists to prevent. Leaving it to
  `storage.onChanged` is not enough: a preview has no such listener,
  and a batch that turns out to be a no-op writes nothing and fires no
  event.
- **The write decides again.** An enable that turns other copies off
  goes through `enableWithin` (`script-enablement.ts`), given every
  copy in the panel. Inside the store's write lock it turns off each of
  those that is active in storage at that moment, since a write that
  landed after the panel was drawn may have changed which (see
  [script-enablement.md](script-enablement.md#decided-at-write-time)).
- **The whole batch is one write**, not a loop of `setScriptEnabled`:
  it lands as a single `chrome.storage.local.set` and fires one
  `storage.onChanged`. A loop
  fired one per copy, and each one rehydrated the viewer from a
  half-applied state — the Enabled checkbox visibly flipped back and
  forth as the batch went through. It also spares the background worker
  a registration sync per copy.
- **The whole batch paints before the write.** The browser flips the
  box that was clicked; `paintEnabledOptimistically` catches up the
  rest — the other rows and the page's own toggle — in the same task.
  A radio-button pair that flips one box now and its partner after a
  round trip through storage reads as a bug. Purely cosmetic: nothing
  reads it back, and the repaint that follows draws from stored state,
  so a failed write corrects itself.
- **One tooltip, both surfaces**: *Enable this script*, as the
  collections page and the popup have it, with a second line when the
  parent is off. `enableTitle` in `src/extension/solo-click.ts` builds
  it for every surface, from `ENABLE_TITLE` in `src/script-display.ts`,
  so no surface can drift. It does not
  name the copy — the Collection and Location cells are an inch to the
  right — and it does not swap to "Disable" when checked, which would
  make one control read two ways for no gain.
  - *(Ctrl-click for multi-enable)* is appended only where the sweep
    can actually fire. It matters most on the controls-row toggle,
    whose effect on other copies is otherwise invisible from where it
    sits, so `paintRelatedVersions` adds it once the lookup it needs
    has run.
  - **The app names one key, the one this machine has** — *Cmd* on a
    Mac, where ctrl-click opens the context menu and the handler takes
    `metaKey` instead. These docs write "Ctrl/Cmd" because they
    describe every platform at once; a message on screen would be
    telling half its readers about a key their keyboard doesn't have.
  - **The accessible name carries what the tooltip drops.** A panel
    row's checkbox is the only content of its cell, so it has no name
    from markup at all, and rows all announcing "Enable this script"
    would be indistinguishable — where a sighted user simply reads
    across to the Collection cell.

### Which actions each section gets

- **A refetch button on every row in the installed viewer**, both
  sections, the current script's own row included. The refetch is
  per row — each copy re-reads from its own collection — so a
  `sameIdentity` row refreshes as well as a `sameLocation` one, and a
  row the page marks `update available` always has the button that acts on
  it. Duplicating the control at the top of the page is fine: a table
  where one row lacks the control its neighbors have reads as though
  that row could not be refreshed.
  - **A preview offers Update on `sameLocation` rows only.** Each
    button is the same per-row refetch, but a preview is about the URL
    on screen, so Update means "bring this copy up to what you are
    looking at" — a `sameIdentity` row would refetch its own, different
    upstream, and offering that here would read as though it were the
    same thing.
- **The label is Update / Update all**, because the call is the same one
  the page's own control makes (`updateScript(id, 'manual', 'force')`).
  Another name would read as another operation.
  - **The two modes look different.** Installed rows carry the
    circular-arrow glyph with no text, so Update's name lives in the
    tooltip; a preview's rows keep the word **Update**.
  - Why: a preview fetches nothing. The file is already downloaded and
    on screen, and the button decides whether to write it over that
    copy — so the refresh arrow would promise a round trip that never
    happens, and would make the row look like the installed case it
    isn't.
  - The `…all` button in the header follows the same split, and in the
    installed case keeps its words beside the glyph: "all" is the whole
    difference from a row's button, and no arrow says it.
- **The …all button** sits in the first table's header row, in the
  actions column, and appears only when more than one row is
  refreshable. Same call as a single row's, with every refreshable id
  — the whole panel in the viewer, the same-URL rows in a preview.
  - **It spans the removal and actions columns**, so it ends flush
    with the table's right edge, over the refetch buttons. It is the
    table's own control, not a column heading — the removal column has
    no heading of its own either way.
    - Any width it needs beyond the refetch column goes to the removal
      column, whose cans right-align, so each can stays beside its row's
      refetch button.
- **Install**, only in the offer section — with the dropdown that picks
  where — and only when the caller passes an `install` action. Two
  callers decline:
  - the **installed page**, where an Install would add a second row for
    a file already installed, and two enabled rows at one URL inject
    the script twice;
  - an **invalid preview**, which has already said the file cannot be
    installed and hidden its own Install button.
- **A trash can on every row**, in its own column left of the refetch
  button (the order of the controls row above) — same glyphs as the
  collections page's per-script remove.
  - Tooltip *Uninstall this version of this script*, or *Delete …* for
    an imported or scratch script (see
    [script-viewer.md](script-viewer.md)). On the copy on screen it
    asks for confirmation first.
  - **Two glyphs, not one**: a plain can for a row that only drops
    SourceMonkey's record, and a can badged with a disk (in red) for a
    local copy, whose button deletes the file too. Both come from
    `src/extension/delete-icon.ts`; see [local-delete.md](local-delete.md).
  - **Live only for scripts in a container collection** (a scripts
    collection — the built-in *Scripts from …* defaults or one the user
    made), which the user installed one at a time.
  - **Disabled elsewhere**, with the tooltip *A script from a **directory**
    collection can only be uninstalled by removing the collection* — or
    ***manifest** collection*, per `collectionHasManifest`.
    - These docs call the whole family "collection collections", but that
      phrase appears nowhere a user can see it, and this message is the
      first that needed a name for them. *Directory* and *manifest* are
      the words the collections page already uses for how a collection was
      added, so they are the ones a user can act on. A GitHub repo or
      `/tree/` collection is a directory of scripts too, and reads that way.
    - Shown-but-disabled rather than hidden: a ragged column would give
      no clue why some rows can be removed and others can't. Removing
      such a copy wouldn't stick anyway — the collection's next refresh
      scans it straight back in.
  - **A row whose collection dangles gets the live button.** An orphan is
    the thing a user would most want to clear out, and nothing will
    scan it back in.
  - **Removing the row you are looking at is allowed.** Refusing only
    where the user happens to be standing would be arbitrary.
  - **The page then moves to the next row in the table**, wrapping to
    the first. The user asked to lose one copy, not to lose the script,
    and the table is right there to say which copy comes next.
    - Each candidate is re-read from the store first. The row list is
      the table as it was *painted*, and another tab may have deleted
      copies since; landing on one of those would answer a deliberate
      deletion with a not-found page for a script the user never picked.
    - The fragment is dropped — it named a tab or a line in the file
      that just went away.
    - `replaceState`, not a new history entry: the entry being left
      names a script that no longer exists, so keeping it would give
      Back a not-found page.
    - **Only for a removal made here.** A copy that disappears because
      another tab deleted it shows the removed page —
      swapping in some other version would be a page the user never
      asked for.
    - **The swap is the only paint the user sees.** The removal's own
      storage event lands while the viewer still points at the deleted
      row.
      - The listener's not-found paint would tear the whole page down —
        heading, details, panel, title — before the swap builds it back:
        a flash that reads as a page load, not the in-place switch every
        other move through the table makes.
      - A flag set *before* the removal holds that paint back once a
        successor is picked. It is set and cleared only by the removal
        that owns it, so a second row's trash can — the others stay
        live — cannot re-open the flash for the first.
    - **The successor lookup and both flags happen before the removal**,
      not after it: its storage event can be delivered while the write
      is still in flight, so anything set afterwards is too late for the
      listener it is meant for.
  - **The controls row's trash can is the same action** (`removeCopy`)
    for the copy on screen, so it moves to a surviving copy the same
    way.
  - **With no surviving row, the viewer reports "This script has been
    removed"** rather than its generic not-found message, and clears the
    panel along with the rest of the page — its heading has nothing left
    to be *other than*. A panel showing only your own row isn't drawn at
    all, so this is the race where every other copy went away between
    the paint and the click.
    - The removed state is driven from the action, not left to the
      storage listener: `removeScript` writes nothing when the row was
      already gone, so there may be no event to wait for.
    - The flag behind that wording is cleared by `render`, not on read.
      The path can run twice for one removal (our call, then the
      event), and the second pass must not downgrade the message; once
      a script is on screen again, a later disappearance is someone
      else's doing.

### Keeping the page around the panel in step

- **The installed viewer needs nothing.** Its `storage.onChanged`
  listener rehydrates the whole page after any panel action.
- **A preview has no such listener** — it returns early without a
  `scriptId` — so its banner and buttons would keep whatever the
  load-time wiring left them with. After every panel action that
  changed storage, the preview re-runs `wireInstallButtons`.
  - Without it, removing the copy a preview offers to update leaves the
    banner claiming it is still installed, Open and Update pointed at
    an id that no longer exists, and Install still hidden — precisely
    when Install is what the user now wants.
  - `wireInstallButtons` therefore resets every button it owns before
    deciding, rather than only ever revealing them.
  - **Not on an invalid preview**, which has deliberately hidden those
    buttons; re-running the wiring would put them back on a file the
    page has said cannot be installed.

### A repaint waits for an open dropdown

The panel rebuilds by `replaceChildren`, and the offer section's
collection dropdown is a native `<select>` whose popup is drawn by the
browser and dies with the element.

- **The hazard**: a `storage.session` write — the injector's rejection
  map, or any drawn copy's log level — repaints the panel. If that
  lands while the popup is open, the popup closes and the mouseup that
  was going to pick an entry falls on whatever the rebuild put there.
  It reads as the dropdown choosing something by itself.
- **The rule**: an *echo-driven* repaint is held (`panelPaintDeferred`)
  while a `<select>` inside the panel has focus. Focus is the only
  signal the platform offers — there is no "is the popup showing" API —
  so it errs wide: a select merely tabbed to also defers.
- **Flushed on `change` or `focusout`.** Both, because picking an entry
  closes the popup but leaves the select focused, so a `focusout`-only
  flush could sit pending until the user happened to click elsewhere. A
  `change` proves the popup closed, so it flushes without re-checking
  focus.
- **The flush repaints from `lastRelatedPaint`**, not from args captured
  when it deferred — otherwise a paint that landed in between could be
  overwritten with older state.
- **A panel action still repaints immediately.** The user asked for it,
  and by then the click that opened the popup has been spent on the
  button that ran the action.
- Same principle as the collections page's busy affordances: a repaint
  nobody asked for waits for the control being used.

### Update results

The Status column shows what the table's Update buttons do to each copy:

- `Updating…` while the update runs, with all the table's Update buttons
  and the controls row's disabled.
- Then an `UPDATED` or `NO CHANGES` badge after the status, until the next
  update. They are kept in the page (`versionUpdates`), so repaints keep
  them and a reload clears them.
  - The `UPDATED` badge's tooltip shows the versions, such as `Updated:
    1.2.0 → 1.3.0`.
- A failed update gets no badge: the status itself changes, such as to
  `UPDATE FAILED` or `INVALID`.
- A copy that was already `INVALID`, and still has the same content and
  error, gets `NO CHANGES`.

The controls row's Update button shows its result as text beside the
Enabled box:

- `Updated: No changes`
- `Updated: 1.2.0 → 1.3.0`, `Updated (same version)`, or `Updated` if
  either copy has no version
- `Update failed`

It has no history link, since the History button is beside it.

### Failures

- The panel reports its own action failures **inside itself**, not in
  the page's `#message` bar. That bar is cleared on every
  `storage.onChanged` repaint, and a
  refresh is exactly what triggers one — a message about another copy
  would be painted and wiped in the same breath.
- A multi-copy refresh keeps going past a failure and names every copy
  that failed. Aborting on the first would silently leave the rest
  untouched after the user asked for all of them.
- **An exclusive toggle is a batch, and reports the same way.** A
  half-applied one leaves two copies enabled, so the message names
  which write failed and in which direction. The panel repaints from
  stored state before rejecting — a better answer than the renderer's
  own revert of the single box that was clicked.

### Accessibility

- Each row's checkbox is the only content of its cell, so it carries an
  `aria-label` naming the copy — five rows of "Enable this script"
  would be indistinguishable. See the tooltip note above for the split
  between what the tooltip says and what the accessible name adds.
- A row whose **collection** is disabled grays out and says so, matching
  the viewer's own toggle. The box still shows the script's own stored
  flag; the collection override is carried by the disabled state and label.
- The current row gets `aria-current`, because the `(this page)` marker
  is in the Location cell, which reads as decoration rather than state.

### Suppression

A panel whose only row is the script already on screen says nothing the
rest of the page doesn't, so it renders empty and the `:empty` rule
hides it.

### Row layout

- Columns: enable toggle, collection, location, status, version,
  content, actions, remove.
- **Collection cell leads with the type bubble**, then the name — the same
  order as the details panel's Collection row and the collections page's
  headings. The bubble is fixed-width and the name is the variable
  part, so leading with it also keeps rows aligned down the left edge.
- **Location** shows the row's own stored `relativePath` (relative for a
  collection copy), decoded for reading.
  - **Plain text on the details page** — the row already opens the copy,
    so a link inside it would offer the same destination twice. A
    preview keeps the link: its rows are not clickable.
  - **Tooltip: the full resolved location** — the collection root
    spliced back on, a github row's `blob` page URL, or the literal
    percent-encoded URL behind a decoded display. Omitted when that is
    the string already in the cell.
- **Status** is the same verdict the collections list and the viewer's
  own Status row show. `scriptStatusView` in `script-display.ts`
  computes label and hover text for all three.
  - Titled only where the verdict has more to say. The details panel
    shows the same reason in its Status row, after the label.
  - The logged message behind a `WARNING` / `ERROR` shows only in the
    details panel, which has read that copy's Log.
  - **Links to that copy's Log tab**, which makes the panel a route to
    each copy's diagnostics rather than only a report on them.
  - **Every row links, OK ones included.** "Why is it OK" is the same
    pane as "why is it ERROR", and a column where only broken rows
    respond teaches the user to stop clicking.
  - **No `target="_blank"`**, unlike the collections page's status
    cell. That page is a list you come back to; this panel is already
    inside the viewer, a tab away from the Log.
  - **Colored**, like the details panel's Status row. Down a column
    the color is what finds the broken copy among five.
  - **Live for every row it draws**, on the preview as well as the
    viewer — that listener branch runs before the installed-script
    gate. A sibling that starts erroring while you sit here says so.
    - Repaints on a `loglevel:` write for a **drawn** id, or on any
      write to the shared rejection map. A dozen unrelated scripts
      failing on some page must not rebuild this table a dozen times.
  - **The offer section's row has no status**, and nor does a row whose lookup
    failed: both show an em dash. Absent is not the same claim as OK.
    - A failed lookup empties the whole column, including the row for
      the script whose own Status row still reads normally —
      that row's verdict comes from a separate read. The alternative,
      one column reading from two sources, is worse.

- **Compare** says whether a row holds the same loaded code as the copy
  the panel is about: `SAME` (green, Status's OK) or a `DIFF` button
  (blue — not the `update available` chip's teal, which is a near twin of green
  on this card). A button rather than a colored word, because a word
  in a column of verdicts did not read as clickable: it opens the
  compare page for that row against the base, in a new tab
  (`compareUrl`; see [compare.md](compare.md)). A row that differs but
  has no base to compare with reads `DIFFERENT` as plain text.
  - **What is compared** is `contentFingerprint` in
    `script-identity.ts`: the row's `contentHash` plus each stored
    `@require`'s, in declaration order. Requires count because they are
    part of what runs; `@resource` is data, not code, and is left out.
  - **Against what**: on the viewer, the copy on screen — the
    comparison moves with an in-page switch. On a preview, the download
    being shown (`previewContent` in `userscript.ts`): its text hash
    plus the parse check's requires.
  - **Loaded, not on disk.** A local file edited since it was read still
    says Same until it is refreshed; the Location cell's `update available` chip
    is what reports the disk.
  - **`BASE`**, uncolored, on the row being compared against — the
    current row; on a preview the offer row is the reference and reads
    **`NEW`**, since it is the download the installed copies would be
    replaced by. A copy is neither the same as nor different from
    itself, and a blank cell read as missing data rather than as the
    reference.
  - **Em dash** when either side has no content: a row that never
    loaded, or one whose header declares `@require`s it holds none of —
    a dependency that would not load, or a preview whose parse check
    has not fetched them yet. The check's landing repaints the panel
    (`recordPreviewFiles`), so those dashes resolve rather than a Same
    flipping to Different; a check that fails leaves them. The em dash
    means "not compared", as in Status.

### Layout

- One `<table>` per section, not one for the panel, but a shared
  `<colgroup>` plus `table-layout: fixed` pins their columns to the
  same widths — without it each table sizes its own and the panel reads
  as unrelated grids.
- **Status does not shed** either: it says whether a copy works, and
  its link is the only route from here to that copy's log.
- **Status, Version, Compare, and the actions column are measured, not
  guessed.** `fitColumns` sizes each to its own widest cell across every
  section table and writes the result to the panel as custom properties;
  Location absorbs everything left over.
  - Under `table-layout: fixed` a column cannot shrink to its content,
    so a fixed width has to cover the worst case (`UPDATE FAILED`, a
    date-shaped `2026.08.19`) — which left a short `1.2.0` stranded a
    column's breadth from the button beside it.
  - Measured by switching the tables to `auto` layout at `max-content`
    width, with the `<col>` widths taken off (under `auto` they are
    still honored, so leaving them on measures the guess). Restored in
    the same task, so no frame paints mid-measurement.
  - Custom properties rather than inline `<col>` widths, which would
    beat the narrow-window rule that zeroes Version.
  - The stylesheet's widths remain as fallbacks, for the first paint
    and for a panel measured while hidden (which reports zero).
- Narrow windows shed **Version** below 640px rather than wrapping
  every cell to a ribbon. Compare stays: it is the panel's one answer to
  whether the copies actually differ, which Version only hints at. It is the least load-bearing: nothing acts on
  it, and the copies it distinguishes are still told apart by collection
  and location. Zeroing the `<col>` width alongside `display: none` on
  the cells is what reclaims the space — under `table-layout: fixed`
  the colgroup, not the cells, sets column width.
- **Location does not shed**, though it used to below 460px. It is what
  tells two copies apart, and on a preview it carries the only link to
  another copy's page — that preview having dropped its header Open
  button in favor of this table when there are several targets.
  Wrapping a long path is the lesser cost.

### The install offer section

The panel's third and last section, on a preview only: where to put a
copy of the script you are looking at. Its one row is the offer.

- **A section of its own, not a row appended to This URL.** It is an
  offer, not an inventory entry. Inside the inventory its dropdown read
  as one more cell of data, and its Install button sat in the actions
  column at the far right of the table — a table's width from the
  control that decides what it would install.
- **Still a table row**, so the Location and Version of the copy you
  would be adding line up under the copies you already have. That
  comparison is why it isn't a callout of its own.
- **Its heading row is there but off screen.** The section above has
  already shown the reader those labels — but a screen reader has no
  link between two tables, and cells with no `<th>` of their own
  announce as unlabeled values. Off screen, not `display: none`, which
  would drop it from the accessibility tree too.
- **The columns left of Location become one cell** holding the same
  question the callout asks when nothing is installed anywhere, in the
  same shape: **Install** *into [dropdown]* on one line. A copy that
  does not exist has no enable box, and its collection is the question
  rather than an answer.
  - **The button is the sentence's verb**, so *into* between the two
    controls is a connector, not a heading, and is not bold. The
    dropdown carries *Install into* as its accessible name, since
    *into* alone names nothing.
  - **Tab reaches Install before the dropdown**, which is the one cost
    of reading order: acting first is a keypress away from choosing.
    Acceptable because the opening entry is never a one-click install —
    it is either where the script already lives (so Install is
    disabled) or the scheme default, which is what an immediate press
    should mean.
  - **Why Install is off** goes on the line under, not spliced into
    the middle of the sentence.
- **Location** is the location the whole panel was computed for — the
  page you are on, so never a link.
  - **Absolute, which is not always how the rows above spell it**: a
    copy inside a directory or manifest collection stores its path
    under that collection's root and prints the short form. Absolute
    anyway, because it is what installing from here would store — only
    a scripts collection can take an individually installed script, and
    those keep the location whole. The column lines the two up; it does
    not claim they are spelled alike.
- **Status is an em dash**: the file has never been loaded, registered
  or logged against. **Version** is the `@version` of the file on
  screen, so the row isn't version-less beside copies that all show one.
- **Actions and remove are empty**, not disabled controls, which would
  imply a copy already exists.
- **Why Install is off** — the pre-selected entry already holds this
  script — is said in words *beside* the button, which is what the
  sentence is about (`CHOOSE_ANOTHER_COLLECTION`).
- **The disabled button is grayed by explicit colors**, not by
  `opacity`: translucent on this panel's green ground it takes the
  green on and stops reading as a disabled control.
- **Suppressed entirely** when nothing is installed anywhere: the page's
  own install callout is the question then, and the panel does not draw.
- **Nothing is installed at this URL** → there is simply no *This URL*
  section. The old offer row said so in words (*Not installed here
  yet*) because it sat in that section; now that section only ever
  lists copies, and its absence is the statement. What the user came
  for — where a copy could go — is the section below it either way.

## The versions menu

A small green card for picking which copy of a script is enabled,
opened from the toolbar popup and the collections page
(`src/extension/version-menu.ts`, styled as `.version-menu` in
`styles.css`).

### Where it opens

- **The versions button**: a layers glyph and the number of copies,
  the copy itself included, for a script with more than one.
  - In the popup, in a fixed slot before the status pill
    ([status-popup.md](status-popup.md#script-rows)).
  - On the collections page, in a column after Name (after the type
    badge, in a scripts collection), with no visible heading.
    - A collection where no script has another copy hides the column,
      heading included (`syncVersionsColumn`).
- **Which copies**: every copy, by the same two overlaps as the panel
  (same location, or same `@namespace` + `@name`).
  - `copiesIndex` in `version-copies.ts` finds them for many scripts
    in one pass over the rows.
  - Copies in an sm-dev run's test collection aren't listed: only the
    run switches them.

### What it shows

- The title, *Enable another version*. With more than one copy active
  (ticked, in an enabled collection), a line under it says how many and
  that choosing one turns the others off.
- A group per collection, in page order.
  - The heading has the collection's type bubble, at a fixed width so
    the names line up, then its name, which opens that collection on
    the collections page.
  - A disabled collection's group is dimmed and says so. Its rows can
    still be picked.
- A row per copy: a check mark if enabled, the version (a long one cut
  short, with the whole version in its tooltip, and `No version` for a
  copy with no `@version`), the location (cut
  short, with the full location in its tooltip), the status pill,
  and on hover an icon that opens the script page.
- **The pill** shows only what is worth reporting, and opens the
  copy's Log tab.
  - In the popup: this tab's status for each copy the popup lists, and
    Invalid for any other copy that failed to load.
  - On the collections page: Invalid, Rejected and Update failed.
    The OUTDATED and UPDATE AVAILABLE chips get no pill: they are about
    a newer copy that isn't installed, and the copy's own row shows
    them.
  - The pill column takes the width of the menu's widest pill, but no
    less than a minimum that fits the short labels. Only a long label
    such as `UPDATE FAILED` makes it wider (`sizePillColumn`).
  - A menu where no copy has a pill has no pill column, and the
    locations take its room.

### What a click does

- **A row**: enables that copy and turns its rivals off, then closes
  the menu. The write is the checkbox's (`setScriptEnabledExclusive`),
  with the versions rule (`copiesToTurnOffFromVersions`).
  - In an enabled collection, the copies running elsewhere go off.
  - In a disabled collection, every other copy goes off, wherever it
    is.
  - Picking a copy with nothing to turn off that is already on just
    closes.
- **Ctrl/Cmd-click**: toggles only that copy and keeps the menu open,
  as on the checkboxes. The menu doesn't mention it.
- **Keyboard**: Up/Down move between rows and Home/End jump to the
  first or last. Enter or Space picks, and with Ctrl/Cmd held toggles. Escape and Tab close it and return focus to the button.
  The pill and open-icon links inside a row are for the mouse; the
  script page has the same destinations.
- **Closing**: a pick, Escape, the button again, or a click outside.
  - An outside click also reaches what it hit, as with the ⋯ menus.
  - No close button: the menu is small and a click anywhere closes it.
- **A redraw while it's open** (a Ctrl/Cmd-click's write, a live
  update) hands the menu its row's new button and the copies as they
  are now (`updateVersionMenu`). It closes if the row is gone.

## The "Install into" dropdown

Where a single-file install lands is the user's choice, made in one
dropdown that appears in two places: the install callout (nothing
installed yet) and the panel's offer section (some copy exists). The
two carry different ids — `install-target` and `install-target-offer` —
because the callout is hidden rather than emptied when the section
takes over. Built by
`buildInstallSelect` in `src/extension/related-versions.ts` from `installOptions`.

- **Three groups**, separated by rules:
  1. the **built-in default** for the script's scheme — `Scripts from
     web` / `…GitHub` / `…local disk` — matched by its stored path
     (`container:http` etc.), never by name. Listed as-is if it
     exists, as *… (new)* if not; the install creates it;
  2. every other scripts collection, in page order (including the
     other two defaults, if they exist);
  3. **New collection…**, which is an ordinary entry: picking it only
     selects it. The collection dialog opens when **Install** is
     clicked, with no location on offer (only a scripts collection
     can take an individually installed script), titled *Create new
     collection and install script* with a **Create and install**
     button — so the dialog's confirm doesn't quietly install too.
     Canceling it installs nothing and leaves the page as it was.
     - Why not on selection: Chrome fires `change` on every arrow key
       over a *closed* select, so a keyboard user cursoring past the
       entry would get a modal without asking for one.
- **Already holds this script** → the entry is disabled and marked
  *(already installed)*.
- **Switched off** → marked *(disabled)*, but still selectable: a
  script installed there won't run, and the user may be about to turn
  the collection back on. At most one suffix per entry, in the order
  *(already installed)* → *(new)* → *(disabled)* — a move's list adds
  *(current)* ahead of all three, see below.
- **A script being installed again starts on its old collection**
  (`&into=<id>` in the page's URL), if that collection still exists and
  doesn't already hold the script.
- **Otherwise the first entry is pre-selected** for an install (a move
  opens on its *(current)* entry instead), even when disabled;
  Install is then disabled until the user picks another entry, and the
  line under the offer section's button says why. Installing a second
  copy is never the one-click path.
- On a fresh profile the list is just *Scripts from web (new)* and
  *New collection…*. No default is created up-front — only by an
  install that targets it.
- Directory / manifest collections never appear: a script can't be put
  into one.
- **A long collection name is ellipsized, not clipped, and never
  widens the row.** The control gives way to the Install button beside
  it; Chrome sizes the *open* list to its widest option, so the whole
  name is readable there.

### The opening click never picks

Both dropdowns (and the move dialog's) run through
`guardSelectOpeningClick` in `src/extension/select-open-guard.ts`, which opens the
list on the mouse *release* instead of the press.

- **The hazard**: the popup is drawn by Chrome, and when the list
  doesn't fit below the closed control — bottom of the screen, short
  window, long list — Chrome shifts it up over the control. That puts
  an entry under the pointer that just pressed, and Chrome's
  press-drag-release gesture makes the release of that same click
  commit it. The dropdown appears to open, pick at random, and close,
  with the list never seen.
- **Why the page has to handle it**: the popup is a browser widget, not
  DOM. Nothing tells us it opened, we can't place it, and the gesture
  has no opt-out.
- **The rule**: `mousedown` is canceled — which is what stops Chrome
  opening the popup, and takes the focus it would have given, so focus
  is set by hand — and the `click` that press produces calls
  `showPicker()`. Same list, opened with the mouse already up, so
  nothing is committed until the user presses on an entry deliberately.
- **Only that click opens it**, tracked by a flag rather than judged
  from the click itself. Clicks arrive with no canceled press behind
  them — Enter or Space on a focused select, the install page's `for=`
  label, a programmatic `click()` — and each would otherwise open a
  list nobody asked for, or fight one Chrome had opened already.
- **What it costs**: press-drag-release no longer picks. That is the
  gesture the bug rides on; press, release, click the entry still
  works, and keyboard use never touches this code.
- **Not undo-after-the-fact.** Letting the stray pick land and
  reverting it was tried first: the list is torn down and re-opened
  under the cursor, which reads as a flash over the whole popup on
  every click.
- If `showPicker` is missing (only a future context that withholds it —
  it has been in Chrome since 121, below the extension's floor)
  or ever refuses, the takeover switches itself off and the browser's
  press-to-open stands — bug and all, but a control that opens beats
  one that can't. A refusal costs the click that discovered it, whose
  press was already canceled; the next one opens natively.

### The same dropdown, for a move

The viewer's move dialog (see
[script-viewer.md](script-viewer.md#moving-to-another-collection))
builds the same list through `installOptionsFor`, with one addition:
`current` marks the collection the script is in now.

- **The current collection is listed, not hidden** — marked
  *(current)*, disabled, and pre-selected. Two things follow: every
  script's list has the same shape and ordering regardless of where it
  lives, and the dialog opens on somewhere the script already is, so
  nothing moves without a deliberate pick. Move is grayed until one is
  made.
- Entries that already hold this location stay listed and disabled,
  marked *(already installed)*, exactly as for an install.
- Suffix order is *(current)* → *(already installed)* → *(new)* →
  *(disabled)*, at most one per entry.
- **New collection…** works the same way, and for the same reason
  (`change` fires on arrow keys over a closed select): picking it only
  selects. Selecting it renames the dialog's confirm button to
  **Create and move**, since that entry creates before it moves; the
  collection dialog then opens on click, titled *Create new collection
  and move script*.

## What the header offers

Every decision comes from `sameLocation` / `sameIdentity` /
`installOptions`; the header is passed too, but only the banner reads
what it adds.

| What exists | Banner | Header | Table |
|---|---|---|---|
| Nothing, anywhere | none | the **install callout**: **Install** *into [dropdown]* | none |
| Any copy, here or from a mirror | one line: ***This script is already installed.*** *Select which copy to update (**to version V**), or where to install another copy.* The update part shows only for a copy from this URL, and the version only when the file declares one. | Cancel, View raw source | every copy, plus an **Install another copy of this script** section with the same dropdown |

- **"Not installed" means nowhere**, not merely not here: a same-`@name`
  copy from a mirror is still this script, installed.
- **Once any copy exists the table is the only place to act.** Every
  action exists in the table: Open (the location link) and Update on
  each copy, Install in the offer section. Header buttons acting on "the" copy
  would leave the user guessing which row they meant.
- The banner and the panel are one green box, not two stacked cards:
  the banner is about which of the copies the table lists, so its single
  line reads as the table's heading. Which versions exist is the Version
  column's job, where several rows can't be confused for one.
- `syntaxErrorOutcome` asks `previewInstalledStatus` — the row at this
  location, recorded before the header is wired — for whether a copy
  exists here.
- **A script inside a directory or repo collection is recognized** when
  the same URL is opened directly, and installing by URL then makes a
  deliberate second copy of the user's own — the offer stays live
  because no *container* holds it.

## Known limitations

- **Two different scripts that share a name and both omit
  `@namespace`** are treated as one. Inherited from the convention; see
  above.
- **Neither match compares content.** Two rows at the same URL can hold
  different bytes if one has not been refreshed. The Compare column
  reports that; it does not change which rows are listed.
- **A row's version is not necessarily the newest published one.** A
  download URL elsewhere is tracked separately by
  `versionProbes` ([updates.md](updates.md)). The …all button refetches
  each row from its own source, which is not the same as bringing every
  copy to the newest version that exists anywhere.
