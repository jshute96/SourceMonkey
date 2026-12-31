# SourceMonkey - Userscript manager and developer tools

**Userscripts** are JavaScript patches that modify specific web
pages. They're like lightweight Chrome extensions that are easy to
write, update and share. A userscript manager stores your registered
scripts and injects them into matching web pages.

**SourceMonkey's collections page (showing loaded scripts)**

![The collections page, listing collections of example scripts loaded from manifests](docs/chrome-web-store/screenshot1.png)

**SourceMonkey's toolbar popup (while running [example scripts](userscripts/README.md#examples-that-run-on-examplecom) on [example.com](http://example.com))**

![The Active scripts popup on example.com, listing the scripts running there](docs/chrome-web-store/screenshot2.png)

## What's in this repo

- **[The SourceMonkey Chrome extension](#getting-started):** the userscript
  manager itself.
- **[`sm-dev` and a test fixture](#testing-userscripts):** tools for
  running, debugging and testing userscripts in a real browser, with
  SourceMonkey, Tampermonkey or Violentmonkey.
- **[Agentic development](#agentic-userscript-development):** skills
  that teach coding agents like Claude Code to build and debug
  userscripts.
- **[Agentic testing](#agentic-userscript-testing):** coding agents can test whether
  any userscript still works, and fix many broken scripts.
- **[Test results on Greasy Fork scripts](#test-results-on-greasy-fork-scripts):**
  test results for a few thousand popular scripts. Do they actually work?
  A **[userscript](https://jshute96.github.io/SourceMonkey/userscripts/greasyfork/show-test-results.user.js)**
  shows those test results inline on Greasy Fork pages.
- **[Example userscripts](#example-userscripts):** pages that
  demonstrate `GM_*` APIs and header behaviors.
- **[Cross-manager testing](#example-userscripts):**
  tests on those examples, run against SourceMonkey, Tampermonkey and
  Violentmonkey, showing where the managers behave differently.
- **[Documentation](#documentation)**

## How SourceMonkey is different

Traditional userscript managers (like [Tampermonkey](https://www.tampermonkey.net/) and [Violentmonkey](https://violentmonkey.github.io/)) are designed as script editors, where you view and write scripts in a text box in your browser.

SourceMonkey separates running scripts from developing them.

- In the browser, SourceMonkey installs scripts (from files, web sources like
  [Greasy Fork](https://greasyfork.org/), GitHub repos, etc.),
  keeps them updated, and runs them on matching pages.
  You don't edit them there.
- Scripts you're developing live on local disk, where you work on them
  with *real developer tools*: a **real text editor or IDE**, **Git
  version control**, and **coding agents like Claude**. SourceMonkey
  runs the saved version on the next page load.

SourceMonkey is built for those development workflows, and particularly
for **agentic userscript development**: *use Claude Code to build a
userscript that changes any web page, however you want*.

SourceMonkey is largely compatible with Tampermonkey and Violentmonkey.
Common `GM_*` APIs and headers work the same way. See
[supported GM APIs](docs/user-guide/supported-GM-APIs.md) and
[supported headers](docs/user-guide/supported-headers.md) for details.

## Getting started

1. Install the extension from the
   [Chrome Web Store](https://chromewebstore.google.com/detail/sourcemonkey/cgeoigcimmclmhiamjicgccmojfdgkkd).

2. In extension settings (`chrome://extensions`), for SourceMonkey, enable:
   - **Pin to toolbar**, so the SourceMonkey icon is visible.
   - **Allow User Scripts**. Without it, Chrome can't run scripts.
   - **Allow access to file URLs**, so you can load scripts from local disk.

3. Double-click the SourceMonkey toolbar icon to open the **collections page**.
   - On the first run, it lists some suggested example scripts to install.
   - Use the **Add** box to add scripts or collections, from URLs or file paths. Adding a directory creates a collection with all scripts under that directory.
   - Opening userscripts (`*.user.js` URLs) in Chrome redirects to SourceMonkey's script install page. (You can disable this on the Options page.)

Full documentation is in [Using SourceMonkey](docs/user-guide/using-sourcemonkey.md).
[Local development](docs/user-guide/local-development.md)
shows how to work on your own scripts.

### Trying your Tampermonkey or Violentmonkey scripts

SourceMonkey can import scripts from Tampermonkey and Violentmonkey:

1. Export a zip backup from your current manager:
   - **Tampermonkey:** on the Dashboard's **Utilities** tab, export a zip.
   - **Violentmonkey:** in **Settings**, use **Export to zip**.
2. On SourceMonkey's collections page, use **Import scripts…** in the
   **⋯** menu, and choose the zip.
3. In the import dialog, the default options create a collection with your
   imported scripts, and import their enabled state and stored values.

While both managers are enabled, they'll both try to run the same scripts,
which usually fails. Disable the other manager, or its overlapping scripts,
to run only SourceMonkey's copy.

## Userscript development in SourceMonkey

Here's a typical setup:

* You keep your userscripts in a local directory.
  * If you're using GitHub, that's a checkout of your GitHub repo.
* You add that directory to SourceMonkey as a directory collection.
  * SourceMonkey loads all userscripts (`*.user.js`) under that directory.
  * Updating the collection picks up all changed scripts, including scripts that
    were added, deleted or renamed. Use Update after creating a new script.
  * When you edit an existing script file, SourceMonkey picks up the new version
    automatically when you visit a matching page.
    * If a page needs a reload to get the new version, SourceMonkey's
      toolbar icon turns purple.
* You develop using exactly the same script you publish.
  * You don't need to edit anything to make a "local" version.
  * Even for `@require` files: SourceMonkey can load local versions from
    your source directory, in place of their remote URLs.

If you commit your scripts to GitHub, you can use them on other machines too.
Add the GitHub repo as a collection, and SourceMonkey loads the current
version of all scripts from that repo.

See [Local development](docs/user-guide/local-development.md) for details.

## Testing userscripts

Most test setups for userscripts fake the manager: `@match`, `@grant`,
`@require` loading and the `GM_*` APIs. A fake can't tell you whether
your script works in a real manager.

With SourceMonkey's tools, scripts run in a real browser, in the real SourceMonkey extension, with
the real `GM_*` APIs. The tools control the page through Playwright and
the Chrome DevTools Protocol (CDP).

- **`sm-dev`** is a command-line tool. It starts an isolated browser with
  just the scripts you're testing. You can see each script's status and logs,
  read and write stored values, run menu commands, and drive the page.
- **A Playwright test fixture** runs scripts the same way, so you can write automated
  tests. For example, tests that catch when the site changed and broke your
  scripts.

*Example:* This starts a test browser (Chromium) running one of SourceMonkey's
[example userscripts](#example-userscripts):

```sh
# Start a test browser running a userscript, on a target page.
# This works without installing anything except Node (for npx).
# sm-dev prints the command to install Chromium, if needed.
npx sm-dev@latest start \
  https://jshute96.github.io/SourceMonkey/userscripts/example.com/show-gm-info.user.js \
  https://example.com/
```

- `sm-dev start` takes scripts, directories or manifests, as paths or URLs, and an optional page to open.
- You can use `--manager tm` or `--manager vm` to launch a browser with Tampermonkey or Violentmonkey instead of SourceMonkey.

See [Testing userscripts with sm-dev](docs/user-guide/sm-dev.md) and
[Writing tests for userscripts](docs/user-guide/writing-tests.md) for
more details.

## Agentic userscript development

**SourceMonkey and `sm-dev` are built to work well with coding agents like Claude Code.**
SourceMonkey's skills teach the agent how to build, test and debug
userscripts with these tools.

Workflow:

- Start by asking *"Build me a script to do X on site Y."*
- Claude fetches the page, figures out how it works, and writes the
  script. It tries the script on the live page with `sm-dev`, in a hidden
  test browser, and debugs it until it works.
- When Claude says it's done, reload the page in your main browser
  and try the script.
- To refine the script, now or later, tell Claude what to change.
  Claude updates the script and tests it, and then you reload the page and try it again.

Simple scripts (like changing visual layout or adding buttons) often take
a single prompt. The same process scales up to complex stateful scripts
for interactive web applications, media sites or multi-page interactions.

For pages that require login or complex setup, development also works offline from an HTML snapshot. The agent can build and test a script without logging into the live page.

To get started, see
[Agentic development setup](docs/user-guide/agentic-development-setup.md).
[Agentic development](docs/user-guide/agentic-development.md) covers
setting up a scripts directory, building and testing scripts, and the
skills.

> [!TIP]
> Screenshots are helpful to explain what you want a script to do. The [SeeWhatISee](https://github.com/jshute96/SeeWhatISee) screenshot extension works great with Claude to drive development from your browser.
>
> From any page you're looking at, take a screenshot (and an HTML snapshot), highlight what you want to change, describe the change you want in the prompt, and send it to Claude with one click.
> Claude builds your userscript, then you reload the page and try it.

## Agentic userscript testing

An agent with SourceMonkey's skills can test a userscript end to end,
whether it's your own or someone else's:

- The agent reads the script's code, its description and any other
  documentation, to figure out what the script is trying to do.
- Then the agent runs the script on its real site with `sm-dev`, checking
  whether it actually works.
- When a site change has broken a script, the agent can often figure out what changed and
  fix the script.

You can use this to test and update your own scripts, or check whether scripts from a site like
[Greasy Fork](https://greasyfork.org/) actually work before you install them.

We've already run these tests on a few thousand top scripts from Greasy Fork.
[This userscript](https://jshute96.github.io/SourceMonkey/userscripts/greasyfork/show-test-results.user.js) shows those test results directly on Greasy Fork pages.
See [Test results on Greasy Fork scripts](#test-results-on-greasy-fork-scripts) for more details.

See [Testing scripts](docs/user-guide/agentic-development.md#testing-scripts)
for how to ask for a test, and what the results mean.

## Example userscripts

There are two collections of example userscripts:

- **[Scripts that run on example.com](userscripts/README.md#examples-that-run-on-examplecom)**
  show storage, context menu commands, `@require` libraries, errors and
  updates. Each one adds a line to a list on the page.
  - Install by adding this collection on the collections page:
    `https://jshute96.github.io/SourceMonkey/userscripts/example.com/script_manifest.json`.
    After install, the collections page suggests adding it.
  - Then open [example.com](https://example.com/).
  - Or launch them in a test browser with `sm-dev`:
    ```sh
    npx sm-dev@latest start \
      https://jshute96.github.io/SourceMonkey/userscripts/example.com/script_manifest.json \
      https://example.com/
    ```
- **[Demo pages and scripts for each `GM` API and header](userscripts/README.md#userscript-api-and-header-demos)**
  each run on a page of their own, which shows what they did.
  - Install by adding this collection on the collections page:
    `https://jshute96.github.io/SourceMonkey/userscripts/api-examples/script_manifest.json`.
    After install, the collections page suggests adding it.
  - Then open the [examples index page](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/index.html).
  - Or launch them in a test browser with `sm-dev`:
    ```sh
    npx sm-dev@latest start \
      https://jshute96.github.io/SourceMonkey/userscripts/api-examples/script_manifest.json \
      https://jshute96.github.io/SourceMonkey/userscripts/api-examples/index.html
    ```

The demo scripts form the beginnings of a **compliance test
suite** for userscript managers, with tests (`*.spec.ts` files in the
same directory) that compare behavior across SourceMonkey, Tampermonkey,
and Violentmonkey.
[docs/cross-manager-test-results.md](docs/cross-manager-test-results.md)
has the latest results, and the places where the managers behave
differently.

The [jshute96/userscripts](https://github.com/jshute96/userscripts) GitHub repo is an example of a repo with many scripts built with Claude Code and SourceMonkey's skills.

## Test results on Greasy Fork scripts

The Greasy Fork corpus (`greasyfork-testing/`) has [test results](https://jshute96.github.io/SourceMonkey/greasyfork-testing/results.html?summary) from a
sample of real-world userscripts: the 2000 most-installed scripts on [Greasy Fork](https://greasyfork.org/),
and scripts from some other popular collections.

- **Validation:** checks headers are valid and the JavaScript compiles (the same checks `sm-dev validate` runs).
- **Live testing:** where possible, Claude runs each script on its
  target site with `sm-dev` and judges whether it does what it promises.
  Failure reasons are recorded: broken or outdated scripts, sites that no longer work, SourceMonkey gaps, etc.
  (Scripts for pages that require login or heavy interaction, or don't seem safe to automate, are skipped.)

This is the [agentic testing](#agentic-userscript-testing) process described above.

Install the userscript [`Greasy Fork: Show SourceMonkey's userscript test results`](https://jshute96.github.io/SourceMonkey/userscripts/greasyfork/show-test-results.user.js)
to **show these test results inline on Greasy Fork**, on script pages
and search pages. It's also in the Greasy Fork collection that the
collections page suggests adding after install.

See [greasyfork-testing/README.md](greasyfork-testing/README.md) for more details.

## Documentation

[User guides](docs/user-guide/README.md):

- [Using SourceMonkey](docs/user-guide/using-sourcemonkey.md): adding
  and installing scripts, the collections page, script pages, the
  toolbar popup, backups and options.
- [Local development](docs/user-guide/local-development.md): developing
  scripts on local disk, local file overrides and manifest files.
- [Testing userscripts with sm-dev](docs/user-guide/sm-dev.md): getting
  `sm-dev`, and running scripts in a test browser.
- [Agentic development setup](docs/user-guide/agentic-development-setup.md):
  the one-time setup for coding agents.
- [Agentic development](docs/user-guide/agentic-development.md):
  setting up a scripts directory, using coding agents to build and test
  scripts, and what each skill does.
- [Writing tests for userscripts](docs/user-guide/writing-tests.md):
  the Playwright test fixture.

Reference docs:

- [Supported GM APIs](docs/user-guide/supported-GM-APIs.md) and
  [supported headers](docs/user-guide/supported-headers.md): what each one
  does, and where other managers differ.
- [sm-dev reference](docs/user-guide/sm-dev-reference.md): all `sm-dev`
  commands and options.

Internal design docs:

- [Architecture](docs/architecture.md): an overview of how SourceMonkey
  works, linking the design docs for each part.
- [Design docs index](docs/README.md): a list of all the design docs,
  grouped by topic, with a line on each.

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
