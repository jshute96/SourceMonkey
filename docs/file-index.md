# File Index

One-line descriptions of every source file, grouped by directory.

## Root Files

| File | Description |
|------|-------------|
| `README.md` | Landing page: what SourceMonkey is, getting started, and links to the user guides |
| `CLAUDE.md` | Guidance for AI agents working in this repository |
| `TODO.md` | Backlog of candidate follow-ups and enhancements, with the trade-off behind each — not a list of obligations |
| `LICENSE` | MIT license text |
| `package.json` | Node project manifest, scripts, devDependencies |
| `pnpm-lock.yaml` | pnpm dependency lockfile |
| `.pnpmfile.cjs` | pnpm hook run when packing for npm: drops `scripts`, and sets `sourcemonkey`'s npm description |
| `.npmrc` | Makes npm show install scripts' output, so the pnpm-only `preinstall` check explains itself under npm or npx |
| `.nojekyll` | Empty marker so GitHub Pages serves the repo's files as they are, without Jekyll processing |
| `packages/sourcemonkey/README.md` | The `sourcemonkey` npm page: the tools, install, and a first run and test |
| `pnpm-workspace.yaml` | pnpm workspace: the root `sourcemonkey` package plus `packages/sm-dev` |
| `packages/sm-dev/package.json` | The `sm-dev` npm package, a wrapper over `sourcemonkey` so `npx sm-dev` works |
| `packages/sm-dev/cli.js` | The wrapper's `sm-dev` command: imports and so runs `sourcemonkey`'s launcher |
| `packages/sm-dev/README.md` | The wrapper's npm page: what it is, and to install `sourcemonkey` in a repo instead |
| `tsconfig.json` | TypeScript compiler config for the extension build |
| `tsconfig.lib.json` | The `sourcemonkey` package build: every module plus the harness, with declarations, into `lib/` |
| `tsconfig.tests.json` | Typecheck-only config extending the build one to cover `tests/` (`pnpm run typecheck`) |
| `playwright.config.ts` | Playwright test runner config (e2e suite) |
| `.gitignore` | Git ignore rules |
| `.gitattributes` | Checks text files out with LF line endings on every system |
| `.github/workflows/tests.yml` | GitHub Actions workflow: the test suites on Linux, macOS and Windows, automatically or by hand, whole or in part |

## Local Claude Config (`.claude/`)

| File | Description |
|------|-------------|
| `.claude/settings.json` | Local dev settings — Bash permissions for `pnpm` commands |
| `.claude/commands/codereview.md` | `/codereview` slash command — launches a background review subagent |
| `.claude/skills/SourceMonkey-dev` | Symlink to `skills/SourceMonkey-dev/`, so agents here load the harness skill too |
| `.claude/skills/SourceMonkey-friction` | Symlink to `skills/SourceMonkey-friction/`, so agents here log tool friction too |
| `.claude/skills/SourceMonkey-userscripts` | Symlink to `skills/SourceMonkey-userscripts/`, so agents here load the script-writing skill too |
| `.claude/skills/install-in-SourceMonkey` | Symlink to `skills/install-in-SourceMonkey/` |
| `.claude/skills/install-in-Tampermonkey` | Symlink to `skills/install-in-Tampermonkey/` |
| `.claude/skills/install-in-Violentmonkey` | Symlink to `skills/install-in-Violentmonkey/` |
| `.claude/skills/publish-on-GreasyFork` | Symlink to `skills/publish-on-GreasyFork/` |
| `.claude/skills/userscript-collections` | Symlink to `skills/userscript-collections/` |
| `.claude/skills/corpus-testing/SKILL.md` | Repo-only skill: choosing corpus scripts to test, batches with agents, tidying results, re-testing after fixes |
| `.claude/skills/corpus-testing/references/testing-a-script.md` | What's particular to testing and recording corpus scripts; the brief handed to each agent in a batch |
| `.claude/commands/pushreview.md` | `/pushreview` slash command — `/codereview` then commit + push if clean |

## Build Scripts (`scripts/`)

| File | Description |
|------|-------------|
| `scripts/build.mjs` | Build the extension into `dist/` (assets + `tsc`) and the package into `lib/` (optional `--watch`) |
| `scripts/sm-dev` | Runs the harness's command line from this checkout, from the built `lib/` (it never builds) |
| `scripts/gather-scripts.mjs` | Symlink to the `SourceMonkey-dev` skill's script of the same name, for running it on its own |
| `scripts/zip_extension.sh` | Build and zip `dist/` for distribution; release builds add a Chrome Web Store zip without `key` |
| `scripts/pack-npm.sh` | Pack both npm packages into `.tgz` files, with `packages/sourcemonkey/README.md` as `sourcemonkey`'s README |
| `scripts/release.sh` | Cut a `vX.Y.Z` release: checks, zips and package `.tgz`s, tag, GitHub release (draft by default), npm publish |
| `scripts/release-skills.mjs` | Copies the skills into the SourceMonkey-skills release repo's plugins and sets their version |
| `scripts/serve-examples.mjs` | Local HTTP server for `userscripts/api-examples/`, including the `/__slow/?ms=N` delay route the `headers-run-at` demo needs |
| `scripts/update-public-suffixes.mjs` | Regenerates `src/public-suffixes.ts` from the ICANN section of the Public Suffix List (run by hand, output committed) |
| `scripts/clean-stale-test-profiles.mjs` | Sweep, run before the e2e suites, of temp profiles, data dirs and old test temp files left by runs and browsers that died early |
| `scripts/test-tmpdir.mjs` | The tests' temp folder (`sm-tests[-<user>]` in the system's), and `useTestTmpdir` to point TMPDIR at it |
| `scripts/use-test-tmpdir.mjs` | Gives the process the tests' temp folder; loaded with `node --import` by `test:unit` |
| `scripts/ci-flaky-summary.mjs` | Lists the flaky tests from a GitHub Actions run's Playwright reports on its summary page |
| `scripts/ci-selected-tests.mjs` | Runs the test files, names and repeats picked for a GitHub Actions run started by hand |

## Source (`src/`)

`src/` is split by who loads each module (see
[architecture.md](architecture.md#source-layout)):

- `src/extension/`: modules only the extension loads. Built into
  `dist/extension/`.
- `src/harness/`: the Node-only development harness. Built into
  `lib/harness/`, never into `dist/`.
- Directly in `src/`: modules both use, built into both; plus the pages,
  styles, icons, manifest and injected wrapper sources.

### Shared modules (`src/`)

Modules both the extension and the harness use. Compiled into `dist/`
and `lib/`.

| File | Description |
|------|-------------|
| `src/parse-check-protocol.ts` | Parse-check wire types plus the session-storage off-switch every checker reads |
| `src/parse-location.ts` | Picks between the sandbox's two location probes and maps the reported line back to the file it was written in |
| `src/diagnostic-location.ts` | Shared `{file, line?, column?}` shape every content-derived verdict carries, plus the one phrasing surfaces render it with |
| `src/file-locations.ts` | Location kind and path helpers, `file://` reads, and Chrome's `file://` directory listings |
| `src/github-urls.ts` | Maps a GitHub raw URL to its github.com page |
| `src/github-auth.ts` | Persisted GitHub PAT cache + `githubAuthHeaders(url)` host-gated helper for attaching `Authorization: Bearer …` to api/raw/github.com-raw fetches |
| `src/markup-response.ts` | Detects an HTML page served where JavaScript was expected (Content-Type + leading `<`), and words the failure |
| `src/collection-scan.ts` | Scan primitives shared by the collection scanners, and the manifest parser and entry resolver sm-dev uses too |
| `src/script-build.ts` | Builds a script row from text: header parse and validation, matching, startup logs, `@require` loading, parse check |
| `src/script-display.ts` | Pure display helpers: size/status/storage-usage formatting, the shared status view + viewer / preview / compare URLs, the script label and full source, slash-aware wrapping, name/path decoding, SRI-fragment strip, enable-toggle tooltip, pending-on-disk summary |
| `src/script-icon.ts` | A script's own `@icon`: which header tag declares it, and the size and type rules an icon file must meet |
| `src/version-compare.ts` | Pure `@version` ordering (dotted segments, numeric-aware, prerelease tails) + the newer/older/same/edited verdict and the `-local` suffix |
| `src/version-probe.ts` | Pure probe logic: pick the download URL to check when we don't load from it, and judge staleness |
| `src/script-links.ts` | Pure helpers for the viewer's link rendering: URL/text tokenizer, header-tag classifier sets, `// @tag value` line parser |
| `src/stack-link.ts` | Pure stack-ref helpers: parse refs in a log message, decode our URLs for reading, map a stack's lines back to its files |
| `src/script-source-url.ts` | Canonical `sourcemonkey://SourceMonkey/…` URL builders for every `{code}` entry — main, config, prelude, require, plus page-wide bridge / GM runtime |
| `src/userscript-header.ts` | Parser for the `// ==UserScript== … // ==/UserScript==` metadata block + header/body splitter, with per-tag line numbers, and the declared-homepage lookup |
| `src/url-match.ts` | Pure URL-matching predicate for `@match` / `@include` / `@exclude` patterns (incl. `.tld` hosts), the `@match` grammar check and lenient rewrites, and the wrapper's prebuilt regexes |
| `src/public-suffixes.ts` | Generated: the ICANN public suffix rules that `.tld` host patterns match, one per line |
| `src/unsafe-window-use.ts` | Text scan for an ungranted `unsafeWindow` reference, ignoring a source that declares the name itself |
| `src/runtime-messages.ts` | The `sm:*` report types injected scripts send the service worker, plus its `sm:manual` for sm-dev |
| `src/script-world.ts` | Picks the injection world (page or isolated) and whether a page-world script is sandboxed, from its header |
| `src/eval-hook.ts` | The statement sm-dev's scripts get so `eval` runs in their scope (and their IIFE's), after any `"use strict"` |
| `src/composed-source.ts` | Concatenates `@require` bodies ahead of the script body; owns the injected entry's line layout and the parse check's source, for stack and error mapping |
| `src/channel-placeholder.ts` | The stand-in for the channel key in the static wrapper files, shared with the harness |
| `src/sandboxed-page.ts` | Detects a CSP `sandbox` that blocks page-world scripts; the wording the Log warning and sm-dev's note share |
| `src/debug-log.ts` | Debug-logging gate for verbose lifecycle messages; off by default, toggled via `chrome.storage.local.smDebugLogging` |
| `src/phase-timing.ts` | Debug-gated timers behind the refresh / registration / enable paths: per-sequence phases plus cumulative fan-out totals |
| `src/bytes.ts` | Shared byte helpers: `sha256Hex`, chunked `bytesToBase64` / `base64ToBytes`, and `decodeDataUrl` for `data:` URLs |
| `src/match-targets.ts` | Pure `@match` pattern → `{origin, linkUrl}` extractor, the first-few-distinct-sites list behind multi-icon rows, and the same-directory fallback for site-less patterns |
| `src/file-loader.ts` | Resolves header refs (`@icon`, `@require`, `@resource`) against the script's own URL, containing a local script to its folder; scheme-aware byte + text fetcher reporting why it failed |
| `src/run-context.ts` | The page-vs-service-worker test (`isPageContext`), and the guard that stops a page writing (`assertWorkerContext`) |
| `src/remote-protocol.ts` | What remote control's extension and server share: messages, allowed calls, the handshake's proofs, the key file's format |
| `src/http-read.ts` | One http(s) read, made in the service worker when a page asks — a document fetch acts on the response's `Link: rel=preload` headers |
| `src/external-files.ts` | `@require` + `@resource` orchestrator: resolve, fetch, dedup (cross-script + cross-kind), attach typed entries, word the failures; the `@icon` check |
| `src/local-file-overrides.ts` | Local stand-ins for `@require` / `@resource` / `@icon` declared by absolute URL: search roots (script folder, collection root, configured), host/path suffix candidates, listing-gated probing, containment |
| `src/suggestions.ts` | The collections page's suggested collections and scripts, the setting that shows them, and which to show; the harness turns it off |
| `src/menu-captions.ts` | Which menu commands show: one per script and caption in a tab; shared by the popup and sm-dev |
| `src/gm-api-catalog.ts` | Catalog of supported `GM_*` / `GM.*` APIs: name, async/sync kind, subsystem; helpers for resolving `@grant` lines |
| `src/source-map.ts` | Source Map v3 generator for the concatenated injection entry, plus the reverse lookup the Log tab maps stack refs with |
| `src/gm-xhr-types.ts` | The `GM_xmlhttpRequest` request and event types passed between page and service worker |
| `src/gm-connect.ts` | `@connect` URL-gating helpers — parse rules, extract self hosts, decide whether a URL is allowed, asked about or refused, phrase `GM_xmlhttpRequest`'s errors |
| `src/sm-dev-protocol.ts` | What the extension and sm-dev share: the protocol version, the event line tag, page marker names, the sm-dev skip reason |

### Pages and assets (`src/`)

The manifest, pages, styles, icons and injected wrapper sources. They
stay directly in `src/` so the extension's URLs have no folder in them.

| File | Description |
|------|-------------|
| `src/manifest.json` | MV3 extension manifest |
| `src/parse-sandbox.html` | Sandboxed page (manifest `sandbox.pages`) — the only context allowed `'unsafe-eval'` / `'unsafe-inline'` |
| `src/offscreen.html` | Offscreen document markup — hosts the sandboxed parse iframe |
| `src/collections.html` | Collections page markup: header bar with the global switch, the history bell, Help / Options / Update All and a ⋯ menu, scripts-off banner, Add field, banner slot, collection list |
| `src/history.html` | Change history page markup: header bar, the two filter lines, the entries list |
| `src/popup.html` | Toolbar popup markup ("Active scripts"): header bar with a ⋯ menu (popup.ts adds the global switch), banners, script area |
| `src/options.html` | Options page markup: header bar with the version and Help / Collections, settings list (link-capture toggle, debug-logging toggle), history retention, local search-roots box + file-access banner slot, Downloads-folder field, remote control, GitHub auth token, storage-usage table with links to the debug pages |
| `src/welcome.html` | Page about a new install or an update: a release notes link, whether scripts are on, safety advice, removing the extension |
| `src/connect-remote-control.html` | Page for remote control's connection: pairing, this browser's name and default setting, turning it off |
| `src/userscript.html` | Userscript viewer markup: header bar, status box (banner + versions panel), controls row, install callout + preview actions, details panel, tab strip, code box, log pane |
| `src/compare.html` | Compare page markup: header bar, the fields table slot, view controls, tab strip, diff box |
| `src/connect-prompt.html` | Connection prompt window markup: the standard header bar, the script and site, and the one-time and kept choices |
| `src/debug/storage.html` | Debug storage page markup: header bar, By script / By file / Stored values view buttons, and the storage table |
| `src/debug/icons.html` | Debug icons page markup: common header bar with Delete All action and cached-icons inspection table |
| `src/glyph-sprite.svg` | The one copy of every inline SVG glyph, inlined into each page at `<!--#include glyph-sprite-->` by the build |
| `src/styles.css` | Cross-page shared stylesheet linked by every extension page: the header bar and page column, the button surface, collection bubble + scheme chip, display-name, warning banner, modal dialog shell, install-target select, tab strip, site favicons |
| `src/userscript-prelude.js` | Per-world prelude spliced into each script: run decision, @run-at gate, error capture, sandbox `window` |
| `src/wrapper-bridge.js` | USER_SCRIPT-world bridge for MAIN-world scripts: relays sm:* + GM_* traffic, does GM DOM inserts, spots sandboxed pages and missing messaging |
| `src/wrapper-gm-runtime.js` | Shared per-world `GM_*` runtime — puts itself in the world's registry (shim cache, dual transport, storage cache + stored-value codec + batched writes) |
| `src/icons/icon-{16,48,128}.png` | Toolbar action icons (placeholder) |

### Extension modules (`src/extension/`)

Modules only the extension loads: the service worker, the pages'
scripts, storage, the injector. Compiled into `dist/extension/`.

| File | Description |
|------|-------------|
| `src/extension/parse-check.ts` | SW side of the compile-only parse check — offscreen lifecycle, batching, fails open when unavailable |
| `src/extension/parse-check-client.ts` | The install preview's parse check: embeds its own sandbox frame and compiles there, no service worker involved |
| `src/extension/parse-sandbox-host.ts` | Drives a sandboxed parse frame over postMessage: readiness, timeouts, verdict validation, circuit breaker |
| `src/extension/parse-sandbox.ts` | Sandboxed-page compile probe — `new Function` per source, plus the `<script>` probes that locate the error |
| `src/extension/offscreen.ts` | Offscreen-document relay: the DOM the service worker lacks, hosting a sandboxed parse frame |
| `src/extension/background.ts` | Service worker entrypoint; per-tab badge, toolbar click / double click / right-click items and the popup's view + requests, sm:* listener, the pages' `sm:op` worker-ops port, focus-triggered local refresh, the pages' http-read and log-write relays, injector + match-index bootstrap, first-run collections-page open |
| `src/extension/stall-monitor.ts` | Under debug logging, logs each time the service worker's thread was blocked for over 200 ms |
| `src/extension/install-capture.ts` | Captures http(s) + file:// navigations to `*.user.js` and opens the viewer's preview mode, in a new tab beside a page |
| `src/extension/collections.ts` | Collections page controller — Add-field routing into the dialog, options gear, render, membership repair, in-place updates, refresh highlights + dropped-row ghosts, repaint-from-storage on change, suggestion box, `?update`/`?update_local`/`?update_file`/`?auto_update`/`?add` triggers |
| `src/extension/collection-dialog.ts` | The create / edit collection dialog shared by the collections page and the install page: name / location / options fields, an inferred Type row, live validation, pre-create readability probe, create/install/move wording |
| `src/extension/history.ts` | Change history page controller: filters, checkbox menus, the entry and script rows, collapsing, Install and Re-add collection |
| `src/extension/history-recorder.ts` | Wraps an add, remove, install, move or import so it is recorded in the change history, from reads before and after it |
| `src/extension/auto-refresh-result.ts` | The last daily refresh's result, overall and per collection, and its wording |
| `src/extension/update-result.ts` | What an Update button did: how each script changed, the counts, and their wording |
| `src/extension/auto-refresh-options.ts` | The Options page's automatic refresh status, and its table of collections |
| `src/extension/collection-settings.ts` | A collection's on/off settings, with their defaults and backup names, and the global automatic refresh setting |
| `src/extension/change-history.ts` | The change history's entries: the before/after diff, merging nearby changes, chunked storage with its cap, the bell's unseen count |
| `src/extension/refresh-targets.ts` | Picks the collections/scripts a `?update_local` or `?update_file=<path>` trigger should refresh |
| `src/extension/popup.ts` | Toolbar popup controller: renders the worker's view, the global and collection switches, script toggles, menus, menu commands, reloads |
| `src/extension/more-menu.ts` | The ⋯ button and the menu it opens, shared by the toolbar popup and the collections page |
| `src/extension/popup-commands-open.ts` | SW-side store of which scripts' command lists are open in a tab's popup, kept for the tab's lifetime |
| `src/extension/popup-view.ts` | Pure model of the toolbar popup: rows by collection, statuses, tooltips, reload banner; popup ↔ worker messages |
| `src/extension/script-enablement.ts` | Enable toggles that keep one copy of each script active, restore displaced copies, and run Enable all |
| `src/extension/scripts-switch.ts` | The global switch that turns script injection off: its storage key, reader and worker-side writer |
| `src/extension/install-pause.ts` | Turns script injection off on some installs and updates, and uninstalls the extension on a few forced installs |
| `src/extension/install-block.ts` | Whether this copy may run scripts, from how it was installed: policy and sideloaded copies may not |
| `src/extension/install-page.ts` | Opens the welcome page from the worker, once Chrome has a window for it |
| `src/extension/script-blobs.ts` | Storage format 2: splits script rows from their bodies in shared `blob:<sha256>` rows, reads them back, records the format, deletes unused blobs |
| `src/extension/script-keys.ts` | The identity and location keys that say two rows are copies of one script, shared with the store |
| `src/extension/version-menu.ts` | The versions button and the green menu it opens for picking which copy of a script is enabled |
| `src/extension/version-copies.ts` | Pure: every installed copy of each script, and each copy as the versions menu shows it |
| `src/extension/copy-rivals.ts` | Pure rules for which copies of a script compete: what a click, a versions-list pick or an install turns off, and what keeps a new copy off |
| `src/extension/copy-preference.ts` | Pure order between copies of a script: within one collection, and anywhere (the popup's shown copy) |
| `src/extension/solo-click.ts` | Enable checkbox tooltip with its multi-enable and collection-disabled hints, and the Ctrl/Cmd-click reader |
| `src/extension/options.ts` | Options page controller — boolean setting checkboxes, history retention and deletion, local search-roots box (parse + existence checks, refresh on save), Downloads-folder field, GitHub-token controls, storage-usage table |
| `src/extension/welcome.ts` | Controller for the welcome page: shows and changes the scripts switch, counts scripts, removes the extension |
| `src/extension/welcome-form.ts` | Picks the install or update form of that page from its URL, before the rest loads |
| `src/extension/page-heading.ts` | Import-free module holding the viewer heading's vocabulary and DOM, and the early paint that names the header bar before the page's first paint |
| `src/extension/page-links.ts` | Cross-page links between extension pages: the named Collections / Options tabs, viewer tab reuse, the header bar's home link and buttons |
| `src/extension/user-scripts-access.ts` | "Allow User Scripts" probe, its banner and fix line, and the banner for a copy blocked from running scripts |
| `src/extension/userscript.ts` | Userscript viewer controller — installed mode (`?script=`), preview mode (`?preview=`), in-page switching between copies, the Collection row's Move button, the controls row's Open site link, Make local copy and remove buttons, the removed-script page, live `storage` watchers, log pane |
| `src/extension/compare.ts` | Compare page controller — loads two copies (stored, a preview's download, or an import's backup copy), the fields table with its swap, per-file tabs, unified / side-by-side diff rendering, change-block arrows |
| `src/extension/debug/icons.ts` | Debug icons controller — lists all cached icons with scope, expiry, per-row refresh/delete, and Delete All |
| `src/extension/debug/storage.ts` | Debug storage controller: renders the By script, By file and Stored values views, sortable headings, live repaint, deleting a script's values |
| `src/extension/resize-observer-loop.ts` | Keeps Chrome's harmless ResizeObserver loop error out of the extension Errors panel |
| `src/extension/select-all.ts` | The Ctrl/Cmd-A that selects a page's content rather than the page, given what each page wants selected |
| `src/extension/line-diff.ts` | Pure line diff (Myers) plus hunk folding and change counts, behind the compare page |
| `src/extension/move-dialog.ts` | The move-script dialog opened from the viewer's Collection row: destination dropdown, live refusals, runs the move itself |
| `src/extension/copy-dialog.ts` | The local-copy dialog opened from the viewer's controls row: filename, header fields, dependency checkbox, existing-file checks, runs the copy |
| `src/extension/export-dialog.ts` | The export dialog opened from the collections page's ⋯ menus: what to include, Save As, the result |
| `src/extension/import-dialog.ts` | The import dialog opened from the collections page's ⋯ menu: choose a file, preview against what's installed, choices, result |
| `src/extension/delete-icon.ts` | Paints the two removal glyphs (record, file) and words their tooltips: Uninstall, or Delete for stored-text scripts |
| `src/extension/confirm-dialog.ts` | A yes/no confirmation in the shared dialog shell; asks before uninstalling a script, or deleting its stored values or the change history. Also a message with only OK |
| `src/extension/delete-dialog.ts` | The delete-local-script-file confirmation: the file and its path, the dependency lists, an on-disk watch, runs the deletion |
| `src/extension/file-changes.ts` | Paint-time "deleted" / "update available" file chips and the per-collection "update available" chip: listing-based probe, new-file scan, pending counts, tagging, tooltips |
| `src/extension/local-delete.ts` | Deleting a local copy from disk: which scripts qualify, what goes with them, download-history lookup and removal |
| `src/extension/local-copy.ts` | Local copies of a script: name rules, header rewriting, dependency layout, the `chrome.downloads` write; the worker adds the result |
| `src/extension/export-backup.ts` | The backup export: plans the zip's entries (manifest, TM metadata, values, dependency files), gathers inputs, saves |
| `src/extension/zip-writer.ts` | Builds the export's zip through the vendored fflate library |
| `src/extension/import-backup.ts` | Reads a backup (SourceMonkey, Tampermonkey zip or JSON, Violentmonkey, plain zip) into one list of scripts with values and files |
| `src/extension/import-compare.ts` | Hands a backup's copy of a script from the import dialog to the compare page, over a BroadcastChannel |
| `src/extension/import-plan.ts` | Matches a backup's scripts and collections to what's here, compares them, and turns the import dialog's choices into a request |
| `src/vendor/fflate.d.ts` | Types for fflate, which the build copies to `dist/vendor/fflate.js` |
| `src/extension/script-details.ts` | Builds the viewer's curated details `<dl>` — chosen header fields, the resolved provenance rows, and the Collection row's trailing slot — for both modes, plus the removed page's short panel; lends the compare page its Collection cell |
| `src/extension/details-tooltips.ts` | The one table of tooltip text for the details panel's row labels, plus the mode/site-name lookups |
| `src/extension/location-cell.ts` | A script's location as a link with a copy button: the viewer's Location row and the history page's rows |
| `src/extension/copy-button.ts` | The square copy-to-clipboard button beside a path (viewer rows, delete dialog): sprite glyphs, per-button "Copied" flash, text read at click time |
| `src/extension/script-identity.ts` | Finds other installed copies of a script — match by absolute `fileUrl`, and by `@namespace`+`@name`; the content fingerprint behind the panel's Compare column; the exclusive-enable rule and sweep; the install / move target options |
| `src/extension/select-open-guard.ts` | Opens a `<select>`'s list on the mouse release, so the click that opens it can't also pick from it |
| `src/extension/related-versions.ts` | Renders the "Other versions" panel: a section per relationship, per-copy controls, the preview's install-offer section, the fold toggle, and the collection dropdown Install and Move share |
| `src/extension/code-tabs.ts` | Tabbed code view: tab strip with per-tab URL tooltip + chip, Prism pane, lazy tab bodies, line highlight, gutter clicks, `#file:line:col` hash sync |
| `src/extension/code-links.ts` | Linkifies a Prism-highlighted code block (header-tag values + bare URLs) and builds the shared open-in-new-tab anchor |
| `src/extension/prism-userscript.ts` | Side-effect module: teaches Prism the `// ==UserScript== …` metadata block so it renders as a tinted band |
| `src/extension/directories.ts` | Collection I/O: `classifyLocation`, input canonicalizer, script and http(s) fetch, recursive scanner, manifest parser, scratch-script text reads |
| `src/extension/location-kinds.ts` | Storage-free location naming: a script location's scheme kind, scratch and imported script URLs and keys, sm-dev collection paths |
| `src/extension/file-access.ts` | "Allow access to file URLs" probe plus the shared "File access is disabled." banner, and the "Open extension settings" line the banners share |
| `src/extension/github-provider.ts` | GitHub-only provider integration: URL parsing, default-branch resolution, blob→raw rewrite, Contents-API recursive dir scanner, per-script raw/display URL builders |
| `src/extension/structural-keys.ts` | Storage key layout of the collection index, collection and script rows, `touchesStructuralRows`, the listed collections among stored rows, the pending-removals and active-times keys |
| `src/extension/store-lock.ts` | The one lock that the store's read-and-write sections take turns on |
| `src/extension/script-store.ts` | Persistent userscript store (chrome.storage.local) plus load/refresh pipeline, addCollection / createCollection / installScript / moveScript / setCollectionOptions / probeCollectionLocation, refreshAllCollections, the enable write that stamps active times, membership reconcile, first-run flag, removals that finish after an interruption |
| `src/extension/auto-refresh.ts` | The daily background refresh: its alarm, catching up on a missed run, and which collections it covers |
| `src/extension/script-updater.ts` | Single entry point for refresh; rate-limits opportunistic background checks, and mirrors every load/refresh outcome into the per-script Log |
| `src/extension/version-probe-fetch.ts` | Fetching half of update probes — reads a probe URL's `@version`, with bounded size and timeout |
| `src/extension/collection-display.ts` | Collection-display helpers: bubble key (kind + scheme) and its tooltip, per-row scheme chip, display-name inference, name-in-use + reserved-name checks, free-name numbering, manifest flag, anchor id, disabled-collection label |
| `src/extension/glyph.ts` | Renders a sprite glyph into a button, with the label/tooltip pair and the in-flight spin state |
| `src/extension/script-sites.ts` | Rewrites a script's URL into the hosting site's listing page (Greasy Fork, Sleazy Fork, OpenUserJS, gists) and decides the viewer's row |
| `src/extension/script-url-hash.ts` | Pure `parseHash` / `buildHash` for the viewer's `#<filename>[:<line>[:<col>]]` / `#Log` URL fragment |
| `src/extension/match-index.ts` | In-memory cache of scripts' matching info, world and local-ness, synced with storage; invalid ones only for the popup |
| `src/extension/channel.ts` | The per-install channel key: made and stored, swapped into wrappers, the registry gate expression, a document's key |
| `src/extension/injector.ts` | Incrementally syncs the enabled script set into `chrome.userScripts`, re-checking unverified rows first, and wraps each body with an activation/error shim |
| `src/extension/tab-status.ts` | Pure helpers for per-tab script status (expected ∪ actual, runs in frames), badge colors, and per-tab document LRU |
| `src/extension/toolbar-summary.ts` | Pure: the toolbar badge's count and color and its tooltip's status lines, from the popup's view |
| `src/extension/tab-messaging.ts` | The message for a tab whose isolated world can't message the extension, shared by the bridge and the SW |
| `src/extension/missing-scripts.ts` | Log warnings for scripts that matched a page but never started |
| `src/extension/storage-breakdown.ts` | Storage per script, per stored file (with shared copies) and GM values per script, plus sorting, for the debug page |
| `src/extension/storage-usage.ts` | Sorts storage rows into the Options page's usage table: scripts, `@require`/`@resource` files, shared bodies, GM values, icons |
| `src/extension/storage-scan.ts` | Whole-store reads (`get(null)`, or only the rows a caller wants), naming each and its cost under debug logging |
| `src/extension/row-cache.ts` | The worker's one copy of the collection and script rows and active times, with related-copy indexes |
| `src/extension/worker-client.ts` | Page side of the worker's operations: each page write, sent to the worker over a port |
| `src/extension/remote-control.ts` | Worker side of remote control: finds and checks sm-dev's server, runs its calls, and changes the settings |
| `src/extension/remote-settings.ts` | Remote control's stored settings and connection status, as pages read them |
| `src/extension/connect-remote-control.ts` | Controller for the remote control page: reads sm-dev's key file, pairs, saves the name and default, wakes the worker |
| `src/extension/worker-ops.ts` | Worker side of those operations: the table of what pages may ask it to run, and the port listener |
| `src/extension/concurrency.ts` | Bounded fan-out helper plus the nested per-collection / per-script, probe, and directory-scan limits |
| `src/extension/connect-grants.ts` | Reads and changes each script's stored connect permissions in local storage |
| `src/extension/connect-permissions.ts` | Which of Allow, Ask or Deny applies to a host, and how updates, installs and backups change it |
| `src/extension/connect-prompt.ts` | Connection prompt, worker side: opens the window, holds requests on its answer, saves it, reports to sm-dev |
| `src/extension/connect-prompt-page.ts` | Connection prompt window controller: fills it from the query string and sends the answer to the worker |
| `src/extension/refresh-error.ts` | Session-storage map of collections whose last refresh was read but could not be saved, plus its shared message |
| `src/extension/sw-teardown.ts` | Marks `No SW` rejections (chrome.* calls cut off by service-worker shutdown) handled so they stay out of the Errors panel |
| `src/extension/script-log-id.ts` | Computes each script's "log ID" (`foo.user.js#E4`: basename and script number) used in every log line and the viewer |
| `src/extension/managed-changes.ts` | sm-dev's changes to collections and installed scripts, and what `script show`, `print` and `save` read |
| `src/extension/managed-items.ts` | The collections and installed scripts in the shapes sm-dev's `collection list` and `script list` read |
| `src/extension/fit-labels.ts` | Keeps a button as wide as the widest label it can have, so changing it doesn't move its neighbors |
| `src/extension/page-top.ts` | The part of a page that stays in place as it scrolls, and the space a page keeps for its scrollbar |
| `src/extension/sticky-numbers.ts` | Script and collection numbers (sm-dev's `E4`, `C3`): handing them out, and holding removed ones back before reuse |
| `src/extension/script-log.ts` | Per-script event log store: chrome.storage.session keyed by script ID, serialized appends with a fixed cap, a sibling `loglevel:` sentinel, and a page→worker write relay kept as a guard |
| `src/extension/log-format.ts` | Log cell formatting (time, status/level, source, message) shared by the viewer's table and its CSV export, plus the export's filename |
| `src/extension/script-rejection.ts` | Session-storage record of registrations `chrome.userScripts` refused, plus the one sentence every surface reports it with |
| `src/extension/site-icon.ts` | Site-favicon discovery, `@icon`-header override (incl. local file stand-ins), fetch-and-cache (in the worker, a few at a time), the one-icon-per-site slot renderer, and its icons for sm-dev |
| `src/extension/gm-bindings.ts` | Per-script `GM_*` / `GM.*` binding emitter — generates compile-in `const GM_X = ...` source spliced into the wrapper |
| `src/extension/gm-values.ts` | Row layer for `GM_*` values: `gmval:<scriptId>:<key>` rows in `chrome.storage.local`, used only by the value store |
| `src/extension/value-store.ts` | The worker's one store for `GM_*` values: in-memory maps, numbered writes, saving to disk behind them |
| `src/extension/gm-xhr.ts` | SW-side `GM_xmlhttpRequest` runner — fetch + AbortController, request bodies, the response streamed to the page in pieces, cookies, timeout |
| `src/extension/gm-xhr-redirect.ts` | Reads the redirect status and headers for `GM_xmlhttpRequest`'s `redirect: 'manual'` from `webRequest` |
| `src/extension/gm-xhr-headers.ts` | Forbidden-request-header surgery for `GM_xmlhttpRequest` — classify, tag the URL, compile to a DNR session rule, standing `Origin` rule, stale-rule sweep |
| `src/extension/gm-tab.ts` | SW-side `GM_openInTab` dispatcher (`chrome.tabs.create` + per-request mapping for close-event routing) |
| `src/extension/sm-dev-link.ts` | SW side of sm-dev: tab claims and run leases, when a test collection is stale, the event stream to runs |
| `src/extension/gm-download.ts` | SW-side `GM_download` dispatcher (`chrome.downloads` for http(s) + per-request mapping for progress/terminal routing) |
| `src/extension/gm-notification.ts` | SW-side `GM_notification` dispatcher (`chrome.notifications.create` + per-request mapping for click/close routing) |
| `src/extension/gm-url-scheme.ts` | Shared URL-scheme gate for the SW-side GM_* dispatchers (parse + allowlist check for tabs / notifications / downloads) |
| `src/extension/gm-originator-map.ts` | Shared shed-on-tab-close helper for the gm-tab / gm-download per-request maps (drop entries by originator tab) |
| `src/extension/frame-info.ts` | Whether a message came from an iframe or a page's top frame, and which page, via `webNavigation.getFrame` |
| `src/extension/gm-menu.ts` | SW-side `GM_registerMenuCommand` per-(tab, document, script) command registry feeding the toolbar popup |
| `src/extension/session-mirror.ts` | Keeps a worker module's in-memory table in session storage so it survives the idle worker being stopped |
| `src/extension/gm-url-change.ts` | SW-side `window.onurlchange` driver — forwards `webNavigation.onHistoryStateUpdated` to the changed document as `sm:url-change` |
| `src/extension/gm-tab-data.ts` | SW-side store for `GM_getTab` / `GM_saveTab` / `GM_getTabs`: per-(tab, script) objects mirrored to session storage |
| `src/extension/gm-window-control.ts` | SW-side `window.close` / `window.focus` driver — closes or fronts the sender's own tab via `chrome.tabs` / `chrome.windows` |

### Development harness (`src/harness/`)

Node-side code Chrome never loads. Compiled into `lib/harness/`, and
published as the `sourcemonkey/harness` entry and the `sm-dev`
command. See `docs/harness-design.md` and `docs/sm-dev-design.md`.

| File | Description |
|------|-------------|
| `src/harness/eval-completion.ts` | Makes the last expression statement of `eval` code the `return` of its async wrapper |
| `src/harness/index.ts` | Public entry of the harness package: re-exports the install pipeline, hosts, page watcher, and Playwright fixture |
| `src/harness/page-output.ts` | Whose a page's console lines and errors are (a run script's or the page's), and how logged DOM nodes read |
| `src/harness/run-logs.ts` | A run's log: the sources, the run-wide buffer, `--log-source` / `--since` / `--tail` parsing, how lines read, and folding the stream's repeats |
| `src/harness/prepare.ts` | Runs the real install pipeline over a file or text under Node and returns the stored row, its id, world, matching, and diagnostics; also how paths are shown |
| `src/harness/parse-check-node.ts` | Node counterpart of the sandboxed parse check: `new Function` verdict plus `vm.Script` location probes |
| `src/harness/host.ts` | What a run or fixture test knows of its scripts: their reports, a copy of their values, menus, and the waits on them |
| `src/harness/page-watch.ts` | Watch-only page attachment: documents, DOM activity and requests for `wait`, `eval` worlds, the tab's scripts |
| `src/harness/fixture.ts` | The Playwright fixture a consumer repo imports: scripts pushed into the real extension, `gm`, `reports`, request fakes |
| `src/harness/save-html.ts` | Saving a page's DOM with a header of its URL and running userscripts, and reading that header |
| `src/harness/saved-pages.ts` | Serving a saved page at its URL for `--from-saved` and `serveHtml`, with its `_files` folder |
| `src/harness/checks.ts` | `match` and `validate`'s shared half: finding the scripts named, and the lines each prints |
| `src/harness/path-args.ts` | Globs (`*`, `**`) and directory searches for sm-dev's file arguments |
| `src/harness/playwright-chromium.ts` | Loads the repo's Playwright or sm-dev's own, explains a missing Chromium build, and why Chromium didn't start |
| `src/harness/command-lines.ts` | Input lines into a run's commands: multi-line `{{ ... }}` blocks (`eval`, `set`, `type`, `cdp`), comments, sent lists |
| `src/harness/command-limit.ts` | The time limit on a run's commands, and stopping a page stuck running JavaScript |
| `src/harness/command-list.ts` | Every sm-dev command in one list, in the help's named sections, with subcommands, their options, and the help views |
| `src/harness/output-style.ts` | Output markup by role (IDs, URLs, commands), sm-dev's message prefixes, tables, and painting lines for a terminal |
| `src/harness/help-format.ts` | Help text layout: wrapping by shown width, bullets, `code` spans, and painting them in color for a terminal |
| `src/harness/command-args.ts` | The one parser of every sm-dev command's words: quotes, flags per subcommand, `--tab` or a leading tab, text, blocks, `--help` |
| `src/harness/prompt-editor.ts` | Multi-line editing of `{{` blocks at the `--interactive` prompt, on top of readline |
| `src/harness/prompt-history.ts` | The `--interactive` prompt's history file (`~/.sm-dev-history`), shared by parallel sessions |
| `src/harness/console-commands.ts` | A run's commands across its tabs (`logs` and `dialog` among them), and the client's `--interactive` prompt |
| `src/harness/json-output.ts` | `--json` output: each command's result type, and the marks a result and a stderr note travel under |
| `src/harness/input-file.ts` | Reads a file a command names for its contents (`eval`, `set`, `type` and `cdp`'s `--file`, `--values-file`) |
| `src/harness/page-commands.ts` | The run commands that drive and read a tab's page, from `click` and `eval` to `snapshot` and raw `cdp` calls |
| `src/harness/snapshot.ts` | `snapshot`'s element refs, the parts it shows (on screen, a selector's matches, `--find`), and `probe --css`'s suggested CSS selectors |
| `src/harness/browser-lang.ts` | `sm-dev start --lang`: checks the tags and sets them on tabs; builds GM requests' `Accept-Language` |
| `src/harness/browser-process.ts` | Ending a browser a run launched, its whole process group, however the run ends |
| `src/harness/browser-launch.ts` | `sm-dev --open-browser`: starts a browser that stays open, on a kept profile for each browser and port, unless one is up |
| `src/harness/chrome-launch.ts` | `--temp-browser --browser-type chrome`: a throwaway Google Chrome with the manager loaded over CDP |
| `src/harness/rebuild-advice.ts` | Gives the steps to rebuild or update sm-dev, by whether it's a local build or a published copy |
| `src/harness/update-check.ts` | Notices a newer published sm-dev: the cache, its detached refresh, and the message |
| `src/harness/project-copy.ts` | Finds the copies of sourcemonkey around a directory, and the update command when it can tell how this one was installed |
| `src/harness/stuck-tabs.ts` | Before `sm-dev start` connects, names the tabs that don't answer (a dialog, say), and waits for them |
| `src/harness/run.ts` | The run process `sm-dev start` spawns: open a browser, push the scripts into SourceMonkey, follow tabs, serve clients |
| `src/harness/extension-launch.ts` | Launches Chromium with the built extension (or a fetched manager) on a temp profile: sm-dev's temp browser, and the e2e suites' browser |
| `src/harness/extension-link.ts` | A run's or fixture test's connection to the real extension: version check, worker calls, pushes, claims and lease, page markers, events; the collection and script calls, also run-less |
| `src/harness/manager-commands.ts` | The `collection` and `script` verbs: list, show, print, save and change a manager's collections and scripts |
| `src/harness/remote-actions.ts` | The `remote` verbs, and the connection `--remote` commands use |
| `src/harness/remote-client.ts` | sm-dev's side of the remote control server: starts it, sends requests, opens the page that wakes a browser |
| `src/harness/remote-config.ts` | Remote control's config file: the key, the port, and the browsers set up |
| `src/harness/remote-server.ts` | The remote control server: browsers on a localhost port, commands on a private socket |
| `src/harness/remote-server-main.ts` | The background process that runs the remote control server |
| `src/harness/external-manager.ts` | Violentmonkey and Tampermonkey: their `collection`/`script` calls, a run's scripts in them, and scripts on a tab |
| `src/harness/violentmonkey.ts` | Violentmonkey, driven by the messages its own pages send, from a hidden options page |
| `src/harness/tampermonkey.ts` | Tampermonkey, driven by the messages its dashboard sends, with local `@require`s rewritten and stack lines mapped back |
| `src/harness/tm-ids.ts` | The E-numbers sm-dev keeps for Tampermonkey's script uuids, in a file in its cache |
| `src/harness/script-mark.ts` | The comment sm-dev adds as a script's last line in another manager: its file, and for a run's, the run |
| `src/harness/managers.ts` | The userscript managers `--manager` names (SourceMonkey, Tampermonkey, Violentmonkey), with their Web Store ids |
| `src/harness/manifest-command.ts` | `sm-dev manifest`: adds scripts to a `script_manifest.json`, creates one, or prunes missing entries |
| `src/harness/browser-extensions.ts` | The managers in a browser, over CDP and a hidden `chrome://extensions`: list, enable, load unpacked, Allow User Scripts; hidden pages kept open |
| `src/harness/manager-fetch.ts` | `manager fetch`: downloads TM or VM from the Chrome Web Store and unpacks its CRX into sm-dev's cache |
| `src/harness/manager-actions.ts` | The `manager` verbs: fetch, install, enable and disable a manager, with their messages |
| `src/harness/manager-advice.ts` | Shared advice for a manager that can't be used: the `manager` command to fix it, or a temp browser |
| `src/harness/extension-host.ts` | Fills a run's or fixture test's host (reports, values, menus) from the extension's events, and answers its commands |
| `src/harness/frames.ts` | A run's iframe ids (`F3`), a tab's frame tree, and matching the extension's frames to Playwright's |
| `src/harness/frame-sessions.ts` | A tab's CDP sessions per process, reaching cross-origin iframes, and finding a frame in them |
| `src/harness/extension-backend.ts` | Finds SourceMonkey in a browser: its id, its service worker, and whether it can run scripts |
| `src/harness/run-log.ts` | A run's log file and temp browser downloads folder: timestamped names in `/tmp/sm-dev-logs-<user>`, stamped lines, per-run links |
| `src/harness/download-watch.ts` | Prints where a download from one of the run's tabs was saved, from Chrome's CDP download events |
| `src/harness/dialogs.ts` | The dialogs waiting on each tab (page, Chrome and SourceMonkey ones), their ids, and how `dialog show` lays them out |
| `src/harness/tab-refs.ts` | Naming and picking a run's tabs (`T2`, target ids), the current tab, the dialog message |
| `src/harness/wait.ts` | The `wait` command, when a tab has settled or a load is done, and the `--timeout-seconds` budget waits share |
| `src/harness/runs.ts` | The runs on this machine: record files, control sockets, and the client connection (`RunClient`) to one |
| `src/harness/launcher.ts` | The `sm-dev` bin: runs the project's own copy of sm-dev when there is one, else its own CLI |
| `src/harness/cli.ts` | The `sm-dev` client: global options, `start`, `attach`, `stop`, `exit`, `validate`, `match`, `clear`, `list`, `--stdin`, `--interactive`, `--version` |

## Userscripts (`userscripts/`)

| File | Description |
|------|-------------|
| `userscripts/README.md` | What each `userscripts/` subdirectory holds, with generated tables of their scripts |
| `userscripts/script_manifest.json` | Every userscript here as one collection, with the directory as each one's category and its site icons |
| `userscripts/*/script_manifest.json` | Each directory's own manifest, so its scripts can be installed as a separate collection |
| `userscripts/site-icons/` | Icons shown in the README tables, generated by `update_site_icons.py` |
| `userscripts/api-examples/` | Interactive example pages, each with its userscripts and Playwright spec; a cross-manager compliance suite (see its `README.md`) |
| `userscripts/examples/` | The examples folder's old location: its manifest, kept for collections added from it, lists the `api-examples/` scripts |
| `userscripts/bad-examples/` | Deliberately broken userscripts, plus a few that only warn, for the SM-only bad-scripts tests |
| `userscripts/bad-examples/README.md` | What the bad examples are for, with a generated table of them |
| `userscripts/example.com/` | Example userscripts that run on the real example.com site, some with specs |
| `userscripts/example.com/README.md` | What the example.com scripts show and how to install them, with a generated table of them |
| `userscripts/greasyfork/` | Userscripts for Greasy Fork pages |
| `userscripts/greasyfork/show-test-results.user.js` | Userscript that shows corpus validation and test status beside each script's stats on Greasy Fork, from GitHub Pages or a local server |
| `userscripts/greasyfork/show-test-results.md` | Its doc: where the panels go, the data files and how they're cached |
| `userscripts/greasyfork/show-test-results.spec.ts` | Spec on the harness fixture: panels on saved script and listing pages, the source menu and the cached copy |
| `userscripts/greasyfork/prefill-forms-from-hash.user.js` | Userscript that fills Greasy Fork's new script, new version and import forms from URL hash parameters; `publish-on-GreasyFork` builds those URLs |
| `userscripts/greasyfork/prefill-forms-from-hash.md` | Its doc: the hash parameters, form selectors and how fields are filled |
| `userscripts/greasyfork/open-prefilled-form.html` | Status page `greasyfork-url.py` opens first; the userscript fills it in and redirects to the form |
| `userscripts/greasyfork/prefill-forms-from-hash.spec.ts` | Spec on the harness fixture: fills saved copies of the real forms from hashes, including `greasyfork-url.py`'s, and tests the opener page |
| `userscripts/greasyfork/test-pages/` | Greasy Fork's new script, new version and import forms saved signed in, and trimmed saved script and listing pages |
| `userscripts/greasyfork/screenshots/` | Screenshots shown in the Greasy Fork scripts' docs |

## Tests (`tests/`)

| File | Description |
|------|-------------|
| `tests/fixtures/extension.ts` | Playwright fixture: launches Chromium with the extension, exposes SW handle, HTTP fixture server, and the `sm` SW-api proxy; `testWithBrowserDownloads` variant leaves downloads to Chrome, `testWithBackForwardCache` keeps the back/forward cache |
| `tests/fixtures/harness.ts` | Fixtures for the `sm-dev` project: the package fixture plus fixture server, scripts dir, `loadScript`, `watchPage` |
| `tests/fixtures/debug-browser.ts` | A headless Chromium with SourceMonkey, a CDP debugging port and a temp profile, stopped with its helper processes |
| `tests/fixtures/manager.ts` | Manager-agnostic Playwright fixture for the examples suite: SM (unpacked build) or TM/VM (fresh browser) per project metadata |
| `tests/fixtures/managers.mjs` | Per-manager table (label, headed env var, test-browser setup) for the TM and VM test fixtures |
| `tests/fixtures/userscript-files.mjs` | Finds `*.user.js` files on disk and reads their `@name`/`@version`, shared by both manager drivers |
| `tests/fixtures/sourcemonkey-launch.ts` | Launch (through sm-dev's launcher), SW-handle and HTTP-fixture-server helpers shared by `extension.ts` and `manager.ts` |
| `tests/fixtures/manager-launch.ts` | Launches a new browser and temp profile with TM or VM from sm-dev's cache, with its permissions granted |
| `tests/fixtures/playwright-browsers.ts` | Finds the folder Playwright keeps its browsers in, for tests that give sm-dev their own environment |
| `tests/fixtures/remove-dir.ts` | Deletes a test's directory, retrying while a closing browser still writes in it |
| `tests/fixtures/skill-commands.ts` | `skillTest` for the `install-in-*` specs: runs the shell commands a `SKILL.md` gives against a test's own browser |
| `tests/fixtures/all-managers-launch.ts` | Launches a browser with SourceMonkey plus TM, VM or both, and VM's file-access and help-page modes |
| `tests/fixtures/slow-route.mjs` | `/__slow/?ms=N` delay route, static content-types, and the shared static-file server used by the fixture server and `scripts/serve-examples.mjs` |
| `tests/fixtures/tampermonkey-driver.mjs` | TM dashboard driver: lists installed scripts, installs via import-from-file, auto-OKs TM permission prompts |
| `tests/fixtures/violentmonkey-driver.mjs` | VM driver: lists and installs scripts through VM's own background commands, installing from a fixture-server URL |
| `tests/fixtures/viewer-selectors.ts` | Userscript-viewer selectors shared by several specs, where the right element isn't the obvious one |
| `tests/fixtures/extension-id.ts` | Computes Chrome's deterministic unpacked-extension ID from an absolute path |
| `tests/fixtures/bad-script-cases.mjs` | Expected status / message / error line for every `userscripts/bad-examples/` file, shared by the e2e spec and the CLI test |
| `tests/fixtures/bridge-forge.ts` | Sends the bridge's events as a page holding the channel key would, for tests of the SW-side gate |
| `tests/fixtures/scripts-dir.ts` | Tmp-dir helper that writes real `*.user.js` files on disk for the production scan/fetch pipeline to ingest |
| `tests/fixtures/zip-read.mjs` | Minimal zip reader for tests of the export, independent of the writer |
| `tests/fixtures/backup-dialogs.ts` | Drives the collections page's export and import dialogs for the export, import and cross-manager specs |
| `tests/fixtures/userscript-server.ts` | Per-test HTTP server with mutable userscript / manifest routes, conditional-GET handling, and a request-arrival wait |
| `tests/fixtures/worker-stop.ts` | Stops the extension's service worker from chrome://serviceworker-internals, and wakes a new one |
| `tests/fixtures/sw-api.ts` | Typed wrapper over the `self.SourceMonkey` SW test surface plus the shared `waitFor` / tab-id / badge-color / all-scripts helpers |
| `tests/fixtures/capture-nav.ts` | Shared `.user.js` capture helpers: start the navigation, wait for the preview, open one in its tab |
| `tests/fixtures/pages/blank.html` | Minimal fixture page served by the in-test HTTP server |
| `tests/fixtures/pages/target.html` | Fixture page with a known `#target` element for injection assertions |
| `tests/fixtures/pages/other.html` | Fixture page used to verify scripts skip non-matching URLs |
| `tests/fixtures/pages/run-at.html` | Fixture page with a slow-blocker script + `#log` list used by the @run-at readyState-window tests |
| `tests/fixtures/pages/window-stop.html` | Fixture page that calls `window.stop()` while an image is pending, so `load` never fires |
| `tests/fixtures/pages/stalled-load.html` | Fixture page whose slow image holds `load` back for 5s, for the `document-idle` fallback |
| `tests/fixtures/pages/slow-dcl.html` | Fixture page held at readyState=loading for ~1s, so DOMContentLoaded lands well after the reload fast-path window |
| `tests/fixtures/pages/early-inline.html` | Fixture page whose first head script records whether a document-start script already ran |
| `tests/fixtures/pages/page-globals.html` | Fixture page defining page-realm globals, so MAIN-vs-isolated world access can be asserted |
| `tests/fixtures/pages/wide-icon.svg` | A red 2:1 SVG sized only by its viewBox, the site icon the favicon-badge tests draw under the badge |
| `tests/fixtures/pages/stopped.html` | Fixture page that stops its own load with `window.stop()`, so it never fires `load` |
| `tests/fixtures/pages/strict-csp.html` | Fixture page with `style-src 'none'`, for the CSP exemption of `GM_addStyle` / `GM_addElement` |
| `tests/fixtures/pages/strict-script-csp.html` | Fixture page with `script-src 'self'`, for which CSP governs userscript-inserted scripts |
| `tests/fixtures/pages/set-page-global.js` | Script that sets a page global, loaded as an external `<script src>` by the CSP tests |
| `tests/e2e/smoke.spec.ts` | Smoke test: SW loads, collections page renders, fixture server responds |
| `tests/e2e/exclude-globs.spec.ts` | E2E for `@exclude`: excluded pages stay untouched, a later-added `@exclude` takes effect, plus a Chrome `update`-vs-globs probe |
| `tests/e2e/include-only.spec.ts` | E2E for glob `@include`s: glob-only scripts, globs on another host, and probes of how Chrome reads `includeGlobs` |
| `tests/e2e/tld-hosts.spec.ts` | `.tld` hosts ("any public suffix") in `@match` / `@include` / `@exclude` run where the header says, and only there |
| `tests/e2e/include-regex.spec.ts` | A regex `@include` beside a `@match` registers `<all_urls>` and runs on the regex's pages too |
| `tests/e2e/injection.spec.ts` | End-to-end userscript injection: matching, non-matching, lenient-`@match`, and multiple-script cases |
| `tests/e2e/no-messaging.spec.ts` | A tab with no messaging: scripts say why at once, and the badge and Log show it as an error |
| `tests/e2e/late-bridge.spec.ts` | Page-world scripts injected before the bridge or GM runtime: start, errors and `GM_*` calls still reach the worker |
| `tests/e2e/sync-window.spec.ts` | A navigation racing a registration sync still gets injected, and the set never empties mid-sync |
| `tests/e2e/badge.spec.ts` | Per-tab badge and tooltip: green/red/orange/purple, MISSING, RELOAD, disabled since load, warnings |
| `tests/e2e/sandbox-csp.spec.ts` | Pages sent with a CSP `sandbox` header or in an `<iframe sandbox>`: MAIN-world scripts run isolated instead |
| `tests/e2e/resource-failure.spec.ts` | A `@resource` that doesn't load: the script runs, warns at load, gets "" and logs an error when asking, and a refresh recovers |
| `tests/e2e/worker-restart.spec.ts` | Menu commands, notifications, GM_openInTab handles and skip reloads across a real worker stop |
| `tests/e2e/reload-without-scripts.spec.ts` | "Reload page with no userscripts" and its per-script forms: one-shot skips, gray NOT_LOADED badge, info Log entries |
| `tests/e2e/popup.spec.ts` | The toolbar popup: rows by collection, toggles, removed scripts and the reload banner, exclusive checkbox and shown copy, collection menu, menu commands, single vs double click |
| `tests/e2e/body-reads.spec.ts` | Which reads load script bodies: enable toggles read none, unchanged refreshes one copy; full syncs skip held code |
| `tests/e2e/script-blobs.spec.ts` | Storage format 2 end to end: shared bodies and requires stored once, replaced bodies cleaned up |
| `tests/e2e/script-enablement.spec.ts` | One active copy per script: toggles, collection on / off restores, adding a collection, new copies, Enable all |
| `tests/e2e/scripts-switch.spec.ts` | The global switch from the popup and the collections page: nothing runs, a gray badge, and back on |
| `tests/e2e/install-pause.spec.ts` | Pauses on install and update: the switch, repeat pauses, collections turned off |
| `tests/e2e/install-events.spec.ts` | Real install and update events: the page each opens, and a forced copy uninstalling itself or staying blocked |
| `tests/e2e/focus-refresh.spec.ts` | Focus-triggered refresh: a tab switch or a page's own focus report picks up a local edit; http scripts stay unfetched |
| `tests/e2e/document-start-early.spec.ts` | A document-start script runs before the page's first inline script, a run's own one too in its claimed tab |
| `tests/e2e/reload-fast-path.spec.ts` | Reload triggers sm:check-pending → swap to fresh body on this reload; non-reload navs, world changes, and a newly-needed runtime don't |
| `tests/e2e/reload-fast-path-parse-check.spec.ts` | The reload swap doesn't wait for the parse verdict, and the verdict still lands on the row afterwards |
| `tests/e2e/reload-fast-path-sharing.spec.ts` | Navigation-triggered checks share one collection read, list no folder, and still catch a per-script edit |
| `tests/e2e/collections.spec.ts` | Collection lifecycle (add/refresh/remove/vanished files) via the real file:// scan pipeline |
| `tests/e2e/layout-shift.spec.ts` | Uses each page's controls and checks that nothing else on the page moves |
| `tests/e2e/layout-metrics.spec.ts` | Guards the whole-pixel vertical metrics behind uniform checkbox rendering on collections, viewer, and Options |
| `tests/e2e/header-first-paint.spec.ts` | The collections page's header controls are in its HTML in finished form, so its script doesn't shift them |
| `tests/e2e/live-updates.spec.ts` | Live watchers: collections page + viewer follow `storage.local` writes from another origin without a reload (issue #10) |
| `tests/e2e/update-results.spec.ts` | What the Update buttons show on the collections and script pages, and the history filter for one update |
| `tests/e2e/refresh-highlights.spec.ts` | After a refresh: new vs updated rows, red over either when broken, and the inert ghost a dropped script leaves |
| `tests/e2e/repaint-rows.spec.ts` | Collections page repaints only changed script rows; collection changes and renames repaint all |
| `tests/e2e/user-scripts-banner.spec.ts` | "User scripts are not allowed." banners via the real toggle: collections page recheck and sync, popup bar, lost world settings |
| `tests/e2e/welcome.spec.ts` | The welcome page: both forms, the switch and script count, removals Chrome refuses |
| `tests/e2e/worker-writes.spec.ts` | Page writes run in the worker: enable clicks from its row cache, the cache's upkeep, the settings allowlist |
| `tests/e2e/container-collections.spec.ts` | Container-collection lifecycle: auto-create / reuse on add, duplicate rejection, refresh refetches every child |
| `tests/e2e/collection-dialog.spec.ts` | The collection dialog from the collections page: Add-field routing, inferred type / name, readability probe, live refusals, Edit rename and options, scheme chips |
| `tests/e2e/install-log.spec.ts` | A new script's first Log lines: the install, its load failure and header warnings; none for siblings |
| `tests/e2e/install-target.spec.ts` | The install page's "Install into" dropdown: groups and order, renamed / missing default, install into a chosen or new collection, second copy of one URL |
| `tests/e2e/move-script.spec.ts` | The move-script dialog from the viewer's Collection row: destination list, id preserved, stacked create dialog, disabled destination, button placement |
| `tests/e2e/frames.spec.ts` | Scripts in iframes: one popup row per script, its iframe line, menu commands per frame, frames ending, `@noframes` updates |
| `tests/e2e/file-changes.spec.ts` | The deleted / update available chips on the viewer's rows, the versions table and the collections page, the "update available" chip, and their removal on refresh |
| `tests/e2e/local-delete.spec.ts` | Deleting a local copy: own dependencies go, shared ones are kept, an untracked file blocks until deleted by hand, files gone from disk, from every trash can that offers it, control placement; the viewer's trash can on other scripts |
| `tests/e2e/local-copy.spec.ts` | Local copies: first copy creates the Downloads collection and takes over, Replace for files and installed scripts, name rules, dependency files, cleanup after a refused write, a copy refusing its own name |
| `tests/e2e/export.spec.ts` | Backup export: the ⋯ menus and dialog, the saved zip's manifest, TM metadata, values, dependency files |
| `tests/e2e/import.spec.ts` | Backup import: the dialog's preview and choices, restored collections, imported scripts, matching by id, newer versions, refusals |
| `tests/e2e/backup-interop.spec.ts` | Backups across real Tampermonkey and Violentmonkey: SM → TM/VM → SM, and their own backups into SM |
| `tests/e2e/backup-roundtrip.spec.ts` | An export of every collection and script kind restored into an empty SourceMonkey gives the same state back |
| `tests/e2e/script-log-relay.spec.ts` | The viewer's Clear log is performed by the worker, through its `sm:op` `clearScriptLog` request |
| `tests/e2e/interrupted-removal.spec.ts` | Removals stopped between their two storage calls still finish, and a failed scan doesn't bring a removed collection back |
| `tests/e2e/membership.spec.ts` | Collection membership vs. the script rows: moves and removals that land mid-refresh, and the repair sweep |
| `tests/e2e/manifest.spec.ts` | Manifest collection refresh: vanished-entry deletion, unreadable-manifest preservation |
| `tests/e2e/suggestions.spec.ts` | The collections page's suggestion box: what it lists, its install buttons, closing it and the Options checkbox |
| `tests/e2e/options.spec.ts` | Options-page UI flows: add-directory form, collection removal, per-script toggle |
| `tests/e2e/page-links.spec.ts` | E2E for cross-page links: new-tab-ness, named-tab and viewer-tab reuse, and the header bar's home link |
| `tests/e2e/site-icons.spec.ts` | E2E tests for the favicon slot: DOM contract, one icon per site + collapse + column fit, cached icons drawn at once, `@icon` override and its load-time warning, relative paths, two-tier cache, blob-URL de-dup, cross-host redirect rejection, schema self-heal, Chrome `_favicon` DB |
| `tests/e2e/debug-storage.spec.ts` | E2E test for `/debug/storage.html`: each view, shared copies, sorting, live repaint, deleting values, and the Options page links |
| `tests/e2e/debug-icons.spec.ts` | E2E test for `/debug/icons.html`: header bar, cached-icon rows, per-row refresh + delete, and Delete All |
| `tests/e2e/viewer-layout.spec.ts` | E2E tests for the viewer's height: the code box / Log pane fill the viewport, keep a 20-line minimum, and let the page scroll past a tall details panel |
| `tests/e2e/viewer-select-all.spec.ts` | E2E for the viewer's Ctrl-A: selects exactly the file text from anywhere on the page, or the Log table without its toolbar |
| `tests/e2e/details-list-fold.spec.ts` | E2E test for the details panel's long-list fold: first items + `(N more)` toggle, expand and fold back |
| `tests/e2e/change-detection.spec.ts` | Unified change-detection: each collection/scheme combo preserves loadedAt on identical content and bumps it on edits, and only changed rows are written |
| `tests/e2e/change-history-recording.spec.ts` | E2E: what the change history records for failed adds, sm-dev's commands, imports, page loads and tab focus; sm-dev test collections are left out |
| `tests/e2e/change-history.spec.ts` | E2E: a background refresh lights the bell and shows on the history page, merged entries, Install, Re-add collection, the script filter from the URL |
| `tests/e2e/rejected-registration.spec.ts` | REJECTED state end to end: a `@match` Chrome refuses stays `ok` but never runs, and every retry re-reports until it's fixed |
| `tests/e2e/log-level-reset.spec.ts` | A refresh that loads new content resets the WARNING / ERROR badge, keeps the log, and lets the new version's parse diagnostics re-badge it |
| `tests/e2e/status-row-message.spec.ts` | The script page's Status row shows the reason after any status but OK, in the status's color |
| `tests/e2e/refresh-failed.spec.ts` | Update failures (markup response, soft 200-not-a-script, hard 404) keep the prior good copy running with `refreshError`, and land in the script's Log once |
| `tests/e2e/install-capture.spec.ts` | E2E for the `.user.js` capture: preview in a new tab, middle-click, attachments, another manager's page, Install, web pages, option off |
| `tests/e2e/install-capture-file.spec.ts` | E2E for the `file://` half of the capture: preview takeover, bare-path install + refresh, dedup, bypass paths |
| `tests/e2e/auto-refresh.spec.ts` | The daily background refresh, run by `?auto_update`, and the settings that control it |
| `tests/e2e/updates-off.spec.ts` | With automatic updates off: page loads, tab switches and the daily run load nothing, new copies get chips, and settings changes load no edit |
| `tests/e2e/refresh-triggers.spec.ts` | The collections page's `?update_local` / `?update_file=<path>` triggers, incl. the dialog for a path nothing covers or a bad shape |
| `tests/e2e/refresh-error.spec.ts` | A refresh that reads fine but can't be saved: the recorded reason, untouched scripts, the rolled-back install, and the page's message + banner |
| `tests/e2e/file-access-banner.spec.ts` | "File access is disabled." banner with the toggle probe stubbed off: where it appears, where it must not, and that a good Update clears it |
| `tests/e2e/script-details.spec.ts` | E2E for which rows the details panel shows, and for the row-label tooltips |
| `tests/e2e/script-preview.spec.ts` | E2E for the viewer's preview mode: Add install, Update, invalid-header refusal, a web page reported rather than followed, `@require` tabs |
| `tests/unit/prelude-gates.test.mjs` | Drives the minified prelude in a `node:vm` DOM stub to pin the decision / @run-at join and when `document-start` skips asking |
| `tests/unit/gather-scripts.test.mjs` | Unit tests for the skill's `gather-scripts.mjs`: each source type, docs and dependencies saved, header fields, URL mapping |
| `tests/unit/release-skills.test.mjs` | Skills release script: every skill placed in a plugin, version rules, the copy, strict-YAML frontmatter, skill names |
| `tests/unit/record-results-import.test.mjs` | Unit tests for `record-results.mjs import-results`: fields recorded, new tags, whole-file refusal |
| `tests/unit/sample.test.mjs` | Placeholder Node `--test` unit test |
| `tests/unit/refresh-targets.test.mjs` | Unit tests for targeted-refresh selection: local-only, path overlap, manifest dirs, container rows |
| `tests/unit/directories.test.mjs` | Unit tests for the `file://` listing parser and path/URL helpers |
| `tests/unit/github-provider.test.mjs` | Unit tests for the GitHub provider: URL parsing, blob→raw rewrite, default-branch resolution, Contents-API directory scanner |
| `tests/unit/github-auth.test.mjs` | Unit tests for the GitHub auth helper: host-gated `Authorization` header, no token → no header, never leaks to non-GitHub hosts |
| `tests/unit/storage-breakdown.test.mjs` | Storage debug breakdown: script parts, shared-file grouping, file headings, format 1 and scratch rows, GM values, missing blobs, leftover sm-dev rows, sorting |
| `tests/unit/storage-usage.test.mjs` | Storage-usage breakdown: blobs counted once by kind, format 1 rows split, key grouping, remainder, whole-KB rounding |
| `tests/unit/script-blobs.test.mjs` | Storage format 2: rows to blobs and back, shared bytes, missing blobs, writes skipping stored blobs, the recorded format, the unused-blob cleanup |
| `tests/unit/userscript-header.test.mjs` | Unit tests for the metadata-block parser + header/body splitter |
| `tests/unit/script-store.test.mjs` | Unit tests for the pure helpers in the script store (merge, validate, build, compare) |
| `tests/unit/script-updater.test.mjs` | Unit tests for the updater's rate-limit / concurrency gate, its Log-tab outcome entries, and the startup replay |
| `tests/unit/refresh-pending-hint.test.mjs` | The tooltip of a collection's "update available" chip, from disk changes and new copies found online |
| `tests/unit/script-display.test.mjs` | Unit tests for the size/status display helpers + the name/path decode helpers |
| `tests/unit/version-compare.test.mjs` | Unit tests for `@version` ordering: numeric segments, missing tails, prereleases, empty input, the `-local` edit verdict |
| `tests/unit/local-delete.test.mjs` | Unit tests for deleting local copies: which files qualify, the own / shared dependency split |
| `tests/unit/local-copy.test.mjs` | Unit tests for local copies: name validation and defaults, the copy-of-itself check, header rewriting, mirror layout, file plan, setting parsing, collection lookup |
| `tests/unit/export-backup.test.mjs` | Unit tests for the export planner: value encoding, names, manifest and options fields, empty scripts, files and subfolders |
| `tests/unit/zip-writer.test.mjs` | Unit tests for the zip writer, read back with an independent reader |
| `tests/unit/import-backup.test.mjs` | Unit tests for the backup reader: each format, value decoding, dependency files, an SM export read back |
| `tests/unit/import-plan.test.mjs` | Unit tests for the import planner: matching order, Here states, collection restores, the choices' actions, the request |
| `tests/unit/version-probe.test.mjs` | Unit tests for probe target selection, matching the stored result, and the staleness gate |
| `tests/e2e/version-probe.spec.ts` | E2E for update probes: newer/older upstream, unreachable probe, own-URL skip, OUTDATED chip + viewer rows |
| `tests/unit/collection-display.test.mjs` | Unit tests for collection-display helpers: type classification, manifest flag, short-name inference, effective display name |
| `tests/unit/auto-refresh.test.mjs` | Unit tests for when the daily refresh runs: the window, missed and late runs, no network |
| `tests/unit/update-result.test.mjs` | Unit tests for what an Update button says it did |
| `tests/unit/auto-refresh-result.test.mjs` | Unit tests for the Options page's summary of the last daily refresh |
| `tests/unit/collection-settings.test.mjs` | Unit tests for collection settings' defaults and backup names |
| `tests/unit/change-history.test.mjs` | Unit tests for the change history: script diff, entries from snapshots, the bell's count, append, merging and retention |
| `tests/unit/script-sites.test.mjs` | Unit tests for the hosting-site page rewrites, the cross-spelling identity key, and the row's suppression rules |
| `tests/unit/script-links.test.mjs` | Unit tests for the viewer link helpers: URL/text tokenizer + `// @tag value` line parser + header-marker detectors |
| `tests/unit/stack-link.test.mjs` | Unit tests for `parseStackRefs` (ref extraction), `displayRefText` (which URLs decode) and `remapStackText` |
| `tests/unit/script-source-url.test.mjs` | Unit tests for the canonical `sourcemonkey://SourceMonkey/…` URL builders — every URL shape, plus label encoding (`#E4` and `#N` suffixes, spaces, emoji) |
| `tests/unit/bytes.test.mjs` | Base64 round-trip for the byte helpers, including the empty body and past the 32 KiB chunk boundary |
| `tests/unit/script-url-hash.test.mjs` | Unit tests for `parseHash` / `buildHash`: filename/line/col forms, percent encoding, round-trip, and invalid-input fallbacks |
| `tests/unit/code-tabs.test.mjs` | Unit tests for `expandToVisualColumn`: tab-stop expansion of a V8 stack column, and out-of-range clamping |
| `tests/e2e/script-viewer-links.spec.ts` | E2E tests for the viewer's link rendering: Match-row anchors, Location anchor, body header `@match` / URL linkification |
| `tests/unit/sw-teardown.test.mjs` | Unit tests for the `No SW` recognizer and the unhandledrejection handler that marks it handled |
| `tests/unit/script-log-id.test.mjs` | Unit tests for `computeLogIds`: `#E<n>` for numbered scripts, the basename or `#N` for unnumbered ones |
| `tests/unit/command-limit.test.mjs` | Unit tests for the command time limit and the `--timeout-seconds` budget its waits share |
| `tests/unit/manager-commands.test.mjs` | Unit tests for the `collection` and `script` verbs: listings, naming, refusals, what the extension lists |
| `tests/unit/sticky-numbers.test.mjs` | Unit tests for sticky numbers: lowest free first, the 7-day hold, shared numbers, which items get none |
| `tests/unit/script-log.test.mjs` | Unit tests for the per-script log store: append/get/clear, concurrent appends, LOG_CAP rotation |
| `tests/unit/match-index.test.mjs` | `onlyAnnotationsChanged` — which `script:*` writes may skip a re-registration, and the many that may not; only listed collections match |
| `tests/unit/log-format.test.mjs` | Unit tests for the log cell strings, the CSV rendering (quoting, order), and the export filename |
| `tests/unit/url-match.test.mjs` | Unit tests for `@match` / `@include` / `@exclude` URL matching |
| `tests/unit/match-targets.test.mjs` | Unit tests for `@match` pattern parsing: origin / linkUrl extraction, distinct-site de-dup, wildcard-trim path rule, same-dir fallback |
| `tests/unit/site-icon.test.mjs` | Unit tests for the icon-specific helpers: `@icon`-header extraction, `<link rel="icon">` parsing + scoring, cache-hit rules, `data:`→Blob decode |
| `tests/unit/parse-sandbox-host.test.mjs` | Unit tests for `isParseVerdict` — only the three real statuses pass, so an odd reply can't read as `invalid` |
| `tests/unit/parse-location.test.mjs` | Unit tests for probe selection and line mapping, driven by positions Chromium really reported |
| `tests/unit/parse-check-node.test.mjs` | Unit tests for the Node parse checker: verdict, both probes' positions, and the two probe-selection routes |
| `tests/unit/playwright-chromium.test.mjs` | The messages for a missing Chromium build (the build wanted, those installed, the fix) and a failed launch |
| `tests/unit/download-update.test.mjs` | Drives `download-scripts.mjs --update` and `list --stale`, `--gone` and `--not-gone` as subprocesses against a local stand-in for Greasy Fork |
| `tests/unit/validate-corpus.test.mjs` | Drives the corpus validator as a subprocess over a hand-built offline dependency tree |
| `tests/unit/diagnostic-location.test.mjs` | Unit tests for the diagnostic label + validator, especially what they do with a partial location |
| `tests/unit/file-loader.test.mjs` | Unit tests for ref resolution (schemes, relative paths, traversal) and for the reason each resolve/fetch failure reports |
| `tests/unit/refresh-error.test.mjs` | Unit tests for the refresh-error message wording and the storage-value coercion |
| `tests/unit/concurrency.test.mjs` | Unit tests for `mapWithConcurrency`: result ordering, the in-flight cap, edge limits, and what a rejection does to the rest |
| `tests/unit/external-files.test.mjs` | Unit tests for `distillRequires`/`distillResources` + `attachFiles` (cache hits, preserve, dedup, UTF-8, cross-kind), the `@icon` check, and the failure wording |
| `tests/unit/local-file-overrides.test.mjs` | Unit tests for local stand-in search roots, host/path-suffix candidates, containment, and the `attachFiles` `localRoots` leg |
| `tests/e2e/parse-check.spec.ts` | The parse-check mechanism: compiles without executing, judges as a function body, catches join-only conflicts |
| `tests/e2e/parse-check-install.spec.ts` | Install/refresh-time parse failures surface as `invalid`, healthy scripts stay `ok`, and an unverified row is caught before it registers |
| `tests/e2e/parse-check-pages.spec.ts` | The parse check holds on the paths pages start: the install preview's warning, Install, Update, Update All |
| `tests/e2e/sm-dev-claims.spec.ts` | sm-dev's tab claims: only the run's scripts run, across reloads and opened tabs, until released or expired |
| `tests/e2e/scratch-scripts.spec.ts` | sm-dev test collections: write, rewrite, per-run isolation, release, crashed-run sweep, locking, bubble |
| `tests/e2e/preload-hints.spec.ts` | A fetched response's `Link: rel=preload` header reaches no extension page — both page-side readers hop to the service worker |
| `tests/e2e/local-file-overrides.spec.ts` | End-to-end local stand-ins across `@require` / `@resource` / `@icon`: suffix matching, live re-read, fallback, opt-out, traversal, configured roots |
| `tests/e2e/local-known-paths.spec.ts` | Page-load checks read the script and known stand-ins without listing; Update still finds new or nearer ones |
| `tests/e2e/options-local-roots.spec.ts` | Options-page local-file-override roots box: hydration, saving, format complaints, missing-directory warnings |
| `tests/e2e/options-history.spec.ts` | Options-page History section (the retention setting, deleting old or all history), and the GitHub token's Show button |
| `tests/e2e/options-first-paint.spec.ts` | The Options page stays hidden until its stored settings are filled in, for a second at most |
| `tests/e2e/options-storage-usage.spec.ts` | Options-page storage-usage table: per-kind rows, totals against Chrome's quota, repaint on change |
| `tests/e2e/requires.spec.ts` | End-to-end `@require` coverage: file:// / HTTP relative path prefetch, `.js` suffix + traversal rejection, cross-script dedup, manual-vs-opportunistic refresh policy |
| `tests/e2e/log-stack-mapping.spec.ts` | Log tab maps `err.stack` lines back to the `@require`/body they came from; clicks and the CSV export follow that mapping |
| `tests/e2e/stack-lines.spec.ts` | The service worker's stack layout, which `sm-dev` maps with, sends a logged throw to the `@require` and script lines |
| `tests/e2e/sticky-numbers.spec.ts` | Collection numbers: the service worker keeps them as collections come and go, and holds a dropped one's back |
| `tests/e2e/log-export.spec.ts` | Log tab's Save / Copy buttons: save dialog, cancel + write-failure reporting, download fallback, clipboard text, empty-log disable |
| `tests/unit/channel.test.mjs` | Unit tests for the channel key's registry gate, its document keys, and that our pieces meet only there |
| `tests/unit/channel-helpers.mjs` | Test helpers for the channel key: the registry, event names, a gate over a test's stub |
| `tests/unit/injector.test.mjs` | Unit tests for the injector: spec build, active-spec collection, refusal logging, retry limits, sync serialization and scoping |
| `tests/unit/generated-wrappers.test.mjs` | Guard test: each minified wrapper (`WRAPPER_*`) is valid JS with load-bearing tokens intact |
| `tests/unit/source-layout.test.mjs` | Checks the `src/` split: what `lib/` and `dist/` compile, and that shared modules are shared |
| `tests/unit/suggestions.test.mjs` | Which suggestions count as installed, by collection path and by `@namespace` + `@name` |
| `tests/unit/page-writes.test.mjs` | No page-only module imports a store writer directly or writes storage itself |
| `tests/unit/userscripts-collection.test.mjs` | `userscripts/script_manifest.json` lists every userscript by directory, each directory has its own manifest, and the README tables are current |
| `tests/unit/greasyfork-url-browser.test.mjs` | The browser command `greasyfork-url.py` runs on Linux, macOS and Windows, and its errors when there's no Chrome |
| `tests/unit/greasyfork-tools.test.mjs` | The Greasy Fork publishing tools' paths and manifests: raw URLs, imports, `@require` rewrites, `match` and `link` |
| `tests/unit/update-site-icons.test.mjs` | The collection icon tool, with a stand-in `sm-dev`: saved icons, manifest entries, and scaling with and without Pillow |
| `tests/unit/convert-to-file-pointer.test.mjs` | install-in-Tampermonkey's pointer script: the header it keeps, the local `@require` it adds, and scripts it refuses |
| `tests/unit/examples.test.mjs` | Example pages keep the footer, scripts are named `SourceMonkey example: <dir>: …`, each dir is linked from the index |
| `tests/unit/eval-hook.test.mjs` | Where the eval hook goes in a program, and the keys it's kept under |
| `tests/unit/phase-timing.test.mjs` | The debug-gated phase timers: what they report, and that they never throw into what they time |
| `tests/unit/source-map.test.mjs` | Unit tests for VLQ encoding, line-level mappings, and inline-map encoding |
| `tests/unit/gm-api-catalog.test.mjs` | Unit tests for the GM_* / GM.* catalog: lookup, alias resolution, `@grant` canonicalization, `none` precedence |
| `tests/unit/gm-bindings.test.mjs` | Unit tests for the per-script GM_* / GM.* binding emitter — granted output, sync stub routing, async sendMessage envelope, GM4 alias shape |
| `tests/unit/unsafe-window.test.mjs` | Unit tests for `unsafeWindow`: world resolution, the ungranted binding, per-world GM runtime need, isolated-world warning, bridge wire markers |
| `tests/unit/unsafe-window-use.test.mjs` | Unit tests for the ungranted-`unsafeWindow` source scan: comments, strings, templates, declarations, limits |
| `tests/unit/gm-value-codec.test.mjs` | Unit tests for the page-side stored-value codec — type fidelity, raw storage of JSON-clean values, legacy-row decoding |
| `tests/unit/gm-runtime-transport.test.mjs` | Unit tests for the runtime's transport choice — direct channel only with `chrome.runtime.id`, bridge on an `externally_connectable` page, held until the bridge is in |
| `tests/unit/gm-runtime-values.test.mjs` | Unit tests for the runtime's ordering of GM value updates — held broadcasts, answers, resyncs, sequence numbers |
| `tests/unit/value-store.test.mjs` | Unit tests for the worker's value store — reads before disk, sequence numbers, combined saves, wipe, no other row-layer users |
| `tests/unit/gm-values.test.mjs` | Unit tests for the SW-side `gmval:` storage helpers — key composition, batch apply with last-write-wins, sentinel deletes, namespace isolation |
| `tests/unit/line-diff.test.mjs` | Unit tests for the line diff: round-trip, shortest script, hunk boundaries, the large-edit fallback |
| `tests/unit/script-identity.test.mjs` | Unit tests for the related-versions lookup — identity key rules, absolute-URL matching, list disjointness, install / move target cases |
| `tests/e2e/gm-dot-hostile-page.spec.ts` | E2E: a page hooking `then` doesn't see the values `GM.getValue` / `GM.listValues` resolve to |
| `tests/e2e/gm-grants.spec.ts` | E2E tests: `@grant` gating, ungranted APIs return undefined, GM_info shape, `GM.` alias namespace, `GM.setValue` granted form |
| `tests/e2e/gm-storage.spec.ts` | E2E tests for `GM_setValue`/`GM_getValue`/`GM_deleteValue`/`GM_listValues` round-trip, persistence across reloads, per-script isolation, `GM.` promised forms, bulk `GM_*Values` |
| `tests/e2e/versions-navigation.spec.ts` | E2E for the panel's place on the page, its keyboard walk, and selecting copies from it in place: click / Enter / Space / new-tab, where focus lands, sticky sections, Back, the preview's merged box |
| `tests/e2e/compare.spec.ts` | E2E tests for the compare page: fields table, per-file tabs and chips, view controls, swap, preview side, missing copy |
| `tests/e2e/other-versions.spec.ts` | E2E tests for the other-versions panel: absolute-URL matching across collection kinds, per-row toggle, Update all, removing the copy on screen, the preview's callout / banner / install-offer section, the heading fold |
| `tests/e2e/version-menu.spec.ts` | E2E tests for the versions menu in the popup and on the collections page, and the checkboxes of copies in a disabled collection |
| `tests/e2e/user-script-world-csp.spec.ts` | E2E tests for userscript-inserted `<script>` elements (inline and `src`) under the world CSP and a strict page CSP |
| `tests/e2e/gm-dom.spec.ts` | E2E tests for `GM_addStyle` / `GM_addElement`: parents, gating, and CSP exemption and reports |
| `tests/e2e/gm-clipboard.spec.ts` | E2E tests for `GM_setClipboard` via `navigator.clipboard.writeText` — text round-trip, GM4 alias, permission gating |
| `tests/e2e/gm-value-ordering.spec.ts` | E2E: two tabs churning the same GM value keys end up agreeing with the worker |
| `tests/e2e/gm-values-removal.spec.ts` | E2E: removing a script deletes its GM values; pages still running it keep theirs; deletes reach live pages |
| `tests/e2e/gm-storage-quota.spec.ts` | E2E: a GM value save refused for a full storage quota logs one error on the script |
| `tests/e2e/gm-storage-bfcache.spec.ts` | E2E: a page restored from the back/forward cache reads GM values written while it was cached |
| `tests/e2e/gm-broadcast.spec.ts` | E2E tests for cross-tab `GM_setValue` broadcast — tab B sees tab A's write, survives an SW restart, re-syncs after a missed write or delete |
| `tests/e2e/gm-storage-types.spec.ts` | E2E: `Date`/`Map`/`Set`/`NaN`/binary/`Error` survive a reload, plain values stay untagged, pre-codec rows still read |
| `tests/e2e/gm-storage-freshness.spec.ts` | E2E: fresh documents see the latest `GM_setValue` (same-tab nav, fresh tab, write-then-navigate race) |
| `tests/e2e/gm-storage-teardown-main.spec.ts` | E2E: a MAIN-world `GM_setValue` right before a script-driven navigation or a tab close still reaches the next document |
| `tests/e2e/channel-key.spec.ts` | E2E: a page that hooks the usual built-ins never sees the channel key, on a load and a reload swap |
| `tests/e2e/gm-storage-read-leak.spec.ts` | E2E: a page without the channel key reaches neither bridge nor runtime; with it, the `__viaBridge` gate still refuses another script's values |
| `tests/e2e/gm-main-world-surface.spec.ts` | E2E: the GM_* surfaces that only ran isolated before — `window.onurlchange`, `window.close`/`focus`, value-change listeners, menu fires, `GM_openInTab` onclose — working from MAIN world |
| `tests/e2e/gm-unsafe-window.spec.ts` | E2E: `@grant unsafeWindow` reaches real page globals, GM_* works over the MAIN-world bridge (also for `@inject-into page`), and forged bridge calls are refused per world and per grant |
| `tests/e2e/wrapper-scope.spec.ts` | E2E: the user program runs in a scope nested in the wrap, so redeclaring `window`, `unsafeWindow` or `GM_*` shadows ours |
| `tests/e2e/sandbox-window.spec.ts` | E2E: a page-world script's sandbox `window`: built-ins only, own writes and `@require`s kept off the page |
| `tests/e2e/gm-unsafe-window-implicit.spec.ts` | E2E: `unsafeWindow` used without granting it — MAIN world, binding, startup log, and the cases we leave alone |
| `tests/e2e/gm-value-listeners.spec.ts` | E2E tests for `GM_addValueChangeListener` / `GM_removeValueChangeListener` — local fire with remote=false, delete fire, remove-by-id, cross-tab remote=true, permission gating |
| `tests/e2e/gm-xhr.spec.ts` | E2E tests for `GM_xmlhttpRequest` text path — GET text, JSON, POST body, HTTP errors firing onload, network failure → onerror, abort, permission gating |
| `tests/e2e/gm-xhr-stream.spec.ts` | E2E tests for `GM_xmlhttpRequest` streaming: a body past 64 MiB, progress callbacks and their order, multi-piece blobs, `responseType: 'stream'` |
| `tests/e2e/gm-xhr-hostile-page.spec.ts` | E2E: a page hooking the built-ins `GM_xmlhttpRequest` uses sees neither its request nor its response |
| `tests/e2e/gm-xhr-credentials.spec.ts` | E2E tests for `GM_xmlhttpRequest` cookies — credentialed by default, withheld by a truthy `anonymous` |
| `tests/e2e/gm-xhr-headers.spec.ts` | E2E tests for `GM_xmlhttpRequest` header surgery — overrides reach the wire, URL tag stays inside the browser, rule torn down after |
| `tests/e2e/gm-xhr-binary.spec.ts` | E2E tests for `GM_xmlhttpRequest` binary path — arraybuffer/blob/document via base64 wire reconstruction |
| `tests/e2e/gm-xhr-options.spec.ts` | E2E tests for `GM_xmlhttpRequest` request bodies, charsets, `context`, `GM.xmlHttpRequest`'s Promise, `redirect`, callback errors |
| `tests/e2e/gm-connect.spec.ts` | E2E tests for `@connect` gating — the connection prompt, its answers and its reopening, own-origin and relative URLs, rules, redirects, local files, the permission buttons, updates and installs |
| `tests/unit/connect-grants.test.mjs` | Unit tests for changing stored connect permissions while an update is being written |
| `tests/unit/connect-permissions.test.mjs` | Unit tests for connect permissions — which state applies, updates that add sites, install page choices |
| `tests/unit/gm-connect.test.mjs` | Unit tests for `@connect` parsing/matching and `decideConnect` — wildcard, self, bare host, subdomain, own origin, `data:`, `file:` and unsupported URLs |
| `tests/unit/gm-download.test.mjs` | Unit tests for the `GM_download` SW dispatcher (URL/name validation, terminal events, timeout, abort, progress polling) |
| `tests/unit/gm-xhr-headers.test.mjs` | Unit tests for XHR header classification, DNR rule building, and per-request URL tagging |
| `tests/unit/gm-tab.test.mjs` | Unit tests for the `GM_openInTab` SW dispatcher (mapping, close routing, originator cleanup) |
| `tests/unit/session-mirror.test.mjs` | Unit tests for `sessionMirror`: restore merging, dropping closed tabs, coalesced writes |
| `tests/unit/gm-menu.test.mjs` | Unit tests for the `GM_registerMenuCommand` registry (declaration order, in-place update, per-document scoping of clear/unregister) |
| `tests/unit/delete-icon.test.mjs` | Unit tests for the trash cans' Uninstall / Delete wording by script location |
| `tests/unit/markup-response.test.mjs` | Unit tests for the markup guard: content-type families, leading-`<` body test, message wording |
| `tests/unit/install-capture.test.mjs` | Unit tests for the `.user.js` capture helpers: URL predicate, forge page-view exclusion, install-page URL, one-shot bypass |
| `tests/unit/structural-keys.test.mjs` | `listedCollectionRows`, and that only named modules scan for collection rows themselves |
| `tests/unit/install-pause.test.mjs` | Unit tests for which installs and updates pause script injection, are blocked, or uninstall the extension |
| `tests/unit/install-page.test.mjs` | Unit tests for which installs and updates open the welcome page, and waiting for a window |
| `tests/unit/popup-imports.test.mjs` | Keeps the toolbar popup's module graph small: no script store or location scanner |
| `tests/unit/popup-view.test.mjs` | Unit tests for the popup's view: grouping, one row per script identity and the copy shown, statuses since load, tooltips, banner wording |
| `tests/unit/copy-preference.test.mjs` | Unit tests for the order between copies of a script, within a collection and anywhere |
| `tests/unit/gm-notification.test.mjs` | Unit tests for the `GM_notification` SW dispatcher (mapping, click/close terminality, timeout auto-clear) |
| `tests/e2e/gm-log.spec.ts` | E2E tests for `GM_log` (per-script prefix, GM4 alias, gating) |
| `tests/e2e/gm-open-in-tab.spec.ts` | E2E tests for `GM_openInTab` (URL, call shapes, onclose, gating) |
| `tests/e2e/gm-download.spec.ts` | E2E tests for `GM_download` (http(s) transfer, in-page blob/data path, refusals + transfer failure + Log entry, abort, no `@connect` gating) |
| `tests/e2e/gm-notification.spec.ts` | E2E tests for `GM_notification` (call shapes, Promise return, empty-text rejection, gating) |
| `tests/e2e/toolbar-click.spec.ts` | Opening the collections page from the toolbar: a repeat open reuses the window's existing tab |
| `tests/e2e/gm-menu.spec.ts` | SM-only E2E for `GM_registerMenuCommand` via the SW test surface, incl. the per-document clear rules |
| `tests/e2e/manual-scripts.spec.ts` | Manual scripts (`@run-at context-menu`): never registered, run on request, refusals, the popup's Run item |
| `tests/unit/window-onurlchange.test.mjs` | Unit tests for the SW-side `window.onurlchange` driver (document targeting, message shape, no-receiver rejection) |
| `tests/e2e/window-onurlchange.spec.ts` | E2E for `@grant window.onurlchange` — pushState / replaceState / fragment / back delivery, payload shape, gating, assignment form |
| `tests/unit/gm-tab-data.test.mjs` | Unit tests for the tab-data store: get/save/list, null saves, worker restart, tab close, failed writes |
| `tests/unit/gm-window-control.test.mjs` | Unit tests for the SW-side `window.close` / `window.focus` driver (tab close, tab select + window raise, minimized restore, failures) |
| `tests/e2e/gm-tab-data.spec.ts` | E2E for `GM_getTab` / `GM_saveTab` / `GM_getTabs` in both worlds: kept across loads, listed across tabs, dropped on close |
| `tests/e2e/window-close-focus.spec.ts` | E2E for `@grant window.close` / `window.focus` — the tab really closes and re-selects, overrides are per-grant, the page's own methods stay native, and the per-document grant leak is pinned |
| `tests/unit/tab-status.test.mjs` | Unit tests for the per-tab badge classification + report-merge helpers |
| `tests/unit/toolbar-summary.test.mjs` | Unit tests for the toolbar badge color and tooltip status lines |
| `tests/unit/missing-scripts.test.mjs` | Unit tests for the never-started Log warnings, their hints, and the CSP `sandbox` check |
| `tests/e2e/bad-scripts.spec.ts` | SM-only e2e: each bad script gets the expected status, error location, and byte-for-byte viewer render |
| `tests/e2e/diagnostic-links.spec.ts` | Clicking a diagnostic's location jumps to the file and line, in the installed viewer and the install preview |

### Harness unit tests (`tests/unit/harness/`)

Node `--test` files for the `src/harness/` modules, run with the other
unit tests.

| File | Description |
|------|-------------|
| `tests/unit/harness/cdp-endpoint.test.mjs` | Unit tests for `cdpEndpoint`: the forms `sm-dev --browser` accepts |
| `tests/unit/harness/eval-completion.test.mjs` | Unit tests for which statement of `eval` code becomes its `return` |
| `tests/unit/harness/update-check.test.mjs` | Unit tests for the update check: what's announced, update commands, the refresh, and `--version`'s output |
| `tests/unit/harness/launcher.test.mjs` | Unit tests for the `sm-dev` launcher: which copy it runs, from where, and `SM_DEV_NO_LOCAL` |
| `tests/unit/harness/run-log.test.mjs` | Unit tests for a run's log files: the timestamp format and unique names |
| `tests/unit/harness/wait.test.mjs` | Unit tests for `wait`'s delays and the message when a tab doesn't settle |
| `tests/unit/harness/path-args.test.mjs` | Unit tests for sm-dev's glob matching and file argument expansion |
| `tests/unit/harness/manifest-args.test.mjs` | Unit tests for sm-dev's manifest arguments: which words are manifests, and the scripts one lists |
| `tests/unit/harness/manifest-command.test.mjs` | Runs `sm-dev manifest` over temp directories: create, add, prune, and what an update keeps |
| `tests/unit/harness/cli-args.test.mjs` | Unit tests for `sm-dev`'s command line: `start` flags, `match` output, scripts by URL, `--run`, `--` lines, misuse |
| `tests/unit/harness/page-commands.test.mjs` | Unit tests for how the page commands name keys for `key`, read `click`'s flags and `cdp` calls, and word errors |
| `tests/unit/harness/command-args.test.mjs` | Unit tests for the command parser: quotes, flags with `=` or not, tabs, text, forms, refused arguments |
| `tests/unit/harness/snapshot.test.mjs` | Unit tests for `snapshot`: which words are refs, which lines `--visible`, selectors and `--find` keep, the whole page's tree |
| `tests/unit/harness/protocol-version.test.mjs` | Unit tests for comparing the extension's sm-dev protocol version with sm-dev's |
| `tests/unit/harness/remote-control.test.mjs` | Unit tests for remote control's proofs, config file, browser names and ports |
| `tests/unit/harness/runs.test.mjs` | Unit tests for the run registry: a sent line's round trip, stale records, `stop`'s SIGTERM fallback |
| `tests/unit/harness/script-mark.test.mjs` | Unit tests for sm-dev's comment on scripts in another manager, and where a local script is installed from |
| `tests/unit/harness/tampermonkey.test.mjs` | Unit tests for the `@require` rewrite sm-dev makes for Tampermonkey, and its uuid numbering |
| `tests/unit/harness/managers.test.mjs` | Unit tests for `--manager` names, which commands each manager allows, and reading a fetched CRX and its zip |
| `tests/unit/harness/prompt-editor.test.mjs` | Unit tests for multi-line prompt editing: Enter in blocks, Up/Down, paste, line keys |
| `tests/unit/harness/prompt-history.test.mjs` | Unit tests for the prompt's history file: loading, appending, trimming |
| `tests/unit/harness/json-output.test.mjs` | Unit tests for how `--json` results and stderr log messages are marked, and printed multi-line or on one line |
| `tests/unit/harness/command-lines.test.mjs` | Unit tests for `{{ ... }}` blocks, comments, and lists of commands |
| `tests/unit/harness/page-output.test.mjs` | Unit tests for whose a page's console lines and errors are: a run script's or the page's |
| `tests/unit/harness/run-logs.test.mjs` | Unit tests for a run's log: sources, IDs and the cap, `--since` / `--tail` parsing, and how lines read |
| `tests/unit/harness/match-lines.test.mjs` | Unit tests for `match`'s table: rule ids and columns, frames under their tab, `@noframes` |
| `tests/unit/harness/frames.test.mjs` | Unit tests for frame refs and matching the extension's frame tree to the page's |
| `tests/unit/harness/validate.test.mjs` | Runs `sm-dev validate` over the example suites: verdicts matching the browser's, and warnings |
| `tests/unit/harness/prepare.test.mjs` | Unit tests for `prepareScript` and `explainMatch` over real files on disk |
| `tests/unit/harness/saved-header.test.mjs` | Unit tests for writing and reading a saved page's header: its URL and the userscripts that were running |

### Harness suite (`tests/harness/`)

Runs under the `sm-dev` Playwright project, in a Chromium with the
built extension loaded; fixtures in `tests/fixtures/harness.ts`.

| File | Description |
|------|-------------|
| `tests/harness/command-limit.spec.ts` | A command past its time limit: the run takes the next one, and a page stuck in JavaScript is stopped |
| `tests/harness/console-commands.spec.ts` | The commands typed into `sm-dev start`: `scripts`, `values`, `menu` by M number, dialogs, several tabs, stopped loads |
| `tests/harness/dialogs.spec.ts` | The `dialog` command: file choosers caught and answered or left to Chrome, multiple dialogs, and the dialogs example |
| `tests/harness/frames.spec.ts` | sm-dev on the frames example: frame ids, `frames`, scripts per frame, menus, `match --frames`, `--frame`, JSON |
| `tests/harness/run-tabs.spec.ts` | `sm-dev start` end to end: followed tabs, `--all`, `--notab`, `load` / `update` / `--watch` reloads, `--from-saved`, sandboxed pages, `--lang` |
| `tests/harness/run-downloads.spec.ts` | Download lines from a run's tabs: a temp browser saves beside the run log, a connected browser by its own setting |
| `tests/harness/page-commands.spec.ts` | The run commands that drive and read a page, in both worlds, with dialogs, quoting, and files |
| `tests/harness/stack-lines.spec.ts` | sm-dev's `threw` reports and console lines name the `@require` or script line a stack frame came from |
| `tests/harness/update-note.spec.ts` | `start` announcing a newer sm-dev: first, on stderr, and not in the run's log |
| `tests/harness/wait.spec.ts` | `wait` in its forms, the actions settling on their own, `--nowait`, and what a busy page reports |
| `tests/harness/background-tab.spec.ts` | `screenshot` in a hidden background tab of a headed browser, which stays hidden |
| `tests/harness/browser-launch.spec.ts` | `sm-dev --open-browser` and `--browser-type`: a lasting browser, its profile's lock, and a throwaway Chrome |
| `tests/harness/manager-commands.spec.ts` | The `collection` and `script` verbs from the command line, with no run and in a run, text and `--json` |
| `tests/harness/remote-control.spec.ts` | Remote control end to end: approval, `--remote` commands, waking, a new port, turning it off, refused connections |
| `tests/harness/run-remote.spec.ts` | `sm-dev start` driven from other shells: `--detach`, `--run`, `--` lines, sent commands, logs, stuck tabs, `--json` |
| `tests/harness/temp-extension.spec.ts` | Temp browser runs: the launched extension, `--values` and local files, run commands, managed scripts (E1) kept out |
| `tests/harness/managers.spec.ts` | Managers in a browser: `manager install` (and restarts), `enable`, `disable`, the warnings, and a run under another manager |
| `tests/harness/violentmonkey.spec.ts` | sm-dev under the fetched Violentmonkey: the collection and script commands, and a run's scripts in it |
| `tests/harness/tampermonkey.spec.ts` | sm-dev under the fetched Tampermonkey: the collection and script commands, a run's scripts, and their stack lines |
| `tests/harness/install-in-sourcemonkey.spec.ts` | The install-in-SourceMonkey skill's commands: the page each opens, and what it installs or refreshes |
| `tests/harness/install-in-tampermonkey.spec.ts` | The install-in-Tampermonkey skill's commands: the page each opens, and installing a copy, a pointer script or pasted text |
| `tests/harness/install-in-violentmonkey.spec.ts` | The install-in-Violentmonkey skill's commands: the page each opens, installing a copy, and tracking the file |
| `tests/vm-api/vm-api.spec.ts` | `test:vm-api`: whether the fetched Violentmonkey still answers each call sm-dev makes |
| `tests/tm-api/tm-api.spec.ts` | `test:tm-api`: whether the fetched Tampermonkey still answers each call sm-dev makes |
| `tests/all-managers/install-capture.spec.ts` | `test:all-managers`: the capture beside TM and VM, across ways of opening, server speeds and VM file modes |
| `tests/harness/fixture.spec.ts` | The consumer fixture from `lib/`: its script APIs, isolation between tests, and errors for an unusable browser |

## Greasy Fork Corpus Tooling (`greasyfork-testing/`)

Standalone tooling, not a test suite — see `docs/testing.md`.

| File | Description |
|------|-------------|
| `greasyfork-testing/README.md` | Full pipeline docs: adding scripts and labels, downloading, the database schema, and the reports |
| `greasyfork-testing/add-scripts.mjs` | CLI that finds Greasy Fork script IDs from IDs, URLs or linking pages, and compares or adds them to `corpus.json` |
| `greasyfork-testing/corpus.json` | Corpus Greasy Fork scripts with their listing data, labels, and validation and test findings, plus hand-added tag definitions; the source of truth |
| `greasyfork-testing/validate-corpus.mjs` | CLI that runs the install-time checks over the corpus offline and groups failures, with JSON output |
| `greasyfork-testing/record-results.mjs` | CLI that records findings in `corpus.json`: imports offline validation and test results files, sets results, tags and notes, defines tags |
| `greasyfork-testing/serve-results.mjs` | Serves `results.html`, `corpus.json`, `corpus-help.js` and the downloaded scripts on localhost, for the results page |
| `greasyfork-testing/corpus-help.js` | One-sentence descriptions of corpus test statuses, reasons and built-in tags, the tooltips in `results.html` and the Greasy Fork userscript |
| `greasyfork-testing/results.html` | Static page that reads `corpus.json` into a sortable, filterable table of findings, a summary of counts, and a code viewer |
| `greasyfork-testing/download-scripts.mjs` | CLI that downloads or updates the corpus's userscripts plus their `@require` / `@resource` dependencies in a URL-shaped tree |
| `greasyfork-testing/files/` | Downloaded userscripts, `@require` libraries, and `@resource` assets at `<host>/<url-path>`, plus `_location.json` (gitignored) |
| `greasyfork-testing/download-report.json` | Last download run's counts, dead links, failed URLs, and what `--update` changed (gitignored) |
| `greasyfork-testing/corpus.mjs` | Shared corpus helpers: locked atomic `corpus.json` updates, labels, listing blocks, mirror URLs, URL↔on-disk-path mapping, `@match` parsing |
| `greasyfork-testing/build-db.mjs` | Loads `corpus.json` and downloaded files into `corpus.db` (scripts, headers, deps, findings); `--query` runs SQL on it |
| `greasyfork-testing/corpus.db` | SQLite database built from the corpus by `build-db.mjs` (gitignored) |
| `greasyfork-testing/schema.sql` | The tables `build-db.mjs` creates in `corpus.db`, with comments on their columns |
| `greasyfork-testing/analysis.sql` | Annotated analysis queries over `corpus.db`, one `-- @report` block per table |
| `greasyfork-testing/render-analysis.mjs` | Runs `analysis.sql` and renders the results as `analysis.html` |
| `greasyfork-testing/analysis.html` | Generated HTML report of corpus statistics, rendered from `analysis.sql` |

## Agent skills (`skills/`)

Released as plugins in the SourceMonkey-skills repo by `scripts/release-skills.mjs`, so coding agents know how to write scripts, use `sm-dev` and the harness, install scripts, keep a repo of scripts organized, publish on Greasy Fork, and report where the tools got in the way.

| File | Description |
|------|-------------|
| `skills/SourceMonkey-dev/SKILL.md` | The skill: what the tools are, working rules, the core loop, and recipes for common development tasks |
| `skills/SourceMonkey-dev/references/commands.md` | `sm-dev` commands summarized by task, with naming, waiting and `eval` details |
| `skills/SourceMonkey-dev/references/cdp.md` | Raw CDP recipes beside a run: wheel, clicks at a point, drag, window size, fullscreen, per-frame tracing |
| `skills/SourceMonkey-dev/references/specs.md` | Writing Playwright specs with the harness fixture: example, sm-dev-to-fixture mapping, network requests |
| `skills/SourceMonkey-dev/references/other-managers.md` | Testing scripts under Violentmonkey with sm-dev: how to start, how the run's scripts are kept, what differs |
| `skills/SourceMonkey-dev/references/testing-scripts.md` | Testing any script end to end: safety check, live run, judging, blame, logins, batches |
| `skills/SourceMonkey-dev/references/test-browser-differences.md` | Why a script or site can fail in a run but work in a person's browser, by situation, and what to do |
| `skills/SourceMonkey-dev/references/test-results-format.md` | The JSON results format that testing produces, for callers to read or import |
| `skills/SourceMonkey-dev/scripts/gather-scripts.mjs` | Turns files, URLs, directories, manifests and pages of links into local script copies, docs and dependencies, as JSON |
| `skills/SourceMonkey-userscripts/SKILL.md` | Writing userscripts: the workflow from request to installed script, triage, header defaults, coding guidelines, and an index of topic references |
| `skills/SourceMonkey-userscripts/references/` | Topic references on things sites do that break scripts, one file per topic; `SKILL.md` lists them and when to load each |
| `skills/install-in-SourceMonkey/SKILL.md` | Installing and refreshing scripts in SourceMonkey from the command line, local `@require` overrides, manifest files |
| `skills/install-in-Tampermonkey/SKILL.md` | Installing scripts in Tampermonkey: raw copies or pointers that load the local file |
| `skills/install-in-Tampermonkey/scripts/convert-to-file-pointer.py` | Turns a userscript into a header-only pointer script that `@require`s the local file |
| `skills/install-in-Violentmonkey/SKILL.md` | Installing scripts in Violentmonkey from a file: copies, or installs that track edits to the file |
| `skills/userscript-collections/SKILL.md` | Optional repo layout for a collection of scripts: a directory per site, `script_manifest.json`, generated README tables and site icons, a doc per script |
| `skills/userscript-collections/references/` | Setting up a collection, the manifest and README tables, script docs and the Summary, screenshot conventions |
| `skills/userscript-collections/scripts/update_readme.py` | Regenerates a collection's README tables and doc titles from its manifest |
| `skills/userscript-collections/scripts/update_site_icons.py` | Saves each script's icons into `site-icons/` with an `sm-dev` run, and lists them in the manifest |
| `skills/publish-on-GreasyFork/SKILL.md` | Publishing and updating scripts and libraries on Greasy Fork through prefilled forms, optionally recording their IDs in the manifest |
| `skills/publish-on-GreasyFork/scripts/greasyfork-url.py` | Builds and opens a prefilled Greasy Fork form URL (`new`, `update`, `import`) |
| `skills/publish-on-GreasyFork/scripts/serve-files.py` | Short-lived localhost server that `greasyfork-url.py` starts to give local files to the prefill userscript |
| `skills/publish-on-GreasyFork/scripts/greasyfork-scripts.py` | Lists a user's published scripts, matches them to local files, records IDs in the manifest, prints GitHub raw URLs |
| `skills/publish-on-GreasyFork/scripts/extract-description.py` | Pulls the publishable description and screenshot list out of a script's doc |
| `skills/SourceMonkey-friction/SKILL.md` | When and how to log friction with the SourceMonkey tools in the shared `../SourceMonkey-friction.md` log, and how to compact it |
| `skills/SourceMonkey-friction/references/template.md` | The friction log's starting file: title, tags, and the entry format |

## Docs (`docs/`)

The docs themselves are listed in the two indexes below, not here.

| File | Description |
|------|-------------|
| `docs/` | Design docs for working on SourceMonkey itself, as `docs/*.md` |
| `docs/README.md` | Index of the design docs (`docs/*.md`), grouped by topic, with a line on each |
| `docs/user-guide/` | The user guides, with an index of the pages in its `README.md` |
| `docs/chrome-web-store/` | Files for the Chrome Web Store listing: the description, screenshots, and the promo tile with the source that renders it |
