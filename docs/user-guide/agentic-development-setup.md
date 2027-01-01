# Agentic development setup

This page covers the one-time setup for developing userscripts with a
coding agent. To set up a directory to work in, see
[Setup for a scripts directory](agentic-development.md#setup-for-a-scripts-directory).

You need a coding agent, such as
[Claude Code](https://claude.com/claude-code), and
[Node.js](https://nodejs.org/) 22 or newer, which comes with npm. Some
skills also run Python 3 scripts.

Set up in these steps:

1. Install SourceMonkey in Chrome using SourceMonkey's
   [Getting started](../../README.md#getting-started) instructions.
2. [Install `sm-dev`](#installing-sm-dev), to run scripts in a test
   browser.
3. [Install the skills](#installing-the-skills) in your agent.
4. Optionally, install the
   [SeeWhatISee screenshot extension](#seewhatisee-screenshot-extension),
   to send screenshots from your browser to the agent.

## Installing sm-dev

1. Install `sm-dev` globally with npm:
   ```sh
   npm install -g sm-dev
   ```
   - If your shell then can't find `sm-dev`, add npm's global `bin`
     directory to your `PATH`. `npm prefix -g` shows where it is: the
     `bin` directory under it on Linux and macOS, or the directory
     itself on Windows.
2. Check that `sm-dev` can open a browser:
   ```sh
   sm-dev start --stop-after-seconds 1
   ```
   - If Playwright's Chromium isn't installed, `sm-dev` shows the
     command that installs the version it needs. Run that command, then
     run the check again.

To update, use `npm update -g sm-dev`. If the new version needs a
newer Chromium, `sm-dev` shows the command to install it.

The global install lets you develop and test scripts with `sm-dev` in
any directory.

### Other ways to get sm-dev

<details>
<summary>Running sm-dev without installing it</summary>

Run `sm-dev` with `npx sm-dev@latest`, in place of `sm-dev`. See
[Getting sm-dev](sm-dev.md#getting-sm-dev).

</details>

<details>
<summary>Installing sm-dev in a scripts directory</summary>

Writing tests (specs) for your scripts needs the `sourcemonkey` package
in your scripts directory. To install it, follow
[Adding sm-dev](agentic-development.md#adding-sm-dev). That package also
includes a local copy of `sm-dev`, which keeps the directory on one
version.

Run the local copy from inside the directory with `npx sm-dev`, or
`pnpm sm-dev` with pnpm. A global `sm-dev` run there also runs the local
copy.

</details>

## Installing the skills

SourceMonkey's skills are published as plugins in the
[jshute96/SourceMonkey-skills](https://github.com/jshute96/SourceMonkey-skills)
repo.  
See [The skills](agentic-development.md#the-skills) for more detail on
using these skills.

Install the **`sourcemonkey`** plugin to get the main recommended skills:

- `SourceMonkey-dev`: using `sm-dev` to build, debug and test scripts
  in a test browser.
- `SourceMonkey-userscripts`: the workflow from a request to a working
  script, triage when a script stops working, coding guidelines, and
  fixes for things sites do that break scripts, such as single-page
  navigation or React.
- `install-in-SourceMonkey`: installing and updating scripts into
  SourceMonkey, in your own browser.
- `userscript-collections`: organizing a directory of scripts, with a
  manifest, a doc for each script and a README listing them.

*(Optional)* Install these **optional plugins** if you want to use these skills.

| Plugin | Skill | What it does |
| --- | --- | --- |
| `sourcemonkey-tampermonkey` | `install-in-Tampermonkey` | Installs scripts into Tampermonkey, in your own browser |
| `sourcemonkey-violentmonkey` | `install-in-Violentmonkey` | Installs scripts into Violentmonkey, in your own browser |
| `sourcemonkey-greasyfork` | `publish-on-GreasyFork` | Publishes and updates scripts on Greasy Fork |

### Claude Code plugin

<details open>
<summary>Installing in Claude Code</summary>

Add the marketplace, then install the plugins you want:

```sh
claude plugin marketplace add jshute96/SourceMonkey-skills
claude plugin install sourcemonkey@sourcemonkey-skills

# Any of these you want:
claude plugin install sourcemonkey-tampermonkey@sourcemonkey-skills
claude plugin install sourcemonkey-violentmonkey@sourcemonkey-skills
claude plugin install sourcemonkey-greasyfork@sourcemonkey-skills
```

- Inside Claude Code, you can run the same commands as
  `/plugin marketplace add` and `/plugin install`.
- After installing from a shell, run `/reload-plugins` in any open
  Claude Code session, or start a new one.
- The plugins are installed globally. To install one for a single repo
  instead, add `--scope project`.
- To update all the plugins, open `/plugin`, choose the
  `sourcemonkey-skills` marketplace, and choose `Update marketplace`.
  You can also turn on auto-update for it there.
- To disable a plugin, use
  `claude plugin disable sourcemonkey-greasyfork@sourcemonkey-skills`.
- To uninstall it, use
  `claude plugin uninstall sourcemonkey-greasyfork@sourcemonkey-skills`.

</details>

### Codex plugin

<details>
<summary>Installing in Codex</summary>

Add the marketplace, then install the plugins you want:

```sh
codex plugin marketplace add jshute96/SourceMonkey-skills
codex plugin add sourcemonkey@sourcemonkey-skills

# Any of these you want:
codex plugin add sourcemonkey-tampermonkey@sourcemonkey-skills
codex plugin add sourcemonkey-violentmonkey@sourcemonkey-skills
codex plugin add sourcemonkey-greasyfork@sourcemonkey-skills
```

- You can also install them from `/plugins` inside Codex.
- Codex loads plugins when a session starts. After installing or
  updating, start a new session.
- The plugins are installed globally.
- To update, use `codex plugin marketplace upgrade sourcemonkey-skills`.
- To disable a plugin, use `/plugins`.
- To uninstall it, use
  `codex plugin remove sourcemonkey-greasyfork@sourcemonkey-skills`.

</details>

### Antigravity plugin

<details>
<summary>Installing in Antigravity</summary>

Install the plugins you want:

```sh
agy plugin install https://github.com/jshute96/SourceMonkey-skills/tree/main/plugins/sourcemonkey

# Any of these you want:
agy plugin install https://github.com/jshute96/SourceMonkey-skills/tree/main/plugins/sourcemonkey-tampermonkey
agy plugin install https://github.com/jshute96/SourceMonkey-skills/tree/main/plugins/sourcemonkey-violentmonkey
agy plugin install https://github.com/jshute96/SourceMonkey-skills/tree/main/plugins/sourcemonkey-greasyfork
```

- The plugins are installed globally.
- To update, run the install commands again.
- To disable a plugin, use `agy plugin disable sourcemonkey-greasyfork`.
- To uninstall it, use `agy plugin uninstall sourcemonkey-greasyfork`.

</details>

### Installing in other agents

<details>
<summary>Installing in other agents using <code>npx skills</code></summary>

For other agents, such as Cursor or OpenCode, you can install the
skills with [`npx skills`](https://github.com/vercel-labs/skills), a
tool that installs skills into many coding agents. It needs Node.js
22.20 or newer.

To install a whole plugin's skills, give the plugin's directory:

```sh
npx skills add https://github.com/jshute96/SourceMonkey-skills/tree/main/plugins/sourcemonkey -g
npx skills add https://github.com/jshute96/SourceMonkey-skills/tree/main/plugins/sourcemonkey-greasyfork -g
```

Or pick skills by name with `-s`:

```sh
npx skills add jshute96/SourceMonkey-skills -g -s SourceMonkey-dev -s publish-on-GreasyFork
```

**Choosing the agents:** `npx skills add` asks which agents to install
the skills for. To skip the question, give them with `-a`, such as
`-a cursor` or `-a cursor -a opencode`. `-a '*'` installs for all the
agents it supports.

**Installing for one directory or for all of them:**

- With `-g`, as above, the skills are installed in your home directory,
  for agents working in any directory.
- Without `-g`, the skills are installed in the current directory, for
  agents working there. Run the command in your scripts directory.
  - The skills go in `.agents/skills/`, which agents such as Cursor and
    Codex read. An agent with its own skills directory, such as Claude
    Code's `.claude/skills/`, gets links to them there. When you install
    for only one such agent (such as with `-a claude-code`), the skills
    are copied into its directory instead.
  - `skills-lock.json` records where each skill came from. In a git
    repo, commit it, so others can install the same skills with
    `npx skills install`.

**Updating and removing:**

- `npx skills check` lists skills that have updates.
- `npx skills update` installs the updates.
- `npx skills remove -s <skill>` removes a skill.
- `npx skills list` shows what's installed.

Add `-g` to each of these for skills installed in your home directory.

`npx skills` sends anonymous usage data. To turn that off, set
`DISABLE_TELEMETRY=1` in your environment.

Instead of using `npx skills`, you can also copy the skill directories
from the repo's `plugins/*/skills/` into your agent's skills directory.
To update them, copy them again.

</details>

## SeeWhatISee screenshot extension

[SeeWhatISee](https://github.com/jshute96/SeeWhatISee) is a Chrome
extension for taking screenshots in your own browser, of a page you're
looking at or signed in to.

- You can mark up the screenshot and add instructions,
  then send it to the agent to work on.
- You can also save the page's HTML, for the agent to study or
  [work from](agentic-development.md#working-from-saved-pages).

See [Using SeeWhatISee](agentic-development.md#using-seewhatisee) for
how to use it.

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
