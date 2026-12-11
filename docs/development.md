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

## Running the `sm-dev` built here

`scripts/sm-dev` runs the `sm-dev` built in this checkout. So does
`pnpm sm-dev` (a `package.json` script), which is how the skills run it
in other repos. Neither one builds `lib/` first.

```sh
scripts/sm-dev --help
pnpm sm-dev validate userscripts/examples
```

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

The examples suite (`userscripts/examples/`) can also run against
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
  - `userscripts/examples/`: example pages with their userscripts, which
    also serve as a test suite for comparing managers. See
    [userscripts/examples/README.md](../userscripts/examples/README.md).
  - `userscripts/bad-examples/`: example userscripts with errors.
- `docs/`: design docs. Start with [architecture.md](architecture.md)
  for the component map.
  - `docs/user-guide/`: the user guides.
- `packages/sm-dev/`: the `sm-dev` npm package, which runs the
  `sourcemonkey` package's CLI so `npx sm-dev` works.
- `packages/sourcemonkey/`: the `sourcemonkey` package's npm page.

[file-index.md](file-index.md) has a one-line description of each source
file, and [docs/README.md](README.md) lists the design docs.

## Releases

[releasing.md](releasing.md) covers making a release: the GitHub
release, the npm packages and the Chrome Web Store upload.
