# SourceMonkey - Userscript manager Chrome extension

> [!NOTE]
> SourceMonkey is experimental and under development. See [Getting started](#getting-started) for install instructions.

**Userscripts** are JavaScript patches that modify specific web
pages. They're like lightweight Chrome extensions that are easy to
write, update and share. A userscript manager stores your registered
scripts and injects them into matching web pages.

**SourceMonkey's collections page (showing loaded scripts)**

![The collections page, with a collection from GitHub and one from a local directory](docs/chrome-web-store/screenshot1.png)

**SourceMonkey's toolbar popup (showing scripts running on a page)**

![The Active scripts popup on example.com, listing the scripts running there](docs/chrome-web-store/screenshot2.png)

## How SourceMonkey is different

Traditional userscript managers (like [Tampermonkey](https://www.tampermonkey.net/) and [Violentmonkey](https://violentmonkey.github.io/)) are designed as script editing tools, where you view and write scripts in an editable text box in your browser.

SourceMonkey optimizes for script serving and script development as separate use cases.

In SourceMonkey, the userscript manager's main job is read-only script hosting, injecting scripts into web pages, and supporting external development.
The userscript manager inside Chrome is *not an editing or development environment*.
Scripts under development live on local disk, and are *developed using real developer tools*: a **real text editor or IDE**, **GitHub version control**, and **coding agents like Claude Code**.
Then SourceMonkey picks up local changes immediately.

SourceMonkey is optimized for those development workflows, and particularly, for **agentic userscript development**:
*Use Claude Code to easily build a userscript modifying any web page* as you like.

You can also install scripts from the web (like from [Greasy Fork](https://greasyfork.org/), or from a GitHub repo).
Here, SourceMonkey stores and serves an installed copy of the script, but isn't editing it.
The installed copy gets updated with new versions from the web source.

### Userscript development in SourceMonkey

Here's a typical setup:

* You have a local directory where you do userscript development.
  * If you're using GitHub, that's a checkout of your GitHub repo.
* You register a "Directory Collection" in SourceMonkey pointing at that directory.
  * SourceMonkey loads all userscripts (`*.user.js`) under that directory.
  * On refresh, SourceMonkey picks up any scripts added, deleted or renamed under that directory.
  * When you edit an existing script file, SourceMonkey picks up the new version immediately.
    * SourceMonkey checks for updates every time you switch to a tab, or load a page.
    * If a reload is needed to update scripts, SourceMonkey notifies you with a purple badge.
* You can do development using exactly the same script you publish.
  * You don't need to edit anything to make a "local" version.
  * Even for `@require` files: SourceMonkey can load local versions from your source directory, overriding remote URLs.

When you create a local script, you trigger a one-time SourceMonkey refresh to pick it up.
After that, you just edit the script, and SourceMonkey picks up the current code automatically.

If you commit your scripts to GitHub, then you can access them on non-development machines too.
Just register the GitHub repo as a collection, and SourceMonkey will load the current version of all scripts from that repo.

### Testing userscripts

SourceMonkey provides some tools to make testing userscripts easier and less manual.

Most test setups for userscripts fake the manager: `@match`, `@grant`,
`@require` loading and the `GM_*` APIs. A fake can't tell you whether
your script works in a real manager.

With SourceMonkey's tools, scripts run in a real browser, in the real SourceMonkey extension, with
the real `GM_*` APIs. The tools control the page through Playwright and
the Chrome DevTools Protocol (CDP).

- **`sm-dev`** is a command-line tool. It starts an isolated browser, loads your
  scripts and opens pages. You can then see each script's status and
  logs, read and write stored values, run menu commands, and drive the
  page.
- **A Playwright test fixture** runs scripts the same way, so you can write automated
  tests. For example, your tests can catch when the site changed and broke your
  scripts.

`sm-dev` lets you start a browser with just the scripts you're testing.
For example, this starts a test browser (Chromium) running SourceMonkey's
[example userscripts](#example-userscripts):

```sh
# Start a test browser running listed userscripts, on a target page.
# This works without installing anything except Node (for npx).
# sm-dev prints the command to install Chromium, if needed.
npx sm-dev@latest start \
  https://jshute96.github.io/SourceMonkey/userscripts/examples/script_manifest.json \
  https://jshute96.github.io/SourceMonkey/userscripts/examples/index.html
```
- `sm-dev start` takes scripts, directories or manifests, as paths or URLs, and an optional page to open.
- Use `--manager tm` or `--manager vm` to launch a browser with Tampermonkey or Violentmonkey instead of SourceMonkey.

See [Testing userscripts with sm-dev](docs/user-guide/sm-dev.md) for more details.

### Agentic userscript development

**SourceMonkey and the `sm-dev` tools are optimized to work well with coding agents like Claude Code.**

SourceMonkey skills teach the coding agent how to build, test and debug userscripts using these tools.

You can start by just asking *"Build me a script to do X on site Y."*
Claude can fetch the page, figure out how it works, and write a userscript to do what you want, all working in a hidden temporary browser.
Then Claude can use `sm-dev` to try the script, on the live page.
If it doesn't work, Claude will iterate and debug until it does.

When Claude tells you it's done, just reload the page yourself in your real browser.
If it's not doing what you expected, or you want to refine further, just ask.
Claude will update your script, test it, and let you know when it's done.
Then just reload and try it again.

Simple scripts (like changing visual layout or adding buttons) are trivial to build this way, often in a single prompt.
Agentic development scales from there up to very complex stateful scripts, modifying complicated interactive web applications, media sites, or multi-page interactions.

Revising your script later uses the same process.
Just tell Claude what you want to change!

> [!TIP]
> The [SeeWhatISee](https://github.com/jshute96/SeeWhatISee) screenshot extension works great with SourceMonkey to complete the loop.
> For any page you're looking at, take a screenshot (and an HTML snapshot), highlight what you want to change, describe the change you want in the prompt, and send it to Claude Code with one click.
> Claude builds your userscript, then you reload the page and try it.

> [!TIP]
> For pages that require login or complex setup, development also works offline, directly from an HTML snapshot, building and testing a script without logging in to the live page.

See [Agentic development](docs/user-guide/agentic-development.md) to
set up the skills.

## Compatibility and status

SourceMonkey works and is generally compatible with
[Tampermonkey](https://www.tampermonkey.net/) and other common
userscript managers.

Most common `GM*` APIs work, and most common script headers are supported.
See [docs/user-guide/supported-GM-APIs.md](docs/user-guide/supported-GM-APIs.md) and
[docs/user-guide/supported-headers.md](docs/user-guide/supported-headers.md) for details.

SourceMonkey requires **Chrome 152 or newer**.

The [example scripts](#example-userscripts) also run as tests against
Tampermonkey and Violentmonkey.
[docs/cross-manager-test-results.md](docs/cross-manager-test-results.md)
has the latest results, and the places where the managers behave
differently.

## Example userscripts

[`userscripts/examples`](userscripts/examples/README.md) includes example scripts
that interactively demonstrate supported `GM` APIs and other
functionality.

To try them:

1. Add the examples as a collection: on the collections page, add
   `https://jshute96.github.io/SourceMonkey/userscripts/examples/script_manifest.json`.
   - After you first install SourceMonkey, the collections page suggests
     adding this collection.
2. Open the [examples index page](https://jshute96.github.io/SourceMonkey/userscripts/examples/index.html).
   Each example's page runs its scripts and shows what they did.

You can also run them in a test browser with `sm-dev`, without
installing SourceMonkey. See [Testing userscripts](#testing-userscripts)
above.

These example scripts function as the beginnings of a **compliance test suite** for userscript managers, with tests (`*.spec.ts` files in the same directory) that compare behavior across SourceMonkey, Tampermonkey, and Violentmonkey.

The [jshute96/userscripts](https://github.com/jshute96/userscripts) GitHub repo is an example of a repo with many scripts built using SourceMonkey and Claude Code.

> [!NOTE]
> **TODO**: That repo has some additional scripts and skills for userscript development.
> Extracting those as a template for other userscript repos is pending.

## Getting started

1. Install the extension from the
   [Chrome Web Store](https://chromewebstore.google.com/detail/sourcemonkey/cgeoigcimmclmhiamjicgccmojfdgkkd).
   - To install a release zip or your own build, see
     [Installing an unpacked build](docs/development.md#installing-an-unpacked-build).

2. Open `chrome://extensions` and, for SourceMonkey, enable:
   - **Pin to toolbar**, so the SourceMonkey icon is visible.
   - **Allow User Scripts**. Without it, Chrome can't run scripts.
   - **Allow access to file URLs**, if you want to load scripts from
     local disk.

3. Double-click the SourceMonkey toolbar icon to open the **collections page**.
   - It opens on the first run, with a box of suggested scripts to install, such as the example scripts. Closing the box hides it (the Options page can show it again).
   - Use the **Add** box to add scripts or collections, from URLs or file paths. Adding a directory creates a collection with all scripts under that directory.
   - Opening userscripts (`*.user.js` URLs) in Chrome will redirect to SourceMonkey's script install page.  (You can disable this on the Options page.)

## Documentation

User guides (start with Using SourceMonkey, or Local development to
work on your own scripts):

- [Using SourceMonkey](docs/user-guide/using-sourcemonkey.md): adding
  and installing scripts, the collections page, script pages, the
  toolbar popup, backups and options.
- [Local development](docs/user-guide/local-development.md): developing
  scripts on local disk, local file overrides and manifest files.
- [Testing userscripts with sm-dev](docs/user-guide/sm-dev.md): getting
  `sm-dev`, running scripts in a test browser, and writing tests.
- [Agentic development](docs/user-guide/agentic-development.md):
  building scripts with a coding agent, and setting up the skills.

Reference:

- [Supported GM APIs](docs/user-guide/supported-GM-APIs.md) and
  [supported headers](docs/user-guide/supported-headers.md), compared with other
  managers.
- [sm-dev reference](docs/user-guide/sm-dev-reference.md): all `sm-dev`
  commands and options.
- [Writing tests for userscripts](docs/user-guide/writing-tests.md):
  the Playwright test fixture.

## Greasy Fork test corpus

The Greasy Fork corpus (`greasyfork-testing/`) has test results from a
sample of real-world userscripts: the 2000 most-installed scripts on Greasy
Fork, plus others added since.

- **Validation:** every script was checked with SourceMonkey's install-time
  checks (the same ones `sm-dev validate` runs).
- **Live testing:** where possible, Claude ran each valid script on its
  target site with `sm-dev`, judged whether it does what it promises, and
  recorded whether a failure is the script's or SourceMonkey's.

Results:

- [Test results](https://jshute96.github.io/SourceMonkey/greasyfork-testing/results.html):
  a sortable, filterable table of every script's validation and test
  status, with notes.
- [Analysis](https://jshute96.github.io/SourceMonkey/greasyfork-testing/analysis.html):
  statistics on which headers and `GM_*` APIs the scripts use most.
- [Greasy Fork: Show SourceMonkey's userscript test results](https://jshute96.github.io/SourceMonkey/userscripts/greasyfork/show-test-results.user.js):
  a userscript that shows test results inline on Greasy Fork, next to the
  stats on script pages and search pages. Open the link with a userscript
  manager to install it.

More detail:

- [greasyfork-testing/README.md](greasyfork-testing/README.md):
  the tools, the record format and what each test status means.
- [docs/corpus-validation.md](docs/corpus-validation.md): the bulk validator,
  and [docs/corpus-validation-results.md](docs/corpus-validation-results.md)
  for its last run's findings.

## SourceMonkey Development

To build and test SourceMonkey itself (Requires Node 22 or newer and pnpm):

```sh
pnpm install
pnpm exec playwright install chromium
pnpm run build       # build the extension into dist/
pnpm test            # unit, e2e and sm-dev tests
```

See [docs/development.md](docs/development.md) for setup, installing
your build, running tests and the code layout.
[docs/architecture.md](docs/architecture.md) gives an overview of how
SourceMonkey works.

## Privacy

SourceMonkey collects no data. See the [privacy policy](PRIVACY.md).

## License

MIT. See `LICENSE`.
