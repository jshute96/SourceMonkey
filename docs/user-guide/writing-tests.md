# Writing tests for userscripts

The `sourcemonkey` package includes a test fixture for
[Playwright](https://playwright.dev), a browser automation and testing
library. Tests can load userscripts into the real SourceMonkey
extension, drive the page, and then check what the scripts did. Tests
like these catch site changes that break a script.

The fixture runs scripts the same way `sm-dev` does, so a script that
works under `sm-dev` behaves the same in a test.

- To work with scripts interactively first, see
  [Testing userscripts with sm-dev](sm-dev.md).
- [From `sm-dev` to a spec](#from-sm-dev-to-a-spec) maps each `sm-dev`
  command to its equivalent in a test.
- For how the fixture works inside, see
  [harness-design.md](../harness-design.md).

## Contents

- [Setup](#setup)
- [An example](#an-example)
- [How it runs the scripts](#how-it-runs-the-scripts)
- [What the fixture provides](#what-the-fixture-provides)
- [From `sm-dev` to a spec](#from-sm-dev-to-a-spec)
- [Known limitations](#known-limitations)

## Setup

In a repo of userscripts, install the package with Playwright and its
Chromium:

```sh
npm install -D sourcemonkey @playwright/test
npx playwright install chromium

# Or, with pnpm:
pnpm add -D sourcemonkey @playwright/test
pnpm exec playwright install chromium
```

- Run `npx playwright install chromium` again after each Playwright
  update. Each Playwright version needs its own Chromium
  build.
- To install from a SourceMonkey checkout on disk, see
  [Installing from a SourceMonkey checkout](sm-dev-reference.md#installing-from-a-sourcemonkey-checkout).

### Writing specs as ES modules

- The package is written as ES modules (ESM), JavaScript's standard
  module format. ES modules use `import` and `export`, rather than
  CommonJS's `require()` and `module.exports`.
- A CommonJS spec can't `require()` it reliably, so write specs and
  fixtures as ESM. Name them `.mjs`, or set `"type": "module"` in
  `package.json` to make plain `.js` files ESM. Playwright runs either.
- Type declarations ship with the package, so a TypeScript spec gets
  types without extra setup. Keep `skipLibCheck` enabled. Some
  declarations mention Chrome's extension types.

## An example

```js
import { test, expect } from 'sourcemonkey/harness';

test('adds the button to the toolbar', async ({ page, loadUserscript, gm, reports }) => {
  await loadUserscript('sites/example.com/add-button.user.js', {
    values: { units: 'metric' },
  });
  await page.goto('https://example.com/items/42');
  await reports.waitForStart();
  await expect(page.locator('#add-button')).toBeVisible();
  expect(reports.errors()).toEqual([]);
  expect(await gm.get('lastItem')).toBe('42');
});
```

Run the tests with `npx playwright test`.

## How it runs the scripts

- The fixture runs scripts in the real SourceMonkey, as `sm-dev`'s
  runs do. Each test's scripts go into their own test collection,
  which is removed when the test ends.
- The test's `page` is claimed for the test. Only the test's scripts
  run there, not SourceMonkey-managed ones.
- By default, each Playwright worker process launches one hidden
  Chromium with the package's built extension (its `dist/`), and that
  worker's tests share it.
  - Starting the browser takes a few seconds, once per worker.
  - `--headed` shows the browser window.
- A worker's tests share the browser's own context. Cookies and
  storage carry over between them, and Playwright's context options
  (`baseURL`, `viewport`, `locale`) don't apply.
- The tabs a test opened are closed when the test ends. Other tabs are
  left open.
- Routes, init scripts and fake clocks (`page.clock`) are removed when
  the test ends, if the test set them on its own `page` or `context`.
  - If it set them on `browser.contexts()[0]`, they also apply to the
    worker's later tests.
  - With a `browser` fixture of your own, tests share one connection, so
    they last until that connection closes.
- A repo that drives its own browser (a logged-in one, over CDP)
  overrides `browser`, `context` and `page` in its fixture file, and
  re-exports the harness `test` extended with them. That browser needs
  SourceMonkey loaded with "Allow User Scripts" on (see
  [Setting it up](sm-dev-reference.md#setting-it-up)).
  - For `context`, use the browser's default one,
    `browser.contexts()[0]`. Extensions don't run in a context made with
    `browser.newContext()`.
  - To check the browser before the tests, use
    `hasSourceMonkey(context)`, also exported from
    `sourcemonkey/harness`. It returns true if SourceMonkey is installed
    and able to run scripts.

## What the fixture provides

| Name | Purpose |
| --- | --- |
| `loadUserscript(path, options?)` | Checks the file with the real pipeline and pushes it into SourceMonkey, before the navigation that should see it |
| `gm` | The scripts' storage, menu commands, and recorded `GM_*` side effects |
| `reports` | `started()`, `skipped()` (with the rule that missed), `errors()` (message and stack, its lines mapped to the `@require` or script file as in the run's output) |
| `serveHtml(file, url?, { block? })` | Routes a saved HTML file at its URL, so `@match` and relative URLs behave as on the live site |
| `saveHtml(file)` | Writes the page's current DOM to `file`, for `serveHtml` to replay later |
| `host`, `attachment` | The underlying objects, for anything the others don't cover: the reports' host, and the page's watcher |

`loadUserscript`:

- A relative path is taken from the Playwright config's root.
- Throws with the extension's own message if the script is invalid.
- Call it twice for two scripts on one page.
- Options:
  - `values` seeds storage.
  - `url` checks the match now, and throws if it misses.
  - `copy` loads the same file again as a second installed copy, with
    its own id and storage.
  - `collectionRoot` and `localRoots` set the `@require` lookups
    (default: the config's root). Files read from disk are pushed with
    the script.
    - A script outside `collectionRoot` uses its own collection's root,
      as `sm-dev`'s `--root` does.

`gm`:

- Storage: `get(key)`, `set(key, value)` (reaches a running script like
  another tab's write), `list()`.
- Menus: `menuCommands()`, `fireMenu(label)`.
- Manual scripts (`@run-at context-menu`): `runScript()` runs one, as
  the popup's **Manual script: Run now** does.
  `fireMenu('Run this script')` does too, and `menuCommands()` lists it
  first.
- Side effects: `openedTabs()`, `downloads()`, `requests()`,
  `notifications()`, `clickNotification(requestId)`,
  `closeNotification(requestId)`.
  - SourceMonkey reports each one a moment after the script's call, so
    check them with `expect.poll`, not once.
- Connection prompts: `connectPrompts()`, and
  `answerConnectPrompt(promptId, choice)` with `once`, `cancel`,
  `allow`, `deny` or `allow-all`. A request to a host that the
  script's `@connect` lines don't cover waits for an answer to its
  prompt.
- Network control: `failHosts(...hosts)` gives a synthetic 503 for
  those hosts, to force a fallback path. `interceptRequests(fn)`
  answers any request from the test. Await either call before the
  script sends the request.
  - A `load` answer's status, headers, `responseText` and `finalUrl`
    are what the script sees. A `finalUrl` other than the request's
    URL reaches the script through a redirect to it.
  - An `error`, `timeout` or `abort` answer reaches the script as a
    network failure, with the extension's own message.
  - The interceptor gets a script id only when one script is loaded.
  - In a browser of your own, requests from other tabs' scripts are
    also intercepted while the interceptor is set.
- `downloads()` lists the downloads the extension handles, which are
  http(s) URLs. A `data:` or `blob:` download happens in the page, and
  isn't listed.
- Values and commands are per script. When multiple scripts are
  loaded, name one by the path it was loaded from, its basename, or its
  `@name`.

`reports`:

- `await reports.waitForStart()` is the usual gate before interacting.
  When nothing starts, it reports which script was skipped where, and
  why.

`serveHtml`:

- `url` is matched exactly, query string included. Without it, the URL
  the file records is used.
- `serveHtml` resolves to the URL, to pass to `page.goto`.
- A `<name>_files` folder beside the file is served too.
- Other requests fall through to the page's other routes and the
  network, unless `block` is set.
  - `block` aborts `file:` loads too (`page.goto('file://...')` fails
    with `net::ERR_FAILED`). To test a local page in the same spec,
    serve its contents at a made-up URL (`https://launcher.test/`).
- Pair it with Playwright's `routeFromHAR` for pages that fetch data.
- `saveHtml` writes the same file the `savehtml` run command writes.

Other notes:

- `sourcemonkey/harness` loads Playwright when imported. A Node-only
  tool that wants just `prepareScript` can import
  `sourcemonkey/harness/prepare` instead.

## From `sm-dev` to a spec

What `sm-dev` does by hand, a spec does through the fixture:

| `sm-dev` | In a spec |
| --- | --- |
| `start <script>` | `loadUserscript(path)` |
| `--values '{…}'` | `loadUserscript(path, { values })` |
| `menu`, `menu <label>` | `gm.menuCommands()`, `gm.fireMenu(label)` |
| `menu 'Run this script'` | `gm.runScript()` |
| `values`, `get <key>` | `gm.list()`, `gm.get(key)` |
| `set <key> <json>` | `gm.set(key, value)` |
| `reload`, `open <url>` | `page.reload()`, `page.goto(url)` |
| `savehtml <file>` | `saveHtml(file)` |
| `open <file> --from-saved` | `page.goto(await serveHtml(file))` |
| `click`, `type`, `key`, `eval`, `screenshot` | Playwright's own `page` and locator methods |
| `probe <selector>` | `page.locator(selector).count()` |
| `snapshot` | `locator.ariaSnapshot({ mode: 'ai' })` |
| `logs` | `page.on('console', …)` |
| `match <script> <url>` | `loadUserscript(path, { url })`, which throws on a miss |
| `validate <path>` | `loadUserscript(path)`, which throws with the same message |
| the streamed reports | `reports.started()`, `skipped()`, `errors()` |
| the streamed `GM_*` lines | `gm.requests()`, `gm.openedTabs()`, `gm.downloads()`, `gm.notifications()` |

A spec can also answer the script's network requests itself
(`gm.interceptRequests`, `gm.failHosts`). `sm-dev` has no command for
that, since the answer is a function.

## Known limitations

- The tests that run in one Playwright worker share the browser's
  context (see [How it runs the scripts](#how-it-runs-the-scripts)).
  - Cookies, logins and site storage carry over from one test to the
    next, so a test can't count on starting signed out or with empty
    storage.
  - Playwright's context options, such as `baseURL`, `viewport` and
    `locale`, have no effect.
