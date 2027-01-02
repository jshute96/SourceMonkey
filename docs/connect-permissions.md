# `@connect` permissions

How SourceMonkey decides whether a script's `GM_xmlhttpRequest` may
reach a site. Each site is set to Allow, Ask or Deny for the script, on
the install page, on the script's page, or by answering a prompt.

- What the states mean and how updates change them:
  [`src/extension/connect-permissions.ts`](../src/extension/connect-permissions.ts)
- `@connect` rules, URL checks and messages: [`src/gm-connect.ts`](../src/gm-connect.ts)
- Prompt, worker side: [`src/extension/connect-prompt.ts`](../src/extension/connect-prompt.ts)
- Prompt window: [`src/connect-prompt.html`](../src/connect-prompt.html),
  [`src/extension/connect-prompt-page.ts`](../src/extension/connect-prompt-page.ts)
- Stored permissions: [`src/extension/connect-grants.ts`](../src/extension/connect-grants.ts)
- Buttons on both pages: `addConnect` in [`src/extension/script-details.ts`](../src/extension/script-details.ts)
- Tests: `tests/e2e/gm-connect.spec.ts`, `tests/unit/gm-connect.test.mjs`,
  `tests/unit/connect-permissions.test.mjs`

Related: [GM-APIs.md](GM-APIs.md) (the rest of `GM_xmlhttpRequest`),
[supported-GM-APIs.md](user-guide/supported-GM-APIs.md#connect-gating) (what a
script author sees), [script-viewer.md](script-viewer.md) (the Network
access row).

## Overview

A request always goes ahead when:

- it goes to the requesting page's own origin, or
- it is a `data:` URL, which holds its own content and contacts no
  site.

Any other http(s) request depends on the script's permission for its
host:

- **Allow**: the request goes ahead.
- **Ask**: the **connection prompt** asks the user, and the answer is
  kept for the script (or not, for the one-time choices).
- **Deny**: the request fails without asking.

Any other kind of URL (`ws:`, `blob:`) is refused, and so is a `file:`
URL (see [Local files](#local-files)).

## Permissions

A script has a permission for:

- each site its `@connect` lines declare (`self` counts as one),
- each other host the user answered about, and
- **All other sites**.

### Which one applies

The most specific one that covers the host (`connectState`):

1. The user's answer about that very host.
2. The declared site with the longest name that covers it.
3. `self`, if the host is one of the script's own.
4. All other sites, which is Ask until the user changes it.

So `example.com` can be allowed with `ads.example.com` denied, and a
declared site set to Ask still asks when all other sites are allowed.

### Defaults

- A new script's declared sites are allowed.
- **A site an update adds starts as Ask**, so an update can't give
  itself access to a new site (`grantsAfterUpdate`), unless its
  collection is [trusted](#trusted-collections). This applies to all
  updates: automatic ones, Update, an edited local file, and a backup
  imported over an installed script. The script's Log names the sites.
  - The new permissions are written in the same storage write as the new
    version, so it never runs with access to them.
  - A site removed by one update and added back by another is new again.
  - A broken version in between doesn't reset this: the last known sites
    are kept to compare against.
- Exceptions, which don't start as Ask:
  - `self`, since the script already runs on those sites.
  - A site that an earlier choice covers in full, such as
    `api.example.com` when `example.com` is allowed or denied. It gets
    the same state.
  - A site whose own host the user denied in a prompt, which is denied.
  - Scripts an sm-dev run pushes, which are the developer's own edits.
- A denied site the script no longer declares stays denied, and is
  listed as undeclared. A denied `self` isn't listed or used while
  undeclared, but is still denied if an update brings it back.

### Trusted collections

**Trust script updates in this collection**, in a collection's dialog,
decides whether sites new to the user start as Allow (`trustConnect` on
the collection's row, read by `trustsNewSites`).

- It's on by default for directory, manifest and GitHub collections, and
  off for scripts collections.
  - Adding a directory or manifest is a choice to take whatever scripts
    it has. In a scripts collection, each script was installed on its
    own.
- With it on, sites that updates add are allowed. An earlier choice that
  covers a site, such as Deny for its parent domain or for all other
  sites, still decides it.
- It never applies to `@connect *`, which is [ignored](#connect--is-ignored)
  in trusted collections too. Only the user can allow all other sites.
- With it off, sites that updates add start as Ask. So do all the sites,
  apart from `self`, of a script that a refresh finds in a directory or
  manifest.
- In a scripts collection, it applies only to updates. A script
  installed there gets the install page's permissions, or the defaults.
- It applies when a script or update arrives. Changing it, or moving a
  script to another collection, doesn't change permissions the scripts
  already have.

### The buttons

The Network access row shows each site after its buttons, with its
state's button held down and colored: blue for Ask, green for Allow and
red for Deny.

- The buttons are all one width, so they form columns in both lists.
- Each row's height is a whole number of screen pixels (`--device-px`,
  set by `trackDevicePixel` in `page-top.ts`), so the gaps between rows
  look even at a fractional display scale. Neighboring buttons overlap
  by their border's drawn width, which is rounded too (`.seg` in
  `styles.css`).
- Declared sites are in the script's order, and undeclared ones are
  sorted by host, so changing a permission doesn't move a site. All
  other sites is last in its list.
- Declared sites have **Ask**, **Allow** and **Deny**.
- An undeclared host has **✕**, **Allow** and **Deny**. Ask would be the
  same as having no entry, so ✕ takes its place and removes the entry.
- All other sites is a declared site if the script has `@connect *`.
  Otherwise it is an undeclared one, listed only once it is allowed or
  denied, such as by **Allow all sites** in a prompt. With no site
  beside it, it reads **All sites**.
- Choosing Allow or Deny on the script's page also answers an open
  prompt for that site.

### The install page

The page shows the same buttons, and highlights all the sites in
yellow, whatever their state. `initialChoices` sets the starting states:

- With no version of the script installed, the declared sites are Allow.
- Otherwise, each site gets what the installed versions have set for it,
  leaving out Ask. If they all allow it, it's Allow. If they all deny it,
  it's Deny. If they disagree, or none has a setting, it's Ask.
  - A version that doesn't have the site counts as its setting for all
    other sites.
  - All other sites is combined the same way.
  - `self` is Allow when no version has a setting for it.
  - A broken version counts too, by its stored permissions.
- Undeclared sites that the installed versions allow or deny are listed
  too. If the versions disagree about one, it isn't listed, and whatever
  covers it (a declared site, or all other sites) is Ask rather than
  Allow.

What the buttons do then depends on the action:

- **Install** gives the new copy the states as shown. They are stored
  with the script's first row, before its text is read. If the file
  gained a site since the page read it, that site is Ask.
- **Update** applies Allow and Deny to the updated version. Ask leaves
  what that version had, and a site new to it stays Ask, even in a
  trusted collection. This happens after the update succeeds
  (`applyConnectChoices`).

### Other ways to add a script

- Make local copy gives a new copy the original's permissions.
- A directory or manifest collection's setting decides for the scripts
  found in it ([above](#trusted-collections)). Permissions of the
  script's other installed versions aren't looked at.
- A SourceMonkey backup lists each script's permissions
  ([export-format.md](export-format.md#script_manifestjson)), and an
  import can use them ([import.md](import.md#the-dialog)).
  - For an existing script, a site the backup doesn't list keeps its
    state, declared or not (`withBackupGrants`). All other sites gets
    the backup's state.
  - A script from another manager's backup gets the defaults.

### Storage

One `connectGrants:<id>` row per script (`ConnectGrants`):

- `hosts` and `denied` hold answers about single hosts. `allHosts` or
  `denyOthers` holds the state of all other sites.
- `declared` holds the states of the `@connect` sites. Without it, all
  of them are allowed, which is also what a row from an older
  SourceMonkey means. With it, a site it doesn't list is Ask.
- `example.com` and `*.example.com` cover the same hosts, so they share
  one entry (`connectKey`).
- With all defaults, there is no row.
- Changes take the store's lock
  ([storage.md](storage.md#write-serialization-mutate)), since an update
  writes this row too. They read the script's header under the lock as
  well: an older header would drop the states of sites that an update
  just added.

## `@connect *` is ignored

- `*` covers no host. A script that declares it gets the prompt for
  each site its other `@connect` lines don't cover.
- Honoring it would give a script every site the user is signed in to,
  and an update could add it with nobody noticing.
- **Allow all sites** in the prompt, or Allow for this line on the
  script's page, gives the same reach (close to what VM allows every
  script), but only the user can choose it.
- The script's page shows the line as **All other sites**, or **All
  sites** when it lists no others.

## Compared with the reference managers

- TM, in its default mode, prompts for an undeclared host only when
  the script has no `@connect` or includes `*`. With only specific
  hosts declared, it refuses other hosts without asking. SourceMonkey
  asks in both cases.
- TM doesn't treat `*` as a grant either. It adds an "Always allow all
  domains" button to the prompt.
- TM allows `data:` URLs without checking, and since TM 4.0 the page's
  own origin needs no `@connect`.
- VM doesn't enforce `@connect` at all. Its install-confirm page lists
  the declared hosts, and nothing checks them at request time.
- A script that grants `GM_xmlhttpRequest` with no `@connect`, or only
  `@connect *`, gets a parse-time info note (`extractStartupLogs` in
  `script-build.ts`), saying SourceMonkey will ask.

## Local files

A request to a `file:` URL is refused whatever the rules say.

- SourceMonkey needs Chrome's "Allow access to file URLs" to load local
  scripts, so for many users a request could read any file on disk.
- VM refuses these by default too. So does TM, except for files the
  script lists in its own `@require` or `@resource`.
  - SourceMonkey has no such exception, since the script can read a
    resource with `GM_getResourceText`.
  - Both have a setting that allows all local files; SourceMonkey
    doesn't.
- The error (`localFileRefusedMessage`) doesn't mention the `@connect`
  rules, since no rule would allow the request.

A script can still use a file of its own through `@resource` (see
[resources.md](resources.md)).

## The page's own origin

- Refusing it protects nothing: the page could `fetch` that URL
  itself. So it's allowed with or without rules, as in TM 4.
- Exact origin match (scheme, host and port), http(s) only. A
  `file:` page can't request local files either (see
  [Local files](#local-files)).
- A trailing dot is dropped from hosts (`example.com.` is
  `example.com`), so it can't get around a Deny.
- `self` covers the page's host too (any port), on top of the
  script's `@match` / `@include` hosts.
- A relative request URL is resolved in the page, against
  `document.baseURI` (`resolvePageUrl` in `wrapper-gm-runtime.js`), as
  `GM_download` does. The worker has no page to be relative to.

## The connection prompt

Worker side: `connect-prompt.ts`. Window: `connect-prompt.html` and
`connect-prompt-page.ts`. Answers: `connect-grants.ts`. It opens for a
host whose permission is Ask, declared or not.

- A small popup window of the extension's own, not something drawn in
  the page, so the page can neither fake nor click it. No button
  starts focused, so a key meant for the page can't answer it.
- The buttons start disabled in the HTML, and the page's script
  enables each one as it attaches its click handler. A click that
  lands before the script runs would otherwise do nothing.
- It names the script (linked to its page) and the site (linked at its
  root), and says that allowing lets the script act as the user there.
  The site link's tooltip has the request's method and URL, without the
  query string (that often holds keys).
- The choices, in two rows:
  - "Allow one time?": **Allow once** lets the requests waiting on the
    prompt go, and **Cancel** blocks them. Neither keeps anything, so
    the next request asks again. Closing the window counts as Cancel.
  - "Allow permanently?": **Allow** keeps the site in
    `chrome.storage.local`, across refreshes and updates, until reset or
    the script is removed. **Allow all sites** does the same for all
    hosts. **Deny** keeps the site the same way, as a denial. Each
    answer about a site replaces the other. Allow all sites sets
    All other sites, so sites with their own Allow, Ask or Deny keep it.
    If the prompt is about a site set to Ask, the host it names is
    allowed as well, so the prompt doesn't come right back.
  - An answer covers just the host asked about, even when the declared
    site covering it is wider. An answer about the very host a
    declared site names shows on that site. Pressing the held button
    there applies it to the whole site, subdomains included.
- One window per (script, host). Requests that arrive while it is up
  wait on the same answer. Cancel (or closing) keeps nothing, so a
  script that retries at once reopens it; Deny is the answer that
  stops that.
- A request sent just after the user clicks or presses Enter reopens
  the window it waits on: a new one opens over the page's window, and
  the old one closes.
  - The old window may be hidden or on another desktop, and the click
    would seem to do nothing. Raising it isn't as sure: a window manager
    may only flash it in the taskbar.
  - The page reports a click, Enter or a use of a script's menu command
    in the last 5 seconds (`noteUserAction` in `wrapper-gm-runtime.js`).
    Other requests, such as a timer's, wait without reopening.
  - Other keys don't count, so a script that polls a site can't take the
    keyboard while the user types. (`navigator.userActivation` counts
    typing, so it isn't used.) After a click or Enter, a loop's requests
    count for those 5 seconds.
  - Within 5 seconds of its opening (`RESHOW_AFTER_MS`), the window is
    raised and focused instead. So is an older one when Chrome can't
    open a new window.
  - Nothing happens while the prompt has focus.
  - It stays the same prompt: the waiting requests carry over, their
    4-minute limits keep running, and sm-dev isn't told.
- Each request waits up to 4 minutes (`CONNECT_PROMPT_WAIT_MS`), under
  the page's own 5-minute give-up, then fails with a message saying
  the prompt had no answer.
- A prompt with no request left waiting on it (past the 4 minutes,
  aborted, or its tab closed) closes, so it doesn't ask about nothing
  or keep the worker running.
- A script gets at most 3 prompt windows at once
  (`MAX_PROMPTS_PER_SCRIPT`). A request for a fourth site fails at once,
  so a script looping over hosts can't bury the user in windows. If
  the user just clicked, the newest of the 3 reopens or is raised in
  the same way, so there is one to answer.
- The window sends a message every 20 seconds, so the worker isn't
  stopped for being idle while requests wait on it.
- The answer carries the script id and host, so it is saved even if
  the worker restarted and lost track of the window. The worker takes
  answers only from the prompt page itself.
- A request aborted (or whose tab closed) while it waits stops waiting
  at once. `reserveXhr` makes it abortable before `runXhr` starts, and
  the post-redirect check is given the request's abort signal too.
- Time spent on a prompt doesn't count against the request's own
  `timeout`:
  - It starts only in `runXhr`, after a prompt for the first URL is
    answered.
  - It pauses during the post-redirect check, and resumes with the time
    that was left.
- The Log tab (`gm-xhr` source) gets:
  - an info entry when a prompt opens, naming the request (without its
    query string);
  - an entry for the answer: info for an allowance, a warning for Deny,
    Cancel or closing;
  - a warning when a kept denial blocks a request, once per site for
    each page the script runs on (keyed by the page's document), so a
    retrying script doesn't fill the log.
- The script's page lists the answers under Network access (see
  [The buttons](#the-buttons)).
- sm-dev shows each prompt as a dialog and answers it with `dialog`
  commands (see [sm-dev-dialogs.md](sm-dev-dialogs.md)).

## Rules

Grammar (lower-case before matching):

- `*` — [ignored](#connect--is-ignored): it matches no host.
- `self` — the script's own `@match`/`@include` hosts (and
  `*.host` subdomains in those globs contribute `host`).
- `example.com` — that host **and** any subdomain, as TM documents
  (`@connect example.com` covers `api.example.com`). Matched on whole
  labels, so `evilexample.com` doesn't match.
  - An IP address or single-label name (`127.0.0.1`, `localhost`,
    `com`) matches only exactly, so a bare rule can't cover a TLD or
    an IP range.
  - Multi-label public suffixes aren't special-cased: `@connect co.uk`
    covers all of `.co.uk`.
- `*.example.com` — the same: `example.com` itself **and** any subdomain.
- A scheme-prefixed URL like `https://example.com` is accepted and
  normalized to its host.

## Where the check runs

- In `handleXhrStart`, before `fetch`. The SW reads the script's
  stored header once (`loadConnectPolicy`), and `decideConnect`
  answers `allow`, `ask`, `deny`, `unsupported`, `local-file` or
  `invalid` for a URL. An `ask` goes to the prompt.
- The script's permissions are read for each check, so a change applies
  to the next request.
- A refused request ships an `error` event back to the page, so the
  userscript's `onerror` catches it.
- The same check runs on the post-redirect URL. `fetch` follows
  redirects by default, so an allowed host could 302 to another one.
  `runXhr` re-checks `res.url` whenever the response was redirected
  (asking about its host if need be) and drops the body, returning an
  `error`, if it's refused. See the redirect note under "Known
  limitations".

## Trust caveat

The same trust caveat as the other async-envelope handlers applies:
the message-supplied `scriptId` is wrapper-supplied, so a sibling
userscript that knows another script's id can spoof an XHR under
that script's `@connect` allowlist. Same-extension userscripts are
within the user's trust boundary. Documented limitation; revisit
if real reports come in.

## Known limitations

- **A redirect's outbound hop still happens.**
  - The post-redirect check refuses to hand the script the response,
    but `fetch` has already sent the request to the redirect target.
  - `fetch` gives no per-hop hook, and `redirect: 'manual'` yields an
    opaque response with no readable `Location`.
  - A script that asks for `redirect: 'manual'` gets the redirect
    response itself, and the target isn't contacted, so no check of
    the target is needed.
  - That hop carries the user's cookies. So a script can provoke a
    blind credentialed request to a site it wasn't allowed: the
    response stays out of reach, the side effect on the target doesn't.
- **One prompt window per site**, up to 3 per script. One window
  listing several sites would be kinder (see TODO.md).
- **An answer covers one exact host**, not its subdomains. Allow all
  sites covers them, unless a declared site set to Ask or Deny does.
