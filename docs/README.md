# SourceMonkey docs

Design docs for working on SourceMonkey itself, grouped by topic. For
using SourceMonkey and its developer tools, see the
[user guide](user-guide/README.md).

- Start with [architecture.md](architecture.md), a high-level overview
  that points to the docs for each part.
- [file-index.md](file-index.md) has a one-line description of each
  source file.

## Overview and development

| Doc | Description |
|-----|-------------|
| [architecture.md](architecture.md) | High-level component map and pointers to topic-specific docs |
| [development.md](development.md) | Building and testing SourceMonkey from a checkout: setup, build, unpacked install, tests, code layout |
| [testing.md](testing.md) | Unit + e2e test harness layout, the SW test surface, and the Chrome-flags workaround for headless user-scripts |
| [releasing.md](releasing.md) | How to cut a release: the GitHub release, the npm packages, the Chrome Web Store upload and the skills plugins |
| [industry-research-2027-01.md](industry-research-2027-01.md) | January 2027 survey: agent support in userscript managers, tools for coding agents, in-browser AI tools, and how SourceMonkey compares |
| [industry-research-2026-05.md](industry-research-2026-05.md) | May 2026 survey of userscript managers and AI-assisted "vibe-coding" tools, with longer descriptions of each |

## Storage, collections and updates

| Doc | Description |
|-----|-------------|
| [storage.md](storage.md) | `chrome.storage.local` schema, status model, load/refresh pipeline, collections-page render |
| [worker-writes.md](worker-writes.md) | Why the service worker is the only writer of storage and registrations, and how pages ask it for changes |
| [worker-restart.md](worker-restart.md) | Which worker state survives Chrome stopping the idle worker, and the session-storage mirror that keeps it |
| [file-access.md](file-access.md) | `file://` access, FSA rationale, directory enumeration, listing-format caveat |
| [http-collections.md](http-collections.md) | `http(s)://` script and manifest collections, container routing, GitHub handling, conditional GETs |
| [updates.md](updates.md) | How scripts update from their install source, the focus-triggered local check, the daily background refresh, and why `@updateURL`/`@downloadURL` are probed but never followed |
| [file-changes.md](file-changes.md) | Files changed behind SourceMonkey's back: the drop-on-refresh rule per collection kind, the paint-time chips, the collection's "update available" chip |
| [change-history.md](change-history.md) | The persistent history of collection changes: entries, how nearby changes merge, what gets recorded, storage, restoring, the history page and the bell |
| [names-and-paths.md](names-and-paths.md) | Decode-for-display rule for names/URLs: what gets percent-decoded, what stays encoded, and why |

## Matching and injection

| Doc | Description |
|-----|-------------|
| [matching.md](matching.md) | How rules are matched and registered, in-memory match index, per-tab badge |
| [match-rules.md](match-rules.md) | What `@match`/`@include`/`@exclude` rules mean, compared with Chrome, Tampermonkey and Violentmonkey |
| [injection.md](injection.md) | `chrome.userScripts` registration lifecycle, activation/error wrapper, opt-in requirements |
| [injection-modes.md](injection-modes.md) | Three possible per-script `js[]` arrangements (separate entries vs concat vs eval-per-require); why we ship separate entries |
| [parse-check.md](parse-check.md) | The compile-only parse check at install and refresh time: whether V8 accepts the code before it's registered |
| [frames.md](frames.md) | How scripts run in iframes, and how the toolbar, popup, Log and GM APIs treat a script running in multiple frames of one tab |
| [requires.md](requires.md) | `@require` pipeline: resolution, storage, refresh policy, cross-script dedup, failure handling, injection composition |
| [resources.md](resources.md) | `@resource` pipeline + GM_getResourceText / GM_getResourceURL plumbing: prefetch, base64 storage, blob URL minting, shared infra with @require |
| [local-file-overrides.md](local-file-overrides.md) | Loading `@require` / `@resource` / `@icon` from local disk instead of the declared URL: suffix rule, safety gate, refresh + cache policy, UI |
| [manual-scripts.md](manual-scripts.md) | Manual scripts (`@run-at context-menu`): never registered, run from the popup or sm-dev, re-run rules |

## Pages and dialogs

| Doc | Description |
|-----|-------------|
| [suggestions.md](suggestions.md) | The collections page's suggestion box: what it lists, closing it, and the Options checkbox |
| [script-viewer.md](script-viewer.md) | Userscript viewer page + header parser (`splitHeaderBody`, `parseHeader`, …) |
| [compare.md](compare.md) | The compare page: two copies of one script side by side, their header fields and a diff of each file |
| [status-popup.md](status-popup.md) | The toolbar "Active scripts" popup: clicks, layout, rows by collection, statuses, banners, reload modes |
| [site-icons.md](site-icons.md) | Favicon fetch+cache + the icon slot rendered beside each script name; URL extraction lives in `match-targets.ts` |
| [install-capture.md](install-capture.md) | How `.user.js` link clicks become installs: what Chrome does on its own, the capture, the prompt, the bypass |
| [script-identity.md](script-identity.md) | How two rows are recognized as the same script, and the "Other versions" panel built on it |
| [script-enablement.md](script-enablement.md) | Keeping one copy of each script active: exclusive toggles, active times, restores, preference order, the global switch, blocked copies, and when installs and updates turn the switch off or uninstall the extension |
| [local-copy.md](local-copy.md) | Local copies of a script: the Downloads collection, why `chrome.downloads`, the dialog, header rewriting, dependency layout, what's next |
| [local-delete.md](local-delete.md) | Deleting a local copy: what can be deleted and why, the dialog, dependency files, order and failure |
| [export.md](export.md) | Exporting collections to a zip: the ⋯ menus, the dialog, where the data comes from, the zip writer |
| [export-format.md](export-format.md) | Userscript managers' backup formats (Tampermonkey JSON and zip, Violentmonkey zip, SourceMonkey's), field by field, compared |
| [import.md](import.md) | Importing scripts from a backup: reading each format, imported scripts, matching, the preview dialog, testing |

## Diagnostics and logs

| Doc | Description |
|-----|-------------|
| [diagnostics.md](diagnostics.md) | The shared location every content-derived verdict carries, who produces one, and how surfaces make it clickable |
| [logging.md](logging.md) | SW console-message catalog: log IDs (basename + `#E<number>`), the debug-logging gate, and which lines it gates |
| [script-log.md](script-log.md) | Per-script event log: schema, storage layout, what gets logged, viewer Log tab behavior |

## GM APIs

| Doc | Description |
|-----|-------------|
| [GM-API-strategy.md](GM-API-strategy.md) | Decision doc comparing VM-embed vs own-impl for `GM_*` APIs; recommends own-impl with VM as reference |
| [GM-APIs.md](GM-APIs.md) | `GM_*` / `GM.*` implementation status: catalog, bindings emitter, world gating, `@grant` resolution, GM4 alias namespace |
| [GM-APIs-storage.md](GM-APIs-storage.md) | Storage subsystem in depth: why values live in-document, how the cache is seeded, freshness mechanisms after `GM_setValue`, wire format |
| [connect-permissions.md](connect-permissions.md) | `@connect` gating for `GM_xmlhttpRequest`: rules, own origin, Allow / Ask / Deny permissions, updates that add sites, and the connection prompt |
| [xhr-header-surgery.md](xhr-header-surgery.md) | How `GM_xmlhttpRequest` sets forbidden request headers via short-lived DNR rules: URL-tag targeting, defaults, blind spots |

## sm-dev and the test harness

| Doc | Description |
|-----|-------------|
| [harness-design.md](harness-design.md) | The harness other repos install: `sm-dev` and the Playwright fixture, running scripts in the real extension |
| [sm-dev-design.md](sm-dev-design.md) | Internals of `sm-dev`: runs and clients, command input, tabs and claims, page commands, waiting, the extension's events |
| [sm-dev-logs.md](sm-dev-logs.md) | A run's logs: the sources, what the stream, `logs` and `wait log` show, positions, and attributing lines |
| [sm-dev-frames.md](sm-dev-frames.md) | Design: how sm-dev shows a tab's iframes, frame ids, and which scripts run in which frame |
| [sm-dev-dialogs.md](sm-dev-dialogs.md) | The `dialog` command: page, Chrome and SourceMonkey dialogs and file choosers, their ids and output; what's known of pickers |
| [sm-dev-json-design.md](sm-dev-json-design.md) | Design: sm-dev's `--json` output beyond the spec: where the types live, planned events and schema file, decisions |
| [sm-dev-managers.md](sm-dev-managers.md) | Design draft: sm-dev commands for managing installed scripts, collections and managers (SM, TM, VM) |
| [remote-control.md](remote-control.md) | The local server that lets sm-dev manage SourceMonkey in an everyday browser without CDP: connecting, pairing, multiple browsers, commands, open questions |
| [sm-dev-violentmonkey.md](sm-dev-violentmonkey.md) | Design: sm-dev's run scripts and collection/script commands under Violentmonkey, and what other managers share |
| [sm-dev-tampermonkey.md](sm-dev-tampermonkey.md) | Design: sm-dev under Tampermonkey, as differences from Violentmonkey (dashboard messages, ids, `@require`s, line numbers) |

## Cross-manager testing and the Greasy Fork corpus

| Doc | Description |
|-----|-------------|
| [cross-manager-testing.md](cross-manager-testing.md) | How the examples suite runs against Tampermonkey and Violentmonkey: the fresh test browser, the two install mechanisms, fragile bits |
| [cross-manager-test-results.md](cross-manager-test-results.md) | Snapshot of what passes / skips / fails under Tampermonkey and Violentmonkey today, with triage notes for each divergence |
| [corpus-validation.md](corpus-validation.md) | The corpus validator: offline dependency roots, how the report groups failures, JSON records |
| [corpus-validation-results.md](corpus-validation-results.md) | Snapshot of the validator's findings over the example suites and the Greasy Fork top-2000 |
