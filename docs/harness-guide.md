# Testing userscripts with the SourceMonkey harness

The harness lets you probe sites, run a script under development, and
write regression tests from a repo of userscripts, with the script
running in the real SourceMonkey extension.

It has two parts:

- **`sm-dev`**, a command-line tool for interactive work: open a site
  with your script running, watch what it does, poke at the page, edit,
  repeat.
- **A Playwright fixture** for writing specs once the script works.

For how it works inside, see [harness-design.md](harness-design.md)
and [sm-dev-design.md](sm-dev-design.md).

For coding agents, the
[SourceMonkey-dev skill](../skills/SourceMonkey-dev/SKILL.md) is a
shorter, task-focused version of this guide. The
[SourceMonkey-userscripts skill](../skills/SourceMonkey-userscripts/SKILL.md)
covers writing the scripts themselves, and the
[SourceMonkey-friction skill](../skills/SourceMonkey-friction/SKILL.md)
has agents log where the tools got in the way.

## Contents

- [What you get](#what-you-get)
- [Setup](#setup)
- [Quick start](#quick-start)
- [How sm-dev works](#how-sm-dev-works)
- [A browser to work in](#a-browser-to-work-in)
- [How scripts run](#how-scripts-run)
- [Starting a run](#starting-a-run)
- [Sending commands](#sending-commands)
- [Working with scripts](#working-with-scripts)
- [Working with tabs](#working-with-tabs)
- [Driving and reading the page](#driving-and-reading-the-page)
- [Saved pages](#saved-pages)
- [Logs](#logs)
- [Waiting](#waiting)
- [Background runs and logs](#background-runs-and-logs)
- [Writing specs: the Playwright fixture](#writing-specs-the-playwright-fixture)
- [Known limitations](#known-limitations)
- [Troubleshooting](#troubleshooting)

## What you get

- **The real manager.** Your script runs in the SourceMonkey extension,
  in the browser sm-dev drives:
  - the header is validated;
  - `@match` / `@include` / `@exclude` decide whether it runs;
  - `@run-at` is honored;
  - `@require` files load, with local copies overriding GitHub URLs the
    way the extension does;
  - `@grant` decides which `GM_*` names exist;
  - the script lands in the world (page or isolated) Chrome gives it.
- **Real `GM_*` behavior.** Storage with cross-tab broadcast,
  `GM_xmlhttpRequest` with the extension's own request identity, menu
  commands you can fire, tab opens, downloads and notifications you can
  inspect.
- **Nothing left behind.** The run's scripts live in a test collection
  of its own, removed when it ends, and only they run in the run's tabs
  (see [How scripts run](#how-scripts-run)).
- **The script's own reports.** sm-dev reports whether the script
  started, was skipped because the URL didn't match, or threw. It
  attributes each report the same way the extension's Log tab does.

## Setup

### Requirements

- Node 22+ and pnpm (or npm).
- A browser to work in. By default each run launches its own, with
  SourceMonkey loaded. See [A browser to work in](#a-browser-to-work-in).
- `@playwright/test` in the repo (`pnpm add -D @playwright/test`), for
  the fixture and the `playwright` command below.
- Playwright's Chromium, for that browser. `pnpm install` doesn't fetch
  it. Run `pnpm exec playwright install chromium`, and run it again
  after each Playwright update. Each Playwright version needs its own
  Chromium build.
  - Under `npx sm-dev@latest` or a global install, `@playwright/test`
    isn't installed beside sm-dev, so sm-dev uses its own copy of
    Playwright. When that copy's Chromium is missing, sm-dev prints the
    command that installs it.
- For a lasting browser of your own, SourceMonkey must be loaded in
  that browser with "Allow User Scripts" enabled. See
  [Setting it up](#setting-it-up).

### Install

In a repo of userscripts, install the `sourcemonkey` package from npm:

```sh
pnpm add -D sourcemonkey     # or: npm install -D sourcemonkey
```

To use `sm-dev` outside a repo:

- **Without installing anything:** `npx sm-dev@latest --help`. A bare
  `npx sm-dev` keeps running the version npx cached first.
- **Installed globally:** `npm install -g sm-dev` (or
  `pnpm add -g sm-dev`), then run `sm-dev`. Update it with
  `npm update -g sm-dev` (or `pnpm update -g --latest sm-dev`).
- The `sm-dev` package only runs the command from `sourcemonkey`.
- `sm-dev --version` shows which copy runs, and where it's installed.
- `sm-dev --version` and `start` also report when a newer version is
  available. When sm-dev can tell how it was installed, they also show
  the command that updates it.
- sm-dev checks the npm registry for a newer version about once a day.
  Set `SM_DEV_NO_UPDATE_CHECK=1` to turn off the check.

When you install from a checkout on disk (`file:../SourceMonkey`, while
working on both), also add this to `package.json`:

```json
{ "dependenciesMeta": { "sourcemonkey": { "injected": true } } }
```

- A plain symlink would leave the package resolving its own Playwright
  instead of yours, and Playwright refuses to run with two copies
  loaded.
- `injected` copies the package into your project's store instead.
  There, its Playwright peer dependency resolves to your copy.
- Re-run `pnpm install` after rebuilding SourceMonkey. pnpm takes the
  copy at install time.
  - pnpm copies SourceMonkey's `lib/` as it is and doesn't build it.
    Build in the SourceMonkey checkout first (`pnpm run build`).

### Running `sm-dev`

- Installing the package puts `sm-dev` on your project's path (pnpm
  links it into `node_modules/.bin`). Run it as `pnpm sm-dev …` or
  `pnpm exec sm-dev …` (`npx sm-dev …` with npm).
- Without installing it, run `npx sm-dev@latest …`.
- Installed globally, run `sm-dev …`. Inside a project that has its own
  copy (a `sourcemonkey` or `sm-dev` dependency, or a SourceMonkey
  checkout), the global `sm-dev` runs that copy. That way the global command
  runs the same version the project's specs use.
  - In a project that lists one but hasn't installed it, sm-dev reports
    an error with the install command.
  - Set `SM_DEV_NO_LOCAL=1` to run the global copy anyway.
  - `npx sm-dev@latest` always runs the version it downloaded.
- In a SourceMonkey checkout, run `scripts/sm-dev`, or `pnpm sm-dev`
  (a `package.json` script that runs it).
  - `pnpm exec sm-dev` finds only a copy on your PATH there, if any.
    It skips package scripts, and pnpm never links a package's own bin
    into itself.
  - Both forms run what `lib/` holds and never build it. Use
    `pnpm run build` to build it.
- The examples below write it as plain `sm-dev`.

### Writing specs as ES modules

- The package is written as ES modules (ESM: files that use `import` /
  `export`, rather than CommonJS's `require()` / `module.exports`).
- A CommonJS spec can't `require()` it reliably, so write specs and
  fixtures as ESM. Name them `.mjs`, or set `"type": "module"` in
  `package.json` to make plain `.js` files ESM. Playwright runs either.
- Type declarations ship with the package, so a TypeScript spec gets
  types without extra setup. Keep `skipLibCheck` enabled. Some
  declarations mention Chrome's extension types.

## Quick start

### 1. Pick a browser

- By default, each run launches a temp browser of its own, with
  SourceMonkey loaded, and closes it when the run ends. It needs no
  setup.
- For sites that need a login, open a lasting browser instead, and add
  `--open-browser` to the commands below:

```sh
sm-dev --open-browser
```

- A Chrome window opens, listening for sm-dev on port 9233.
- The browser stays open across runs and keeps its profile. Sign in
  there once to the sites your scripts need.
- The first time, load SourceMonkey into it (see
  [Setting it up](#setting-it-up)). The profile keeps the extension.

### 2. Start a run

```sh
sm-dev --interactive start sites/example.com/add-button.user.js --watch
```

- `start` pushes the script into SourceMonkey and opens its page (the
  first URL its `@match` implies) in tab `T1`, where the script runs.
- The run then streams the script's console output and errors, and
  reports whether the script started.
- `--watch` pushes the script again and reloads the page on each save.
- `--interactive` then shows a `> ` prompt for more commands. When the
  run shows a prompt, the temp browser has a visible window.

### 3. Work at the prompt

```
> status              # the run, its tabs, and each script's state
> snapshot --visible  # what's on screen, with element refs (e12)
> click e12           # click one, and wait for the page to settle
> menu                # the script's menu commands
> menu M1             # fire one
> values              # what the script stored
> exit                # end the run (or Ctrl-D)
```

### From an agent or a script

The same session works without a prompt. `--detach` leaves the run in
the background, and each later `sm-dev` command connects to that run.

```sh
sm-dev start sites/example.com/add-button.user.js --watch --detach
sm-dev snapshot --visible
sm-dev click e12
sm-dev menu Bump -- values    # fire a menu command, then show stored values
sm-dev stop
```

A run prints what happens as it goes:

```
[sm-dev] Pushed to SourceMonkey: sites/example.com/add-button.user.js
[sm-dev] Opening https://example.com/items/42 in T1 [targetId=61023580282B1D684FAF4072C201AB51]
[event] Add button started on https://example.com/items/42
[script log] [add-button] toolbar found, button inserted
[event] GM_setValue lastItem = "42"
```

- On a page the header does not cover, nothing runs and no `started`
  line is shown. `sm-dev match <script> <url>` shows which rule keeps
  the script from running there.
- For a header problem, sm-dev prints the same message the extension's
  viewer shows, and doesn't push the script.
- A long stored value is cut after 100 characters in its `GM_setValue`
  line; `get` and `values` show it whole.
- A DOM node logged to the console, at any level, prints as its opening
  tag (`<main id="target">`), cut at 120 characters.
- Stack references to a script's own `sourcemonkey://SourceMonkey/...`
  URLs print decoded once, as in the viewer's Log tab. A file named
  `a%20b.user.js` shows as that, not `a%2520b.user.js`.

Once the script works, capture it in a spec (see
[Writing specs](#writing-specs-the-playwright-fixture)):

```js
import { test, expect } from 'sourcemonkey/harness';

test('adds the button', async ({ page, loadUserscript, reports }) => {
  await loadUserscript('sites/example.com/add-button.user.js');
  await page.goto('https://example.com/items/42');
  await reports.waitForStart();
  await expect(page.locator('#add-button')).toBeVisible();
  expect(reports.errors()).toEqual([]);
});
```

## How sm-dev works

### Command-line syntax

```sh
sm-dev [global-options] <command> [args and options] [-- <command> ...]
```

- Global options (`--run`, `--browser`, `--interactive`, ...) go
  first, and apply to all the commands given (see
  [Global options](#global-options)).
- `--` separates commands, which run in order (see
  [Sending commands](#sending-commands)).

### Runs and clients

- `sm-dev start` begins a **run**: a background process of its own
  that connects to the browser, pushes the scripts into SourceMonkey
  there, opens tabs, and logs what the scripts do.
- Each `sm-dev` command is a **client** of a run. It connects to the
  run, sends it commands, and prints what comes back.
- Any number of sm-devs, in any shells, can work with the same run.
- Everything sm-dev prints is plain text, meant to be read by a person
  or an agent.

### Names

Each kind of thing has its own style of name, so names of different
kinds can't be confused:

| Thing | Names | Listed by |
| --- | --- | --- |
| Runs | `D1`, `D2` (or one you pick with `--run Dname`) | `sm-dev list` |
| Scripts | `1`, `2` | `scripts` |
| SourceMonkey-managed scripts | `E1`, `E2` | `scripts` (those on the tab), `script list` (all) |
| SourceMonkey's collections | `C1`, `C2` (a run's test collection: its run, `D1`) | `collection list` |
| Tabs | `T1`, `T2` | `tabs` |
| Menu commands | `M1`, `M2` | `menu` |

- A `T<n>.` prefix names a script or menu command on another tab.
  `T2.3` is script 3 there, and `T2.M1` is that tab's first menu
  command.
- Tab and menu command names always include their letter. `2` alone
  means script 2. Where a tab or menu command is expected, `2` gets a
  hint (`Did you mean T2?`).
- A script can also be named by its path, file name, or `@name`, or a
  piece of its name or path that no other loaded script shares.
- A run's number is reused once its run has ended.

### Two kinds of command

- **sm-dev's own**, which run in sm-dev itself: `start`, `attach`,
  `stop`, `exit`, `list`, `help`, and `match` / `validate`
  given files.
- **Run commands**, which go to a run: everything else (`status`,
  `eval`, `click`, `menu`, ...). `sm-dev eval document.title` sends
  `eval document.title` to the run sm-dev works with.

### Help

- The help is split into named topics. They cover command input,
  examples, the commands grouped by what they work on, the global and
  common flags, and how to name scripts, tabs and the rest.
- `sm-dev help` (or `sm-dev --help`) lists the topics, with a line on
  each.
- `sm-dev help <topic>` shows one, e.g. `sm-dev help tabs`.
  - A topic that is just one command (`frames`, `logs`) shows that
    command's help.
- `sm-dev help commands` lists each command with a line on what it
  does, under its topics.
- `sm-dev help all` (or `help full`) shows everything.
- `sm-dev help start` (or `sm-dev start --help`) shows one command: its
  usage, arguments, and only the options it takes.
  - `--help` on a command always shows that command's help, even where
    a topic shares its name (`scripts --help`).
- `sm-dev help script save` (or `sm-dev script save --help`) shows one
  subcommand: its usage, and only the options it takes, its own and
  the command's shared ones.
  - A subcommand the command doesn't have is an error, which lists the
    subcommands it has. A word that looks like a subcommand, given with
    `--help`, is an error too (`script savexx --help`).
  - With other words in place of a subcommand, `--help` shows the forms
    with no subcommand (`script E4 --help` shows `script <script>`).
- At a terminal with color, commands and flags show in cyan, and
  headings in bold. `NO_COLOR` turns that off, and `FORCE_COLOR` on.
- `--help` (or `-h`) anywhere in the commands given shows the help for
  each of those commands, once each, and runs none of them.
- In a run, `help [command [subcommand]]` or `?` does the same.

### Color

At a terminal with color, sm-dev's output is colored too:

- The prompt is green, and the commands you type cyan, as are commands
  echoed before their output (`stdin > status`).
- Errors are bold red, warnings bold magenta.
- Headings (`Tabs:`, `Scripts`) and the `*` marking what is selected
  are bold.
- IDs (`T1`, `E3`, `e4`) are green, URLs and file paths are
  underlined, and script and menu names are italic.
- Commands and code in messages are cyan (`` Use `tabs` to list them ``).
  Without color, commands and code keep their backticks where that
  makes them easier to read.
- Log lines' time and source prefix are dimmed.
- `NO_COLOR` turns color off, and `FORCE_COLOR` on. `--json` results
  are never colored.

## A browser to work in

`sm-dev` drives a browser over CDP (Chrome DevTools Protocol, the
remote-control interface DevTools and Playwright use). Each command
line picks at most one browser mode: `--temp-browser` (the default),
`--open-browser` or `--existing-browser`. Each mode needs SourceMonkey
in the browser (see
[A browser with SourceMonkey installed](#a-browser-with-sourcemonkey-installed)).

### A lasting browser: `--open-browser`

Best for sites that need a login.

```sh
sm-dev --open-browser                           # just the browser
sm-dev --open-browser start x.user.js --detach  # the browser, then a run in it
sm-dev --open-browser --browser 9300            # another one, on port 9300
```

- It has a window (`--headless` hides it), and listens on `--browser`'s
  port (9233 by default). Later commands with `--open-browser` or
  `--existing-browser` connect there.
- It stays open after sm-dev ends. Close it as you would any browser,
  by closing its window.
- It has sound. `--mute` starts it muted (no effect on one already
  running).
- It's Google Chrome when that's installed (Chrome handles Google
  sign-in), else Playwright's Chromium. `SM_DEV_BROWSER_BINARY` names
  another binary.
  - `--browser-type chrome` or `chromium` picks one, and fails if it isn't
    installed. It overrides `SM_DEV_BROWSER_BINARY`.
- Google Chrome ignores the flag that would load SourceMonkey, so load
  it there once with `sm-dev --existing-browser manager install` (see
  [Setting it up](#setting-it-up)).
- Its profile is kept, and sign-ins and extensions carry over. The
  profile is `~/.config/sm-dev/browser-profile-{chrome,chromium}-<port>`,
  or the `--profile DIR` given.
  - A `browser-profile-<port>` from before those names is renamed the first
    time it's needed, for the browser that was the default: Chrome if
    installed, else Chromium.
  - Each browser and port gets its own profile. Only one browser at a
    time can use a profile. sm-dev refuses a profile already in use and
    reports the port its browser is on.
- If a browser already answers on the port, sm-dev uses it as it is.
  That lets `--open-browser` go on any command line.
  - With `--profile`, that browser must be the one using that profile.
    sm-dev refuses another browser and reports the port of the browser
    that has the profile, if any.
  - With `--browser-type`, that browser must be that type.
- `--open-browser` starts a browser only on this machine. `--browser`
  has to be a port alone (`9300`), or one on `127.0.0.1` or
  `localhost`.
- sm-dev closes a browser that can't start, or whose port doesn't open
  within 10 seconds, and reports the reason.
- Its output goes to `sm-dev-browser.log` in the profile directory, and
  the log's last line is shown if it fails to start.

### A throwaway browser: `--temp-browser` (the default)

- Launches a Chromium for each run, with an empty profile, closed when
  the run ends.
- It's hidden, except when the commands given go to a prompt
  (`--interactive`, or a prompt they imply). `--headed` or `--headless`
  sets this explicitly.
- It listens on a free port, or the local port `--browser` names,
  which must not be in use. `$SM_DEV_BROWSER` doesn't apply to it.
- It's muted, headed or not. `--nomute` gives it sound.
- It suits a quick run whose page needs no login.
- It needs no setup. It loads SourceMonkey's built extension, with
  "Allow User Scripts" enabled and the extension pinned to the toolbar.
  - The build is the `dist/` beside sm-dev. That is the checkout's own
    build, or the copy `pnpm install` took in a repo of userscripts.
  - With `--manager tm` or `vm`, Tampermonkey or Violentmonkey instead
    (see [Other managers](#other-managers-tampermonkey-and-violentmonkey)).
- Starting it takes a few seconds while the extension does its first
  run in the new profile.
- When hidden, it still sends a windowed Chrome's user agent rather
  than `HeadlessChrome`. Some servers refuse a script's `@require`s and
  requests from `HeadlessChrome`.
- When hidden, it also reports a mouse (`(hover: hover)`,
  `(pointer: fine)`). Hover styles and tooltips then show as in a
  windowed browser.
- When given explicitly, `--temp-browser` needs a `start` command among
  the commands given, or `--interactive` or `--stdin`, which can supply
  one later.
- `--browser-type chrome` uses Google Chrome instead of Playwright's
  build (Chrome for Testing, which `chromium` names). Google Chrome gets
  past some bot checks that stop Chromium, most reliably with
  `--headed`.
  - It works the same way: a new empty profile, the manager installed, and the
    browser closed and the profile deleted when the run ends.
  - A run killed outright (SIGKILL) can't clean up. Its Chrome keeps
    running on a profile named `sm-dev-chrome-*` in the temp directory.
    Use that name to find it (`pgrep -af sm-dev-chrome-`).
  - Other runs' Chromes have profiles with that prefix too. End only
    the killed run's Chrome, then delete its profile.

### Your own browser: `--existing-browser`

Use any Chromium started with `--remote-debugging-port` and with
SourceMonkey loaded. Point sm-dev at it with `--existing-browser`, and
give its address with `--browser`. Your ordinary browser with
SourceMonkey installed works too, given that port.

### A browser with SourceMonkey installed

- Every run needs SourceMonkey in its browser, with "Allow User
  Scripts" on. A temp browser has it; an `--open-browser` or
  `--existing-browser` browser needs it loaded once (see
  [Setting it up](#setting-it-up)).
  - Without it, with it turned off, or with "Allow User Scripts" off,
    the run doesn't start, and sm-dev reports how to fix the problem.
  - `status` and the run's first line show which: `has SourceMonkey`,
    `SourceMonkey disabled` or `no SourceMonkey` (see
    [Managing runs](#managing-runs)). `status` also lists the browser's
    managers, for example `Managers: SourceMonkey 0.5.0 (in use),
    Tampermonkey 5.5.1 (disabled)`.
  - Another manager enabled in that browser runs its own scripts in the
    run's tabs too. The run's first lines and `status` warn about it,
    and show how to turn it off.
- The run's tabs (the ones it opens, and the tabs those open) run only
  the run's scripts. SourceMonkey keeps your installed scripts out of
  them.
  - Your installed scripts run there again from the tab's next load
    after the run ends.
  - This also holds for a run started with no scripts. Scripts it
    `load`s later run alone.
- Your other tabs keep running your installed scripts, and the run's
  scripts don't run in them.
- In the run's tabs, SourceMonkey's toolbar icon has a cyan **T** in
  its corner, and its badge counts the run's scripts. Both its tooltip
  and its popup show "Page under sm-dev control".
- When SourceMonkey and sm-dev come from incompatible builds, sm-dev
  refuses the run and reports which one to update and how. When one is
  older but still compatible, the run starts with a note naming the
  older one and how to update it.
- How it works: [sm-dev-design.md](sm-dev-design.md#tab-claims).

### Setting it up

For a browser that keeps the extension (and your logins):

1. Build SourceMonkey (`pnpm run build`), which writes the unpacked
   extension to its `dist/`. In a repo of userscripts, `pnpm install`
   already built it under `node_modules/sourcemonkey/dist/`.
2. With the browser open (`sm-dev --open-browser`), run
   `sm-dev --existing-browser manager install`. That command loads
   `dist/` as an unpacked extension, with "Allow User Scripts" on. An
   `--open-browser` profile keeps the extension from then on.

By hand instead: in `chrome://extensions`, turn on Developer mode, then
"Load unpacked" and pick `dist/`. Then on SourceMonkey's details page,
turn on "Allow User Scripts".

- A Chromium started with `--load-extension=<SourceMonkey dist>` works
  as well, though Google Chrome itself ignores that flag.
- After rebuilding SourceMonkey, reload it in `chrome://extensions` so
  the browser runs the new build.

### Choosing the browser: `--browser`

- With `--open-browser` or `--existing-browser`, `--browser` is the
  browser's address: a URL, a `host:port` (`http://` is added), or just
  a port on this machine (`9222` or `:9222`). An IPv6 host needs
  brackets (`[::1]:9222`).
  - It defaults to the `SM_DEV_BROWSER` environment variable, which
    takes the same forms, then port 9233.
- With a temp browser, it's the local port to launch it on.
- `SM_DEV_BROWSER_BINARY` (not `SM_DEV_BROWSER`) names the binary
  `--open-browser` starts.
- These are global options, and they go first:
  `sm-dev --existing-browser start x.user.js`.
  - As a global option, `--browser` applies to all the commands given
    (and to `--open-browser`). After `start`, it applies to that
    command alone.
- Each command line takes one browser mode. After `--open-browser`,
  `start` takes no `--browser` of its own.
- A command sent to a run acts in the run's browser. sm-dev refuses a
  `--browser` that names a different browser, rather than ignoring it.
- Commands for a browser rather than a run need `--existing-browser` or
  `--open-browser` when there's no run to use. A temp browser exists
  only with a run.
  - The `collection` and `script` commands for what's installed
    (`collection list`, `script show`, ...) need no run. In a browser
    with no run, they act on that browser.
  - The `manager` commands act on that browser unless a run is picked
    (by `--run`, `start` or `attach`), and then on the run's browser.
    They ignore an active run that isn't picked.
  - `status` with no run shows the named browser and its managers,
    then the active runs.

### Other managers: Tampermonkey and Violentmonkey

`--manager` picks the userscript manager sm-dev works with: `sm`, `tm`
or `vm`, or `sourcemonkey`, `tampermonkey` or `violentmonkey`, in any
case. SourceMonkey is the default.

```sh
sm-dev --manager tm manager fetch                  # download Tampermonkey
sm-dev --manager tm start <url>                    # a run in a temp browser with it
sm-dev --existing-browser --manager tm manager install  # into the --browser browser
sm-dev --existing-browser manager disable          # turn SourceMonkey off there
```

| Command | What it does |
| --- | --- |
| `manager fetch` | Downloads Tampermonkey or Violentmonkey from the Chrome Web Store into `~/.cache/sm-dev/managers/<name>`, or updates it there to the newest version |
| `manager install` | Loads the manager into the browser unpacked, with "Allow User Scripts" on: this sm-dev's SourceMonkey, or the fetched copy, fetched first if need be. Updates one installed from there to the version fetched since |
| `manager enable` / `disable` | Turns it on or off in the browser. Not SourceMonkey while a run uses it |

- A fetched copy keeps its Web Store id, so its storage and settings
  carry over when it's updated.
- A temp browser loads the chosen manager, fetching it the first
  time. In a temp browser, Tampermonkey's "installed" page is turned
  off. Tampermonkey otherwise opens that page in a new tab at each
  start.
- **A run works with one manager**, the one it started with. A later
  command's `--manager` has to match it, or sm-dev refuses the command.
  - The `manager` commands are the exception, since they act on the
    browser rather than the run. `--manager tm manager disable` beside
    a SourceMonkey run turns Tampermonkey off in its browser.
- **Under Tampermonkey or Violentmonkey**, a run drives its pages:
  `snapshot`, `click`, `newtab`, `eval --page`, `logs` and the rest.
  - The manager runs its own installed scripts in the run's tabs.
  - Tabs a page opens aren't followed.
  - The commands that work through SourceMonkey alone (`values`,
    `get`, `set`, `menu`, `--values`) are refused.
- **Under either**, a run loads its scripts too, as normal scripts in
  the manager, and removes them when it ends.
  - `scripts` shows each with its E-id there: `1: Hello
    (hello.user.js), E6 in Violentmonkey`.
  - Whether a script is on a tab is predicted from its match rules,
    since the manager doesn't report which scripts ran. `scripts` and
    `status` show `T1: Expected`, or `Not expected` with why when the script
    matches but is off. `Expected` goes by the top frame: a script that
    matches only an iframe shows `Expected in frames (F2)`.
  - A script the manager already has by the same name and namespace
    is never replaced: `start` refuses, naming it.
  - The `collection` and `script` commands work on its scripts, in one
    collection, `C0`.
  - Details: [sm-dev-violentmonkey.md](sm-dev-violentmonkey.md), and
    for Tampermonkey's differences,
    [sm-dev-tampermonkey.md](sm-dev-tampermonkey.md).
- A browser can hold multiple managers. Each one enabled beside the
  chosen one runs its scripts too. sm-dev warns about it when it
  connects and in `status`, with the command that turns it off.

## How scripts run

### A test collection per run

- `sm-dev start` pushes the script text into a **test collection** that
  SourceMonkey keeps for the run. The text is stored only there.
  - The collections page shows it as `sm-dev test collection (run
    D2-a3f9)`, with the same ID that `status` shows on its `Backend:`
    line.
  - The script is registered before the page opens.
  - The next push of the same file in the run (`update`, `--watch`)
    replaces it in place, keeping its stored values. Each run starts
    with no stored values, or those `--values` seeds.
  - sm-dev pushes the script's `@require` and `@resource` files that
    sm-dev reads from disk along with the script. These are the files at
    relative paths, and local copies of remote URLs under the
    collection root or a `--local` directory. The extension fetches the
    other remote files.
    - The pushed files are snapshots: a refresh in SourceMonkey
      doesn't reread them, and the script's page marks a `@require`
      tab `snapshot`. `update` (or a `--watch` save) pushes new
      versions.
  - Nothing on disk is scanned.
- The test collection is removed when the run ends, with its stored
  values. A run that crashed has its collection removed about 6 minutes
  later.
- Only the run changes the test collection. The extension doesn't move
  scripts into or out of it, or install scripts into it.

### Which tabs they run in

- The run's tabs run only the scripts it pushed, across reloads and in
  the tabs they open, until the run ends.
- The scripts it pushed run only in the run's tabs. They don't run in
  tabs you open yourself, in another run's tabs, or anywhere once the
  run ends.
- In the run's tabs, SourceMonkey's toolbar icon shows a cyan **T** at
  its top left. Your own tabs don't show it.
- See [sm-dev-design.md](sm-dev-design.md#tab-claims) for how this
  works.

### What the run reports

The run reports:

- The script's starts, errors, menu commands and value writes.
- Its `GM_xmlhttpRequest`s, downloads, notifications and opened tabs.
- The entries it adds to its Log tab, and the page's console lines.

Values and menu clicks sent from sm-dev go through the extension.

### SourceMonkey-managed scripts

- `scripts` and `status` also list the SourceMonkey-managed scripts
  that match the current tab, with their status.
  - Each one is named by its script number in SourceMonkey (`E12`).
  - The number is the same in every run, and matches the `#E12` Log ID
    that the script viewer shows.
- `values E1` shows a managed script's stored values, and `scripts E1`
  picks it for `get` and `set`. Any installed script can be picked
  (`script list` lists them), not only one on the current tab.
- Outside a temp browser, `set` on a managed script needs `--force`,
  because it changes your real data: `set key --force <json>`.

## Starting a run

```sh
sm-dev start [script.user.js]... [url]... [options]
```

- Pushes the scripts as they are on disk, opens a tab at each URL, and
  streams the scripts' console lines, errors, and start / skipped /
  error reports.
- With no URL, it opens the first script's **default page**: the first
  URL its `@match` implies.
  - When its `@match` names no page (a wildcard such as
    `*://*/*page.html`), the tab stays blank, with a note to `open` a
    page in it.
- Multiple scripts given run in the same page, to test how they
  interact.
- Without `--detach`, the run stops when sm-dev ends.

When nothing after `start` keeps the run going, `start` opens the `> `
prompt at a terminal (stdin and stdout both), as `--interactive`
would.

- Elsewhere, sm-dev refuses it, since the run would stop as soon as it
  started.
- Add `--interactive` for a prompt, `--detach` to leave the run going,
  `--stop-after-seconds N` to watch it for a while, or commands after
  `--`.

### Options at a glance

| Option | Effect |
| --- | --- |
| `--watch` | Push again and reload on each save of a script or local `@require` |
| `--detach` | Return once the pages settle, and leave the run going |
| `--new` | With `--detach`, keep earlier detached runs going |
| `--all` | Open each script's default page, one tab per page |
| `--notab` | Open no tab at startup |
| `--from-saved` | Open `.html` files as saved pages, at their URLs |
| `--values '<json>'` | Seed `GM_*` storage first |
| `--values-file <path>` | Seed `GM_*` storage first, from a JSON file |
| `--log-source <source>` | The log sources the stream shows (see [Logs](#logs)) |
| `--lang zh-CN,en` | The languages the run's tabs prefer |
| `--nowait` | Don't wait for the pages to settle |
| `--timeout-seconds S` | Give up after S seconds (default: 30, with at most 5 seconds to settle) |
| `--stop-after-seconds N` | Stop the run after N seconds |
| `--stop-after-idle-seconds N` | Stop after N idle seconds (default 30 minutes; `0` never) |

Details on each are in [`start` options in detail](#start-options-in-detail).

### Scripts, URLs and files

- Arguments ending in `.user.js` are scripts, and the rest are URLs.
  They and the flags can come in any order. Each is taken once, however
  often it's given.
- Where scripts are expected (`start`, `match`, `validate`, `load`), a
  directory stands for all `*.user.js` files under it, skipping
  `node_modules` and hidden directories.
- `start` checks its scripts as `validate` does. It lists the invalid
  ones and those with a warning or note as `validate` would, under
  `Script validation results:`, followed by counts for all of them.
  - An invalid script found in a directory or by a glob is left out,
    and the run starts without it.
  - An invalid script named outright stops the start, as does finding
    no valid script.
- `start`, `validate` and `match` also take:
  - a script by its `http(s)` URL, fetched once;
  - a `script_manifest.json`, as a path or URL. It stands for the
    scripts it lists, whose paths resolve against the manifest as in a
    manifest collection in the extension (see
    [http-collections.md](http-collections.md)). Entries that don't
    end in `.user.js` are skipped.
- When a manifest lists an invalid script, `start` skips it, as it
  does an invalid script in a directory.
- `--watch` and `update` re-read scripts only from disk. A script
  fetched from the web stays as it was when the run started.
- `load` takes files only.

Globs:

- sm-dev expands globs itself. A glob works quoted too, and on stdin
  and at the prompt.
- `*` matches within a name, and `**` any number of directories:
  `src/*.user.js`, `**/*.user.js`.
- `**` must be a whole path part, and not the last one: `a**`,
  `**.user.js` and `src/**` are errors.
- A glob's matches are then sorted into scripts and URLs as above. For
  example, `pages/**/*.html` gives `start` and `match` pages. In
  `start`, each non-script match opens a tab.
- `open` and `newtab` expand globs too: `newtab` opens a tab per match,
  and `open` takes a glob that matches one file.
- A word with a `*` and no scheme is always a glob, even one that looks
  like a host (`example.com/*`). A URL with a `*` needs its `http://`.
- Symbolic links to directories are only followed where named, not
  while searching.
- A glob that matches nothing, or a directory with no scripts, is an
  error.

URLs without a scheme:

- A word naming an existing file, relative to the current directory,
  is that file, made into a `file://` URL. This holds even when the word reads
  as a host, as a file named `example.com` does.
- Otherwise, a word gets `http://` when it starts with a host: one with
  a `.` (`example.com/x`), `localhost`, a port (`localhost:3000/x`), or
  an IPv6 address (`[::1]/x`). `example.com/x` reads as a host even
  when the current directory has a directory named `example.com`.
- Any other word is a local path, made into a `file://` URL. That
  includes a word starting with `/` or `.`, and one whose first part
  has no `.` (`pages/x.html`), whether or not the file exists.
- With `--from-saved`, a word ending `.html` or `.htm` is a file even
  where it would read as a host. A mistyped file name is then reported
  as missing rather than opened as a live site. To open a live URL
  ending in `.html`, give it its `http://`.

### `start` options in detail

What to open:

- `--all`, with multiple scripts, opens each one's default page, one
  tab per distinct page, instead of only the first script's.
  - The extra tabs are named T2, T3 and so on, and they stay open when
    the run ends.
  - Scripts that got no tab are listed at the end, with the reason.
  - `--all` can't be combined with a URL.
- `--notab` opens no tab at startup. `newtab` opens one later, and the
  first it opens is T1.
  - A later run doesn't close that tab (see
    [Which tab `start` uses](#which-tab-start-uses)).
  - The scripts run only in the tabs the run opens (`newtab`), not in
    pages you browse to yourself.
  - `--notab` can't be combined with a URL or `--all`.
- With no scripts given, `start` starts a run with no scripts, to drive
  with the run commands, on a blank page or the URLs given. `load` adds
  scripts later. This mode can't be combined with `--all`, `--values`,
  `--values-file` or `--watch`.
  - In a temp browser with `--headed`, this gives a throwaway browser
    with SourceMonkey to try by hand. Scripts added with `load` run
    only in the run's tabs (`newtab`, and the tabs those open), not in
    tabs you open yourself.
- `--from-saved` opens each `.html` file given as a saved page, at the
  URL it was saved from, with `--url` and `--offline` as for `newtab`.
  See [Saved pages](#saved-pages). `--from-saved` can't be combined
  with `--all` or `--notab`.

The scripts:

- `--watch` pushes again on each save of a script or a `@require`d file,
  and reloads all the tabs the script runs in or now matches at once.
  (The run command `update` does the same on demand.)
- `--values '{"key": 1}'` seeds `GM_*` storage before the script runs.
  `--values-file values.json` does the same from a file holding a JSON
  object.
- `--log-source all` also shows the page's own lines and errors (see
  [What the stream shows](#what-the-stream-shows)).

The browser's language:

- `--lang zh-CN` (or a list, `--lang zh-CN,en`) sets the languages the
  run's tabs prefer, for scripts that act on a site's language:
  - `navigator.language` and `navigator.languages`;
  - the `Accept-Language` header the tabs send;
  - `Intl`'s default locale (dates, numbers), from the first language.
- Each tab the run opens or follows gets the setting from its next
  load on. sm-dev applies it over a CDP (Chrome DevTools Protocol)
  session held for the run. Other tabs in a shared browser keep their
  own languages.
- In a browser the run connects to (`--existing-browser`,
  `--open-browser`), cross-site iframes and workers keep the browser's
  own languages. A script running in such an iframe sees those.
- sm-dev also launches a temp browser with Chrome's `--lang` and
  `--accept-lang` flags. These flags reach those iframes and workers
  too, and a popup's first page. Use a temp browser when a script runs
  in frames.
- `GM_xmlhttpRequest` and `GM_download` requests are sent from the
  extension's service worker (its background script). The tab's
  setting doesn't apply there. These requests carry the browser's own
  languages, unless the script sets `Accept-Language` itself.
  - In a temp browser, the launch flags do reach these requests, and
    they carry the `--lang` languages.

The run's lifetime:

- `--detach` returns once the pages have settled, and leaves the run
  going. `--new` works only with it, and `--stop-after-idle-seconds`
  sets when the run stops itself. See [Detached runs](#detached-runs).
- `--stop-after-seconds N` stops the run after N seconds, as a safety
  limit.
  - On its own (`sm-dev start x.user.js --stop-after-seconds 30`),
    sm-dev shows what the run prints until then.
  - To wait for a page or a script, use `wait` (see
    [Waiting](#waiting)) rather than a guess at a time.
  - For a longer session, leave it off and end the run with `sm-dev
    stop`. The run then can't expire mid-test.
- `--nowait` doesn't wait for the pages to settle before continuing.
  It still waits for the scripts to start.
- `--timeout-seconds S` gives up after S seconds (default: 30, with at
  most 5 seconds to settle).

### Which tab `start` uses

In a connected browser, `start` always opens a new tab, so the run
starts on a clean page.

- When the tab showing in its window is one an earlier run opened, and
  that run has ended, `start` closes it. Re-running with the old tab
  still selected then doesn't pile up tabs.
- A tab whose run is still going is never closed.
- With multiple windows open, the tab showing in each window counts.
  The first such tab found is closed, if the new tab opened in its
  window.
- The tabs runs opened are recorded in `run-tabs.json` in
  `sm-dev-runs-<user name>` in the system temp directory, with the
  process that owns each.
- Each run changes only the entries for its own browser. Parallel
  sessions on other ports keep their entries.

### Replacing a run

- `start` while sm-dev works with a run replaces that run under the
  same ID: the old one stops, and the new one starts.
- To add a script to the run instead, use `load`. To open a page, use
  `newtab`.

### What the stream shows

Each line the page and scripts produce has a log source, shown in its
prefix (see [Logs](#logs)). The stream shows all of them except the
page's own lines. A busy site logs enough (blocked trackers, failed ad
requests) to bury the script's lines.

- Shown by default:
  - `[sm level]`: SourceMonkey's Log entries for the scripts;
  - `[event]`: what the scripts did (started, threw, `GM_*` calls);
  - `[script log]`: console lines whose call stack passes through a
    script, including a script logging through a page helper;
  - errors whose stack runs through the scripts;
  - errors with no stack (a thrown string, an aborted fetch) that a
    script could have thrown, in its own isolated context or in the
    page's context when a script runs there (`@grant none`).
- A line from a tab after T1 starts with its tab: `[T2] [script log] ...`.
- A script's own throw prints once, as `<name> threw:`.
- Stack lines name the file and line the code was written on, as the
  extension's Log tab does.
  - A script's `@require`s run concatenated ahead of it, which makes
    the raw frames count from the top of the requires.
  - sm-dev maps them back, and a frame in a require names the require
    file.
- `start --log-source all` shows the page's own lines too
  (`[page log]`, `[page error]`). Use it when the script may be
  breaking the page, or when it runs code outside its own file:
  - a `<script>` element it adds to the page;
  - code it `eval`s, whose console lines lose the script's location;
  - a throw deep inside page code (a framework's event dispatch) that
    the script's frame has scrolled off the stack.
- `attach --log-source ...` picks the sources for that sm-dev alone.
- `logs` reads them back, the page's too with `--log-source all`.
- A page whose `Content-Security-Policy` header sandboxes it without
  `allow-scripts` blocks scripts in the page's own context.
  SourceMonkey runs them in the isolated context there instead, and
  the run lists those scripts on each load of such a page. Under
  another manager, the run lists them as blocked and suggests
  `@inject-into content`.

## Sending commands

A script's interesting moments are not all at startup. A menu command
may need to fire twice, or only once some state exists, and the
script's stored values are worth reading between steps. A run takes
commands while it goes, from the command line, the prompt or stdin.

### On the command line

Any run command can be given to sm-dev directly:

```sh
sm-dev eval document.title
sm-dev --run D1 values         # when multiple runs are active
```

`--` separates multiple commands, which run in order:

```sh
sm-dev start sites/x/y.user.js -- menu Bump -- values
sm-dev start sites/x/y.user.js https://example.com/ --detach -- eval 'measure()' -- key x -- eval 'measure()'
```

- Each one's output is headed by the command (`arg > menu Bump`).
- The commands stop at the first one that fails, as with a shell's
  `&&`. Failures include an invalid command, a `click` or `hover` whose
  element never became ready, an `eval` that threw, and a `wait` that
  gave up.
  - A `match` or `validate` that finds a miss doesn't stop them. It
    sets the exit code only when it comes last.
- `start` and `attach` send the rest of the commands given to their
  run.
  - In `start a.user.js -- start b.user.js`, b's run replaces a's,
    under the same ID.
- Without `--detach`, a run that `start` began is stopped once the
  commands after it are done. The output then ends with the name of
  the run's log file.

### At the prompt

`--interactive`, given first on the command line, shows a `> ` prompt
once the commands given are done:

```sh
sm-dev --interactive start sites/x/y.user.js --watch
sm-dev --interactive      # no run yet: type start or attach
```

- sm-dev reads the terminal only once the prompt shows.
  `--interactive` needs a terminal, and can't be combined with
  `--stdin`.
- With no commands given, at a terminal (stdin and stdout both),
  the prompt is the default: plain `sm-dev` is the same as
  `sm-dev --interactive`.
- Line editing and history work as in most shells (arrows, Ctrl-A /
  Ctrl-E, Ctrl-U), and Tab completes a command name.
- A `{{` block is typed and edited as one unit, over multiple lines:
  - Enter starts a new line until the `}}` line closes the block, then
    runs it, wherever the cursor is. Alt-Enter always starts a new
    line, such as inside a block brought back from the history.
  - Up and Down move between its lines, and go through the history
    from the first and last line.
  - Once Up or Down has brought back an entry, they step whole entries,
    a block in one step, until you press another key. Ctrl-P / Ctrl-N
    always step whole entries.
  - Home / End, Ctrl-A / Ctrl-E, Ctrl-U and Ctrl-K act on the cursor's
    line. Ctrl-K at a line's end joins the next line on, and Ctrl-Y
    brings back what Ctrl-U or Ctrl-K deleted.
  - A block taller than the terminal shows the rows around the cursor,
    scrolling as it moves. Once run, it is shown whole.
- At a terminal, history is kept across sessions in
  `~/.sm-dev-history`, readable only by you.
  - `SM_DEV_HISTORY` names another file, or set it empty for none.
  - A `{{` block is one entry, brought back whole to edit or run again.
  - Sessions open at once each add their own commands, without
    overwriting the others'. A session sees the others' only once it
    is restarted, as in a shell.
- Output streamed while you type is printed above the prompt, which is
  then redrawn with what you had typed so far.
- `--` splits a typed line into multiple commands, as on the command
  line, except inside a `{{` block.
- A command that fails is reported, and the prompt goes on.

Keys:

- Ctrl-C or Esc clears a half-typed command. A multi-line command
  cleared this way stays in the history to bring back. A one-line
  command doesn't.
- On an empty line, Ctrl-C or Ctrl-D exits, as `exit` does: a run this
  sm-dev started without `--detach` stops, and one it only attached to
  goes on.
- A running command can't be cancelled. Ctrl-C while one runs prints
  a note about that, and a second Ctrl-C exits.
- Ctrl-Z suspends sm-dev and `fg` resumes it, as in a shell. The run is
  a process of its own, so it keeps going meanwhile.

### From stdin

With no command given on the command line, sm-dev reads commands piped
in on stdin. `--stdin`, given first, reads them too, after the
commands given on the command line:

```sh
sm-dev --run D1 < steps.txt
printf 'tabs T2\nmenu Bump\nvalues\n' | sm-dev
sm-dev --stdin start sites/x/y.user.js --detach < steps.txt
sm-dev --stdin       # at a terminal: each runs on Enter; Ctrl-D ends
```

A heredoc makes a readable multi-step script:

```sh
sm-dev --stdin start my-script.user.js <<'EOF'
click '.open-modal'
wait selector '#modal-dialog'
type '#input-name' 'Test User'
click '#modal-submit'
wait log /Saved record \d+/
EOF
```

- Each input line is one command, and `--` splits it into multiple
  commands.
- They run in order, each finishing before the next starts. Their
  output is headed by the command (`stdin > menu Bump`).
- Blank lines are skipped, `#` starts a comment, and `{{` blocks work
  as at the prompt.
- A file, or what a pipe delivers at once, is checked in full first. A
  mistake anywhere in it (an unknown command, a `{{` after another
  command, a block never closed) runs none of it.
- Lines that come later, from a terminal or a slow writer, run as each
  one is read. A block runs on its `}}` line.
- A mistake or a command that fails (a `wait` that gives up) stops the
  rest. A `match` or `validate` miss doesn't. To decide for yourself
  after each command, use the prompt.
- A `start` read from stdin starts a run the rest go to (or replaces
  the one sm-dev works with). If it fails, the rest aren't run.
- A single argument of multiple lines is read as a list of commands
  the same way, and checked in full: `sm-dev $'tabs T2\nmenu Bump'`
  (bash's `$'...'` quoting turns `\n` into a newline).
- Multiple arguments form one command. `eval`'s JavaScript can
  therefore be one multi-line argument.

When stdin is read:

- Without `--stdin`, a command line with commands never reads stdin.
  A caller's open pipe therefore doesn't hold sm-dev up.
  - That includes piping into `sm-dev start`: add `--stdin` first to
    send it the pipe's commands.
- A bare `sm-dev` given a pipe nothing writes to waits on it.
- With no command on the command line or in stdin, sm-dev reports an
  error and exits 2.

### Multi-line blocks

Some commands take multiple lines as a block, at the prompt or on
stdin:

- `eval`: JavaScript.
- `set <key>`: JSON.
- `type <selector>`: text, typed exactly as written, spaces and blank
  lines included, each line break pressed as Enter. The line break
  before `}}` isn't typed; end with a blank line for a final Enter.
- `cdp`: calls, one per line, sharing a session (see [`cdp`](#cdp)).

```
> eval --tab T2 {{
... const rows = [...document.querySelectorAll('.athing')];
... rows.map((r) => r.id)
... }}
```

```
> set prefs {{
... { "units": "metric", "limit": 20 }
... }}
```

- `{{` at the end of the line opens the block, and a line of just `}}`
  closes it. A lone `}` is part of the JavaScript or JSON, and doesn't
  end the block.
- A tab and flags go before the `{{`. Words after a `}}` (`}} --nowait`)
  are an error, and the block is dropped. (`}});` or `}},` is still the
  block's own.)
- Only `cdp`, `eval`, `set` and `type` take a block; `{{` after another
  command is refused.
- The prompt shows `... ` while a block is open.
- `--` inside a block is the block's own, not a command separator.
- When input ends inside an open block, sm-dev reports an error rather
  than running part of the block.

### Quoting and flags

- Quote a selector or text with spaces: `probe '.athing .title a'`,
  `type input 'hello world'`. `click`, `hover`, `snapshot` and `wait
  selector` take the rest of the command as the selector, and need no
  quotes: `click .athing .title a`.
- On sm-dev's command line, quote `#` too, since the shell reads it as
  a comment: `sm-dev click '#submit'`. The shell's quoting is final
  there.
- Typed or piped in, a quote that starts a word groups it and is taken
  off, as in a shell. One inside a word stays, so a selector keeps its
  own: `probe a[href="x.html"]`.
- Quotes around a whole text argument are taken off. That applies to a
  menu label, `type`'s text and `wait log`'s text: `menu 'Toggle
  dark'`, `menu T2.'Toggle dark'`.
  - A quoted menu label is always a label, even `menu 'all'`.
  - `set` takes off single quotes only, since JSON's strings are
    double-quoted.
  - `cdp` takes off none, because its quotes are JSON's.
  - `eval` keeps quotes inside its JavaScript (`eval '"a" + x'`).
- Flags:
  - A flag that takes a value takes it after a space or `=`:
    `--out tree.txt`, `--out=tree.txt`.
  - An unknown flag, a missing or empty value, a value on a flag that
    takes none, and a flag given twice are refused. An unknown flag's
    error names the flags the command takes.
  - Each subcommand (`script save`, `wait log`) takes only its own
    flags and the command's shared ones. Another subcommand's flag is
    refused, naming the subcommands that take it.
  - `--help` on any command shows that command's help instead of
    running it, as `help <command>` does. When a subcommand is named,
    it shows the subcommand's help.
  - A quoted word is never a flag: `probe '--x'` looks for `--x`.
  - Flags can go anywhere, in free text too (`eval`'s JavaScript,
    `type`'s text, a menu label). There, a word of its own shaped like
    a flag (`--name`, `--name=...`) is taken as one, and an unknown one
    is refused rather than run as code.
    - To keep such a word as text, quote the text as a whole
      (`type #q 'a --b'`), or in JavaScript write it so the `--` isn't
      a word of its own (`a = '--b'`, `(--n)`).
    - A `/regex/` starting the text is all text, and flags can follow
      it (`wait log /a --b/ --timeout-seconds 9`).
- Arguments a command doesn't take are refused: `status now`, `focus T1
  T2 T3`, `stop D1 D2` (with its usage).
- An invalid command prints `ERROR:` and its message, not the help,
  and fails.

### Global options

- Options for the whole command line go first, before any command
  (`sm-dev --run D2 status`).
- They only go on sm-dev's own command line, not in commands read from
  stdin or the prompt.
- Given later on the command line, they are refused.
  - That includes one anywhere in a command's text (`eval 1 --run D1`),
    unless the command takes the flag itself, or the word is quoted.
- A command's own flag goes after the command. One put before it is
  refused.
- Error messages don't repeat the whole command back, which could be
  a long script or selector. Where they show a fix, it's only the part
  that matters (`sm-dev --run D1 <command>`).
- Flags in the command's position are checked left to right, and the
  first wrong one is reported. `sm-dev --stdin --xx` reports the
  unknown `--xx` flag, not a missing command. The same applies to a
  command from stdin or the prompt that starts with a flag.

The options:

- `--run ID` names the run to work with. It's needed only when
  multiple runs are active. When multiple runs are active and `--run`
  isn't given, the command fails and lists them.
  - With `start`, it's the ID for the new run: `D` and then letters,
    digits, `_` or `-` (`sm-dev --run Dmain start ...`). A run already
    using it is stopped first.
- `--root DIR` names the repo root. sm-dev searches it for local
  copies of `@require` URLs, as the extension searches a collection's
  directory. The default is the current directory.
  - For a script outside the root, sm-dev instead uses the nearest
    directory above the script that has a `script_manifest.json` (its
    collection's root). `--root` then joins the `--local` directories.
    A script in a sibling repo therefore needs no `--root`.
- `--local DIR` adds another directory to that search; repeatable.
  - A run keeps the `--root` and `--local` it started with. A command
    line that sends commands to a run it didn't start refuses them.
- `--stdin` and `--interactive`, above.
- The browser mode (`--temp-browser`, `--open-browser`,
  `--existing-browser`) and its options (`--browser`, `--profile`,
  `--headed`, `--headless`, `--mute`, `--nomute`); see
  [A browser to work in](#a-browser-to-work-in).
- `--manager NAME` picks the userscript manager (see
  [Other managers](#other-managers-tampermonkey-and-violentmonkey)).
- `--json` prints results as JSON (see [JSON output](#json-output)).

### JSON output

JSON output is for a program reading sm-dev's results, rather than a
person.

- `--json`, first on the command line, makes the commands that have a
  JSON form print it: `list`, `status`, `scripts`, `tabs`, `values`,
  `get`, `match`, `validate`, `menu`, `logs`, `probe`, and each
  `collection` and `script` verb (`script list`, `script disable`, ...).
  - `tabs`, `scripts` and `menu` print JSON only in their listing
    forms (`tabs`, `scripts`, `menu T2`), not for `tab T2`, `script 2`
    or firing a menu command.
  - The rest print text as usual.
- `--json` or `--nojson` after one command turns it on or off for that
  command alone (`sm-dev scripts --json`).
- Each result is one JSON object: multi-line at a terminal, on one line
  when piped. It starts with `"command"`, then that command's fields.
  - `--json=single` or `--json=multi` picks one line or multi-line,
    wherever the output goes. Given on one command, it overrides the
    global option's format. A plain `--json` there keeps the global
    format.
- A failed command prints its usual text on stderr, in place of a
  result, with the usual exit code.
- Other log messages (`[sm-dev] ...` lines, `arg > ...` echoes) go to
  stderr.
  - So stdout holds only JSON when sm-dev isn't following a run's
    stream: a run started with `--detach`, or one named with `--run`.
  - A command line that starts a run and sends it commands also shows
    the page's console lines on stdout.

- `status` without `--run` (or a `start` / `attach` before it) shows
  the `--browser` browser and all runs. Its result holds them in
  `browser` and a `runs` array.

```sh
sm-dev --run D1 --json status | jq '.scripts[] | {name, values}'
```

The shapes of every command's result, with examples:
[sm-dev-json.md](sm-dev-json.md).

### Paths

- Files are named from sm-dev's directory, not the run's.
- Paths in output are relative to the current directory when inside
  it, and otherwise in full, never climbing with `../`.
  - `validate`, `match` and the error for a script that fails to load
    show the path as given.
  - `list` shows only file names, to fit its table.

### Exit codes

- 0 on success.
- 1 when a check fails (a script is invalid, a URL doesn't match), the
  command fails, or an explicit `wait` gave up.
- 2 for an invalid command (`ERROR:`).
- Sent to a run, these exit as above: `match`, `validate`, a `wait`
  that gives up, `menu`, `open`, and the page commands (`click`,
  `eval`, `cdp` and the rest).
  - `probe` reports a missing selector without failing. Use it to
    check for an element that may not be there.
  - An `eval` or `cdp` call cut off by the page loading a new document
    succeeds, since navigating may have been the point.
  - A few other commands exit 0 when the run answered (or 2 for an
    invalid command), even when they fail, for now. Read their output.
- For a command line or input of multiple commands, the code is the
  last command's, or 2 after a mistake found in the up-front check (1
  after one found later).

## Working with scripts

| Run command | What it does |
| --- | --- |
| `scripts` | Lists the loaded scripts, numbered, and where each is active, then the SourceMonkey-managed scripts on the current tab (E1, ...) |
| `script <script>` | Picks the script `get`, `set`, `match` and `validate` act on (the first, until changed). `scripts <script>` works too |
| `load <script>...` | Loads more scripts from disk (files, directories, globs), and reloads the tabs they match. Quote a path with spaces |
| `update [script]` | Re-reads one script from disk, or all (with no argument, or `all`), as `--watch` does on a save |
| `collection list` | Lists SourceMonkey's collections (`C1`, ...), with each one's kind, script count and whether it's enabled. `collection`, `collections` and `collections list` do the same. Works with no run too, against `--browser` |
| `script list [collection]` | Lists every installed script (`E1`, ...) under its collection, or one collection's (`C3`, a name, or `id=<id>`). Runs' test collections' scripts too: this run's as `1`, `2`, another run's by name. The selected script is marked `*`. `scripts list` does the same. Works with no run too |
| `status` | Shows the run and its log file, the tab list, and each script's state on the current tab |
| `menu` | Lists the registered menu commands, numbered `M1`, `M2`, under the script that registered each |
| `menu <M-number or label>` | Fires one, as picking it from the toolbar would. A label matches ignoring case and any emoji or symbols before or after it (`menu 'settings'` fires `⚙️ Settings`), when only one command's label matches that way |
| `values [what]` | Prints what all scripts have stored (`all` too), one script's, or those of the scripts running on a tab (`T2`). A value longer than 1,000 characters is cut; `get` prints it whole |
| `values --out FILE` | Writes one script's values, whole, to a JSON file (that `start --values-file` can read) |
| `get <key>` | Prints one stored value |
| `get <key> --out FILE` | Writes the value, whole, to a JSON file (that `set <key> --file` can read) |
| `set <key> <json>` | Stores a value, as another tab's write would: a running script sees it and its change listeners fire |
| `set <key> --file <path>` | Stores a value read from a JSON file; a running script sees it and its change listeners fire |

- `update` only re-reads a script whose file or local `@require`s were
  modified since it was read. Touching a file forces an update.
  - It reloads, all at once, the tabs where an updated script runs or
    where its rules now match. Stored values are kept.
- For each script, `status` shows whether it is active, the other tabs
  it is active on, and its counts of menu commands, stored values and
  errors that are not zero.
- When piped in while no menu command is registered yet, `menu <label>`
  waits up to 5 seconds for a script that is still loading. Typed at
  the prompt, it answers at once.
  - With `--timeout-seconds S`, it waits up to S seconds for the
    command in any case, even while others are registered.
- A read waits out the page's write batching first, so `menu Bump`
  followed by `values` prints what the command just stored rather than
  what was there before it.
- Stored values belong to the script, so all tabs see the same ones.

### Managing what's installed

These change SourceMonkey's own collections and scripts, as its pages
do. Like the listings, they work with no run too, against `--browser`.

- **The script or collection comes first**, then the verb:
  `script E4 enable`, `collection C3 refresh`.
  - In a run, a command given no script acts on the selected one,
    except for `uninstall`.
  - Quote a name of multiple words: `script "Dark mode" enable`.

| Command | What it does |
| --- | --- |
| `collection <collection> show` | Shows one collection's kind, location and status, and its scripts |
| `collection <collection> enable` / `disable` | Turns a whole collection on or off |
| `collection <collection> refresh` | Re-reads it from its location, and reports which scripts it updated |
| `collection <collection> rename <name>` | Renames it |
| `script [script] show` | Shows one script in full: header rules, status, files, values count, and in a run, what it does on each tab |
| `script [script] print` | Prints its installed text |
| `script [script] enable` / `disable` | Turns a script on or off; in a run, one of its own too |
| `script [script] refresh` | Re-reads it from its location; one of the run's own from disk, as `update` does |
| `script install <file\|url>` | Installs a `.user.js` file or URL for every tab, to stay. `--collection <collection>` picks the container collection. Under Violentmonkey, replacing your script with the same name and namespace needs `--force` |
| `script <script> uninstall` | Removes a script from its container collection |
| `script [script] move <collection>` | Moves a script to another container collection |

- **`--force`:** outside a temp browser the scripts are the
  person's own, so `script uninstall` needs `--force`. Enabling and
  disabling are easily undone, so they don't need it.
- **What's refused:**
  - every change to a run's test collection, and to another run's
    scripts;
  - uninstalling or moving a script a directory or manifest collection
    lists, since it comes from that collection's files;
  - uninstalling the run's own scripts: the run removes them when it
    ends.
- **One copy runs.** Installing, moving or enabling a script turns off
  its other running copies, as the viewer does, and prints a line for
  each:
  `Another version of this script was disabled: Version 1.0 (E7) in
  collection C3: Mine`.
- **Changed on disk.** A local script file modified or deleted since
  it loaded, and a local collection a refresh would change, are marked
  as on the collections page: `(modified on disk)`, `Refresh pending:
  1 file modified on disk`.
- **A disabled collection** keeps an enabled script from running. The
  script gets a line for that too: `E4: Dark mode is enabled, but won't
  run because it's inside disabled collection C3: Mine`.

### Extracting icons

A script's `@icon`, and the site icons SourceMonkey's pages show for the
sites it matches, can be printed or saved, for use in a script's docs.
These come from SourceMonkey only, not Tampermonkey or Violentmonkey.

- **The `@icon`** is one of the script's files:
  - `script show` lists it, with the local file read instead when one
    stands in for its URL
    ([local-file-overrides.md](local-file-overrides.md)).
  - `script print --file icon --out logo.png` writes it to a file.
  - `script save <dir>` saves it with the other files, by default.
- **Site icons** are the ones a page heading shows for the script's
  `@match` sites. There are up to 10, in the same order, with identical
  icons merged into one.
  - `script save <dir> --include all,site-icons` saves them too, or
    `--include site-icons` alone.
  - Each is saved under `site-icons/`, named by its site's host
    (without `www.`, and `_` for a port's `:`). One that is a page's
    own icon adds that page's path: `site-icons/github.com.svg`,
    `site-icons/npmjs.com/package.png`. `--flat` gives
    `npmjs.com_package.png`.
  - The output lists them after the files, in page order, with the
    sites each one is for. A site with no icon of its own is listed
    as `No icon`, and not saved.
  - `script print --file site-icons/<name>` prints one by its saved
    name, or a part of it only one has (`site-icons/npmjs`).
  - `script show` lists them once they've been looked up, and
    otherwise leaves them out.
- **Looking them up** works as a page showing them would: a site's icon
  is fetched once into SourceMonkey's icon cache, which its pages and
  `sm-dev` then share. `show` never fetches.
- **A run's fresh profile** has no browsing history, so a site behind a
  sign-in can give a different icon than in your own browser. To get
  the icons you see there, run `save` with no run, against your own
  browser (`--browser`).

### Checking scripts: `match` and `validate`

On their own, with files:

- `sm-dev match <script>... <url>...` shows whether each script would
  run on each URL, in a table per script. A `start` command line works
  with `match` in its place.
  - Its `Rules` column names each rule that matched or excluded the
    URL, by an ID (`M1`, `I2`, `X3`) that the `Rules:` list under the
    table spells out. See [match](sm-dev-design.md#match-output).
- `sm-dev validate <path>...` checks script validity (header,
  `@require`, syntax) for files, directories, globs or script URLs.
  - It shows the message the extension would show, plus all warnings,
    each with its line.
  - `UNCHECKED` means the syntax check couldn't finish. The script
    still loads.
- These run in the shell, run or no run.

In a run, not given files, they act on the run's scripts and tabs:

| Command | What it checks |
| --- | --- |
| `match` | The selected script on the current tab |
| `match 3`, `match T2.3`, `match <name>` | Script 3 on the current tab, or on T2; or a loaded script by its exact name or path |
| `match T2`, `match <url>...` | The selected script on T2, or on those URLs |
| `match <file.user.js>... [url]...` | Those files, on the URLs or the current tab |
| `match all-scripts [tab or url]` | All loaded scripts on the current tab, or the one named |
| `match all-tabs [script] [url]...` | The selected script, or the one named, on all tabs, and on any URLs named |
| `match all` | All loaded scripts on all tabs |
| `validate` | The selected script, re-read from disk without loading it |
| `validate 3`, `validate all` | Script 3, or all loaded scripts |
| `validate <path>...` | Files and directories, as `sm-dev validate` does |

- The output matches the shell command's. It has a heading per script
  when there are multiple, and each page with the rules that matched or
  excluded it. A tab's page is named by the tab when there are multiple.
- `match` checks what the run has loaded. An edit on disk counts once
  `update` has re-read it. `validate` reads the file as it is now.
- With no run active, a form that needs a run reports what the
  command-line form needs.
- A word that is also a file or directory in the shell's directory
  (`all`, `2024`) is taken for the path, not the run's scripts.
- In a run, both commands look for local `@require` copies in the
  `--root` and `--local` directories the run started with.

### Making a manifest: `manifest`

`sm-dev manifest` adds scripts to a `script_manifest.json` (see
[http-collections.md](http-collections.md#manifest-format)). It works
on files only, with no run or browser.

- `sm-dev manifest <dir>` adds each `.user.js` under `<dir>` (skipping
  hidden directories and `node_modules`) to `<dir>/script_manifest.json`.
- With multiple arguments or a script file, `--dir` names the manifest's
  directory. Every local path must be under it; URLs are added as given.
- A missing manifest is an error unless `--create` is given. This
  keeps a mistyped directory from making a new file. `--format array`
  (the default) or `object` picks the new file's shape.
- An update keeps the file's other keys, entry fields and order:
  - Each new entry goes before the first one that sorts after it.
  - New entries are `{"path": ...}` objects if all existing entries
    are objects, and plain strings otherwise.
- Nothing is removed unless `--prune` is given. It then drops entries
  whose file is missing, under the directories among the arguments.
- `--dry-run` shows the changes and writes nothing.

## Working with tabs

| Run command | What it does |
| --- | --- |
| `tabs` | Lists the controlled tabs |
| `tab <tab>` | Picks the current tab, which the page commands act on. `tabs <tab>` works too |
| `newtab [page...\|all]` | Opens a new tab with the scripts for each page, or a blank tab |
| `closetab [tab...\|all]` | Closes the current tab, the tabs named, or all of them. Closing the last tab leaves a blank tab open. Runs the pages' `beforeunload` handlers unless `--force` (see [Dialogs](#dialogs)) |
| `open [page] [--tab T2]` | Navigates the current tab, or the one named, to a URL or file (a glob matching one), or to a script's default page |
| `reload [tab\|all]` | Reloads the page, another tab's, or all tabs at once. `--noscript` / `--script` switch the tabs' scripts off or back on first. `--force` leaves a page that asks first ("Leave site?") |
| `focus [T2]` | Brings the tab to the front, un-minimizing its window |
| `dialog show` | Shows the dialogs waiting on a tab, each with its fields, buttons and the commands that answer it (see [Dialogs](#dialogs)) |
| `dialog accept [value...]`, `dialog cancel`, `dialog click <button>` | Clicks a waiting dialog's OK, Cancel or other button |
| `dialog set <field> <value...>`, `dialog select <id>` | Fills a dialog's field; picks the dialog the other `dialog` commands apply to |

- A `[page]` is a URL, a file, a glob, or a script's number for its
  default page (the first page its `@match` names). Only a number
  counts as a script there, so a URL is never mistaken for one.
- `open` with no page goes to the selected script's default page; one
  by number works too (`open 2`, or `open T2.3` in T2).
- `newtab`:
  - The first new tab becomes the current tab and is brought to the
    front.
  - Unlike a tab you open in the browser, it is controlled from the
    start. It stays open when the run ends.
  - `newtab all` opens one tab per script's default page, as `--all`
    does at startup, and leaves the current tab as it was. Scripts it
    opened no tab for are listed at the end.
- In the browser, a tab the run controls shows SourceMonkey's toolbar
  icon with a cyan **T** in its corner, and its badge counts the run's
  scripts there (see
  [A browser with SourceMonkey installed](#a-browser-with-sourcemonkey-installed)).
- `newtab`, `open` and `reload` take `--noscript` / `--script` (see
  [Tabs without scripts](#tabs-without-scripts)); `newtab` and `open`
  take `--from-saved` (see [Saved pages](#saved-pages)).

### The current tab

- `tabs T2` makes T2 the current tab, which `status`, `menu`, `reload`,
  `open`, `focus`, `dialog` and the page commands act on. It
  starts as T1.
- If the current tab closes, the first one still open takes over.
- Any tab can be closed, T1 included, and the run reports it. With none
  left, `tabs` shows `No active tabs`, `status` still lists the scripts
  with their stored values and errors, and `newtab` opens another.

### What `tabs` and `status` show

- `tabs` lists each tab's URL, which tab opened it, any open dialog,
  and the scripts running there, with `*` on the current tab and, under
  it, on the selected script.
  - A tab with iframes shows how many: `(+3 frames)`. A script running
    in any of them is listed, with where it runs when that isn't the
    top frame alone: `(T1, F1, F3)` or `(F2)`. See
    [Frames](#frames).
  - A script with something amiss on the tab's current page gets a
    short note, as in `(2 errors, 1 warning)`:
    - `not expected: disabled`: turned off since the page loaded.
    - `not expected: doesn't match page URL`: still running after a
      `pushState` moved the page off its URLs.
    - `expected but not running`: listed though it isn't running.
    - A frame list comes first, then `;`: `(T1, F2; 1 error)`.
- `status` lists the tabs first, then the scripts.
- `status` and `scripts` give each script a line per tab where its
  status is worth showing:
  - First, whether the script should run there: `Expected` when its
    rules match the tab's URL and it is on.
    - `Not expected (matches page URL, but disabled)`: the manager
      has the script or its collection disabled.
    - `Not expected (matches page URL, but the tab has --noscript)`.
  - Then whether it runs on the tab's current page load: `Running` or
    `Not running`. Frames follow `Running` as in `tabs`.
    - `Not running (skipped: <reason>)` when the manager reported
      skipping it.
  - A script running where it is expected shows just `Running`.
  - Examples: `T1: Running`, `T1: Expected, Not running`,
    `T2: Not expected (matches page URL, but disabled), Running` (turned
    off since the page loaded), `T3: Running (F2)` (only in an iframe).
  - `Not expected (doesn't match page URL), Running`: a `pushState`
    moved the page off the script's URLs after it started.
  - `Expected` goes by the top frame: a script that runs only in an
    iframe of a page it should run on shows `Expected, Not running,
    Running (F2)`.
  - A tab where the script doesn't match and doesn't run gets no line.
  - A manual script (`@run-at context-menu`) shows `Waiting for menu to
    run it (@run-at context-menu)`, or `Running` once run.
  - `script show` gives the same line for each tab, and `Doesn't match
    page URL` for a tab the script doesn't match.
  - `scripts` and `status` both end each script with its stored values
    count, shared by all tabs.
  - Under each tab's line go the script's menu command, error and
    warning counts on the tab's current page, then its last error and
    last warning, each on its own line.
    - The counts cover the tab's top frame and its iframes.
      `Last error (F2): ...` names the iframe an error came from.
    - Warnings are the ones SourceMonkey's Log has from that page, the
      same ones that mark the script Warning in its popup.
- `reload` and the other loads don't wait on a script the manager has
  disabled, since it never starts.
- Per tab:
  - `menu T2` lists T2's commands, and `menu T2.M1` fires one there
    without switching tabs. `menu all` shows all tabs in turn, each
    under a `Tab T<n>: <url>` heading.
  - `values T2` shows the scripts running on T2. `values all` is all
    scripts' values, as `values` alone is.
  - `scripts T2.3` picks script 3 and tab T2 together.

### Frames

A script runs in each iframe whose URL it matches (see
[docs/frames.md](frames.md)). sm-dev gives each iframe an ID, `F1`,
`F2`, ... across the run; the top frame goes by its tab's id.

- An iframe keeps its id when it reloads or navigates, and when the tab
  reloads or navigates: a new frame in the same place, with the same
  URL, takes the id of the one that was there.
- `frames` shows the current tab's frame tree, with the scripts running
  in each frame. `frames T2`, `frames all` or `frames F3` (that frame
  and the frames in it) show others.
- `tabs --frames` and `status --frames` show each tab's tree in place
  of its script list.
- `match --frames` checks each iframe of a tab by its own URL, and
  shows when `@noframes` keeps a script out.
- `menu` shows the script's menu for the tab, as SourceMonkey's popup
  does, with each command an iframe registered labeled with its frame:
  `M3: Toggle (F2)`. Firing it runs it in that frame.
- An output line from a frame is prefixed with the frame's ID:
  `[T1.F2] [event] ... started in a frame on ...`,
  `[T1.F2] [script log] ...`. Its loads show in
  `logs` as `T1.F2 [event] Loaded <URL>`.
- `eval --frame F2` runs in that frame, in the script's scope there (or
  `--script=<script>`, or `--page` for the frame's own page world).
  Cross-origin frames work too.
- `click`, `hover`, `type`, `snapshot`, `screenshot`, `probe` and
  `wait selector` take `--frame F2` for a selector in that frame. A
  snapshot ref (`f2e4`) already names its frame, so it needs none.
  `screenshot --frame F2` with no selector shows the whole frame.
- `frames` marks an iframe that isn't visible `(hidden)`, and shows
  each frame's CDP `[frameId=...]`, and the `[targetId=...]` of one
  from another site (another domain, which Chrome runs in a process of
  its own). `--frame` and `frames` take `frameId=...` too.
  `cdp --frame F2` sends raw CDP calls to the target the frame is in.
- `wait` and the settling after an action watch the top frame's page
  and every frame's requests. For something a frame shows, use
  `wait selector --frame F2 ...`.

### Tabs the page opens

A tab the run's tab opens is the run's too: it runs the run's scripts
(each one's `@match` decides), and only those.

- Covered: links and `window.open` calls, `GM_openInTab`, and tabs
  those tabs open in turn.
- Tabs you open yourself aren't controlled, unless you open them from a
  controlled tab's link (Ctrl-click, middle-click), which gives them
  that tab as their opener.
- A followed tab's output lines, from its page and the run's reports
  alike, are prefixed with its name, as in `[T2]`.
- The scripts run there from its first load. sm-dev finds the tab just
  after that load. Console lines from the first load aren't shown, but
  the scripts' reports are.
- When the run ends, these tabs stay open.

### Tabs without scripts

Tabs can be put in a sticky no-scripts state, to view and compare
unmodified pages, or save one for a spec (`savehtml`).

- `--noscript` on `newtab`, `open` or `reload` enters it; `--script`
  leaves it.
- All pages the tab loads, and all tabs it opens, get no scripts.
- `tabs` marks it `(no scripts)`, and `load` and `update` skip it.
- SourceMonkey-managed scripts stay out of it too, while the run lasts.

### Tab ids for other tools

Each tab's CDP target id is shown with it, for a debugging session
alongside the run to name the same tab:

- As `[targetId=61023580282B1D684FAF4072C201AB51]`, at the end of the
  line the run prints when it opens or finds the tab, and in `tabs`.
- It's the `targetId` CDP's `Target.*` calls take, and in a browser you
  connected to, the `id` in its `/json/list`.
- The `cdp` command needs neither id nor port: it sends calls to the
  tab through the run itself.
- A command that takes a tab alone (`tabs`, `reload`, `focus`) also
  takes the id: whole, its first 6 or more characters, or pasted as
  shown, `targetId=` and all.

### Dialogs

A dialog box blocks the page, or the script's request, until it's
answered. sm-dev leaves it open and shows it in the run's output as it
opens, rather than answering it automatically. The design is in
[sm-dev-dialogs.md](sm-dev-dialogs.md).

- Kinds of dialogs:
  - the page's `alert`, `confirm` and `prompt`;
  - Chrome's "Leave site?", from a `beforeunload` handler;
  - SourceMonkey's connection permission prompt, for a request to a host
    the script's `@connect` lines don't cover;
  - a file chooser, from a click on an `<input type=file>`, whether the
    input is in the document or not.
    - `dialog accept data.json` chooses the file, from the directory
      sm-dev ran in; `dialog cancel` sends the input its `cancel`.
    - Chrome doesn't show a chooser the run catches, even in a visible
      browser. It isn't caught in a cross-site iframe.
- The File System Access pickers (`showOpenFilePicker`,
  `showSaveFilePicker`, `showDirectoryPicker`) aren't dialogs sm-dev
  can answer. While the run catches file choosers, Chrome fails them at
  once with an `AbortError`, and the run prints a warning.
- Each dialog has an ID: its tab and a number counting that tab's dialogs
  (`T1.2`).
- The run's output shows its whole block as it opens: what it asks, its
  fields and buttons, and the command for each. `dialog show` shows it
  again, with how long ago it opened.
- `dialog accept [value...]`, `dialog cancel` and `dialog click <button>`
  click its buttons; `dialog set <field> <value...>` fills a field
  first (a prompt's `text`).
  - A value with spaces has to be quoted: `dialog accept "Ann Lee"`.
- Which dialog the commands apply to, in order:
  - the one `--dialog T1.2` names, for that command only;
  - with `--tab T2`, the selected dialog if it's on that tab, else the
    default one on that tab;
  - the one `dialog select T1.2` picked, while it's still waiting;
  - one on the current tab, else one in the run. A dialog that blocks
    its page comes first, then the oldest.
- A file chooser can't be answered while a JavaScript dialog blocks its
  page.
- In a browser on screen, a page's dialog can be answered there too.
- In a headless run that can't take commands (it couldn't open its
  socket for other shells), nothing could answer a page's dialog, so it
  is dismissed and reported.
- While a page's `alert`, `confirm`, `prompt` or "Leave site?" is open,
  the page's JavaScript is stopped, so:
  - `menu`, `set`, `reload` and `open` refuse until it is answered;
  - `load` and `update` refuse for a dialog in any tab;
  - `reload all` skips that tab and reports it;
  - `closetab` leaves that tab open and reports it, unless `--force`.
  - A connection prompt or file chooser doesn't stop the page.
- `closetab` runs the page's `beforeunload` handlers, as closing a tab
  by hand does. A page that asks first shows "Leave site?":
  `dialog accept` leaves and closes the tab, `dialog cancel` keeps it
  open.
  - Chrome only asks on a page that has had a click or key press
    (sm-dev's `click`, `type` and `key` count).
  - `closetab --force` closes without running the handlers, even with
    a dialog open.
- `reload` runs the handlers the same way. `reload --force` leaves the
  page anyway, accepting its "Leave site?". It first cancels any dialog
  the tab is already waiting on, so a navigation that dialog held back
  doesn't go ahead too.
- A command that opens a dialog returns once the dialog is up, and
  reports it.
- Each command ends by naming each dialog that opened during it and is
  still waiting.
- After answering, `dialog accept`, `dialog cancel` and `dialog click`
  wait up to 5 seconds for the page to settle, as `click` does (see
  [When a tab has settled](#when-a-tab-has-settled)). The command's
  output then includes the GM values the page's scripts store and the
  dialogs the page opens during that wait.
  `--nowait` skips the wait.
- `cdp` doesn't wait for the page. After a `cdp` call that sends input,
  use `wait`, so that a dialog the page opens from a timer is reported
  in the `wait` command's output.
- Each command ends with a reminder of each dialog still waiting from
  before it began. A file chooser that an earlier command opened gets
  none, as it doesn't stop the page.
- A dialog in a tab the run doesn't use stays open, for you to
  answer.
- A tab one of the run's tabs opens can show a dialog before the run
  starts following it (a script's `confirm()` at load). The run shows
  that dialog the same way, and `dialog accept --tab T2` answers it,
  but `tabs` and `status` list the tab only once the dialog is
  answered.
- When a tab is already showing a dialog as `sm-dev start` begins,
  `sm-dev start` can't finish connecting until the dialog closes. The
  run names the tab and waits; answer the dialog or close the tab to
  continue, or Ctrl-C to abort.

## Driving and reading the page

These act on a tab's page, as a person would, and read it back. Each
acts on the current tab, or the one `--tab` names (`--tab T2`,
`--tab targetId=…`).

| Run command | What it does |
| --- | --- |
| `click <selector>`, `hover <selector>` | A real mouse click or hover, scrolled into view. With multiple matches, the first visible match (or the first, with none showing); `type` and `screenshot --selector` pick the same way |
| `click <selector> --button right --modifiers Shift --count 2` | A right or middle click, with keys held, or a double (`--count 2`) or triple click |
| `click <selector> --at 300,12`, `hover <selector> --modifiers Alt --at 4,4` | At a point in the element, in pixels from its top left corner, rather than its center. `hover` takes `--modifiers` too |
| `click --at 640,80`, `hover --at 640,80` | With no selector, at a point in the window, in pixels from its top left corner: for UI no selector reaches, such as a closed shadow root |
| `type <selector> <text>` | Types into an element, key by key |
| `type <selector> --file <path>` | Types a file's text into an element, a last line break included |
| `type <selector> --clear [text]` | Empties the element first, then types the text if given |
| `key <keys>...` | Presses keys in order: `key j Shift+ArrowRight Escape` (`keys` works too). `Numpad0` to `Numpad9` and `NumpadDecimal` type their character, as with NumLock on |
| `eval <js>` | Evaluates inside the selected script (or in the page, with none) and prints the result |
| `eval --page <js>` | Evaluates in the page |
| `eval --script=<script> <js>` | Evaluates inside the named script |
| `eval --file <path>` | Evaluates JavaScript from a file |
| `eval --out FILE <js>` | Writes the result to a file, uncut |
| `snapshot [--selector <css>] [--visible] [--out file]` | The page (or each element the selector matches) as its accessibility tree, one line per element, each with a ref. `--visible`: only what's on screen. `--out` writes it to a file. `--find <text>`: only elements containing that text (case insensitive). For each match, `--up n` / `--context` add its containers; `--limit n`: how many matches to show (5; 0 for all) |
| `screenshot <file> [--full] [--selector <css>]` | A PNG or JPEG of what's showing, of the whole page (`--full`), or of one element (`--selector`) |
| `savehtml <file>` | The page's HTML, to replay later (see [Saved pages](#saved-pages)) |
| `probe <selector>... [--html] [--css] [--limit n]` | Which selectors match, and how many |
| `logs [--tab T2\|all] [--script <script>]` | The run's log lines, read back (see [Logs](#logs)) |
| `cdp <Method> [params]` | Sends a raw CDP call to the tab and prints the result as JSON (see [`cdp`](#cdp)) |

### Actions

- `click`, `hover`, `type` and `key` wait for the page to settle (see
  [Waiting](#waiting)) before returning, so the next command sees what
  they did. `--nowait` skips that.
- An action that opens a dialog returns once the dialog is up; answer
  it with `dialog accept` or `dialog cancel`.
- `click` and `hover` wait up to 5 seconds (or `--timeout-seconds S`)
  for their element to be visible, not moving, and not covered by
  another element (`click`: also enabled).
  - When they fail, they report which check kept failing, and name a
    covering element.
- `key` takes the standard key names, case-insensitive (`home`,
  `ctrl+end`), and common short ones (`ctrl`, `cmd`, `esc`, `pgdn`,
  `del`).
- Keys go to the page, not to Chrome, so Chrome's own shortcuts
  (reload, back, zoom) do nothing.
  - Escape doesn't leave fullscreen either. When the page is still
    fullscreen after one, `key` reports it. Exit with
    `eval document.exitFullscreen()`.

### `eval`

- Takes the rest of the command as JavaScript, its quotes kept unless
  they wrap all of it (`eval 'document.title'`), or multiple
  lines as a block (see [Multi-line blocks](#multi-line-blocks)).
- `eval --file probe.js` takes the JavaScript from a file instead,
  for a reusable probe with no shell quoting.
- The value is the last expression, as in the DevTools console.
  - Code with a top-level `return`, written as a function body, works
    too: it runs again as an async function's body, and prints what
    it returns.
  - Its `const`/`let` then stay in that function, where console-style
    code keeps them for later `eval`s.
- Prints JSON, or an element's or function's description. A promise
  prints what it settles to, as does any object with a `then` method
  (zone.js pages replace `Promise` with one).
  - A result over 10,000 characters is cut, which leaves it no longer
    valid JSON. `eval --out FILE` writes the whole of it to a file
    instead.
- On a page that is reloading or navigating, it waits up to 5 seconds
  for the new document, and runs there.
- `eval` runs inside the selected script (`scripts` shows it);
  `--script=<script>` names another, as `scripts` does. `eval --page`
  runs in the page, where its own globals are.
  - It sees what the script's own code sees: its `GM_*` functions, its
    `@require` libraries, its top-level `const`/`let`/`function`s, and
    the globals of its world.
  - For a script that opens with a wrapper function, the usual
    `(function () { ... })()`, an arrow or `async` one included,
    `eval` runs the code inside that function. The function's locals
    are in reach too.
  - The code can't see the locals inside other functions. Expose what you
    want to see from there on `window`.
  - What it declares (`const`, `let`, `var`, `function`) lasts for that
    one `eval` only. Assigning to the script's variables changes them.
  - `await x` gives x, as in the console. Longer code with `await`
    needs a `return` for its value.
  - With no script selected, `eval` runs in the page.
  - A selected script that hasn't run on the page (it doesn't match,
    or hasn't reached its `@run-at` yet) runs the code in the page
    too, and reports it. With `--script`, or `--script=<script>`, that's
    an error instead.
  - How it works: sm-dev's scripts carry a small eval hook in their
    wrapper (see [injection.md](injection.md#sm-devs-eval-hook)).

### Snapshots and refs

- Anywhere a command takes a selector, it also takes a ref from the
  latest `snapshot`: `click e4` (or `ref=e4`, `[ref=e4]`).
  - Playwright makes the refs; `f2e4` is one it numbered for a frame.
- A command's output shows what a ref named, from its snapshot line:
  `Clicked e5 (link "past")`.
- A ref names the same element in later snapshots, until its role or
  name changes (a button relabeled after a click gets a new one).
- Only refs in the latest snapshot work, so take a new one after the
  page changes. A reload or navigation drops them all; a route change
  within the page (a single-page app's) doesn't.
  - Refs from `snapshot --selector` work alongside refs from a whole
    page snapshot. `--selector` shows parts of a snapshot of the whole
    page.
- The whole page includes what scripts add after `<body>` (to
  `<html>`), and open shadow roots.
- `[cursor=pointer]` marks an element the mouse shows a hand over: one
  that looks clickable though it isn't a link or button.
- `--visible` goes by the viewport: content scrolled out of sight
  inside a scrolling box on screen still counts.

### `probe`

- Shows which selectors match, and how many.
- For the first 10 matches (`--limit n`; `0` for all), `--css` prints a
  CSS selector for each and `--html` its HTML, paired when both are
  given.
- `--css` suggests a short selector that finds just that element:
  `probe --css e4` for a ref's, or `probe --css '.titleline > a'` for
  one per match.
  - It passes over ids and classes that look generated (`css-1x2y3z`).
  - For an element in an iframe, it names the frame first
    (`selector (in F2): #save`), since the selector works only with
    `--frame F2`.
  - Elements in a shadow root get none; use their ref.

### `cdp`

`cdp` sends raw CDP calls to the tab, for what can't be done with
sm-dev commands (mouse wheel, drag, window size). Its calls on a tab
share one CDP session, which lasts as long as the tab:

```sh
sm-dev cdp Input.dispatchMouseEvent '{"type": "mouseWheel", "x": 400, "y": 300, "deltaX": 0, "deltaY": 600}' -- wait
```

```
> cdp {{
... Emulation.setEmulatedMedia {"features": [{"name": "prefers-color-scheme", "value": "dark"}]}
... Runtime.evaluate {"expression": "matchMedia('(prefers-color-scheme: dark)').matches"}
... }}
```

- A call is a `Domain.method`, then its params as a JSON object (bare,
  or in single quotes).
- One call per command. A `{{` block, or `--file <path>`, holds
  multiple, one per line. They run in order and stop at the first
  failure.
  - Blank lines and `#` comments are skipped, and a mistake names its
    line.
- `Browser.*` and `Target.*` work too, and default to the tab
  (`Browser.getWindowForTarget` with no params).
- What the calls set lasts for the tab, across page loads:
  `Emulation.*` overrides, `Page.addScriptToEvaluateOnNewDocument`
  scripts (which run from each new page's start), enabled domains.
  `cdp --reset` drops the session, which undoes them.
  - Request interception (`Fetch.*`) and the debugger (`Debugger.*`)
    are turned off at the end of each command that used them, so the
    page isn't left waiting.
  - So is `Target.setAutoAttach`, whose `waitForDebuggerOnStart` holds
    new frames and workers at their start.
  - `cdp --reset` also gives the page back its size from before the
    first call: dropping the session clears a hidden browser's
    viewport too.
  - With `--frame`, the calls get a session that ends with the command.
- `cdp` doesn't wait for the page to settle, and each call gets 10
  seconds to answer.

### `screenshot`

A whole-page `screenshot` gives up after 5 seconds (or
`--timeout-seconds S`) if the browser hasn't captured the page.

## Saved pages

`savehtml` saves the page's DOM, and `--from-saved` opens it again as
if it were the live page, so the scripts can be tried against it with
no login or live data.

### Saving

- The page's own JavaScript is kept but disabled, so it can't re-fetch
  or rebuild what was saved.
- A header records the URL, and each userscript running in the tab
  (`<!-- SourceMonkey: userscript active: Name 1.2.0 -->`).
- A saved page has the scripts' changes in it, and would get them twice
  on replay. For a clean replay, open the page with
  `newtab --noscript <url>` and save that.
- A page saved with Chrome's Save Page As records its URL the same way,
  so it opens too.
- A "Webpage, Complete" save (Chrome or Firefox) also writes a
  `<name>_files` folder beside it.
  - Its files are served from disk, even with `--offline`.
  - Unlike a `savehtml` file, such a page keeps its own JavaScript
    running.

### Opening

`--from-saved` on `open`, `newtab` or `start` opens each `.html` file
given as a saved page, one per tab: `open page.html --from-saved`,
`newtab 'saves/*.html' --from-saved`.

- The tab loads the recorded URL, and the file answers it.
- Scripts match the URL as on the live site: nothing is forced to run.
- URLs given beside the files open live, as without the flag.
- `--url <url>` serves a single file at another URL, or one that
  records none. With multiple files it's an error: open such a file by
  itself.
- `--from-saved` with no `.html` file is an error.
- Its network requests (images, styles, fetches) go to the live site.
  `--offline` blocks them instead.
  - One that never answers (a site that needs a login) can keep the
    page from loading. The timeout then suggests `--offline`.
- The file is only known by its URL: a page whose own JavaScript
  changes it (`history.pushState`) sends its requests live from then
  on, even with `--offline`.
- A file saved with userscripts running gets a warning, since their
  changes are in it and they will run again.

### Afterwards

The saved page stays in the tab, for that URL only:

- `reload` serves the file again, re-read from disk, so it can be
  edited between loads. If it can't be read, the page and the run's
  output both show why.
- Other URLs in the tab load from the live site; coming back serves the
  file. Tabs that the tab opens don't get the saved page.
- Another `--from-saved` replaces it. For the live page at the same
  URL, use another tab.
- `tabs` and `status` show `(from saved: page.html)` after the URL
  while it shows, or `(from saved: page.html, offline)` with
  `--offline`.

## Logs

A run logs every line the page and scripts produce. Each line has a
source. The sources, from narrowest to broadest, are:

- `sm`: SourceMonkey logs, as a script's Log tab shows them (reloads,
  updates, errors its wrapper caught, `@require` failures).
- `event`: script and tab events sm-dev sees: starts, page loads,
  errors, menu commands, dialog boxes, tabs opened, requests, values.
- `script`: Chrome console logs that came from the run's scripts.
- `page`: full Chrome console logs. (Off by default, except for
  `wait log`.)

A line can be in multiple sources, and asking for any of them shows it:

- A script's console line is `script`, and also `page`.
- A script's throw is an `event`, and also `sm`, `script` and `page`.

`logs` reads them back:

```sh
sm-dev logs                                  # this tab: its scripts' lines and events
sm-dev logs --script 2 --log-source sm      # script 2's SourceMonkey Log
sm-dev logs --tab all --log-source all --find /error/i --tail 5m
```

```text
14:05:12.345 T1 [event] Add button started on https://example.com/items/42
14:05:12.351 T1 [script log] [add-button] toolbar found, button inserted
14:05:13.118    [sm error] Add button: The @require https://x.test/lib.js could not be loaded
[sm-dev] Logs up to 1759512345678901 (14:05:13.118)
```

- A tab (`T2`) or `all` picks the tabs; a script picks one script.
  Without a tab, `logs` shows the current tab, plus the lines its
  scripts logged outside any tab.
- `--log-source <source>`: `sm`, `event`, `script`, `page` or `all`;
  multiple can be given, separated by commas.
- `--find <text>`: only lines with the text, or matching `/regex/`.
- `--tail N` or `--tail 30s`: the last N lines, or those from the last
  stretch of time.
- `--since <position>`: only lines after it. A position is a log ID,
  an ISO 8601 time (`2026-10-03T14:05:12Z`; local without a zone), a
  time of day today (`14:05:12`), or a time ago (`30s`, `5m`).
- Each line's log ID is when it arrived, in microseconds since the
  epoch. `logs` ends by printing the newest ID (`Logs up to ...`).
  Pass that ID to the next `--since`.
- Identical lines in a row show once, marked `(N times)`.
- The run keeps the last 5000 lines. A `--since` from before them
  reports that the earlier lines are no longer kept.

The design: [sm-dev-logs.md](sm-dev-logs.md).

## Waiting

`wait` holds the next command until something has happened, in place
of a guess at a time:

```sh
sm-dev start x.user.js https://example.com/ -- screenshot before.png \
  -- click '.btn' -- wait log saved -- snapshot --visible -- logs
```

| Form | Waits until |
| --- | --- |
| `wait [T<n>\|all]` | The tab (or all tabs) settles |
| `wait selector <css>` | An element matches |
| `wait selector-gone <css>` | No element matches |
| `wait log <text>` or `wait log /regex/` | The run prints a matching line |
| `wait {500ms\|2s}` | That long passes |

- `wait selector` and `wait selector-gone` take a tab as `--tab T2`.
  A tab given before the selector (`wait selector T2 .x`) is refused
  rather than taken as the selector.

### When a tab has settled

All of these hold together for 200ms:

- The document has loaded.
- Each script the page runs whose rules cover it has started (or been
  skipped, or thrown).
- None of its scripts' `GM_xmlhttpRequest`s is in flight, apart from
  ones open over 3 seconds.
- None of the page's requests is in flight, apart from ones open over 3
  seconds (a socket, a stream, a long poll).
- The DOM hasn't changed.
- Then the page's main thread has a moment with nothing to do.

Timers aren't waited for: they are set up to run later.

- A short timer that matters changes the DOM when it fires, and the
  200ms window catches that change.
- For a script that finishes later than that, print a line when done
  and `wait log` for it.

Limits of the heuristic:

- A request over 3 seconds that the page is still waiting on (a slow
  API call) counts as long-lived. The page can then settle before the
  request's results show. Use `wait selector` for the results instead.
- A resource that never finishes loading holds the page's `load` event,
  so the page never settles.

### Commands that wait on their own

- `start` settles its tabs before taking commands (or, with
  `--detach`, before returning). `start --nowait` skips that.
- `click`, `hover`, `type`, `key`, `reload`, `open` and `newtab` settle
  the tabs they touch before returning. Each takes `--nowait`.
- `dialog accept`, `dialog cancel` and `dialog click` settle the
  dialog's tab after answering, and take `--nowait`.
- `load`, `update` and `--watch` saves settle the tabs they reload.

### Giving up

- All waits except a delay give up after 5 seconds (a page load after
  30, a `cdp` call after 10), and report what was still busy:
  `T1 did not settle within 5s: 2 requests pending (/api/poll,
  /ads.js); the DOM is still changing (div#ticker)`.
- `--timeout-seconds S` is the longest the command may take (default
  60), in place of those defaults.
  - Every command takes it. A timeout given out of habit
    (`dialog cancel --timeout-seconds 5`) isn't a mistake.
- An explicit `wait` that gives up fails. A command line of multiple
  commands (or a list in one argument, or commands piped in) stops
  there and reports that the rest weren't run.
- When a command's own wait gives up, sm-dev only reports it. The
  command itself worked.
- A command still running past its limit fails, and the run takes the
  next command. `wait`, `cdp`, `start` and `attach` have no such limit.
  - A page stuck running JavaScript is stopped at that point, and then
    answers commands again.
  - The command keeps running in the background. Its effects (a page
    load, for example) can still happen while the next command runs.
- A page load fails only when the page doesn't start loading within 30
  seconds (or `--timeout-seconds`). A page that started but hasn't
  finished by then gets a warning naming what it is still waiting on,
  and the command goes on without waiting for it to settle.

### `wait log`

- `wait log /pattern/flags` is a regular expression; any other text is
  a plain substring.
  - Quotes around the whole text are removed first, so `wait log
    "/abc/"` is a regex too. For the literal characters, use
    `wait log /\/abc\//`.
- The text can also be given with `--find`: `wait log --find saved`.
- `wait log` checks the log lines (see [Logs](#logs)) logged since the
  previous command began, not counting a `wait` or a command that only
  looks. A line that a click set off while the click settled counts.
  After those, `wait log` checks new lines as they arrive.
  - `--since <position>` makes it check from there instead.
- `wait log` checks all tabs' lines, or with `--tab T2` only that
  tab's (its frames' included).
- `wait log` checks all sources, including the page's own lines,
  unless `--log-source` limits them. Each line is matched whole, in the
  form the stream would print it: `[page log] KEYUP 143`.
- sm-dev's own replies and notices aren't checked.
- `wait log` prints the line it matched, then where it found it:
  `[sm-dev] Found at 1759512345678901 (14:05:12.678)`. When it gives
  up, it prints where it searched to: `[sm-dev] Searched up to ...`.
- A `--word` in unquoted text is read as a flag. A near miss of
  `--timeout-seconds` (`--timeout 40`) is therefore refused rather than
  searched for as text. Quote text that contains one:
  `wait log 'Running --dry-run'`.

## Background runs and logs

### Which run, and what you see

- sm-dev works with one run at a time. It picks the run `--run` names,
  else the one it started or attached to, else the only one running.
- `start` prints the run's startup output. The run's first line gives
  its name and how to reach it:
  `[sm-dev] Started as run D1. Other shells reach it with sm-dev --run
  D1 <command>, or sm-dev attach D1, and stop it with sm-dev stop D1.`
- After that, what sm-dev shows depends on the commands given:
  - If they include a command that acts (`eval`, `click`, `type`,
    `key`, `reload`, `open`, `newtab`, `load`, `update`, `set`, firing
    a `menu` command, `wait`, `start`, `attach`), or the input has no
    known end (`--stdin`, `--interactive`), sm-dev follows the run's
    whole stream, between commands too.
  - If they only look (`status`, `values`, `get`, listing `tabs`,
    `scripts` or `menu`, `snapshot`, `probe`, `logs`, `match`,
    `validate`, `list`, `help`), sm-dev prints just their answers.
- Commands that only look, and their replies, go to the sender alone.
  Commands that change something (`reload`, `click`, `menu Bump`) also
  show in the run's log, and to other clients following the run.
- Commands from multiple shells run one after another, except `wait`
  and the commands that read only sm-dev's own state (`status`, `logs`,
  listing `tabs` and `scripts`). Those run right away. One shell's
  `wait 10s` doesn't hold up another shell's commands.

When a command's reply is complete:

- Each command prints its output, and returns as soon as it is done.
- A command that loads a page (`reload`, `open`, `newtab`, `load`) is
  done once the tab's scripts have started and their top-level code has
  run. The reply includes that code's output.
- `menu` and `eval` include what the handler or expression printed
  while it ran.
- Output a script prints later, from a timer or event, goes to the
  run's log file and to the clients following the run. `sm-dev logs`
  reads it back (see [Logs](#logs)).

### Managing runs

```sh
sm-dev start sites/x/y.user.js --detach
sm-dev list
sm-dev menu Bump                          # the command's output
sm-dev --run D1 values                    # when multiple runs are active
sm-dev attach D1                          # watch it; Ctrl-C leaves it going
sm-dev stop                               # or stop D1, or stop --all
```

- `sm-dev attach [ID]` connects to an active run (default: the one
  `--run` names, or the only one) and shows what the run prints from
  then on. With no other commands, it keeps showing output until the
  run ends or Ctrl-C. Ctrl-C leaves the run going.
- `sm-dev stop [ID]` stops the run sm-dev works with (or the one
  named); `--all` stops all of them. A run that doesn't respond is
  killed, along with any browser it launched.
- A browser that a run launched closes when the run ends, and is killed
  if it doesn't close in time. If the run itself was killed, its
  browser is killed the next time sm-dev checks the runs (not on
  Windows).
- `exit` (or Ctrl-C) ends sm-dev. A run it started without `--detach`
  stops with it; a run it only attached to goes on.
- At the prompt or on stdin, `start`, `attach`, `stop`, `exit` and
  `list` work as on sm-dev's command line. `stop` there leaves sm-dev
  with no run.

`list` prints a table of the runs active on this machine, with the
first few scripts' files and a count of the rest:

```
Run  PID    Uptime  Browser                            Manager       Tabs  Scripts
D1   81234  2m      127.0.0.1:9233                     SourceMonkey  2     a.user.js, b.user.js, c.user.js, (2 more)
D2   81502  1m      127.0.0.1:41234 (owned, headless)  SourceMonkey  1     a.user.js
```

- Browser gives the address where the run's browser accepts CDP
  connections.
- Manager is the script manager the run works with (`--manager`).
- `owned` marks a browser the run launched (a temp browser), which
  closes when the run ends. `headless` marks one without a window.
- `status` shows the same on its first line:
  `Attached run: D2 (pid 81502), connected to owned headless browser
  127.0.0.1:41234 (has SourceMonkey)`.
  - The heading shows how this sm-dev came to the run: `Started run:`
    (`Started run (detached):`), `Attached run:`, or `Selected run:`
    (by `--run`, or an earlier command on the same command line).
  - With no run picked, `status` prints `No current run`, then shows
    all active runs, each headed `Other run:`. With
    `--existing-browser`, it shows that browser and its managers first.
  - `has SourceMonkey`, `SourceMonkey disabled` or `no SourceMonkey`
    shows whether the run's manager is in the browser. `status` checks
    this each time.
  - The `Managers:` line after it lists all managers in the browser,
    with their versions, and whether each is in use, disabled, or has
    "Allow User Scripts" off.
  - The run's first line also shows whether the manager is there,
    after the Chrome version.

### How a run ends

- Prefer `stop` to `--stop-after-seconds` for a background run. A time
  limit can expire while you're still testing.
- Every run stops itself after 30 minutes with no command sent, unless
  a client is following it. `start --stop-after-idle-seconds N` changes
  that, and `--stop-after-idle-seconds 0` turns it off.
- Piping sm-dev's output into something that stops reading (`| head`)
  ends sm-dev.
- Every run's last line reports that it has ended. The run's test
  collection is removed, and SourceMonkey takes back the run's tabs.
  From their next load, those tabs run SourceMonkey-managed scripts,
  not the run's.
- Pages already open keep what the run's scripts did until reloaded,
  but nothing from them streams anywhere.

### Detached runs

`start --detach` is the way for an agent to start a background run: no
`&`, and no guessing how long to wait before the first command.

```sh
sm-dev start sites/x/y.user.js https://example.com/ --detach
# [sm-dev] Run D1 now running detached, with idle timeout 30 minutes
# [sm-dev] Output log: /tmp/sm-dev-logs-you/sm-dev-20260926-063756-629.log (D1.log)
sm-dev eval 'measure()'
sm-dev stop
```

- The run keeps going when sm-dev exits. The run is marked as
  detached, and a later `start --detach` replaces it.
- With no commands after it, `start --detach` returns once the run
  would take its first command. That happens when the pages have
  settled (see [Waiting](#waiting)) or the run gave up on them. It
  prints the run's output until then, followed by the lines above.
- With commands after it (`start x.user.js --detach -- eval
  'measure()'`), it sends them, and leaves the run going.
- `start --detach` exits with the run's exit code if the run ends
  before that (a script that doesn't parse, no browser to connect to).
- Starting a detached run first stops any earlier detached run, and
  closes that run's tab when that tab is selected. Runs started
  without `--detach` keep running.
  - `--new` leaves the earlier ones going, and starts another beside
    them.
  - `sm-dev --run Dname start ... --detach` stops only the run named
    that, if one is going.
- `sm-dev attach` shows the run's output from then on.

### The log file

Every run writes its stream to a log file. Tail the file for what the
scripts and page print on their own, or read it to look back at what
happened when.

- It's `/tmp/sm-dev-logs-<user>/sm-dev-<timestamp>.log`, with a
  timestamp starting each line. It's kept after the run ends.
- `D1.log` beside it links to the latest log of the run named `D1`.
- sm-dev prints the file's path as `Output log: <path> (D1.log)`. It
  does this once a detached run has started, and when sm-dev stops a
  run it started (after the last command given, or on `exit`).
  `status` shows it too, as `Log: ...`.
- The file's first line shows which browser the run uses:
  `Connected to browser 127.0.0.1:9233 (Chrome 153.0.8010.12)`, or
  `Launched owned headless browser ...` for a temp browser (without
  `headless` when it's headed).
- All of the run's output goes to the file. A client following the
  run shows the same lines, without the timestamps.

The file records what the page and scripts do, not all the replies:

- Commands a client sent that change something show where they
  happened, with their replies, headed by who sent them and how:
  `primary:arg > reload`, `remote:stdin > menu Bump`.
  - Who: `primary` is the sm-dev that started the run, `remote` any
    other.
  - How: `arg` from its command line, `stdin` piped in, `prompt` typed
    at the `--interactive` prompt.
  - An `eval` block shows as `primary:arg > eval {{`, then `... `
    before each line of code, then `... }}`.
- Clients following the run see other clients' commands headed the
  same way. A client's own commands show without the who
  (`arg > reload`), and ones typed at its prompt aren't repeated.
- Commands that only look (`status`, `snapshot`) and their replies are
  left out.

## Writing specs: the Playwright fixture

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

### How it runs the scripts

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
  (`baseURL`, `viewport`, `locale`) don't apply. Each test's tabs are
  closed at its end.
- A repo that drives its own browser (a logged-in one, over CDP)
  overrides `browser`, `context` and `page` in its fixture file, and
  re-exports the harness `test` extended with them. That browser needs
  SourceMonkey loaded with "Allow User Scripts" on (see
  [Setting it up](#setting-it-up)).

### What the fixture provides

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
  the popup's "Run this script" does; `fireMenu('Run this script')`
  does too, and `menuCommands()` lists it first.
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

### From `sm-dev` to a spec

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

- A `document-start` script may run after the page's first inline
  `<head>` scripts in a tab a run tab opened, where SourceMonkey alone
  would usually run it first.
  - In the tabs the run opens itself, the run's scripts run as they
    would alone. In the tabs those open, every script waits for the
    extension's check before running (see
    [sm-dev-design.md](sm-dev-design.md#making-wrappers-ask)).
  - A script whose early change a page script then overwrites (a class
    on `<html>`) can work there and not in the run's own tab, or the
    reverse.
  - The person's own scripts wait for the check in every tab of a
    browser a run is connected to.
- A tab a run tab opens is found just after its first load, so console
  lines from that load aren't shown; the scripts' reports are (see
  [Tabs the page opens](#tabs-the-page-opens)).
- When Chrome restarts SourceMonkey's service worker (its background
  script) during a run, what the scripts did meanwhile may be missing
  from the run's output. The run reports when this happens.
- A console line from an iframe can lack its frame prefix, when it was
  logged before sm-dev connected to the frame's process.
- `--lang` doesn't reach `GM_xmlhttpRequest` and `GM_download` in a
  connected browser (see [`start` options in detail](#start-options-in-detail)).
- In specs, a worker's tests share the browser's context (see
  [How it runs the scripts](#how-it-runs-the-scripts)).

## Troubleshooting

- **The manager isn't installed or enabled in the browser**: use `manager
  install` (or `manager enable`), set it up yourself as in
  [Setting it up](#setting-it-up), or use `--temp-browser`.
- **The manager's "Allow User Scripts" is off**: turn it on in its
  extension settings, or use `--temp-browser`.
- **No `started` line for a script on a page**: its header may not
  cover the page, so it would not run there outside sm-dev either.
  `sm-dev match <script> <url>` names the rule; broaden the pattern or
  change the URL.
- **`GM_getValue is not defined`**: the script uses an API it did not
  `@grant`.
- **The script sees `undefined` for a page global**: the script runs in
  the isolated world (`@inject-into content` or `@sandbox DOM`). Remove
  that line.
- **A `@require` fails to load**: sm-dev resolves it the way the
  extension does, including local overrides. The message names the URL
  and the reason.
- **`sm-dev start` hangs at connect**: a tab in the browser is showing
  a dialog. The run reports the dialog; answer it or close the tab (see
  [Dialogs](#dialogs)).
