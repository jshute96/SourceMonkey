# Industry research, January 2027

What else exists for managing userscripts and building them with AI,
with a focus on tools for coding agents. This follows the May 2026
survey in [industry-research-2026-05.md](industry-research-2026-05.md), which has longer
descriptions of the older tools.

**How this was researched:** on 2026-12-31, from changelogs, store
listings, repos, docs and community posts.

- Nothing was installed or run. Feature descriptions come from each
  project's own docs or code.
- Users are Chrome Web Store counts unless noted. Stars are from GitHub.
- "Not found" means our searches didn't find it. See
  [Gaps](#gaps-in-this-research).

## Summary

- **The mainstream managers have moved toward agents.** Tampermonkey,
  Violentmonkey and ScriptCat all shipped official MCP servers in 2026.
  (MCP, the Model Context Protocol, is how coding agents connect to
  outside tools.)
- **SourceMonkey is no longer alone in working with scripts on disk and
  outside coding agents.** ScriptCat documents that workflow officially,
  and multiple small projects appeared between September and December
  2026.
- **ScriptCat is the closest serious competitor.** It has a command-line
  tool, page automation, console and network capture, and agent skills.
- **Automated testing in real managers still looks distinctive.** We
  found no independent, reusable tool that runs one script file under a
  choice of managers in an isolated browser, or that packages that for
  repeatable tests.
- **In-browser AI tools are numerous but small.** Tweeks appears
  abandoned. The best agent loop we found (usermods) has 35 users.
- **Microsoft Edge now has this built in for non-developers.** Edge
  Remix makes saved page changes from a prompt.

## Closest to SourceMonkey

These all let a coding agent outside the browser create and check
scripts that stay installed.

| Tool | Scripts live in | Runs in | `GM_*` APIs | Agent sees page and errors | Automated tests |
|---|---|---|---|---|---|
| **SourceMonkey** | Files on disk | Isolated or signed-in browser; SourceMonkey, Tampermonkey or Violentmonkey | Yes | Yes | Playwright fixture |
| ScriptCat + `sctl` | Local file, installed as a copy or loaded with `@require file://` | Your browser | Yes | Yes | No runner; Playwright can connect |
| Violentmonkey MCP | The manager | Your browser | Yes | What ran, failures and `GM_log`, in tabs you grant | No |
| Tampermonkey MCP | The manager | Your browser | Yes | No; needs a second browser tool | No |
| Eyepatch | Files on disk | Your browser | Yes | Yes | No |
| LBcat | Files on disk, installed on save | Your browser | Yes | Yes | No |
| ScriptMCP | Files on disk | Your browser | Yes | Yes | No |
| Mearl Agent Monkey | Managed copy | Your browser | Yes | Yes | No |
| DoAnything | Extension storage | Your browser | Yes | Yes | No |
| Ardia | Local file, then installed | The Ardia browser | No | Yes | `test` command with one expected result |

"Automated tests" means tests a script author can write and keep with a
script.

### ScriptCat and `sctl`

[ScriptCat](https://github.com/scriptscat/scriptcat) has 100K users and
6,200 stars. Its agent support has two parts:

- **[`sctl`](https://github.com/scriptscat/sctl)** is a command-line tool
  and MCP server, supported in stable ScriptCat since 1.5.0 (2026-10-23).
  - It installs, edits, enables and deletes scripts. By default, each
    write waits for approval in the browser.
  - A second extension, sctl Browser, adds clicks, screenshots, page
    snapshots, and console and network capture. Playwright or Puppeteer
    can connect through it.
- **Agent skills** cover writing, checking, installing and verifying
  scripts.

Its
[development loop](https://github.com/scriptscat/scriptcat/blob/main/skills/scriptcat-userscript/references/dev-loop.md)
is close to ours: inspect the page, edit a local file ("it stays the
source of truth"), install, reload, read the console, check the effect.

Limits compared with SourceMonkey:

- For fast iteration, it installs a stub that loads the file with
  `@require file://`. Header changes need the stub installed again, and
  an edit can take two reloads to run.
- It works on one script at a time. We found no way to use a directory as
  the script library.
- It works in the browser you use every day, under ScriptCat only.

### Small independent projects

Most are weeks old, from one author, with almost no users yet.

- **[Eyepatch](https://github.com/kevinmarr/eyepatch)** (November 2026, 8
  users): keeps `.user.js` files in a folder you choose. A Chrome side
  panel runs your local Claude Code, Codex or another agent to edit and
  check them.
- **[LBcat](https://github.com/latentbyte/lbcat)** (November 2026, 5
  users): a ScriptCat fork. `bctl script watch <dir>` installs each
  script on save, including header changes. It's supported on macOS, with
  untested Linux builds.
- **[ScriptMCP](https://github.com/Nucs/ScriptMCP)** (December 2026, 0
  stars): one watched folder shared by Chrome and Firefox, with Git
  history and MCP tools to inspect pages. Setup is for Windows only.
- **[Mearl Agent Monkey](https://github.com/mearlhq/mearl/blob/HEAD/skills/agent-monkey/SKILL.md)**
  (December 2026): part of a browser automation tool with 167 stars. It
  tries a local file in a tab and maps log lines back to the source
  before installing a copy.
- **[DoAnything](https://github.com/kemalilketuna/DoAnything)** (December
  2026, 7 stars): has the deepest page debugging of this group. It keeps
  scripts in the browser on purpose.
- **[Browser Plugin Workbench](https://github.com/moshouhot/browser-plugin-workbench)**
  (September 2026, 0 stars): runs files from disk in real Violentmonkey
  or Tampermonkey. Windows only.
- **[tampermonkey-dev-skill](https://github.com/anrinion/tampermonkey-dev-skill)**
  (November 2026, 0 stars): pushes a local file through Tampermonkey's
  MCP server, then checks the page with Claude in Chrome.

Related tools that don't use standard userscripts:

- **[Epupp](https://github.com/PEZ/epupp)** (December 2025, 124 stars):
  connects an editor or agent to a live page session. Scripts are
  ClojureScript files.
- **[Airglow](https://github.com/airglow-inc/airglow-sdk)** (May 2026, 29
  users): Claude or Codex edits apps on disk that change websites. It has
  its own app format, and its last commit was in September.

### Ardia

[Ardia](https://github.com/ardia-browser/ardia) is an open-source
Chromium browser for agents, started in June 2026, with 6,400 stars.

- `ardia scripts new`, `test` and `install` work on files with
  `==UserScript==` headers. `test` runs the script in a background tab
  and reports logs, errors and whether an expected condition held.
- Its agent skill suggests writing a userscript whenever someone wants a
  lasting change to a site.
- It has no `GM_*` APIs, and scripts run only in Ardia.

### A project built on SourceMonkey

[kw-userscript-harness](https://github.com/Kenya-West/kw-userscript-harness)
(published 2026-12-30) looks like a competitor, but it depends on our
`sourcemonkey` npm package and runs `sm-dev` with Tampermonkey.

- It adds a project template, TypeScript bundling, publishing to Greasy
  Fork, and a way for the agent and a person to take turns in one visible
  tab.
- Those additions show what one user wanted beyond what we provide.

## Mainstream managers

| Manager | Latest stable | Users | Agent or AI support |
|---|---|---|---|
| [Tampermonkey](https://www.tampermonkey.net/changelog.php) | 5.5.1, 2026-10-01 | 12M | MCP; AI autocomplete in beta |
| [Violentmonkey](https://github.com/violentmonkey/violentmonkey/releases) | 2.50.0, 2026-10-26 | 900K | MCP |
| [ScriptCat](https://github.com/scriptscat/scriptcat/releases) | 1.5.3, 2026-12-29 | 100K | CLI, MCP, skills; built-in agent in beta |
| [OrangeMonkey](https://chromewebstore.google.com/detail/ekmeppjgajofkpiofbebgcbohbmfldaf) | 2.0.16, 2026-08-08 | 1M | None found |
| [Greasemonkey](https://www.greasespot.net/) | 4.14, 2026-06-02 | 146K daily (Firefox) | None found |
| [FireMonkey](https://github.com/erosman/firemonkey/releases) | 3.12, 2026-11-15 | 1.7K daily (Firefox) | None found |
| [Userscripts](https://github.com/quoid/userscripts) (Safari) | 4.8.6, 2026-01-10 | Not published | None found |
| [Stay](https://apps.apple.com/us/app/stay-for-safari/id1591620171) (Safari) | 2.9.28, 2026-12-14 | 2M claimed | None found |

### Tampermonkey

- **MCP** shipped in 5.5.0 (2026-05-08). It needs the separate
  Tampermonkey Editors extension and the
  [`tampermonkey-mcp`](https://github.com/Tampermonkey/tampermonkey-mcp)
  server.
  - In stable, agents can list, read and update scripts. Creating and
    deleting them needs the 5.6 beta.
  - There are no page, log or error tools. The README suggests adding
    Chrome DevTools MCP.
- **Track from disk** also shipped in 5.5.0, in Chrome only. Tampermonkey
  follows a local script's changes
  [while that script's editor is open](https://github.com/Tampermonkey/tampermonkey/issues/2794).
- **AI autocomplete** in the editor is in the
  [beta](https://www.tampermonkey.net/changelog.php?ext=gcal&more=gcal)
  (2026-09-29). We found no docs on which AI it uses.

### Violentmonkey

- **MCP** went from
  [a user's request](https://github.com/violentmonkey/violentmonkey/issues/2698)
  to merged code in two days in October. A maintainer wrote: "Supporting
  MCP feels like the right step forward in this AI era."
- [Its tools](https://github.com/violentmonkey/mcp) cover exact edits,
  URL match tests, which scripts ran or failed in a tab, and `GM_log`
  output. They can reload a tab, but not click, navigate or take
  screenshots.
- **Local file tracking** works
  [while the installer tab is open](https://violentmonkey.github.io/posts/how-to-edit-scripts-with-your-favorite-editor/).

### ScriptCat's built-in agent

Separate from `sctl`, ScriptCat has an
[AI agent inside the extension](https://docs.scriptcat.org/en/docs/dev/agent/),
with chat, page automation, skills and scheduled tasks. It uses your own
API key. It has been in beta since April 2026 and isn't in stable.

### What they have in common

- All three treat the manager's stored copy as the script, and agents
  push changes into it. None uses a directory as its script library.
- None has a test runner.
- Use looks small so far: about 800 npm downloads in the last month for
  Tampermonkey's server and 1,500 for Violentmonkey's.

## In-browser AI tools

### The more serious ones

- **[usermods](https://github.com/kballenegger/usermods)** (September
  2026, 35 users, open source) has the strongest agent loop we found in a
  browser.
  - It inspects the page, runs code, and tests the finished script on a
    fresh load. Later errors go back to the model.
  - It keeps draft versions with diffs, and imports and exports standard
    `.user.js` files.
- **[Robomonkey](https://robomonkey.io/)** (4K users, updated November
  2026) is the healthiest commercial one, at $19.99 a month for Pro. It's
  a userscript manager with an AI assistant.
- **[Customaise](https://customaise.com/)** (110 users, $9 a month) is an
  AI userscript manager that also has an MCP server for outside agents.
- **[Skins](https://skins.dev/)** (October 2026) records a site and has
  agents iterate on the replica. It targets business apps such as
  Salesforce and Jira.
- **[PageMod](https://chromewebstore.google.com/detail/jmhnbgecgmehoeamnkllcdbcbngkllbn)**
  (August 2026) shows 80K users but only 3 ratings. We couldn't explain
  the difference, so don't treat it as real traction.

About ten more newcomers have 130 users or fewer.

### Status of the other May entries

| Tool | Status |
|---|---|
| Shaper | Active: 380 users, updated October 2026, rating down to 3.7 |
| Modify | No update since May 2026; 146 users |
| ScriptGenie AI | No update since April 2026; 361 users |
| [Tweeks](https://www.tweeks.io/changelog) | Appears abandoned; last update July 2026; 7K users, down from more than 10K |
| Improv | Dormant; last commit December 2025 |
| Browser Code | Dormant; last commit March 2026 |
| dorser/vibemonkey | Dormant; last commit August 2025 |
| Page Magic | Dormant; last commit June 2025 |

### Patterns

- **Newer tools use your existing AI subscription** (ChatGPT, Claude)
  instead of reselling AI usage.
- **In-browser tools are adding connections to outside agents**, so the
  two categories are merging.
- **None we found keeps tests with scripts.** Two claim to detect or
  repair broken scripts, without independent evidence.
- **Attention has dropped.** The Tweeks launch got 351 points on Hacker
  News in November 2025. The best we found in this category since May 2026
  got 6.

## Browsers and AI labs

- **Microsoft Edge Remix** is in Edge 158 stable
  ([release notes](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-relnote-archive-stable-channel),
  2026-11-19).
  - You describe a change, and Edge saves it and applies it on later
    visits to that site.
  - It [won't](https://explore.microsoft.com/en-us/edge/features/remix?form=MA14M1&cs=4247464895&profile=personal)
    block ads or bypass paywalls, and changes aren't meant to be shared.
  - Microsoft doesn't document whether you can see or edit the code.
- **Arc shut down** on
  [2026-12-22](https://techcrunch.com/2026/10/22/arc-browser-sunsets-december-22-as-the-browser-company-doubles-down-on-dia/),
  ending Arc Boosts. Zen has
  [its own Boosts](https://github.com/zen-browser/desktop/releases), with
  custom JavaScript since December.
- **[Yab](https://github.com/yetanotherbrowser/yab)**, a Mac browser, has
  an agent skill for lasting page changes. It checks each version on a
  hidden copy of the page, and the person approves the result.
- **Anthropic, OpenAI and Google:** we found no official feature that
  saves page changes. Their browser tools act on pages and save prompts.
- **General browser tools for agents** (Chrome DevTools MCP, Playwright
  MCP, agent-browser) don't document userscript support.
  - They can inject scripts for a session, without `@match` or `GM_*`
    APIs.
  - Chrome DevTools MCP can also install and debug unpacked extensions, so
    an agent could drive a manager with it.

Other entries from May: Disco is still a waitlisted experiment. Cursor's
visual editor continues as Design Mode, for your own source code. Nebula
and Layrr have had no recent commits.

## How people build userscripts with AI

- **Copy and paste from a chatbot is still the most described workflow.**
  Agents that edit files in Git and check the page through a browser tool
  became a second pattern during 2026, mostly in small repos.
- **The main complaints** are the manual round trip and the agent not
  seeing the page. One user called it
  ["one of my biggest headaches writing user scripts"](https://news.ycombinator.com/item?id=46801947).
- **Agent instructions are common in userscript repos now**, as
  `AGENTS.md` or `CLAUDE.md` files.
- **Skills have a small audience.** The most installed userscript skills
  on skills.sh have about 350 installs.
- **Many repos build their own test setup**, some of them with a real
  manager. That suggests demand for a reusable one.

### Greasy Fork

- **More scripts are being published:** about 180 a day in December 2026,
  compared with about 107 a day in the second half of 2025.
  - We estimated this from creation dates of numbered scripts.
  - AI could explain the increase, but we have no direct evidence.
- **AI-written scripts are explicitly allowed.** Its
  [new rules](https://greasyfork.org/en/help/rules) (2026-12-31) hold the
  user responsible and don't require a label. They ban using AI for fake
  reviews or inflated install counts.

## What this means for SourceMonkey

These are our conclusions from the findings above.

### What still sets it apart

- A directory or Git repo is the script library. SourceMonkey picks up
  edits on the next page load, with no install step.
- The same file runs under SourceMonkey, Tampermonkey or Violentmonkey.
- Scripts run in an isolated browser by default, so agents don't need your
  signed-in one.
- Tests run in the real extension and can be kept with the script.
- Public Greasy Fork scripts have been tested at scale. We found no one
  else doing this.

### What no longer does

- "Works with coding agents", without saying how.
- "Scripts are files on disk", on its own.
- The reason given in May for leaving Tampermonkey: header changes needed
  a reinstall. Track from disk may have fixed that, but we haven't tested
  it.

### Where others are ahead

- **Setup:** Tampermonkey and Violentmonkey users can add an MCP server to
  the manager they already have. SourceMonkey has no MCP server, and asks
  people to switch managers or use `sm-dev`.
- **Signed-in pages:** most rivals work in your everyday browser.
  `sm-dev` needs a saved profile or a browser started with a debugging
  port.
- **Firefox:** ScriptCat, LBcat and ScriptMCP support it.

### Worth doing next

1. Try ScriptCat with `sctl`, then Ardia's `scripts test`, on a real
   script. Comparing them by hand would test the claims in this doc.
2. Lead with testing and multiple managers when describing SourceMonkey,
   since agent support alone is now common.
3. Look at what kw-userscript-harness added, for features to support
   directly.
4. Watch ScriptCat's releases. A test runner or directory library there
   would remove much of the difference.
5. Use the managers' MCP servers in the `install-in-*` skills, when one is
   connected. The skills now open a tab and can't see the result.
   - The agent could install or update a script and confirm that it worked.
   - Violentmonkey is the best first try. It can also enable, disable and
     delete scripts. Tampermonkey needs 5.6 (in beta) to add new scripts,
     and a new connection code each time its server starts.
6. Explore a similar connection to SourceMonkey, so agents and `sm-dev` can
   work with it in a live, everyday browser without a debugging port.
   - The extension would connect out to a local server over a WebSocket,
     after the person approves the pairing once.
   - It could add collections, refresh, enable scripts, and report errors
     and which scripts ran.
   - Open question: one shared background server, or a short-lived one per
     command that opens a SourceMonkey page to connect.

## Corrections to the May survey

- Tampermonkey and ScriptCat are listed without AI features. ScriptCat's
  agent was already in beta in April 2026.
- Robomonkey is listed as an extension generator. It's also a userscript
  manager.
- Managers are described as not helping you write scripts. That's no
  longer true of Tampermonkey, Violentmonkey and ScriptCat.

## Gaps in this research

- **Reddit was unreachable**, which is the largest gap for user demand.
- The Greasy Fork forum, linux.do and the OpenUserJS site couldn't be
  read.
- Chinese-language and Android tools were only lightly covered. GitLab,
  Gitee and Codeberg weren't searched.
- GitHub limits search results, so projects with few stars could be
  missing.
- "None found" for Stay and OrangeMonkey rests on store listings and a
  single web search each.
