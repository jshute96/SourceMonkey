# Setting up a collection, or changing its setup

Use this to make a new userscripts directory or repo, to give an
existing one this layout, or to change its configuration (packages,
skills, context file, header defaults).

**For an existing directory**, look at what's there first, and do only
the steps that are missing or asked for.

* Add to existing files (`package.json`, `.gitignore`, `README.md`, the
  context file) rather than replacing them.
* Leave existing scripts where they are, unless the person asks to move
  them.
* Don't write docs for existing scripts as part of the setup, unless the
  person asks.

## Confirm the checklist first

To change one part of an existing setup, skip the checklist and make the
change.

Otherwise, before creating files, show the person this checklist, and
ask them to confirm it or say what to change. First update it to fit the
request and the directory:

* Start from the defaults shown here, which are the recommended setup.
* Check or uncheck items to match what the person already asked for.
* In an existing directory, leave out what's already done, and change
  items to match what's there (such as pnpm, or an existing `AGENTS.md`).
* Outside Claude Code, write `AGENTS.md` in place of `CLAUDE.md`.
* Fill in the header values, as described below.

```markdown
Setup for `<directory>`:

- [x] Create a git repo, with a `.gitignore`
- [x] Install `sm-dev` and Playwright here, with npm
- [x] Write `CLAUDE.md`, with instructions for agents
- [x] Create `sites/`, a script manifest and a README listing the scripts
- [x] Add this directory to SourceMonkey in your browser

Header values for new scripts:

- `@author`: `<inferred author>`
- `@namespace`: `<inferred namespace>`
- `@license`: `MIT`
```

Replace each `<inferred ...>` with a value from the rules below, kept
in backticks. Markdown would otherwise hide the `<>` around an email
address. Where the rules give none, show it as "(none found: what
should it be? Leave it blank to leave the header out)", without
backticks. Never put a made-up or placeholder value in the checklist
or in a script.

For the header values, use what existing scripts have. Otherwise:

* **`@author`**: the name and email address from `git config`
  (`user.name` and `user.email`), written as `Jane Doe <jane@example.com>`,
  or just one of them if you don't have the other.
* **`@namespace`**: the first of these that you know:
  * The repo's GitHub URL, from its `origin` remote.
  * The GitHub URL the person said the repo will have.
  * The person's email address, if they said the scripts won't be on
    GitHub.

  Don't guess a URL, such as from a GitHub login. Script managers
  identify a script by its `@namespace` and `@name`, so changing it
  later makes a new script.

  When none of these is known, ask for the GitHub URL the repo will
  have, or an email address (offer theirs from `git config`, if there
  is one), or whether to leave it out.

`@author` and `@namespace` are optional. If the person leaves one blank,
leave that header out of the context file (step 4) and the scripts.

Once they confirm, do the steps below for the checked items. If the
person said to go ahead without questions, use the defaults and show the
checklist with your final report. If the rules give no value for
`@author` or `@namespace`, leave that header out, show it as
`(left out)` in the report's checklist, and say that the person can
still add it.

## Steps

Run these in the collection's root directory.

### 1. Git and `.gitignore`

Run `git init` if this isn't a git repo yet. In `.gitignore`:

```
node_modules/
test-results/
playwright-report/
__pycache__/
```

### 2. Packages

Use npm, or pnpm if the directory has a `pnpm-lock.yaml` or the person
uses pnpm.

With pnpm, first decline the package's own copy of the skills, which
pnpm would otherwise prompt to install. The skills come from plugins
instead (step 3). Add this to `pnpm-workspace.yaml`, creating it if
needed:

```yaml
permissions:
  sourcemonkey:
    skills: false
```

Then install the packages:

```sh
npm install -D sourcemonkey @playwright/test
npx playwright install chromium

# Or, with pnpm:
pnpm add -D sourcemonkey @playwright/test
pnpm exec playwright install chromium
```

* Recommend this even with `sm-dev` installed globally. The local
  packages are needed to write specs (Playwright tests), and they keep
  the directory on one version.
* If the person unchecks this item, skip this step, and use the global
  `sm-dev` in the later steps:
  - In step 4, write the `sm-dev` command as `sm-dev`.
  - In step 6, leave out the README's `Development` section.
* With no global `sm-dev` either, the later steps can't run. Tell the
  person they need one or the other.

If the install command created `package.json`, remove any placeholder
fields (such as `main` and the failing `test` script), and set:

```json
{
  "private": true,
  "type": "module",
  "scripts": {
    "test": "playwright test",
    "sm-dev": "sm-dev"
  }
}
```

* `"private": true` prevents publishing the directory to npm by accident.
* `"type": "module"` lets specs be plain `.js` files.
* Set `license` to match the scripts' `@license`.

### 3. Skills

Check that the main skills are available to you: `SourceMonkey-dev`,
`SourceMonkey-userscripts`, `install-in-SourceMonkey` and
`userscript-collections`. They come in the `sourcemonkey` plugin,
usually installed once for the person's whole account.

If any are missing, suggest that the person install the plugin
globally, by following
[Installing the skills](https://github.com/jshute96/SourceMonkey/blob/main/docs/user-guide/agentic-development-setup.md#installing-the-skills).
Don't install it yourself, since it changes their agent's own setup.

### 4. The context file

Agents read standing instructions from this file. Write `CLAUDE.md` if
you're Claude Code, or `AGENTS.md` otherwise. If the directory already
has either one, add to that.

Use this template, with the header values from the checklist. Leave out
any header the checklist leaves out:

```markdown
# Userscripts

This directory holds userscripts we are developing. SourceMonkey loads
them from here as a local collection.

- Before writing, changing or debugging a userscript, load the
  `SourceMonkey-userscripts` skill. Load `SourceMonkey-dev` before
  running or testing a script with `sm-dev`.
- Run `sm-dev` here as `npx sm-dev`.
- This directory uses the layout from the `userscript-collections`
  skill. Load that skill when adding, renaming, removing or documenting
  a script, or changing this directory's setup.
- After adding, renaming or removing a script, update the collection
  in SourceMonkey with the `install-in-SourceMonkey` skill, so I can
  try it.
- In new userscripts, use these header values:
  - `@author`: `<author>`
  - `@namespace`: `<namespace>`
  - `@license`: `MIT`
```

* With pnpm, write the `sm-dev` command as `pnpm sm-dev`.
* If anything differs from this skill's defaults, record it here. For
  example, say where the scripts are if they aren't all under `sites/`.

### 5. The manifest

```sh
mkdir -p sites
sm-dev manifest --dir . sites --create --format object
```

* Run `sm-dev` with the command from step 4.
* This lists each script under `sites/`, or makes an empty list if there
  are none yet. If an older `sm-dev` reports that it found no scripts,
  write `{ "scripts": [] }` to `script_manifest.json` instead.
* If there are scripts in other directories, include those directories in
  the command too.
* If there are shared libraries, add a `"libraries": []` list beside
  `scripts`, with their entries.
* Git doesn't keep empty directories, so add `sites/.gitkeep` if there
  are no scripts yet.

### 6. The README

Start from this, or add the `Scripts` section to an existing README:

```markdown
# Userscripts

Scripts are grouped by site under `sites/`. To load them all, add this
directory as a collection in
[SourceMonkey](https://github.com/jshute96/SourceMonkey).

## Scripts

<!-- update_readme.py -->

## Development

Run `npm install`, then `npx playwright install chromium`.
```

* If the scripts aren't all under `sites/`, describe where they are
  instead.
* With pnpm, write the `Development` commands as `pnpm install` and
  `pnpm exec playwright install chromium`.
* Keep a blank line after the `<!-- update_readme.py -->` line. The table
  goes there.
* For libraries, add a `<!-- update_readme.py libraries -->` line where
  their table should go.
* For a table per category, see
  [manifest-and-readme.md](manifest-and-readme.md).

Then run `update_site_icons.py`, if there are scripts, and
`update_readme.py`.

* `update_readme.py` replaces the `#` title on the first line of each
  script's `.md` file, and fails if the first line isn't a title.
* If existing scripts have `.md` files beside them, tell the person what
  would change, and get their OK before running it.

### 7. Check it, and finish

* Run `sm-dev --version`, using the command from step 4. It should show
  the package you installed.
* Check that `sm-dev` can run a script in a browser, with one of
  SourceMonkey's hosted examples:

  ```sh
  sm-dev --run Dsetup-check start \
    https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-info/gm-info.user.js \
    -- eval 'JSON.parse(document.querySelector(".gm-info-dump").textContent).scriptHandler'
  ```

  It should print `"SourceMonkey"`. The run then stops by itself.
* Add the directory to SourceMonkey, with `install-in-SourceMonkey`'s
  `install-directory` action. It opens a **Create collection** dialog in
  the person's Chrome, which they have to confirm with **Create**:
  - Tell them as `install-directory` describes, as the last thing in
    your final message, after the summary in the next step. Nothing
    else in the setup waits for it, so don't ask them to report back.
  - If they don't see the dialog, have them switch to Chrome.
  - Unattended, still end your report with it, as an action: "Click
    Create in the Create collection dialog in Chrome".
* In that final message, first tell the person what you set up, and
  suggest that they:
  - Commit the changes, if it's a git repo. Don't commit them yourself
    unless asked.
  - Start a new agent session in the directory, which loads its context
    file and skills.
