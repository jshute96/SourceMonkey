# Developing SourceMonkey

How to build, run and test SourceMonkey from a checkout of this repo.

## Setup

Node.js 22 or newer is required.

This repo uses the [pnpm](https://pnpm.io) package manager. Install it:

```sh
npm install -g corepack   # only on Node 25+, which no longer includes Corepack
corepack enable pnpm
```

Then install the dependencies and Playwright's Chromium:

```sh
pnpm install
pnpm exec playwright install chromium
```

## Build

```sh
pnpm run build       # build into dist/
pnpm run watch       # rebuild when TypeScript files change
```

- The build writes the extension to `dist/`. Install it as described in
  [Installing an unpacked build](#installing-an-unpacked-build).
- The build also writes `sm-dev` and the test harness code to `lib/`
  ([details](architecture.md#two-outputs-dist-and-lib)).
- It writes the experimental Firefox version to `dist-firefox/`
  ([firefox.md](firefox.md)). `watch` doesn't update it.

## Running the `sm-dev` built here

`scripts/sm-dev` runs the `sm-dev` built in this checkout. So does
`pnpm sm-dev` (a `package.json` script), and so does a global `sm-dev`
run from inside the checkout, which hands off to the checkout's copy.
None of them builds `lib/` first.

- Use `pnpm sm-dev` here, not `npx sm-dev`. In this checkout, `npx`
  tries to install the project, which only pnpm may do.
- The `SourceMonkey-dev` skill's "Finding the sm-dev command" section
  describes how agents choose the command in a repo. This repo's
  `CLAUDE.md` names `pnpm sm-dev`.

```sh
scripts/sm-dev --help
pnpm sm-dev validate userscripts/api-examples
```

## The skills in this checkout

Claude Code sessions here use the skills being developed in `skills/`,
linked in from `.claude/skills/`.

- `.claude/settings.json` turns off the released `sourcemonkey-skills`
  plugins here, so their copies of the skills don't load beside these.
- A skill added to `skills/` needs a link in `.claude/skills/` to load
  here.

## Installing an unpacked build

To run a release zip or your own build in place of the Chrome Web Store
version, install it with **Load unpacked**:

1. Get the code:
   - **From source:** Check out this repo and [build it](#build) into `dist/`.
   - **From a release zip:** Download `SourceMonkey-vX.Y.Z.zip` from the
     [Releases page](https://github.com/jshute96/SourceMonkey/releases)
     and unzip it.
2. In Chrome, open `chrome://extensions`, enable **Developer mode**,
   click **Load unpacked**, and select the unzipped directory or `dist/`.
3. Continue from step 2 of
   [Getting started](../README.md#getting-started).

## Test

```sh
pnpm test              # unit + e2e + sm-dev
pnpm run test:unit     # node --test, fast
pnpm run test:e2e      # Playwright with the extension loaded
pnpm run test:headed   # e2e with a visible browser
pnpm run test:sm-dev   # specs for sm-dev and the harness fixture

# Check that the fetched managers still answer sm-dev's calls.
pnpm run test:vm-api
pnpm run test:tm-api

# Test .user.js capture with Tampermonkey and Violentmonkey installed too.
pnpm run test:all-managers
```

To run one file:

```sh
# One unit test (run `pnpm run build` first).
node --test tests/unit/userscript-header.test.mjs

# One e2e test.
pnpm run test:e2e tests/e2e/injection.spec.ts
```

See [testing.md](testing.md) for the test layout and the harness. It also
covers [running the suites on GitHub](testing.md#github-actions), on
Linux, macOS and Windows.

### Running the examples against other managers

The examples suite (`userscripts/api-examples/`) can also run against
Tampermonkey or Violentmonkey, to compare how the managers behave. Each
run starts a new browser with the manager loaded, so there's nothing to
set up:

```sh
pnpm run test:e2e:tm          # headless
pnpm run test:e2e:vm
pnpm run test:e2e:tm:headed   # with the browser window shown
pnpm run test:e2e:vm:headed
```

- The manager is the copy `sm-dev` downloads from the Chrome Web Store
  on the first run. Use `scripts/sm-dev --manager tm manager fetch` (or
  `vm`) to update it.
- [cross-manager-testing.md](cross-manager-testing.md) covers how these
  runs work.
- [cross-manager-test-results.md](cross-manager-test-results.md) lists
  the latest results and where the managers differ.

## Keeping it working on macOS and Windows

GitHub runs the tests on Linux, macOS and Windows for each push to `main`
([testing.md](testing.md#github-actions)). These are the habits that keep
those runs passing.

### Paths

- Inside the extension, a Windows path always has one spelling, with `/`
  between its parts: `C:/Users/me`. Rules and limits are in
  [file-access.md](file-access.md#windows-paths).
- Build, test and convert paths with the helpers in `src/file-locations.ts`
  (`isAbsolutePath`, `joinPath`, `pathToFileUrl`, `nativePath`,
  `canonicalCollectionInput`). Don't join strings with `/` or check for a
  leading `/`.
- In tests, take paths from `ScriptsDir` (`tests/fixtures/scripts-dir.ts`):
  `path` and `file()` in the extension's spelling, `fileUrl` for URLs, and
  `native: true` for what sm-dev shows.
- Temp folders can have more than one spelling. On macOS, `/var` links to
  `/private/var`. On GitHub's Windows machines, the temp folder can show
  the short name `RUNNER~1`. Compare paths after `realpathSync`.

### Keys, clicks and layout

- Use `ControlOrMeta` in tests for Ctrl on Linux and Windows and Cmd on
  macOS.
- On Windows, a middle click starts autoscroll, and the link then doesn't
  open. Code that opens a tab on a middle click calls `stopAutoscroll`
  (`src/extension/page-links.ts`).
- Fonts differ between the systems. Tests shouldn't expect sizes or
  positions measured on one system. Keep the layout rules in
  [architecture.md](architecture.md#whole-pixel-metrics).

### Shell commands and files

- Package scripts and tests can't count on a POSIX shell, `FOO=1 cmd`,
  signals or GNU-only tools. Use Node for these, or skip the test on the
  systems that lack what it needs, and give the reason in the skip.
- Windows can't delete a file or folder that a program still has open, such
  as a profile Chrome is still closing. Test cleanup that can run into one
  retries the delete, like `removeDir` in
  `tests/harness/browser-launch.spec.ts`.
- Python's text mode writes `\r\n` line endings on Windows. Python scripts
  that write files or output that must keep `\n` write bytes, or set
  `newline="\n"`. `relpath` gives `\` on Windows, so links and paths in
  written files use `.as_posix()` or replace `os.sep`.

### Fixing a failure on another system

- When a test fails only on macOS or Windows, rerun just that test there
  while fixing it, from a branch, instead of waiting for a full run. How to
  start such a run: [testing.md](testing.md#running-part-of-the-tests).

## Code layout

- `src/`: source (TypeScript, the manifest and HTML pages). See
  [Source layout](architecture.md#source-layout).
  - `src/extension/`: modules only the extension loads.
  - `src/harness/`: the development harness (`sm-dev`).
  - `src/`: code that both use.
- `scripts/`: build, test and release scripts.
- `tests/`: tests and test data. See [testing.md](testing.md).
  - `tests/unit/`: unit tests.
  - `tests/e2e/`: Playwright tests that load the unpacked extension.
- `greasyfork-testing/`: tools and results for testing SourceMonkey on
  popular Greasy Fork scripts. See
  [greasyfork-testing/README.md](../greasyfork-testing/README.md).
- `userscripts/`: userscripts, including examples and test helpers. See
  [userscripts/README.md](../userscripts/README.md).
  - `userscripts/api-examples/`: example pages with their userscripts, which
    also serve as a test suite for comparing managers. See
    [userscripts/api-examples/README.md](../userscripts/api-examples/README.md).
  - `userscripts/example.com/`: example userscripts that run on
    example.com.
  - `userscripts/bad-examples/`: example userscripts with errors.
- `docs/`: design docs. Start with [architecture.md](architecture.md)
  for the component map.
  - `docs/user-guide/`: the user guides.
- `packages/sm-dev/`: the `sm-dev` npm package, which runs the
  `sourcemonkey` package's CLI so `npx sm-dev` works.
- `packages/sourcemonkey/`: the `sourcemonkey` package's npm page.

[file-index.md](file-index.md) has a one-line description of each source
file, and [docs/README.md](README.md) lists the design docs.

## Updating the userscript manifests and tables

`userscripts/README.md` and the READMEs in some of its directories have
tables generated from the `script_manifest.json` files. From the repo
root, after adding, removing or renaming a script under `userscripts/`,
or changing its `@name` or `@description`:

```sh
SKILL=skills/userscript-collections/scripts
# userscripts/script_manifest.json: add new scripts, drop removed ones.
# Then set each new entry's "category" to its directory.
pnpm sm-dev manifest --dir userscripts userscripts --prune
# Each directory's own manifest.
for dir in example.com greasyfork api-examples bad-examples; do
  pnpm sm-dev manifest userscripts/$dir --prune
done
# Icons for new scripts, then the tables.
$SKILL/update_site_icons.py --root userscripts userscripts/<dir>/<script>.user.js
for root in userscripts userscripts/example.com userscripts/api-examples userscripts/bad-examples; do
  $SKILL/update_readme.py --root $root
done
```

`tests/unit/userscripts-collection.test.mjs` checks the manifests and
tables are up to date.

## Releases

[releasing.md](releasing.md) covers making a release: the GitHub
release, the npm packages, the Chrome Web Store upload and the skills
plugins.
