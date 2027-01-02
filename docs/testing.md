# Testing

SourceMonkey ships two test suites: fast unit tests for pure logic and a
real-browser end-to-end suite for everything that touches the
`chrome.*` API surface or the file system.

## Layout

- `tests/unit/**/*.test.mjs` — Node `--test` files. Import from
  `dist/**/*.js` (or `lib/` for the harness), so `pnpm run build` is a
  prerequisite (the `test:unit` script runs it first).
  - `tests/unit/harness/` holds the tests of `src/harness/` modules.
- `tests/e2e/*.spec.ts` — Playwright specs. Launch headless Chromium
  with the unpacked extension loaded.
  - `backup-interop.spec.ts` also launches a browser with the
    Tampermonkey or Violentmonkey copy `manager fetch` cached, and is
    skipped without one ([import.md](import.md#testing)).
- `tests/fixtures/` — shared harness code.
- `userscripts/**/*.spec.ts` — a userscript's spec, next to it, in the
  `sourcemonkey` project.
  - The examples' specs are the compliance suite
    ([below](#examples--compliance-suite)).
  - The standalone scripts' specs (`greasyfork/`) use the
    `sourcemonkey/harness` fixture, as a userscript repo's would, on
    saved or made-up pages.
- `tests/harness/*.spec.ts` — sm-dev and the fixture consumers import
  (`src/harness/`, see [harness-design.md](harness-design.md)), under
  the `sm-dev` Playwright project (`pnpm run test:sm-dev`).
  - They run in a browser with the extension loaded, as sm-dev and the
    fixture do for users.
  - Fixtures in `tests/fixtures/harness.ts`, which extends the
    package's own fixture.
  - `violentmonkey.spec.ts` and `tampermonkey.spec.ts` run against the
    copy `sm-dev --manager vm manager fetch` (or `tm`) put in the
    cache, and are skipped without one.
  - `install-in-*.spec.ts` run the commands in the `install-in-*`
    skills' `SKILL.md` files, one spec for each skill
    ([below](#skill-commands)). `install-in-tampermonkey.spec.ts` and
    `install-in-violentmonkey.spec.ts` need the fetched copies too.
- `tests/vm-api/vm-api.spec.ts` and `tests/tm-api/tm-api.spec.ts` — the
  `vm-api` and `tm-api` projects, run on demand (`pnpm run
  test:vm-api`, `test:tm-api`): whether the fetched Violentmonkey or
  Tampermonkey still answers each call sm-dev makes. See
  [sm-dev-violentmonkey.md](sm-dev-violentmonkey.md#checking-a-vm-version)
  and [sm-dev-tampermonkey.md](sm-dev-tampermonkey.md#how-stable-these-calls-are).
- `tests/all-managers/install-capture.spec.ts` — the `all-managers`
  project, run on demand (`pnpm run test:all-managers`): the `.user.js`
  capture in a browser with Tampermonkey, Violentmonkey or both loaded
  beside SourceMonkey. See
  [install-capture.md](install-capture.md#when-other-script-managers-are-installed).
- `greasyfork-testing/` — not a test suite: tooling that builds a
  corpus of real-world Greasy Fork scripts (the top 2000 and more),
  analyzes it, and records per-script validation and test results in
  `corpus.json` (see its own `README.md`).

`sm-dev validate` runs the install-time pipeline over files on disk
with no browser. `tests/unit/harness/validate.test.mjs` spawns it over
`userscripts/api-examples/` and `userscripts/bad-examples/`.

- `validate`'s `userscripts/bad-examples/` expectations live in
  `tests/fixtures/bad-script-cases.mjs` and are shared with
  `tests/e2e/bad-scripts.spec.ts`, which asserts the same table against
  the real extension in Chromium. One table, two runners: they can't
  drift apart without a test failing.

## Running

- All tests: `pnpm test` (unit, e2e, then `test:sm-dev`)
- Unit only: `pnpm run test:unit`. A test file still running after 2
  minutes fails, so one that hangs can't hold up the rest.
- E2E only: `pnpm run test:e2e`
- One unit file: `node --test tests/unit/<name>.test.mjs`
- One e2e file: `pnpm exec playwright test tests/e2e/<name>.spec.ts`
- The `sourcemonkey` project runs **in parallel** (half the cores, rounded up,
  `fullyParallel: true`). Each worker launches its own Chromium with its
  own `mkdtemp` profile, and the fixture HTTP server binds to port 0, so
  workers share nothing.
  - The `tampermonkey` and `violentmonkey` projects run in parallel
    too, each worker in its own new browser with the manager loaded
    (see [cross-manager-testing.md](cross-manager-testing.md#the-test-browser)).
    They use the same worker count.
- **Temp files** of the tests, and of the browsers and sm-dev runs they
  start, go in `sm-tests` in the system's temp folder (`sm-tests-<user>`
  on Linux). `scripts/test-tmpdir.mjs` sets TMPDIR for Playwright and
  the unit tests.
  - Browsers that die early leave files there, such as Chromium's
    `org.chromium.Chromium.*` socket folders.
  - `scripts/clean-stale-test-profiles.mjs`, run before the e2e suites,
    deletes stale profiles and data dirs, and other entries there over
    a day old.
  - On macOS, where that path would be too long for Chromium's socket,
    the tests use the system's temp folder.
- Typecheck: `pnpm run typecheck` — `tsconfig.json` builds the extension
  and covers `src/` only, so this runs `tsconfig.tests.json` over the
  tests as well. Playwright transpiles specs without checking types, so
  nothing else catches a type error in a test.
- SW console forwarding (debugging only): set
  `SM_FORWARD_SW_CONSOLE=1` — every SW `console.log` lands in test
  stderr. Off by default because it's noisy.
- Wire-header report: `gm-xmlhttp-wire-headers.spec.ts` records the
  headers a manager puts on a `GM_xmlhttpRequest` as a test attachment
  (`wire-headers.txt`, in the HTML report), so it doesn't clutter the
  run. Set
  `SM_PRINT_WIRE_HEADERS=1` to print it to the console as well.

`pnpm run test:firefox` runs the e2e specs in Firefox. See
[firefox.md](firefox.md#testing).

### GitHub Actions

`.github/workflows/tests.yml` runs the unit, e2e and sm-dev suites. Each
push to `main` and each pull request runs them on Linux, macOS and
Windows. A run can also be started by hand:

```sh
gh workflow run tests.yml                            # all systems and suites
gh workflow run tests.yml -f os=macos-latest -f suite=unit
gh run watch                                         # follow a run
```

- The Actions tab on GitHub can start it too, with the same choices.
- Every full run also does the typecheck, and on macOS checks that the Greasy
  Fork scripts start on Apple's Python, whichever suite is picked.
- A test that passes only on its retry is *flaky*.
  - A flaky test doesn't fail the run, in CI or locally.
  - Each run's summary page lists its flaky tests
    (`scripts/ci-flaky-summary.mjs`). Check it on green runs too: some
    flaky tests have been real bugs. A suite stopped by the job's time
    limit writes no report, and its flaky tests aren't listed.
- A browser suite stops after 20 failures, so a system where most tests
  fail doesn't spend hours on timeouts.
- A suite that fails doesn't stop the ones after it. Traces of retried
  tests are in the run's `test-results-<os>` artifact.
- Tests that need a fetched Tampermonkey or Violentmonkey are skipped, as
  are some tests on macOS and Windows
  ([below](#tests-skipped-on-some-systems)).

#### Tests skipped on some systems

A test is skipped where the test itself can't run, never to hide a
failure in SourceMonkey. Each skip gives its reason, which the test report
shows.

- **Need a fetched Tampermonkey or Violentmonkey** (all systems, unless
  `sm-dev --manager tm|vm manager fetch` was run): `tampermonkey.spec.ts`,
  `violentmonkey.spec.ts`, `install-in-tampermonkey.spec.ts`,
  `install-in-violentmonkey.spec.ts` and `backup-interop.spec.ts`. CI
  doesn't fetch them, since that would depend on the Chrome Web Store and
  its current version.
- **Need Google Chrome:** some tests in `browser-launch.spec.ts`. GitHub's
  machines have it.
- **Linux only:**
  - The `install-in-*` specs run against a browser that opens no windows,
    which only Linux Chrome has.
  - `background-tab.spec.ts` uses the same kind of browser, since a
    headless browser draws its hidden tabs.
  - The Tampermonkey tests in `backup-interop.spec.ts`. The test grants
    Tampermonkey its downloads permission by writing it into the profile,
    and Chrome ignores that on macOS and Windows.
- **Not on Windows:**
  - Tests that need a Unix shell, `pgrep`, Unix signals, file modes or
    symlinks, or a fake browser written as a shell script.
  - Tests that need a folder named for a host with a port, since Windows
    allows no `:` in a folder name.
  - The unit tests that need the Greasy Fork corpus. It keeps files under
    names with `:` and `?`, which Windows doesn't allow.
  - Some tests also leave out a check there, without a skip: one that needs
    a socket file, a symlink or a folder named for a host.
- **Windows only:** a unit test of reading paths written with `\`.

#### Running part of the tests

To debug a failure on one system, pick what to run there. Such a run skips
the typecheck and the rest of the suites, so setup is most of its time.

```sh
# Some files or directories, of any suite. Add a line number for one test.
gh workflow run tests.yml -f os=macos-latest -f tests='tests/e2e/popup.spec.ts tests/e2e/smoke.spec.ts:30'

# Every test in a suite whose name matches a regular expression.
gh workflow run tests.yml -f os=windows-latest -f suite=unit -f grep='path|quote'

# A flaky test, 20 times.
gh workflow run tests.yml -f os=macos-latest -f tests=tests/harness/wait.spec.ts -f repeat=20

# Any bash command, after the build.
gh workflow run tests.yml -f os=windows-latest -f command='node --version; ls dist'
```

- `tests` replaces `suite`. `grep` and `repeat` work with either one.
  `command` replaces them all, and stops at the first part that fails.
- A line number has to be the one the test's `test(` is on. Node can't pick
  a unit test by line, so use `grep` for that.
- For e2e and sm-dev tests, `grep` also matches file paths and the names of
  `test.describe` groups.
- The run fails if a file or the `grep` picks no test.
- A run's log is public, with its `command` and the output. Don't put a
  password or token in one.
- `scripts/ci-selected-tests.mjs` does the picking. It takes its choices
  from environment variables, so it can be tried locally after a build:
  `TESTS=tests/e2e/popup.spec.ts REPEAT=3 node scripts/ci-selected-tests.mjs`.

#### Trying a fix on a branch

GitHub runs only what has been pushed. With `--ref`, it takes the code and
the workflow file from that branch, so a fix for another system can be
tried there before it goes to `main`:

```sh
git switch -c fix-mac-layout
# Commit a fix, then:
git push -u origin fix-mac-layout
gh workflow run tests.yml --ref fix-mac-layout -f os=macos-latest -f tests=tests/e2e/layout-metrics.spec.ts
gh run list --workflow tests.yml --branch fix-mac-layout   # shows the run's ID
gh run watch <id> --exit-status
gh run view <id> --log-failed
```

- Repeat from the commit until it passes, then do a full run on the branch
  and merge it.
- Pushing a branch starts no run by itself. Opening a pull request for it
  starts the automatic ones, as does each later push to it, which also
  cancels the run before it. Runs on `main` and by hand always finish.
- Only a new workflow file has to be on `main` before it can be started by
  hand. New inputs in this one work from the branch.

### Retries and traces

`retries: 1` (on the `sourcemonkey` and `sm-dev` projects) with
`trace: 'on-first-retry'`.

**Don't switch to `retain-on-failure`.**

- It records a trace for every test and discards it on pass.
- This suite shares one worker-scoped browser context across all its
  tests, and recording against a context that long-lived stalls the
  trace fixture past its 30s setup timeout.
- The victim is whichever test runs next, so the symptom is a moving
  target that never reproduces standalone.
- It also cost roughly a third of the suite's wall-clock.

**A *flaky* count is worth reading.** The retry exists to capture a
trace, not to make a run green.

- `playwright test` exits 0 when tests are flaky. Anything gating on
  the exit code needs `--fail-on-flaky-tests`. The GitHub Actions runs
  don't pass it, and list flaky tests on the run's summary page instead.
- A test that only passes on retry is usually waiting on a proxy for
  what it asserts — the badge color rather than the tooltip, a fixed
  pause rather than the log entry. Wait on the thing being asserted.
- If the worker itself dies (`worker process exited unexpectedly`), the
  retry's trace is of the *passing* run and won't show you anything.

**Diagnosing a failure from a full run**: use `--reporter=json` and read
`errors[].message`.

- The `list` reporter puts error detail in a trailing block that is
  easy to lose to a `tail` or a `grep`.
- "Expected X" without the received value is rarely enough to act on.

## Unit tests

- Plain `node:test`. No mocks, no fakes — modules under test are
  imported from `dist/` and exercised directly.
- Cover URL matching, header parsing, store helpers, badge
  classification, injector spec building, and the updater rate-limit
  gate.

## E2E tests

The e2e suite proves the extension actually injects scripts, that the
badge reflects reality, and that the storage-driven update path works.
It runs against real headless Chromium with `chrome.userScripts`,
`chrome.webNavigation`, and `file://` access all enabled.

### Fixtures

- `extension.ts` — Playwright `test` extended with:
  - `extensionContext` (worker-scoped) — persistent Chromium with the
    extension loaded and its profile set up, launched by sm-dev's
    own launcher (`src/harness/extension-launch.ts`), so the suites and
    sm-dev's temp browser run the same browser.
    - Tabs a test leaves open stay for the worker's later tests. A
      link to the collections page focuses an open one instead of
      opening a tab, so a test that waits for that tab calls
      `closeCollectionsTabs` first.
  - `fixtureServer` (worker-scoped) — local HTTP server serving
    `tests/fixtures/pages/` first, with `userscripts/api-examples/` mounted as
    a fallback root so example pages are reachable at
    `${baseUrl}/<api>/page.html`. Some routes are not files:
    - `/__slow/<name>?ms=N` — delays a tiny JS/PNG response.
    - `/__slowbody/<page>?ms=N` — sends a fixture page's headers at
      once and its bytes N ms later, so the document exists before
      `<html>` does.
    - `/__sandbox/<page>` — serves a fixture page with a
      `Content-Security-Policy: sandbox` header, which a `<meta>` CSP
      can't set.
    - `/__echo?delay=N` — reflects the request's method, target and
      headers back as JSON, so a test can see what actually went on the
      wire (forbidden headers are invisible from the page that asked
      for the request, and the target shows whether the per-request URL
      tag stayed inside the browser). `delay` holds the whole response,
      which is how the header-surgery tests keep two same-URL requests
      overlapping.
      `?redirect307` answers with a 307 to the same route without that
      param, so a POST arrives at a second URL.
  - `getServiceWorker` — re-resolves a live SW handle each call (MV3
    workers idle out).
  - `extensionId` — the deterministic ID of the unpacked extension.
  - `sm` — typed proxy over `self.SourceMonkey`; see *SW test surface*
    below. Wipes storage and unregisters userscripts at test start.
  - `smDevMarked` — marks the browser's pages as sm-dev's for the
    test, as a run does, so a claimed tab's `document-start` wrappers
    ask the SW. For specs that claim tabs through `sm`.
  - `testWithBrowserDownloads` — the same fixtures, but downloads are
    left to Chrome's own download manager, landing in the
    worker-scoped `downloadsDir` (a temp directory). Playwright's
    default intercepts every download into its artifacts dir under a
    GUID name — what `page.waitForEvent('download')` needs, but it
    hides the real path from `chrome.downloads`, which the local-copy
    feature reads back. The launch helper undoes the interception over
    CDP (`Browser.setDownloadBehavior: default`) and writes the
    `download.*` Preferences. The browser is shared across the worker's
    tests, so a spec cleans its own files in `beforeEach`.
  - `testWithBackForwardCache` — the same fixtures, in a browser that
    keeps Chrome's back/forward cache, which Playwright turns off by
    default. Go back with `history.back()` from the page: Playwright's
    `goBack` loses track of a page restored from the cache.
- `extension-id.ts` — computes Chrome's deterministic
  unpacked-extension ID (SHA-256 of the path, first 16 bytes, mapped
  `0`–`f` → `a`–`p`). Needed because the profile's settings are keyed
  by extension ID.
- `scripts-dir.ts` — tmp-dir helper. `ScriptsDir.create()` makes one,
  `.write({ relativePath, meta, body })` writes a real `*.user.js`,
  `.rewriteBody(path, body)` simulates an external edit, `.cleanup()`
  removes the dir. `UserscriptMeta` supports `grant`, `connect`,
  `match`, `include`, `exclude`, `injectInto`, `runAt`, plus a raw
  `extra: string[]` escape hatch for header lines the typed fields
  don't cover.
- `capture-nav.ts` — the two waits both `.user.js`-capture specs
  need. `startCapturedNavigation(page, url)` kicks off the
  navigation the capture aborts, with a bounded timeout so a stuck
  first leg can't eat the whole test budget and report a bare
  "Test timeout exceeded"; `waitForInstallPrompt(page)` then waits
  for the preview.
- `worker-stop.ts` — `stopServiceWorker(ctx, extensionId)` stops the
  extension's worker, as Chrome does when it is idle, and
  `wakeServiceWorker(ctx, url)` starts a new one by loading a page.
  For tests of state that has to survive a restart.
- `sw-api.ts` — `makeSwApi(getServiceWorker)` returns a typed proxy
  over the SW's test surface; `waitFor(read, predicate)` polls a
  SW-side query until a condition is met (or throws with the last
  observed value).

### Skill commands

`tests/fixtures/skill-commands.ts` takes commands from a skill's
`SKILL.md`, fills in their placeholders, and runs them in a shell. A
wrong URL or extension ID in the skill therefore fails a test.

- **`<control-page>`, `<open>` and `<copy>` are filled in with what the
  skill gives for them**: the manager's URL, and each system's commands.
- **`google-chrome` is a stand-in on `PATH`.** It starts Chromium on the
  test browser's profile. Chromium passes the URL to the browser already
  running there and exits, as Chrome does for a person.
- **The browser is launched headed, with `--ozone-platform=headless`.**
  - A `--headless=new` browser refuses URLs passed to it this way.
  - Ozone is Chromium's display layer on Linux. Its `headless` platform
    draws no windows and needs no display.
  - That platform's screen is 1x1 by default, so the launch also sets
    the screen and window sizes.
- **`xclip` is a stand-in that writes a file**, which the test pastes
  into Tampermonkey's editor.
- **`open` and `pbcopy` are stand-ins too, as are `start` and
  `powershell.exe`**, so a few tests also run the macOS and Windows
  commands. They check the commands as the skill gives them, not how a
  Mac or Windows runs them.
- **`sm-dev script list` reads what is installed**, the same way for
  all managers.
- **The fixture waits until Violentmonkey opens its install page for a
  `.user.js` file** before a test starts. Just after the browser launches,
  Violentmonkey misses these files.
- These tests run only on Linux.

For another `install-in-*` skill, add a spec that gets its `test` from
`skillTest(skill, manager)`. The skill's `SKILL.md` needs the same
layout, described at the top of the fixture file.

### Chrome flags / Preferences

**The bundled browser must be Chrome 152+:**

- `src/manifest.json` declares `minimum_chrome_version: "152"`.
- Below that Chrome refuses to load the extension at all, so every e2e
  test fails at once rather than one feature failing.
- Playwright ≥ 1.63 ships Chrome for Testing 153.
- Symptom to recognize: the whole suite goes red right after a
  dependency change. Check the browser version first.

Two Chrome capabilities the e2e harness needs:

- **`file://` access** — already granted in headless mode for
  unpacked extensions, so no extra setup. Production users still have
  to flip the per-extension toggle.
- **User scripts** — `chrome.userScripts` is gated behind a
  per-extension toggle. The harness turns it on through Chrome's own
  extensions page (`allowUserScripts`), in the launch that sets up the
  profile, so the API is callable without UI clicks.
  - Writing it to the profile's `Preferences` before launch works on
    Linux, but macOS and Windows ignore it.

**Pitfall: extension ID must match Chrome's actual ID.** Our
`src/manifest.json` ships a `"key"` field, which makes Chrome
derive the extension ID from the key bytes rather than the
filesystem path. `tests/fixtures/extension-id.ts` reads the manifest
and computes the ID from the key when present, falling back to the
path-based derivation when it isn't. The harness has its own
(`sourceMonkeyExtensionId`, from the key). With the wrong ID, the
launch fails as it turns on the toggle. If you change `src/manifest.json`'s key (or rename the
fixture entry point), re-verify both the key-based and path-based
derivations still resolve correctly.

### SW test surface

`src/extension/background.ts` exposes `self.SourceMonkey` so Playwright can invoke
SW functions via `serviceWorker.evaluate(...)`. Methods relevant to
tests:

- Collection mgmt: `addCollection(path)`, `removeCollection(id)`, `getCollections()`,
  `getCollectionWithScripts(id)`, `setCollectionEnabled(id, on)`,
  `setScriptEnabled(id, on)`.
- Updates: `updateScript(id, mode, probe?)`, `updateCollection(id, mode)`,
  `updateAllCollections(mode)`. `mode` is `'manual'` or `'opportunistic'`.
  `probe` is `'force'` for a genuine Update **click** — `mode:
  'manual'` only means "not rate-limited" and the reload fast-path uses
  it too, so behaviors that key off a real click (upstream version
  probes, retrying a refused registration immediately) need `'force'`.
- Inspection: `getTabState(tabId)` returns the current badge text,
  background color, tooltip, the popup's rows with a status
  (`rows`, as `Name | STATUS`), and the structured `TabRecord` from
  session storage. `debugMatchIndex(url)` returns the matcher cache.
  `getRejections()` returns the registrations Chrome refused on the
  last attempt — what the UI renders as REJECTED.
- Lifecycle: `syncNow()` cancels the debounced sync timer and runs
  `syncRegistrations` synchronously, returning the post-sync
  registration list and which path it took (`kind`). It *flushes* the
  pending sync rather than replacing it — same accumulated scope, so
  tests exercise the same incremental path production takes, and a
  scope the debounce already drained stays empty rather than becoming
  a full reconcile. `resetAllState()` clears storage and unregisters
  every userscript.
- Per-script log: `getScriptLog(id)`, `appendScriptLog(id, entry)`,
  `clearScriptLog(id)`, `getScriptLogLabel(id)`.
- Work-sharing counters: `getDirectoryListingFetches()` and
  `getCollectionRowReads()`, each with a `reset*` twin. They count what
  a navigation's batched checks would otherwise duplicate (see
  [injection.md](injection.md#shared-work-across-the-batch)) — the
  sharing has no other observable signature. Both are per-JS-context and
  count *all* such reads in the worker, so reset around the window under
  test.
- sm-dev runs: `writeRunScript({ run, text, name?, files? })` installs text
  into run `run`'s test collection and syncs before it resolves (a
  rewrite of the same name replaces in place); `releaseRun(run)`
  removes the collection. `sweepRunCollections(now)` runs the
  crashed-run cleanup as if at `now`, past the grace period. sm-dev
  drives these; see
  [sm-dev-design.md](sm-dev-design.md#test-collections).
- GM values: `getGmValues(id)` returns a script's values from the
  worker's value store, which includes writes not yet on disk. A page
  sends its writes a microtask after making them, so a test waits on
  this rather than pausing. `gmValuesSaved()` resolves once every
  write the worker has taken is on disk, for a test about durable
  state.

These mirror production functions. Two of them wait where production
deliberately doesn't, so a test can't observe a half-written state:

- `getScriptLog` drains that script's in-flight appends first.
  Production logging (`logScriptEvent`) is fire-and-forget — a refresh
  must not block on writing its own transcript — so `updateCollection()`
  can resolve before the entry it produced has landed.
- `getScriptLogLabel` is the awaited form, so a test never races the
  id table and gets a UUID prefix back.

### The syncNow contract

`addCollection` / `updateCollection` / `setCollectionEnabled` (etc.) only set
storage; the chrome.userScripts re-registration happens asynchronously
via a `storage.onChanged → onCacheChanged → scheduleSync` chain with a
50 ms debounce. A test that does `addCollection` → `page.goto(...)` will
out-race the registration and the navigation will see the OLD set.

The contract is: **always call `await sm.syncNow()` after any
state-changing operation and before the navigation that depends on
it.** `syncNow()` cancels the pending debounce so no late-firing sync
can paint over the test's expected state.

#### …and where `syncNow()` is the wrong tool

`syncNow()` forces the registration step. That is exactly what you want
before a navigation — and exactly what you must **not** do when the
behavior under test *is* whether production reaches that step on its
own.

- A test asserting "an Update re-offers the script to Chrome" that
  calls `syncNow()` afterwards passes whether or not the production
  path works, because the test performed the missing step itself.
- This is not hypothetical: the first version of
  `rejected-registration.spec.ts` did exactly that, and passed for
  several full-suite runs while an Update silently never retried
  anything. (Chrome fires no `storage.onChanged` when a `set` writes an
  identical value, so a no-op refresh never reaches `scheduleSync` —
  see [injection.md](injection.md#rejected-registrations).)
- Rule of thumb: if the assertion is about *state after* a change, seed
  it with `syncNow()`. If the assertion is about *the trigger itself*,
  don't — poll (`expect.poll`) and let production get there.
- Worth confirming either way: break the production path on purpose and
  re-run. A test that still passes is testing the test.

### Writing tests

- Spin up a fresh `ScriptsDir` in `beforeEach`; `cleanup()` it in
  `afterEach`.
- Use `sm.addCollection(scriptsDir.path)` to register the directory via
  the real pipeline.
- Chrome match patterns may include `:port` (we follow Chrome's
  matcher, not its docs). A port-less pattern matches any port — use
  that form when the test's port assignment is random.
- Wait for badge / state changes with `waitForTabState(sm, tabId,
  predicate)` — `getTabState` is async and chrome.webNavigation
  events arrive on their own clock.
- Use `activeTabId(getServiceWorker)` to discover the numeric tab ID
  for the page you just opened (Playwright doesn't expose it
  directly).

### GM_* test coverage

Each phase of the `GM_*` implementation has both a unit-test layer
(catalog parsing, binding emission, storage helpers, `@connect`
matching) and an e2e spec (real userscript, real Chromium, real
fetch via the SW). Highlights:

- `tests/e2e/gm-grants.spec.ts` — `@grant` gating: granted APIs are
  callable, ungranted ones are `undefined`, `@grant none` emits no
  bindings.
- `tests/e2e/gm-storage.spec.ts` — `GM_setValue`/`getValue`/
  `deleteValue`/`listValues` round-trip, persistence across reloads,
  per-script namespace isolation, `GM.` promise forms, the bulk
  `getValues`/`setValues`/`deleteValues`.
- `tests/e2e/gm-broadcast.spec.ts` — cross-tab `GM_setValue`
  broadcast: a write in tab A is observable in tab B; delivery
  survives the SW losing its in-memory openers table; a document
  that missed a broadcast re-syncs on the SW's nudge, for both a
  changed value and a deleted one.
- `tests/e2e/gm-value-listeners.spec.ts` — value-change listeners
  fire with `remote=false` locally and `remote=true` on broadcasts.
- `tests/e2e/gm-dom.spec.ts` — `GM_addStyle` / `GM_addElement`.
- `tests/e2e/gm-clipboard.spec.ts` — `GM_setClipboard` round-trip
  through `navigator.clipboard` (requires
  `extensionContext.grantPermissions(['clipboard-read', 'clipboard-write'])`
  in the test that exercises it).
- `tests/e2e/gm-xhr.spec.ts` + `tests/e2e/gm-xhr-binary.spec.ts` —
  `GM_xmlhttpRequest` text + JSON, POST body, network failure,
  abort, timeout, binary types.
- `tests/e2e/gm-connect.spec.ts` — `@connect` URL gating: the
  connection prompt (each answer, closing it, one prompt per host,
  bringing it back on a click, abort while it waits, its Log
  entries), the page's own origin and relative URLs, redirects, and
  the Network access row's permission buttons, on the script and
  install pages.
- `tests/e2e/gm-log.spec.ts` — `GM_log` prefixes log lines with the
  per-script id and forwards the rest verbatim; ungranted access is
  gated.
- `tests/e2e/gm-open-in-tab.spec.ts` — `GM_openInTab` opens at the
  right URL, both options-object and positional call shapes work,
  `onclose` fires when the opened tab is closed.
- `tests/e2e/gm-tab-data.spec.ts` — `GM_getTab` / `GM_saveTab` /
  `GM_getTabs`, in both worlds: a tab's object survives a navigation,
  a second tab is listed, and a closed tab's object goes.
- `tests/e2e/gm-notification.spec.ts` — `GM_notification` resolves
  with a notification id; details and positional call shapes; the
  GM4 alias returns a Promise; empty `text` rejects.
- `tests/e2e/gm-download.spec.ts` — `GM_download` over http(s)
  (a real `chrome.downloads` transfer that completes headlessly),
  the in-page `blob:` / `data:` path, refusals (`file://` scheme,
  traversing `name`) including the Log-tab entry, `abort()`, and
  the deliberate contrast that `@connect` gates `GM_xmlhttpRequest`
  but not `GM_download`.
- `tests/e2e/window-onurlchange.spec.ts` — `@grant window.onurlchange`:
  page-initiated `pushState` / `replaceState` / hash / back all
  deliver a `urlchange`; the initial load doesn't, but a same-URL
  `replaceState` does; an ungranted script sees `undefined` and no
  events; the assignment form and `removeEventListener` work.
  History is driven from `page.evaluate` (MAIN world) so the calls
  really are the page's, not the isolated world's. Also pins the
  handler-slot / `addEventListener` non-aliasing contract and the
  known per-document (rather than per-script) grant leak.
- `tests/e2e/window-close-focus.spec.ts` — `@grant window.close` /
  `@grant window.focus`: a granted `window.close()` really removes the
  tab, an ungranted one hits Chrome's refusal and leaves it open, each
  grant installs only its own override, and the page's MAIN-world
  `window.close` / `.focus` stay native, as do a page-world sibling's.
  `window.focus` is asserted by its tab-selection half (a second tab is opened, then the script is
  cued through the DOM to call `focus()`, and the active tab flips
  back) — the window-raising half isn't observable headlessly, since a
  headless browser reports every window as focused. Unit tests cover
  the SW driver's `chrome.tabs` / `chrome.windows` calls. Also pins the
  known per-document (rather than per-script) grant leak: an ungranted
  sibling script in the same document gets the working override.
- `tests/e2e/gm-unsafe-window.spec.ts` — `@grant unsafeWindow` reads,
  calls, and writes real page globals; storage and XHR keep working
  from MAIN world over the bridge; `@grant none` pages get no GM
  runtime; `@inject-into content` is isolated and warns; a bridge GM
  call forged for a USER_SCRIPT-world script (by a test page given the
  channel key, `tests/fixtures/bridge-forge.ts`) is refused; and an
  isolated script's cross-tab value broadcast is not relayed into the
  page.
- `tests/e2e/gm-unsafe-window-implicit.spec.ts` — `unsafeWindow` used
  with no `@grant` line for it: a `GM_*`-granting script reaches page
  globals and keeps its storage, a grant-free script gets the binding
  without pulling the GM runtime onto the page, a mention in a comment or
  a string leaves the script isolated, a script that declares the name
  itself installs `ok` and stays where its grants put it, and
  `@inject-into content` still wins and warns.
- `tests/e2e/wrapper-scope.spec.ts` — the user program's nested scope:
  `const window = unsafeWindow`, redeclared `GM_*` / `unsafeWindow` /
  `__sm*` names and a library's own `unsafeWindow` all run; a leading
  `"use strict"` applies, at run time and in the install-time syntax
  check; the reload swap gets the same scope.
- `tests/e2e/sandbox-window.spec.ts` — a page-world script's sandbox
  `window` (granted or no `@grant` line): built-ins only, page globals
  by bare name, `in` checks, own writes and `@require` globals kept off
  the page, bound window methods, the reload swap, and
  the default world (`@sandbox DOM` isolates).
- `tests/e2e/gm-main-world-surface.spec.ts` — GM_* surfaces from MAIN
  world where the world matters. Two reasons a surface is in here:
  - **It installs itself on a `window`**: `window.onurlchange` on the
    *page's* (the `=== null` feature test has to hold, and the page can
    see the accessor too — pinned deliberately, see TODO.md) and
    `window.close` / `window.focus` on the script's sandbox (the tab
    really closes).
  - **It depends on an unprompted SW push**, which MAIN world can only
    receive via `wrapper-bridge.js` re-posting it: `sm:url-change`,
    `sm:gm-value-update` (cross-tab listener), `sm:gm-menu-fire`,
    `sm:gm-tab-closed`. Gutting the bridge's push lists fails four of
    the five tests, which is how the coverage was checked.
  - Not covered because they aren't drivable headlessly:
    `sm:gm-notification-event` (no way to click a Chrome notification)
    and `sm:gm-download-event` (needs a real download).

The other direction — page→SW requests, which ride a
`sourcemonkey-sync-<key>` DOM event — is pinned in two places:

- `tests/unit/injector.test.mjs` drives the bridge source in a fake DOM
  and covers the reply path (the SW's answer relayed back on the
  matching `requestId`; a rejected, a throwing and an unallowlisted
  call), plus that no `message` listener is installed any more.
- The MAIN-world e2e specs above exercise it end to end. Making the
  bridge treat every request as fire-and-forget fails three of those
  unit tests and nine of the e2e ones, which is how that was checked.
- `tests/e2e/gm-storage-teardown-main.spec.ts` covers the property the
  event path exists for: a write issued as the document tears down
  still reaches the SW.

The XHR tests use `UserscriptServer` (see
`tests/fixtures/userscript-server.ts`) to serve test endpoints
because they need mutable per-test routes that the shared
`fixtureServer` (static HTML only) doesn't provide.

### Examples / compliance suite

`userscripts/api-examples/<api>/` pairs a `page.html` with a `script.user.js`
for each demoed API. The pages double as a manual exploration tool
(serve them with `http-server` and click around) and as a
cross-manager compliance reference (install the same `*.user.js`
files into TM/VM, hit the same URLs, compare outcomes).

- The examples suite uses `tests/fixtures/manager.ts` instead of
  `extension.ts` so the same specs can run against either SM or TM.
  Tests destructure `setup` instead of `sm` and call
  `await setup.installScriptsFrom(__dirname)` to register the
  directory's userscripts with whichever manager is active. See
  `docs/cross-manager-testing.md` for the full picture.

- Each example dir holds its own `<api>.spec.ts` next to the page
  + userscript. Playwright is configured (`testMatch:
  userscripts/**/*.spec.ts` in `playwright.config.ts`) to
  discover them alongside the main `tests/e2e/` suite. Specs cover the same
  ground as the targeted GM_* specs above but through the public,
  installable userscript surface.
- Userscripts `@match *://*/*<api>/page.html` so the same patterns
  work whether served at `${fixtureServer.baseUrl}` (random port) or
  by a developer's local `http-server`.
- A directory may also hold **multiple** sibling userscripts for
  header-variation pages (`headers-run-at/` runs one per value;
  `xmlhttp-connect/` runs one per `@connect` configuration). All
  variants share the same `<dir>.html` and the spec asserts on the
  cross-variant outcomes side-by-side.

### What's not yet covered

- The bridge code path for MAIN-world scripts.
- `@resource` loading (depends on the deferred `GM_getResource*`
  surface; the `@require` pipeline is covered).
- The viewer page's installed-script render path (covered by unit
  tests for the helpers, plus incidental click-through in
  `install-capture.spec.ts`; its preview mode has its own spec in
  `script-preview.spec.ts`).
- The XHR header-stall backstop firing (`XHR_HEADER_STALL_MS` is a
  module-private 2 minutes and no test waits that long). The surgery
  itself is covered by `gm-xhr-headers.spec.ts`.
- **Chrome's own enforcement of "Allow access to file URLs" OFF.**
  Chrome grants file access unconditionally to `--load-extension`
  builds, and writing `allow_file_access: false` into the pre-seeded
  Preferences does not override it, so the browser always behaves as
  if the toggle were on.
  - Still a manual check: that `.user.js` capture doesn't fire for a
    local file with the toggle really off.
  - Not a gap any more: the UI that *reacts* to the toggle.
    `file-access-banner.spec.ts` stubs
    `chrome.extension.isAllowedFileSchemeAccess` via `addInitScript`,
    which is the only thing the pages branch on, and
    `install-capture-file.spec.ts` covers the grant-ON side (a failed
    read must not raise the banner).
- `GM_notification` click / done callback dispatch in production
  Chrome — headless tests cover the SW round-trip and Promise
  resolution but Chrome's notification UI is suppressed in
  headless, so we can't drive a click; the unit test covers the
  page-side dispatcher logic instead.
- A real click on the toolbar icon — Playwright can't click it, so
  the SW exposes `clickAction`, and `tests/e2e/popup.spec.ts` opens
  `popup.html?tab=<id>` in a plain tab. That `openPopup` really opens
  the popup is checked through `chrome.runtime.getContexts`.
  - Chrome taking a second click on the icon is stood in for by
    closing the real popup over CDP (`Target.closeTarget`), or by
    `closePopup`, which has it close as after an action.
  - Chrome dropping an open still under way can't be brought about.
- `GM_cookie` and other catalog entries that remain stubbed as
  not-implemented.
