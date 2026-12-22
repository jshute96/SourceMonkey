# Agentic userscript development

SourceMonkey and `sm-dev` are built to work with coding agents like
[Claude Code](https://claude.com/claude-code). SourceMonkey's agent
skills show the agent how to build, test and debug userscripts with
these tools.

- [How it works](#how-it-works)
- [Setting up](#setting-up)
- [Building a script](#building-a-script)
- [Changing and fixing scripts](#changing-and-fixing-scripts)
- [Shared code and resource files](#shared-code-and-resource-files)
- [Working from saved pages](#working-from-saved-pages)
- [Testing scripts](#testing-scripts)
- [The skills](#the-skills)

## How it works

1. Ask for what you want: *"Build me a script to do X on site Y."*
2. The agent opens the page in a hidden test browser with
   [`sm-dev`](sm-dev.md), inspects the page, figures out how it works,
   and writes the script.
3. The agent runs the script on the live page with `sm-dev`, and fixes
   it until it works.
4. When the agent reports that it's done, reload the page in your own
   browser, and try it.
5. To refine the script or update it later, ask the agent for the
   change you want. That repeats the process above. Reload the page and
   try the updated version.

Simple scripts, such as layout changes or adding buttons, often take a
single prompt.

Agents can also build more complex scripts with state, on interactive
web apps, media sites or multi-page flows.

## Setting up

Setting up has two parts:

- [One-time global setup](#one-time-global-setup), to install the tools.
- [Setup for a scripts directory](#setup-for-a-scripts-directory) to
  work in.

You need a coding agent, such as
[Claude Code](https://claude.com/claude-code), and
[Node.js](https://nodejs.org/) 22 or newer, which comes with npm. Some
skills also run Python 3 scripts.

### One-time global setup

1. Install SourceMonkey, as in
   [Getting started](../../README.md#getting-started).
2. Optionally, install
   [`sm-dev` and the skills globally](#installing-sm-dev-and-the-skills-globally),
   to use them in all your directories.
3. Optionally, install
   [SeeWhatISee](#seewhatisee-screenshot-extension), to send
   screenshots from your browser to the agent.

#### Installing sm-dev and the skills globally

1. Install `sm-dev` globally:
   ```sh
   npm install -g sm-dev
   ```
   - You can also run `sm-dev` without installing it, with
     `npx sm-dev@latest`. See [Getting sm-dev](sm-dev.md#getting-sm-dev).
     To link the skills, you need the global install.
2. Link the skills into your agent's global skills directory. For Claude
   Code, that's `$HOME/.claude/skills`. Run these commands from your home
   directory. Inside a repo with its own `sourcemonkey` package,
   `sm-dev` reports that copy instead.
   ```sh
   SKILLS_DIR=$HOME/.claude/skills
   SM_SKILLS=$(sm-dev --json --version | node -e 'process.stdin.on("data", d => console.log(JSON.parse(d).skills_dir))')
   ```
   Then run the `mkdir` and `ln` commands from
   [Adding sm-dev and the skills](#adding-sm-dev-and-the-skills).

The links point into the global install, so `npm update -g sm-dev` also
updates the skills.

#### SeeWhatISee screenshot extension

[SeeWhatISee](https://github.com/jshute96/SeeWhatISee) is a Chrome
extension for taking screenshots in your own browser, of a page you're
looking at or signed in to.

- You can mark up the screenshot and add instructions,
  then send it to the agent to work on.
- You can also save the page's HTML, for the agent to study or
  [work from](#working-from-saved-pages).

See [Using SeeWhatISee](#using-seewhatisee) below.

Setup:

1. Install the extension from the
   [Chrome Web Store](https://chromewebstore.google.com/detail/seewhatisee/mdfeigicgahogllcdiibkeidfllhddae),
   pin it to the toolbar, and turn on **Allow access to file URLs** for
   it.
2. Install its skills in Claude Code:
   ```
   /plugin marketplace add jshute96/SeeWhatISee-claude
   /plugin install see-what-i-see@see-what-i-see-marketplace
   ```
   For other coding agents, see SeeWhatISee's
   [installation instructions](https://github.com/jshute96/SeeWhatISee#installation).

### Setup for a scripts directory

#### Your scripts directory

When developing scripts, you store them in a local directory, and add
that directory as a collection in SourceMonkey. SourceMonkey loads all
the scripts from there, and picks up edited versions automatically. See
[Local development](local-development.md).

You can use an existing directory of userscripts, or create a new one,
such as `$HOME/userscripts`. It can be a checkout of a git repo.

#### Adding sm-dev and the skills

The `sourcemonkey` npm package includes `sm-dev` and the skills. To add
them to your scripts directory, run these commands in that directory.

If you installed them globally, this step is optional. You still need
the local install to write tests (specs) for your scripts, and it keeps
the directory on one version. If you linked the skills globally, skip
step 2.

1. Add the package:
   ```sh
   npm install -D sourcemonkey @playwright/test
   npx playwright install chromium

   # Or, with pnpm:
   pnpm add -D sourcemonkey @playwright/test
   pnpm exec playwright install chromium
   ```
   - In a new directory, this creates `package.json`. With git, add
     `node_modules/` to `.gitignore`.
2. Link the skills you want into the agent's skills directory. For
   Claude Code, that's `.claude/skills` in your scripts directory. First
   set these variables:
   ```sh
   SKILLS_DIR=.claude/skills
   SM_SKILLS=../../node_modules/sourcemonkey/skills   # relative to SKILLS_DIR
   ```
   Then create the directory and link the skills. The optional skills
   are described in [The skills](#the-skills).
   ```sh
   mkdir -p $SKILLS_DIR

   ln -s $SM_SKILLS/SourceMonkey-dev $SKILLS_DIR/
   ln -s $SM_SKILLS/SourceMonkey-userscripts $SKILLS_DIR/
   ln -s $SM_SKILLS/install-in-SourceMonkey $SKILLS_DIR/
   ln -s $SM_SKILLS/userscript-collections $SKILLS_DIR/

   # Optional extra skills.
   ln -s $SM_SKILLS/install-in-Tampermonkey $SKILLS_DIR/
   ln -s $SM_SKILLS/install-in-Violentmonkey $SKILLS_DIR/
   ln -s $SM_SKILLS/publish-on-GreasyFork $SKILLS_DIR/
   ```

The links point into `node_modules`, so updating the package also
updates the skills. Use `npm install -D sourcemonkey@latest`, or
`pnpm add -D sourcemonkey@latest` with pnpm.

#### Setting up the directory with the agent

Start the agent in your scripts directory, and ask it to *"set up this
directory as a userscript collection"*.

The agent follows the [`userscript-collections`](#userscript-collections)
skill. It first shows a checklist of what it will set up, for you to
confirm or customize. Then it creates the setup, including:

- The context file, with [instructions for the agent](#instructions-for-the-agent).
- `.gitignore`, for a git repo.
- The manifest and README, which list your scripts.

It also adds the directory to SourceMonkey in your browser, so
SourceMonkey loads and runs all the scripts in the directory.

You can ask for a different setup, or ask to change the setup later.

#### Instructions for the agent

Coding agents read standing instructions from a context file in your
working directory. Claude Code uses `CLAUDE.md`. Most agents, including
Claude Code, support `AGENTS.md`.

The agent creates this file when it sets up the directory. To write it
yourself, start from the
[template](../../skills/userscript-collections/references/setup.md#4-the-context-file).

Edit the file to change how the agent works in this directory:

- Give default values for script header fields, like `@author`,
  `@namespace` and `@license`.
- Override default conventions from the skills.
- Describe your own layout, if you don't want the one from the
  `userscript-collections` skill. Remove the instruction to use that
  skill.

#### Adding the directory to SourceMonkey

Add your scripts directory to SourceMonkey as a collection, so
SourceMonkey loads and runs all the scripts in it. Add it by:

- Having the agent [set up the directory](#setting-up-the-directory-with-the-agent),
  which includes this step.
- Asking the agent to *"add this directory to SourceMonkey as a
  collection"*. It uses the
  [`install-in-SourceMonkey`](#skills-for-installing-scripts-in-managers)
  skill.
- Entering the directory's path in the **Add** box on SourceMonkey's
  collections page.

## Building a script

Describe what should change on the page: what to hide, move, add or
click, and when. There are two ways to show the agent the page:

- **Working from a prompt:** give the page's URL in your request. The
  agent opens the page itself, and may take its own screenshots.
- **Working from a screenshot:** open the page in your own browser, take
  a screenshot, mark it up, and describe the change. This works best
  when the page needs a login, or steps to reach the state where the
  script should act. See [Using SeeWhatISee](#using-seewhatisee).

The agent then works in a test browser:

1. It opens the page and finds the parts the script depends on, in each
   state the script touches (menus open, popups shown).
2. It writes the script, following your repo's instructions for where
   scripts go and how they're named. The
   [`userscript-collections`](#userscript-collections) skill suggests a
   layout.
3. It runs the script on the page with `sm-dev`, and checks the result.
4. It refreshes the collection in SourceMonkey, so you can try the
   script in your browser.

**For pages that require a login**, or other complex setup:

- The agent doesn't sign in for you. It can open a visible browser for
  you to sign in to, and that browser keeps the sign-in for later runs.
- Or it can work from a copy of the page saved from your own browser.
  See [Working from saved pages](#working-from-saved-pages).

### Using SeeWhatISee

With the [SeeWhatISee screenshot extension](#seewhatisee-screenshot-extension)
installed, there are two ways to use it from Claude Code:

- `/see-what-i-see` reads the latest capture.
- `/see-what-i-see-watch` watches for new captures, and starts on each
  one as it arrives.

To take a capture:

1. On the page you want to change, click the SeeWhatISee icon in the
   toolbar. That opens SeeWhatISee's **Capture** page.
2. You can mark up the screenshot with boxes or arrows, to show the
   part you want changed.
3. You can describe the change you want in the **Prompt** field. You can
   also leave it empty, and write your request in Claude Code instead.
4. Turn on **HTML**, so the capture includes the page's HTML.
5. Click **Capture**.

## Changing and fixing scripts

To change a script, ask the agent for the change. After the agent edits
the script, switch back to your browser and reload the page. SourceMonkey
picks up edited versions of local scripts automatically.

When the agent adds, renames or removes a script file, it also refreshes
the collection in SourceMonkey.

**When a script stops working**, usually because the site changed, tell
the agent what's wrong, such as "the button no longer shows up". The
agent debugs the script on the page, and fixes it.

**Optionally, check scripts for breakage.** When a site changes, it can
break a script without you noticing. To check:

- Ask the agent to test the script, as in
  [Testing scripts](#testing-scripts). The agent works out from the
  script and its docs what the script is meant to do, and tries it on
  the live site.
- For scripts you depend on, ask the agent to write a test (a spec) for
  the script. Run the tests from time to time: a failing test shows a
  site change broke the script. See [Writing tests](writing-tests.md).

## Shared code and resource files

Scripts can load other files with these headers:

- `@require` loads JavaScript code, such as a library of helper
  functions shared by multiple scripts.
- `@resource` loads other files, such as CSS, images or data.

To share code between scripts, ask the agent to *"move the code these
scripts share into a library"*. With the
[`userscript-collections`](#userscript-collections) layout, libraries go
in a `lib/` directory at the top of the collection, each with a doc.

**Use full URLs in `@require` and `@resource`**, such as the file's raw
GitHub URL. Full URLs also work while you develop the files locally:

- For a script on local disk, SourceMonkey loads a local file with the
  same path in place of the URL. For example, the URL
  `https://raw.githubusercontent.com/me/userscripts/main/lib/util.js`
  loads `lib/util.js` from your collection. An edit to that file runs on
  the next page reload.
- `sm-dev` loads the same local files.
- Published copies of the script, and other managers, load the URL.

See [Local file overrides](local-development.md#local-file-overrides)
for where SourceMonkey looks for the local file.

**Relative paths** (such as `../lib/util.js`) work only in a few cases.
A script on local disk can use them only for files under its own
directory, so a script in `sites/<domain>/` can't reach a top-level
`lib/` that way. Tampermonkey and Greasy Fork don't support them. See
[Paths to dependency files](local-development.md#paths-to-dependency-files).

**Greasy Fork** doesn't accept a `@require` that points at GitHub. A
script published there has to load its libraries from Greasy Fork
itself. The [`publish-on-GreasyFork`](#publish-on-greasyfork) skill
publishes the libraries, and points the published copy of each script
at them.

## Working from saved pages

A saved page is an HTML copy of a page, saved from your own browser. The
agent opens it in its test browser at the page's original URL, so the
script matches and runs as it would on the live site. This works both
for building a script and for testing one.

Use a saved page when:

- The page needs a login. With a saved page, the agent can work on it
  without signing in.
- The script acts only after steps that are hard to automate, such as
  opening a menu, or a page reached by submitting a form.
- The site blocks automated browsers.
- A test needs a page that doesn't change.

To work from a saved page:

1. Get the page into the state where the script should act.
2. Save it with SeeWhatISee, or with Chrome's **Save Page As**. Or ask
   the agent to save the page from its own browser with
   `sm-dev savehtml`, such as after you sign in to its visible browser.
   - If the script already runs on the page, save the page without it.
     Otherwise the saved page includes the script's changes, and they're
     applied twice when the script runs on it. To get the page without
     its scripts, use **Reload page with no userscripts** in
     SourceMonkey's toolbar popup.
   - Save one page for each state the script acts on.
3. Give the saved files to the agent with your request.

What to expect:

- A saved page works for scripts that read or change what's on the
  page. It can't test anything that needs the site's server to
  respond, such as loading more results.
- The page's requests for images and data still go to the live site,
  unless the agent blocks the network. Blocking it keeps a script from
  sending out what's on the page.
- Everything on the saved page is visible to the agent and the script,
  including private content.
- A test against a saved page stays stable, but it can't catch a site
  change. A test against the live site can.

The [Saved pages](sm-dev-reference.md#saved-pages) section of the sm-dev
reference has the details.

## Testing scripts

The agent can also test any script on its live site and report whether
it works, whether it's your own script or someone else's. Ask, for
example:

- *"Test this script"*, with a file or URL.
- *"Test all the scripts in this directory."*
- *"Test the scripts linked from this page"*, such as a Greasy Fork
  search page or a user's page.

For each script, the agent:

1. Reads the script's code, its description and any other docs, to work
   out what the script is meant to do.
2. Checks a script you don't trust for anything unsafe, before running
   it. It asks you before running a script that looks unsafe.
3. Runs the script on its site in a temporary browser, and checks
   whether it does what it promises.
4. Reports a short table, with each script's safety, result and a
   one-line summary. Ask if you want the results as JSON.

### Safety

- A script is trusted when you wrote it, it's in your own repo, or you
  say you trust it. Anything else is untrusted, including a script file
  on disk that may have come from the web.
- Tests run in a temporary browser with no accounts signed in.
- The agent doesn't post, submit, buy or change anything on the site,
  and doesn't sign in unless you tell it to.

### Test results

- **Pass**: the script does what it promises.
- **Fail**: the script doesn't work. The agent reports the cause, such
  as:
  - The script is broken or out of date.
  - The site no longer exists.
  - The manager is at fault, because the script works in another
    manager.
- **Inconclusive**: the test couldn't tell whether the script works.
  For example, the script acts on something that never appeared.
- **N/A**: the agent didn't run the script, or couldn't test it
  meaningfully. The agent gives the reason, such as:
  - The site needs a login or a subscription.
  - The site blocks automated browsers.
  - The script is for a game.
  - The script looks unsafe.

When you could help test a script, such as by signing in to its site,
the agent asks you at the end.

### Sites that need a login

For a script that needs an account, you can:

- Save the signed-in page from your own browser, and have the agent
  test the script on the saved copy. See
  [Working from saved pages](#working-from-saved-pages).
- Have the agent open a visible browser for you to sign in to.

For an untrusted script, a saved page with the network blocked, or a
browser signed in to a test account, is safer than your own signed-in
session.

### Other managers

The agent tests under SourceMonkey unless you ask for Tampermonkey,
Violentmonkey or all three. Comparing managers also shows whether a
failure is the manager's fault. Under the other managers, `sm-dev`
can't read stored values or run menu commands, so some checks aren't
possible.

### Fixing failures and testing many scripts

- For a failed script of your own, ask the agent to fix it, as in
  [Changing and fixing scripts](#changing-and-fixing-scripts).
- For a large batch, the agent splits the scripts by site across
  multiple agents working in parallel. The agent spends at most about 10
  to 15 minutes on each script.
- The [Greasy Fork test results](../../README.md#test-results-on-greasy-fork-scripts)
  come from testing a few thousand popular scripts this way.

## The skills

Each skill is a set of instructions the agent loads when a task calls
for it. To see exactly what a skill tells the agent, open its
`SKILL.md`.

**The main development skills**:

- [`SourceMonkey-dev`](../../skills/SourceMonkey-dev/SKILL.md): How to
  use the tools. The agent develops and tests userscripts with `sm-dev`
  and the test fixture, and tests any script from a file, URL, directory
  or page of links, with a safety check first.
- [`SourceMonkey-userscripts`](../../skills/SourceMonkey-userscripts/SKILL.md):
  How to write userscripts. It covers the steps from a request to a
  working script, and fixes for things sites do that break scripts
  (single-page apps, React, sandboxed pages and more).
- [`install-in-SourceMonkey`](#skills-for-installing-scripts-in-managers): How to install and
  refresh scripts in SourceMonkey in your own browser.
- [`userscript-collections`](#userscript-collections): How to organize a
  directory of scripts, with a manifest, a doc for each script, and a
  `README.md` listing them.

The sections above, including [Building a script](#building-a-script) and
[Testing scripts](#testing-scripts), use `SourceMonkey-dev` and
`SourceMonkey-userscripts`.

**Optional extra skills**:

- [`publish-on-GreasyFork`](#publish-on-greasyfork): How to publish and
  update scripts on Greasy Fork.
- [`install-in-Tampermonkey`](#skills-for-installing-scripts-in-managers) and
  [`install-in-Violentmonkey`](#skills-for-installing-scripts-in-managers):
  How to install scripts in Tampermonkey and Violentmonkey.

### `userscript-collections`

The [`userscript-collections`](../../skills/userscript-collections/SKILL.md)
skill has some conventions for organizing a scripts directory.

**The layout:**

```
README.md                 # doc including tables listing all the scripts
script_manifest.json      # the list of scripts as a manifest file
sites/
  example.com/            # one directory per target site
    fix-the-thing.user.js # the script
    fix-the-thing.md      # the script's doc
    fix-the-thing.spec.js # tests for the script, if any
    screenshots/          # images for the doc, if any
lib/                      # shared libraries, if any
site-icons/               # saved site icons, for the README
```

- **Each script's doc** has a summary for people deciding whether to
  install it. It also describes how the script is implemented, and what
  the agent learned about the page while developing it. These notes
  help the agent update the script later, or fix it after the site
  changes.
- **`README.md` has tables listing the scripts**, with links to their docs.
  The skill updates these tables.
- **The manifest** lists the scripts, and can be loaded as a
  [manifest collection](local-development.md#manifest-files) in SourceMonkey.

To start a collection, see
[Setting up the directory with the agent](#setting-up-the-directory-with-the-agent).

To change the layout, say so in your
[context file](#instructions-for-the-agent). For example, you can keep
scripts somewhere other than `sites/`, skip adding docs or tests,
or split the README's script lists into categories.

You can also split scripts across multiple directories or repos. For example,
repos for public and private scripts. Tell the agent which directories to use
for which kinds of scripts.

**Example repo:** The [jshute96/userscripts](https://github.com/jshute96/userscripts)
repo uses this layout, with many scripts built with Claude Code and
these skills.

### `publish-on-GreasyFork`

The [`publish-on-GreasyFork`](../../skills/publish-on-GreasyFork/SKILL.md)
skill helps you publish and update your scripts on
[Greasy Fork](https://greasyfork.org/), a site where userscripts are shared.

- The agent opens Greasy Fork's forms in your browser, already filled
  in. You check each form and submit it yourself.
- The agent never submits a form, and never commits or pushes.
- The agent uses the skill only when you ask to publish something.

Before using it:

- Sign in to Greasy Fork in your browser.
- Tell the agent your Greasy Fork user ID, from your user page's URL
  (such as `1234567-jane-doe`), or put it in your manifest, as a
  top-level `"greasyfork": { "user": "1234567-jane-doe" }`.
- Install the
  [prefill-forms-from-hash](../../userscripts/greasyfork/prefill-forms-from-hash.md)
  userscript, which the skill uses to fill the upload forms.

What you can ask for:

- **Publish a script.**
  - For a script on GitHub, Greasy Fork imports it from its GitHub URL
    by default, and then picks up new versions automatically.
  - Otherwise, the agent fills in Greasy Fork's upload form with the
    script, and does the same for each later version.
- **Update a script's description and add screenshots** on Greasy Fork,
  from its doc.
- **Check what's published**: which scripts are on Greasy Fork, and
  which have changes that aren't published yet.
- **Publish a shared library.** A script published on Greasy Fork has to
  load its libraries from Greasy Fork, so publish the libraries first.

With a [manifest](#userscript-collections), the agent records each
published script's Greasy Fork ID there, and the README tables link to
the script's Greasy Fork page.

### Skills for installing scripts in managers

These skills install scripts in your own browser, so you can try them.
The agent uses `install-in-SourceMonkey` when it finishes building a
script, and the others when you ask.

[`install-in-SourceMonkey`](../../skills/install-in-SourceMonkey/SKILL.md)
adds a script file or a directory to SourceMonkey, and refreshes a
collection after scripts are added, renamed or removed.

[`install-in-Tampermonkey`](../../skills/install-in-Tampermonkey/SKILL.md)
opens Tampermonkey's install page for the script, for you to click
**Install**. It can install either of these:

- **A stub** that loads the script from your local file. A page reload
  then runs the latest version, but a header change needs a new install.
- **A copy of the whole script.** Each change then needs a new install.

To open the install page, Tampermonkey needs **Allow access to file
URLs**, which you turn on at `chrome://extensions`. The agent asks you to
turn it on. If you'd rather not, the agent copies the script to the
clipboard, for you to paste into Tampermonkey's editor.

[`install-in-Violentmonkey`](../../skills/install-in-Violentmonkey/SKILL.md)
opens Violentmonkey's install page for the script. It can install
either of these:

- **A copy of the script.** Each change then needs a new install.
- **A tracked script**, with **Track external edits**. Violentmonkey
  then reinstalls the script each time the file changes, while that
  page stays open.

Violentmonkey also needs **Allow access to file URLs** turned on. If
you'd rather not turn it on, you can drag the script file onto a
Violentmonkey page to install it.
