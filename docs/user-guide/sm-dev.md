# Testing userscripts with sm-dev

SourceMonkey's developer tools run your userscripts in a test browser,
in the real SourceMonkey extension, with the real `GM_*` APIs:

- **`sm-dev`** is a command-line tool. It starts a browser, loads your
  scripts and opens pages. You can then drive and inspect the page and
  the scripts:
  - See each script's status and logs.
  - Read and write stored values.
  - Run menu commands.
  - Run JavaScript inside the page or the script.
  - Read the page's content, giving a DOM snapshot and element IDs.
  - Interact with the page, such as clicking links and buttons.
- **A Playwright test fixture** runs scripts the same way in automated
  tests. A test can drive the page, then check what the script did.
  [Playwright](https://playwright.dev) is a browser automation and
  testing library.

Both come in the `sourcemonkey` npm package. This page covers getting
started. The [harness guide](../harness-guide.md) covers all commands
and options.

Coding agents use these tools while developing and testing scripts.
See [Agentic development](agentic-development.md).

## Contents

- [Getting sm-dev](#getting-sm-dev)
- [Starting a browser](#starting-a-browser)
- [Working with a run](#working-with-a-run)
- [More things to try](#more-things-to-try)
- [Checking scripts without a browser](#checking-scripts-without-a-browser)
- [Writing tests](#writing-tests)
- [Design details](#design-details)

## Getting sm-dev

`sm-dev` requires Node 22 or newer. The examples on this page write it
as plain `sm-dev`, however you run it.

- **Run it without installing:**
  ```sh
  npx sm-dev@latest <command>
  ```
  Include `@latest`. Without it, `npx` keeps running the version it
  downloaded first.
- **Install it globally**, to run `sm-dev` directly:
  ```sh
  npm install -g sm-dev       # or: pnpm add -g sm-dev

  # To update later:
  npm update -g sm-dev        # or: pnpm update -g --latest sm-dev
  ```
- **Add it to a repo of userscripts**, with Playwright for tests:
  ```sh
  pnpm add -D sourcemonkey @playwright/test
  pnpm exec playwright install chromium
  pnpm sm-dev

  # Or, with npm:
  npm install -D sourcemonkey @playwright/test
  npx playwright install chromium
  npx sm-dev
  ```
  - Inside a repo with this dependency, running a globally installed
    `sm-dev` runs the version installed in the repo instead. Set
    `SM_DEV_NO_LOCAL=1` to run the global copy.
  - pnpm skips versions published less than a day ago. To get a new
    release sooner, add `--config.minimumReleaseAge=0`.

`sm-dev --version` shows which copy runs, and where it's installed.
`sm-dev --version` and `sm-dev start` also report when a newer version is available.

Commands that start a browser need Playwright's Chromium. If it's
missing, `sm-dev` shows the command to install it.

## Starting a browser

`sm-dev start` starts a browser with SourceMonkey, loads the scripts
given, and opens a page:

```sh
# Load a script, and open the page its @match names, or the page given.
sm-dev start my-script.user.js
sm-dev start my-script.user.js https://example.com/

# Load all scripts in a directory.
sm-dev start my-scripts/

# Load the scripts in a manifest (by path or URL), or one script from a URL.
sm-dev start https://example.com/scripts/script_manifest.json \
  https://example.com/
sm-dev start https://example.com/scripts/my-script.user.js
```

- By default, each run starts a new browser with a new profile, and
  closes it when the run ends.
- Use `--watch` to load a script again and reload the page each time
  the script file is updated.
- Use `--manager tm` or `--manager vm` to start the browser with
  Tampermonkey or Violentmonkey in place of SourceMonkey.

To try it, run SourceMonkey's example scripts on their index page:

```sh
npx sm-dev@latest start \
  https://jshute96.github.io/SourceMonkey/userscripts/examples/script_manifest.json \
  https://jshute96.github.io/SourceMonkey/userscripts/examples/index.html
```

### A browser that stays open

For sites that need a login, use a browser that keeps its profile
between runs. Sign in to the sites once, in that browser.

```sh
sm-dev --open-browser                                   # start it
sm-dev --existing-browser manager install               # once: add SourceMonkey
sm-dev --existing-browser start my-script.user.js       # run scripts in it
```

- `--open-browser` starts a browser that stays open after `sm-dev`
  ends. Its profile is in `~/.config/sm-dev/`, unless `--profile`
  gives another directory.
- Use `--browser <port>` to run more than one such browser, each on its
  own port.

See [A browser to work in](../harness-guide.md#a-browser-to-work-in) for
the other choices.

## Working with a run

At a terminal, `start` opens the browser window and a `> ` prompt for
more commands:

```
> status              # the run, its tabs, and each script's state
> snapshot --visible  # what's on screen, with element refs (e12)
> click e12           # click an element, and wait for the page to settle
> menu                # the script's menu commands
> values              # what the script stored
> help                # other commands
> exit                # end the run (or Ctrl-D)
```

To keep the browser running after `sm-dev` exits, use `--detach`. Later
`sm-dev` commands then act on that run:

```sh
sm-dev --headed start my-script.user.js --detach
sm-dev status
sm-dev click e12
sm-dev stop
```

`--headed` shows the browser window. Without it, a detached run's
browser has no window.

For all commands, use `sm-dev help` or see the
[harness guide](../harness-guide.md).

## More things to try

At the `> ` prompt (or on the `sm-dev` command line):

```
# Check that a script's selectors still match, after a site changes.
> probe '#add-button' '.item-title'

# Open a page without the scripts, and save it, to test against later
# without logging in.
> newtab --noscript https://example.com/account
> savehtml saved/account.html

# Install a script in the browser's manager, to stay.
> script install https://example.com/my-script.user.js

# List the scripts installed there.
> script list
```

From the shell:

```sh
# Run sm-dev with no command, for a prompt to give commands at.
sm-dev

# Start a browser with SourceMonkey and no scripts.
sm-dev start

# Run a script against a saved page, as if it were the live site.
sm-dev start my-script.user.js saved/account.html --from-saved

# Test in Tampermonkey, in a browser profile of your own, with your own logins.
sm-dev --browser 9301 --open-browser --profile ~/my-browser-profile
sm-dev --browser 9301 --existing-browser --manager tm manager install
sm-dev --browser 9301 --existing-browser --manager tm start my-script.user.js
```

- See [Saved pages](../harness-guide.md#saved-pages) for more on
  working from saved pages.
- The `script` commands also work in Tampermonkey and Violentmonkey, to list or
  update installed scripts.

## Checking scripts without a browser

`sm-dev validate` checks that scripts are valid, running the same
checks that happen when installing or starting a script. It needs no
browser.

```sh
sm-dev validate path/to/scripts/    # a directory, or single files
```

It reports each script as valid or invalid, with the same messages the
extension shows.

`sm-dev match <script> <url>` checks whether a script would run on a
URL, and which header rules decided it.

## Writing tests

You can also write Playwright tests for scripts, using the
`sourcemonkey` package as a library. A test can catch a site change
that breaks a script.

For example:

```js
import { test, expect } from 'sourcemonkey/harness';

test('adds the button', async ({ page, loadUserscript, gm, reports }) => {
  await loadUserscript('sites/example.com/add-button.user.js');
  await page.goto('https://example.com/items/42');
  await reports.waitForStart();
  await expect(page.locator('#add-button')).toBeVisible();
  expect(await gm.get('lastItem')).toBe('42');
});
```

Run it with `pnpm exec playwright test`. See
[Writing specs](../harness-guide.md#writing-specs-the-playwright-fixture)
for more details.

## Design details

For how the harness works inside, see
[harness-design.md](../harness-design.md).
