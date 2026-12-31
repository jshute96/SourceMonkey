---
name: install-in-Tampermonkey
description: Interact with the Tampermonkey chrome extension for installing or editing userscripts.
---

## Setup for the commands

In the commands below, replace these placeholders:

- `<control-page>`: Tampermonkey's control page,
  `chrome-extension://dhdgffkkebhmkfjojejmpbldmpobfkfo/options.html`.
  The host is the extension ID, the same for everyone and across
  versions.
- `<open>`: this system's command to open a page in Chrome, from the
  table.
- `<copy>`: this system's command to copy its input to the clipboard,
  from the table. Only `install-paste` uses it.
- `<script>`: the script file's absolute path. In a `file://` URL,
  write a space as `%20`, and percent-encode `%`, `#` and `?`.
- `${CLAUDE_SKILL_DIR}`: the directory holding this SKILL.md. If your
  agent doesn't set it, use that directory's path.

| | Linux | macOS | Windows |
|---|---|---|---|
| `<open>` | `google-chrome` | `open -a "Google Chrome"` | `start chrome` |
| `<copy>` | `xclip -selection clipboard` | `pbcopy` | `powershell.exe -NoProfile -Command '[Console]::InputEncoding = [Text.Encoding]::UTF8; Set-Clipboard ([Console]::In.ReadToEnd())'` |

- On Windows, write a path with its drive and `/` between its parts:
  `C:/Users/me/x.user.js`. In Git Bash, `cygpath -m <path>` gives that
  form for a path such as `/c/Users/me/x.user.js` or `/tmp/x.user.js`.
  In a `file://` URL, put a `/` before the drive, so the URL has three
  slashes: `file:///C:/Users/me/x.user.js`. Write a `^` in it as `%5E`,
  since `start` drops it.
- On Linux with Wayland (`$XDG_SESSION_TYPE` is `wayland`), use
  `wl-copy` for `<copy>`.
- Before copying, check that the copy command exists (`command -v xclip`).
  If it's missing, ask the person to install it: the package is `xclip`,
  or `wl-clipboard` for `wl-copy`.
- If Chrome isn't found, ask the person to install it or to name the
  browser that has Tampermonkey.

## Available actions

* `dashboard`: List existing scripts
  Run `<open> "<control-page>#nav=dashboard"`

* `new`: Create a new script
  Run `<open> "<control-page>#nav=new-user-script+editor"`

* `install`: Open Tampermonkey's install page for a script file.
  - You need to know which script. If it's not obvious which one we're working on, ask the user.
  - You need to know if the user wants to install the raw script, or a script with a pointer to the local file. If it's not clear, ask. Use `install-raw` or `install-pointer` as below.
  - Give the user a task formatted as a checklist: "Click Install on the Tampermonkey page that opened."
  - After the checklist, add: "If you only see the script's source code, tell me. Tampermonkey needs a setting turned on." You can't see the page, and `<open>` succeeds either way. If they report that, see [If the install page doesn't open](#if-the-install-page-doesnt-open).

* `install-raw`: Install a copy of the raw script contents.
  - Follow instructions in `install` above.
  - Run `<open> "file://<script>"`
  - The file's name has to end in `.user.js`.

* `install-pointer`: Install a script that dynamically loads the content from a local file.
  - Follow instructions in `install` above.
  - Write the pointer script to `<pointer>`, a new file in a temp directory with a name ending in `.user.js`: `"${CLAUDE_SKILL_DIR}/scripts/convert-to-file-pointer.py" "<script>" > "<pointer>"`. Here `<script>` is the plain path, not percent-encoded.
    - On Windows, start the command with `python`, since running the script by its path needs a `python3` command that Windows may not have.
  - Run `<open> "file://<pointer>"`
  - `<pointer>` can be deleted once the user has installed it.

* `install-paste`: Install a copy through the clipboard, for a user who doesn't want to turn on file access.
  - Copy the script with `cat "<script>" | <copy>`, where `<script>` is the plain path.
  - Open the `new` page as above.
  - Give the user a task formatted as a checklist: "Script <name> copied to clipboard. Select all in the editor, paste and save."

* `reinstall`: Update an installed script from its file.
  - With file access on, follow `install-raw` or `install-pointer` again.
    The new version replaces the installed script that has the same
    `@name` and `@namespace`, however that one was installed.
  - The button on the install page is then Reinstall, Update or
    Downgrade, depending on the `@version`. In the checklist, write
    "Click Reinstall (or Update or Downgrade)" instead of "Click Install".
  - For `install-paste`, copy the script again, but open the `dashboard`
    page instead of `new`, since pasting into a new script adds a second
    copy. Give the user a task formatted as a checklist: "Script <name>
    copied to clipboard. Click the script's name, select all in the
    editor, paste and save."
  - If the script's `@name` or `@namespace` changed, `install-raw` and
    `install-pointer` add a second script and keep the old one. Give the
    user an additional task: "Remove the old version."

## If the install page doesn't open

Tampermonkey can't read `file://` URLs until its "Allow access to file
URLs" setting is turned on, so the tab only shows the script's source
code. The setting is off by default.

Give the user a task formatted as a checklist:

- "Open `chrome://extensions` and click Details on Tampermonkey."
- "Turn on **Allow access to file URLs**, then tell me."

Then run the command again. If they'd rather not turn it on, use
`install-paste`.

## Picking up edits to a script

* If installed with `install-pointer` (the default during development):
  the body is re-read from the local file, so the user just reloads
  the target page. **No action needed after an edit.**
  - Exception: the metadata block lives in the *installed* stub, not
    the local file, so changes to `@match`, `@grant`, `@require` etc.
    need a `reinstall`.
* If installed with `install-raw` or `install-paste`: the full script
  contents were copied into Tampermonkey, so *any* edit needs a
  `reinstall` to take effect.
