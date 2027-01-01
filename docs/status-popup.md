# Active scripts popup

The panel that drops down from the toolbar icon: what's running on this
page, toggles for it, and the scripts' own menu commands. The icon's
right-click menu can't hold the script list: it shows only plain-text
rows, and at most six top-level items.

- Page: `src/popup.html` + `src/extension/popup.ts`.
- View: `src/extension/popup-view.ts` (pure), built in the service
  worker by `popupViewForTab` in `src/extension/background.ts`.

## Toolbar clicks

- **Single click** opens the popup.
- **Double click** opens the collections page.
- **Right click** adds items to Chrome's menu:
  - `Open Collections page (double-click)`: the double click's action,
    worded as a hint that the double click exists.
  - `Reload page with no userscripts`: as in the popup's page menu, one
    click closer when a script is breaking the page.
    - Always shown, as the menu is the same for every tab.
    - Does nothing on a tab an sm-dev run controls, where the popup
      leaves it out (see [sm-dev-design.md](sm-dev-design.md)).
  - Recreated whenever the worker starts: re-enabling the extension
    fires no `onInstalled`.
  - Chrome's own `Options` item on that menu opens the Options page
    (the manifest's `options_ui.page`).

### Telling the two apart

A Chrome popup set with `default_popup` opens on the first click, and
`chrome.action.onClicked` never fires, so a second click can't be seen.
So no popup is set (`handleActionClick` in background.ts).

- **Opening**: the first click opens the popup at once:
  `setPopup({tabId, popup})`, `chrome.action.openPopup()`, then
  `setPopup({tabId, popup: ''})`, so the next click reaches `onClicked`
  again.
  - The clear is sent right after the open request, not once the popup
    shows, and the open still goes ahead. Even so the clear only takes
    effect some 50-130ms after the click.
  - `openPopup` needs the window focused. When it refuses, nothing
    opens; the SW console says why.
- **Double-click time**: 500ms, per window. Nothing waits on it, and a
  second click often shows only after 250ms (see the popup closing,
  below).
- **Second click**: opens the collections page and takes the popup
  back:
  - an open popup is sent `sm:popup-close` over its port;
  - one that hasn't connected yet is told to close when it does. A new
    first click on the tab drops that.
- **Chrome takes the second click itself**, mostly: it fires no
  `onClicked`, so the click is read from what it does to the popup
  (`popupClosedEarly`):
  - **One still opening**: `openPopup` fails. Chrome's error doesn't
    say why, so this goes by timing: counted from 50ms after the first
    click; a failure sooner has another cause, such as focus.
  - **One showing** (Chrome takes ~200ms to show it): it closes, often
    after 250ms. Seen as either of:
    - its port disconnecting, if the popup connected after this click;
    - its context leaving `runtime.getContexts`, polled until the time
      is up, for a popup closed before it connected. Chrome reports a
      popup with window and tab -1, so it is followed by context id.
  - Either sign is held 150ms, then counts only if the tab is still
    there and active: closing or leaving the tab (Ctrl+W right after
    the click) closes its popup too. The tab closing or another tab
    coming forward also drops the pending click outright.
  - So a popup dismissed within 500ms of the click opens the
    collections page.
- **Double click with the popup already open**: Chrome takes the first
  click too, closing the popup, and reports the second to `onClicked`.
  - So a toolbar popup closing with no click pending is noted per tab
    (`closedPopups`), and a click on that tab within 500ms opens the
    collections page rather than the popup.
  - The close can't be told from any other dismissal (Escape, a click
    on the page, leaving the tab), so one of those followed by a click
    on the icon within 500ms does the same.
- **Not a second click**:
  - The popup closing itself after an action (a link, a menu
    command): it sends `sm:popup-closing` over its port first, which
    drops the pending click.
  - `popup.html` open in an ordinary tab (tests): its port has a
    sender tab, and a toolbar popup's doesn't.
- **Debug log**: with debug logging on, each double click logs one line
  saying how far apart the clicks were and what showed the second.
- Cost: on a double click the popup can flash before the collections
  page opens.
- The earlier design waited out the double-click time (250ms, from
  SeeWhatISee) before opening the popup, which held every single click
  back by that much.

## Layout

Fixed width (~480px). Chrome caps popups at 800×600, so height grows
with content up to a cap, then the script area scrolls.

- The popup is always wider by a scrollbar's width, a strip on the
  right that the script area's scrollbar fills when it has one.
  - So the rows keep their width as a scrollbar comes and goes: no
    rewrapping.
  - Widening only while there is a scrollbar would shift everything:
    Chrome keeps a popup aligned to its toolbar icon, so it grows
    leftwards.
  - Without a scrollbar, the rows pad that strip, so their backgrounds
    reach the edge.
  - A row's ⋯ is centered in the space right of the pill, strip
    included, or between the pill and the scrollbar when there is one.
    It is the only thing that moves as a scrollbar comes and goes.
  - The header's ⋯ follows the same rule, so it stays in line with
    the rows' ⋯. `popup.ts` sets `--gutter` on the body for that.
- A 1px border in the header bar's brown: Chrome draws the popup with
  no frame, so it would have no edge over a white page.
  - Drawn on a fixed overlay at the viewport's edges, not as the body's
    border, which Chrome's sizing could clip on the right and bottom.
  - At a fractional scale, the popup can end partway through a screen
    pixel. Chrome shows only the whole pixels but places the overlay
    as if the page went on to the next one, so its line was cut off.
    `trimEdges` in `popup.ts` pulls the overlay in by that pixel.

From top to bottom:

- **Header bar**, the same brown bar as the other pages
  (`.page-header`): icon, `SourceMonkey | Active scripts`.
  - Icon and product name open the collections page, as on other pages.
  - The **global switch** on the right turns script injection off and on
    (see [The global switch](#the-global-switch)).
  - A **⋯ menu** in the corner for page-wide actions (below).
- Yellow **scripts off banner**, on every page while the global switch is
  off: `Script injection is off.`, with a **Turn on** button.
  - In a [blocked copy](script-enablement.md#blocked-copies), the popup
    shows only a red banner, in place of this one and all the rest below.
- Red **user scripts banner**, on every page while "Allow User Scripts"
  is off: `User scripts are not allowed.`, then a line linking to
  the extension settings to turn it on.
  - The popup probes `chrome.userScripts` itself on each refresh
    (`user-scripts-access.ts`); the worker's view doesn't carry it.
  - It hides the reload banner, since a reload wouldn't run anything.
  - A page that loads meanwhile is marked `loadedWithoutUserscripts`.
    Its scripts show as Not loaded until user scripts are enabled. Then
    they show as Reload (purple), and the reload banner reads
    `Reload required: Page loaded while user scripts were disabled`
    (see [matching.md](matching.md#pages-loaded-while-user-scripts-were-disabled)).
- Red **no-messaging banner**, when the tab's isolated world can't
  message SourceMonkey (`noMessaging` on the tab state; see "A tab with
  no messaging" in [injection.md](injection.md#no-decision)):
  `SourceMonkey can't reach this tab's scripts.`, then why and the fix.
  - Two buttons under the text: **Reload**, and **Open in new tab**,
    which opens the page's URL in a new tab just to its right. In the
    stale tabs this was seen in, a reload didn't help but a new tab did.
  - It hides the reload banner, since a reload is part of its fix. The
    rows keep their own statuses (MISSING, usually).
  - Not shown under the user scripts banner, which explains the page.
- Cyan **sm-dev banner**, only when the page is under sm-dev's
  control: `Page under sm-dev control`, replacing the menu's row of
  that name.
- Purple **reload banner**, only when a reload is needed.
  - Appearing while the popup is open (usually after a toggle there),
    it doesn't push the rows down: see
    [A banner that appears under the pointer](#a-banner-that-appears-under-the-pointer).
  - Purple to match the purple badge, with a Reload button. Wording by
    cause:
    - `Reload required: Page loaded before SourceMonkey started` (see
      Reload below)
    - `Reload required: Page loaded while user scripts were disabled`
    - `Reload required: Scripts changed` (more than one of the kinds of
      change below: new or enabled, disabled, removed, updated)
    - `Reload required: New scripts to run` (only scripts installed or
      enabled since load, which the popup doesn't tell apart)
    - `Reload required: Scripts disabled` (only disables)
    - `Reload required: Scripts removed` (only removals)
    - `Reload required: Scripts updated` (only updates)
    - `Reload required: Some scripts haven't run on this page yet` (the
      page changed its URL in place; see Reload to run below)
    - `Reload required: Some scripts are missing`, `… Unexpected scripts
      are running`, or `… Some scripts are missing or unexpected`, when
      nothing above applies.
      - A reload may well settle these.
      - Missing doesn't count until shortly after the page loads, while
        its scripts may still be on their way. The badge stays orange
        meanwhile.
        - That ends with the post-load check for scripts that never
          started (see [matching.md](matching.md#scripts-that-never-start)),
          or 20s after the page started loading, whichever comes first.
    - The first that applies wins, in that order.
  - Shows alongside the sm-dev banner only rarely: sm-dev reloads its
    tabs itself when its own scripts change.
    - `Scripts updated`: an installed script the run let in changed
      outside the run (say, a collection refresh).
    - `Scripts disabled`: one the run let in was unticked.
    - Enabling never counts there: the run decides what loads in its
      tab, so a reload wouldn't run the newly enabled script.
- **Script area**, one scroll region (see [Scrolling](#scrolling)):
  a group per collection, each under its collection's heading (see
  [Collection groups](#collection-groups)).

### Page ⋯ menu

- Reload page: a plain reload, every script included.
- Reload page with no userscripts. Not on a page no script matches.
- Every reload leaves the popup open, and it redraws for the new page
  load.
- Collections page, the same as the header's icon and name.
- SourceMonkey options (the Options page).
  - Every "options" item is scoped by what it configures, since
    collections already have their own and scripts may get some
    later.
- When the popup is too short to hold a ⋯ menu, it grows to fit
  (`growForMenu` in `popup.ts`).
- Later candidates: Update All, disable everything on this site.

## Script rows

Each collection group lists its scripts that match this page, sorted
by shown name (`compareScriptNames`).

- **One row per script identity** (`@namespace` + `@name`, see
  [script-identity.md](script-identity.md)), not per installed copy.
  - Every copy that is active, or still running in this document,
    gets a row; the inactive ones are hidden.
  - **Anything running in the page gets a row**, even when it is
    disabled now (`Still running`) or wasn't expected (`Unexpected`).
  - A script **removed** since the page loaded that still runs in it is
    listed in a `Removed scripts` group of its own, last: it has no
    collection left.
    - Its row has its name, a `Still running` pill and its menu
      commands, with no checkbox, links or ⋯ menu. The ⋯ menu's space
      is kept, so the pill lines up with the other rows'.
    - With no other changes, the banner reads
      `Reload required: Scripts removed`.
  - With none of those, one copy stands for the script: the one
    closest to running and most recently turned off
    ([script-enablement.md](script-enablement.md#the-popups-copy)).
  - Whenever a script has more than one row, each row has a
    `Version 1.4` line (see [Row lines](#row-lines)).
  - Only copies whose rules match the page count: a disabled copy that
    doesn't match isn't considered.
  - A script that failed to load (`invalid`) counts too, when its rules
    match. The match index keeps those rules apart, for this list only
    (`findAllMatchingIds`): it is never registered.
- Left to right:
  - **Checkbox**: enable / disable that copy. Exclusive, like every
    enable checkbox: turning it on turns the script's other running
    copies off, unless Ctrl/Cmd-clicked
    ([script-enablement.md](script-enablement.md)). Raises the
    reload banner.
  - **Name**: opens the script page. A long name wraps, as on the
    collections page.
    - No site icon: on one page they'd nearly all be that site's icon.
      A script's own `@icon` might still be worth showing; undecided.
  - **Versions button**, for a script with more than one installed
    copy: a layers glyph and the number of copies. It opens the
    versions menu
    ([script-identity.md](script-identity.md#the-versions-menu)).
    - It sits in a fixed slot before the pill, so the pills line up
      whether or not a row has one.
    - The menu lists every copy, including ones whose rules don't
      match the page. The worker adds them to the popup's own view
      (`popupVersions` in `background.ts`), not to a badge paint's.
    - Each copy the popup lists shows its pill from this tab. A copy
      it doesn't list shows Invalid if it failed to load, and no pill
      otherwise.
    - A pick goes through the same write as the checkbox, so the rows
      and the reload banner update the same way. It follows the
      versions rule, though, where the checkbox follows the collection
      rule ([script-enablement.md](script-enablement.md#the-rules-in-code)).
  - **Status pill**: opens the script's Log tab.
    - Except **Reload to run**, which reloads the page, as the reload
      banner's button does. Its tooltip says which.
  - **⋯ menu** for the script.

### Row lines

Under the name, a row can have lines of its own. Each states a
separate fact, on a line of its own. They appear in this order, each
only when it applies:

- `Version 1.4`: another copy of the script has a row too, whether
  either copy is on or not. A copy with no `@version` shows
  `No version`.
- Where the script ran in the page's iframes
  ([frames.md](frames.md#iframe-lines)):
  - `Only in an iframe`, `Only in 6 iframes`: it didn't run in the page
    itself.
  - `Also in an iframe`, `Also in 6 iframes`: it ran in the page too.

### Opening pages

Anything that opens a page (names, pills, the header's icon and name,
menu items) takes the browser's link gestures
(`onOpenClick` in `popup.ts`):

| Click | Opens | Popup |
|---|---|---|
| Plain | A new tab, or the Collections / Options tab reused | Closes |
| Middle, or Ctrl/Cmd | A background tab | Stays open, with any menu |
| Shift + middle, or Ctrl/Cmd + Shift | A new tab in front | Closes |
| Shift | A new window | Closes |

- Staying open lets several pages be opened in a row.
- The others close it: the popup is left behind anyway, and would
  otherwise linger until that window is next focused.
- Handled by the popup even on links: Chrome closes a real popup when a
  link opens a tab the browser's own way.
  - The middle button fires `auxclick`, not `click`.
  - Alt-click on a link is left to the browser.

### Script ⋯ menu

- Script details (script page).
- Script log (script page, Log tab).
- separator
- Reload page with only this script.
- Reload page without this script.

- The two reloads are per-script versions of the page-wide one, and
  share its mechanism (see
  [matching.md](matching.md#reload-with-no-userscripts)).
- After either, the scripts kept out show `Not loaded`.
- Not in a tab an sm-dev run controls.
- Grayed for a script that isn't active (its box, its collection or
  the global switch is off): running it alone or keeping it out would
  do nothing.
  - With the global switch off, the script isn't registered, so a
    reload has nothing to let run.

### Status pills

The badge's statuses (`RowStatus` in `src/extension/tab-status.ts`) as
colored pills, using the badge colors.

- Every pill is the same width, so the column lines up. That caps the
  labels at about "Reload to run".

| Status | Pill | Color | Default tooltip |
|--------|------|-------|-----------------|
| `OK` | Running | Green | Running on this page |
| `ERROR` | Error | Red | The error message |
| `REJECTED` | Rejected | Red | Chrome refused to register this script, so it can't run |
| `RELOAD` | Updated | Purple | The script changed since this page loaded. Reload to run the new version. |
| `MISSING` | Missing | Orange | Expected on this page, but it hasn't started |
| `UNEXPECTED` | Unexpected | Orange | Started on this page, but its rules don't match this page |
| `NOT_LOADED` | Not loaded | Gray | Why it was kept out (below) |
| `UNTRACKED` | Reload | Purple outline | This page loaded before SourceMonkey started, so its status is unknown. Reload to restart. (On a page loaded while user scripts were disabled: This page loaded while user scripts were disabled, so its scripts didn't run. Reload to run them.) |
| `WARNING` | Warning | Amber outline | Running on this page, with warnings |

A script running in several documents (the page and its iframes) shows
one pill, the worst of its runs: see [frames.md](frames.md#status-badge-and-popup).

Statuses only the popup shows, since a toggle there happens in front
of the page it affects:

- **Reload to run** (purple outline): installed or enabled since the page
  loaded.
  - Read as: active now, not among the scripts that matched when the
    document loaded (`loadMatchIds`), and never reported.
  - It also shows for a script that matches only the URL the page moved to in place
    (pushState): Chrome injects at a document load. Its tooltip says
    so, telling it apart by what matched the load URL (`loadUrl`), and
    its banner reads `Reload required: Some scripts haven't run on this
    page yet`.
  - Not over `Rejected`, which a reload doesn't cure.
  - Not in an sm-dev tab, where the run decides: there it's
    `Not loaded`.
- **Still running** (purple outline): disabled since
  load, by its own box or its collection's, but still running in this
  document.
- **Reload** (purple outline): the page loaded before this copy of
  the extension started, so whether the script runs is unknown
  (`UNTRACKED`; see
  [matching.md](matching.md#pages-open-before-the-extension-started)).
  - A click reloads the page, as on Reload to run.
- Each turns the toolbar badge purple, as `Updated` does: a reload
  would change what runs.
- **Not run** (gray outline): a manual script not run
  on this page yet.
  - No reload banner: nothing expects it to run.
  - Not on the toolbar badge or in its tooltip.
- **Invalid** (red): its rules match, but it failed to load, so it
  can't run. Enabled or not.
  - Its tooltip gives the load error.
  - No reload banner: a reload won't run it.
  - Red on the toolbar badge too, when the script is enabled.
- A script that isn't on and isn't running otherwise shows no pill.

### Warnings

- **Warning** (amber outline) replaces `Running` for a script that
  started here with a warning. Every other status outranks it; the
  row's `warned` flag still counts it in the tooltip.
- A warning comes from either:
  - Its header, on every load: the script's `startupLogs` hold a
    `warn` or `error` (an unsupported `@grant`, a dropped `@match`, an
    `@icon` or `@resource` problem, ...).
  - A `warning` Log entry it made from this tab while this document
    was current (a refused `GM_download`, a style the page's CSP
    blocked, ...). Kept on the document's `warnedIds`.
  - Not the wrapper's own warnings (never started, skipped): those
    say it didn't run, and can arrive after the tab moved on.
- It changes no badge color: see [matching.md](matching.md#tooltip).

Every pill has a tooltip:

- What the status means, or the specifics where there are some.
  - `Not loaded` names why: the page was reloaded with no userscripts,
    with only one named script, or without this one; the sm-dev run
    controlling the tab kept it out; the page loaded while user
    scripts were disabled, and they still are; or script injection is off.
  - `Still running` says whether the script, its collection or script
    injection was turned off.
- A last line saying what a click does: `Click to reload the page.` on
  Reload to run and Reload, `Click to open the script log.` on the rest.
  - None on a removed script's row: there is no script page left to
    open, and its pill isn't a link.

### Menu commands

- A script's `GM_registerMenuCommand` items list under its name,
  indented, one clickable row each.
- More than four commands: collapsed by default behind a disclosure row
  (`▸ 6 commands`). Fewer: shown open.
- Opening or closing a script's list lasts for the tab's lifetime, so
  the next popup on that tab shows it the same way, across reloads and
  navigations.
  - Someone using one of a script's commands is likely to come back for
    another.
  - Kept per tab in session storage (`popup-commands-open.ts`), and
    dropped when the tab closes.
- Commands keep their registration order.
- A caption registered again, in the same document or another frame,
  shows once, and a click runs all its registrations (see
  [supported-GM-APIs.md](user-guide/supported-GM-APIs.md#gm_registermenucommand)).
- A manual script's **Manual script: Run now** comes first, bold, and
  is never collapsed. It names the kind of script, since nothing else
  on the row does. Unlike a command, it leaves the popup open.

## A layout that stays put

- The groups' order and each row's place (collection group, order) are
  fixed by the first view and kept while the popup is open.
  - Groups put enabled collections first
    ([Collection groups](#collection-groups)), so without this,
    turning a collection off or on would move its group.
  - A toggle changes rows in place: a script disabled while running
    stays, grayed, as `Still running`.
  - Reopening the popup sorts afresh, and so does a reload started from
    it (`resetLayout`): the page starts over, so its rows do too. A
    copy switched off with the versions menu then drops out.
    - Except **Reload page without this script**, which keeps the
      layout, so that script's row stays, as `Not loaded`.
- New rows (a script installed meanwhile) go at the end of their
  group, or in a new group at the end, above `Removed scripts`.
- A different URL (the page navigated) is another page: its layout is
  placed afresh, and the worker ignores `keepIds` placed for the old
  URL (`keepUrl`).
- The popup sends the ids it has placed (`keepIds`), so a placed row
  keeps being listed even when the one-row-per-script rule would now
  pick another copy.

## Scrolling

- Header, sm-dev banner and reload banner stay put; only the script area scrolls.
- **One scroll region**, with sticky collection headings: a
  collection's heading stays at the top of the list while its rows
  scroll under it, until the next collection's heading pushes it off.
- **Every rule between bars is the header's brown** (`--header-border`):
  under the header, each banner and each collection heading.
  - A heading draws only its bottom rule. The rule above it is the
    bottom rule of whatever sits there: the header, a banner, or the
    last row of the collection before.
  - So a heading stuck to the top has a single rule above it.
- **A redraw keeps the top row in view where it was** (`restoreAnchor`
  in `popup.ts`): the row or collection heading at the top of the
  list's view stays put on screen.
  - Not a collection heading stuck to the top: it stays put whatever
    the scroll, so the first row or heading below it anchors instead.
  - Otherwise a row scrolled out of view above changing height (a
    reload adding or removing its menu commands, a pill rewrapping its
    name) would move everything in view.
  - A row in view that changes height grows or shrinks below its top,
    as expected.
  - Done by hand: the redraw replaces every row, which leaves Chrome's
    own scroll anchoring nothing to hold on to, so that is turned off
    for the list.
- **A redraw keeps keyboard focus** (`restoreFocus` in `popup.ts`).
  - The redraw moves focus to the same control in the new copy of its
    row or collection heading: same tag and classes, and the same place
    among the controls that share them.
  - Otherwise focus would fall to the page whenever a redraw came, such
    as a toggle's storage write landing after Escape had put focus back
    on a versions button.
  - A control whose classes change with the redraw (a pill whose
    status changed) isn't found, and focus falls to the page.

### A banner that appears under the pointer

A toggle in the popup can make the reload banner appear. Pushing the
list down would move the row just clicked out from under the pointer,
so the banner covers the top of the list's view instead
(`keepListInPlace` in `popup.ts`):

- **List already scrolling** (the popup is at its full height): the
  list gets shorter by the banner's height and scrolls on by as much.
- **List not scrolling**: the popup keeps its height. The list is
  pinned to its old height less the banner's, and scrolled down by the
  banner's height, so it has a scrollbar.
  - Scrolling back up grows the popup rather than moving the rows.
    With the top row back in view, the pin goes and the scrollbar with
    it.
  - Skipped when the banner would hide more of the list than it
    leaves: the popup just grows.
  - The pin can bring in a scrollbar, which narrows the rows until the
    gutter gives way to it. The gutter is fitted before the pinned
    height is measured (`fitGutter`), so a heading that would rewrap
    for that moment doesn't leave the list a line taller.
- The banner going (ticking the box back, say) undoes this: the list
  scrolls back by as much, and a pinned one grows into the space.
- Already up as the popup opens, the banner is just drawn at the top.

## The global switch

The header's switch turns script injection off and on, as the collections
page's does. What it does to registration:
[script-enablement.md](script-enablement.md#the-global-switch).

- It sends `POPUP_SET_ENABLED_MESSAGE` with target `all`, then
  refreshes the view itself rather than waiting for the worker's
  change report.
- The banners it adds or removes push the list down or pull it up: the
  list keeps its own scroll position, rather than holding the rows
  under the pointer as a row's checkbox does
  ([A banner that appears under the pointer](#a-banner-that-appears-under-the-pointer)). The click was in the header, so
  the list just shows what changed.
- While it's off, the yellow banner shows on every page.
- In a [blocked copy](script-enablement.md#blocked-copies), the switch is
  disabled and a red banner with the reason is all the popup shows.
- The rows and groups keep the places the scripts' and collections'
  own switches give them.
- Scripts that would run otherwise are grayed, with their boxes still
  ticked, and show `Not loaded` (`Not run: script injection is off`).
  The badge counts them in gray, as after a reload with no
  userscripts.
  - The worker marks each collection the switch holds back
    (`switchedOff` on the view's collections): one whose own switch is
    on.
  - Their box tooltip's second line: `Script will not run because script
    injection is off`.
- Manual scripts are unaffected: they still offer **Manual script: Run
  now**.
- A script still running from before shows `Still running`, with the
  reload banner.

## Collection groups

Scripts sit under a heading per collection: one group per collection,
whatever its scripts' states.

- **Order:** enabled collections first, then disabled ones, each part
  in the collections page's order. `Removed scripts` comes last.
  - The collection's own switch decides, not the global one, so the
    global switch doesn't reorder the groups.
  - The order is fixed while the popup is open
    ([A layout that stays put](#a-layout-that-stays-put)).
- **Rows** are sorted by name within a group. Toggling a script never
  moves its row.
- **Status shows on the row**: the checkbox, the pill, graying for a
  collection that's off, and the [row lines](#row-lines).
- A collection shows only when it has rows: one whose scripts all
  have an active copy elsewhere has none.

### The heading

- The heading, left to right:
  - The collection's **switch**, as on the collections page. It shows
    and sets the collection's own setting, and stays usable while the
    global switch is off.
    - Turning it on keeps one copy of each script running, as the
      collections page's does
      ([script-enablement.md](script-enablement.md#turning-a-collection-on)).
      Ctrl/Cmd-click opts out.
  - **Collection name**: a link to that collection on the collections
    page.
  - Its **type bubble**, as on the collections page. It shares an
    inline box with the name, so a name that wraps keeps the bubble
    right after its last word.
  - A **⋯ menu**: Collection details, Collection options (the edit
    dialog).
- A collection that's off has its group's heading grayed.
  - Its rows are grayed, ticked boxes included: the box shows the
    script's own setting, which is kept but has no effect.
  - The box's tooltip adds a second line: `Script will not run because
    its collection is disabled`.
- The global switch off grays every collection's rows the same way, but
  leaves the groups in their order (see
  [The global switch](#the-global-switch)).

### Why by collection

- Each collection has one place in the list, and a row stays where it
  is when its script or collection is toggled.
- Costs:
  - Running scripts don't sit together at the top: each row's pill and
    lines show its state.
  - There's no single alphabetical order across collections.
  - Picking a copy in another collection from the versions menu lists
    that copy in its own collection's group.
- The other design considered: a flat alphabetical list, showing the
  collection only on a duplicated script's extra line.

## Implementation notes

- **Messages** (`popup-view.ts`), popup → worker, only accepted from
  extension pages:
  - `sm:popup-view` gets the `PopupView` for a tab.
  - `sm:popup-reload` reloads with a `ReloadMode`.
  - `sm:popup-command` runs a menu command.
  - `sm:popup-set-enabled` ticks or unticks a script's or collection's
    box, with `solo` for a Ctrl/Cmd-click (`setScriptEnabledExclusive`,
    `setCollectionEnabledExclusive` in the worker; see
    [script-enablement.md](script-enablement.md)).
- **Closing**: over the port, the worker sends `sm:popup-close` when
  a double click takes the popup back, and the popup sends
  `sm:popup-closing` before it closes itself after an action.
- **Live updates**:
  - An open popup holds a port named for its tab (`sm-popup:<id>`).
    The worker sends `sm:popup-changed` over it from `renderBadge` and
    on menu-command changes, and only to popups showing that tab.
  - The port drops when the worker idles out; the popup reopens it.
  - The popup also refreshes on writes to the stored scripts and
    collections (`touchesStructuralRows`), not on session writes.
  - Refreshes are debounced, only the latest reply is drawn, and a
    view equal to the one on screen isn't redrawn. A redraw keeps the
    scroll position.
- **Collection options** opens the collections page at
  `#edit-collection-<id>`, which scrolls to the collection and opens its
  edit dialog.
- **Which tab**: the active tab of the popup's window; `?tab=<id>`
  names one, so e2e tests can open the page in a plain tab.
  - `&close=1` then has it close itself after opening a page, as a
    real popup does.
- **Closing**: a link closes the popup only once its tab is open.
  Closing ends the page, and an open still in flight with it.
- **Empty states**: `No scripts match this page.`, and on a page no
  script can run on (`chrome://`, `about:`): `SourceMonkey can't run
  scripts on this page.`
- **Not listed**: a script removed since load that isn't running here,
  and an sm-dev run's scratch script outside that run's tabs.

## Load time

- Chrome builds a fresh page every time the popup opens, and loads
  each module the page imports as its own file before the script runs.
- Measured in the e2e browser, with 20 scripts listed:
  - The page starts about 10ms after `openPopup` is called.
  - Its script starts some 30-60ms later.
  - Fetching the view from the worker and drawing it takes about 10ms.
- So the popup imports only light modules:
  - Toggles go to the worker as a message rather than importing the
    script store, which brings the script build and file loading.
  - It reads the key layout from `structural-keys.ts`, and location
    naming from `file-locations.ts` and `location-kinds.ts` (through
    `collection-display.ts`), never `directories.ts`.
  - `tests/unit/popup-imports.test.mjs` checks this.
