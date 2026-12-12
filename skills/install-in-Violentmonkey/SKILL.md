---
name: install-in-Violentmonkey
description: Interact with the Violentmonkey chrome extension for installing or editing userscripts.
---

## Setup for the commands

In the commands below, replace these placeholders:

- `<control-page>`: Violentmonkey's control page,
  `chrome-extension://jinjaccalgkegednnccohejagnlnfdag/options/index.html`.
  The host is the extension ID, the same for everyone and across
  versions.
- `<open>`: this system's command to open a page in Chrome, from the
  table.
- `<script>`: the script file's absolute path.
  Write a space as `%20`, and percent-encode `%`, `#` and `?`.

| | Linux | macOS | Windows |
|---|---|---|---|
| `<open>` | `google-chrome` | `open -a "Google Chrome"` | `start chrome` |

- On Windows, write a path with its drive and `/` between its parts:
  `C:/Users/me/x.user.js`. In Git Bash, `cygpath -m <path>` gives that
  form for a path such as `/c/Users/me/x.user.js` or `/tmp/x.user.js`.
  In a `file://` URL, put a `/` before the drive, so the URL has three
  slashes: `file:///C:/Users/me/x.user.js`. Write a `^` in it as `%5E`,
  since `start` drops it.

If Chrome isn't found, ask the person to install it or to name the
browser that has Violentmonkey.

## Available actions

* `dashboard`: List existing scripts
  - Run `<open> "<control-page>#scripts"`

* `new`: Create a new script
  - Run `<open> "<control-page>#scripts/_new"`

* `install`: Open Violentmonkey's install page for a script file.
  - You need to know which script. If it's not obvious which one we're working on, ask the user.
  - You need to know if the user wants to install a copy, or have Violentmonkey track edits to the file. If it's not clear, ask. Use `install-copy` or `install-tracked` as below.
  - The file's name has to end in `.user.js`.
  - After the checklist from either one, add: "If you see a page about ways to install a local file, or only the script's source code, tell me. Violentmonkey needs a setting turned on." You can't see the page, and `<open>` succeeds either way. If they report that, see [If the install page doesn't open](#if-the-install-page-doesnt-open).

* `install-copy`: Install a copy of the script.
  - Run `<open> "file://<script>"`
  - Give the user a task formatted as a checklist: "Click Install on the Violentmonkey page that opened."

* `install-tracked`: Install the script, and reinstall it each time the file changes.
  - Run `<open> "file://<script>"`
  - Give the user a task formatted as a checklist:
    - "Click **Track external edits** on the Violentmonkey page that opened. That installs the script too."
    - "Keep that page open while we work on the script."

* `reinstall`: Update an installed script from its file.
  - Follow `install-copy` or `install-tracked` again.
  - The new version replaces the installed script that has the same
    `@name` and `@namespace`. There's nothing to clean up.
  - With `install-copy`, the button on the install page is then Reinstall.
    In the checklist, write "Click Reinstall" instead of "Click Install".
  - If the script's `@name` or `@namespace` changed, Violentmonkey adds a
    second script and keeps the old one. Give the user an additional
    task: "Remove or disable the old version."

## If the install page doesn't open

Violentmonkey can't read `file://` URLs until its "Allow access to file
URLs" setting is turned on. The setting is off by default. Until then,
the user sees one of these:

- A help page that starts "There are several methods to install or track
  edits in a local file".
- Only the script's source code. This happens when the help page is
  turned off in Violentmonkey's settings, or when the user reloads a tab
  that already shows the file.

Give the user a task formatted as a checklist:

- "Open `chrome://extensions` and click Details on Violentmonkey."
- "Turn on **Allow access to file URLs**, then tell me."

Then run the command again. If they'd rather not turn it on, they can
drag the script file onto an open Violentmonkey page to install it.

## Picking up edits to a script

* If installed with `install-tracked`: Violentmonkey reinstalls the
  script when the file changes, header included, so the user just
  reloads the target page. **No action needed after an edit**, as long as
  the install page is still open. Once it's closed, `reinstall`.
* If installed with `install-copy`: Violentmonkey doesn't read the file
  again, so *any* edit needs a `reinstall` to take effect.

## Local `@require` files

Violentmonkey doesn't load `file://` `@require`s by default, including
relative paths in a script installed from a file. The script installs
but doesn't run. Use an `https://` URL, or test the script with
`sm-dev` (see the `SourceMonkey-dev` skill).
