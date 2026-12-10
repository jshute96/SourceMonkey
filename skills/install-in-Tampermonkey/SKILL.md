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
  from the table.

| | Linux | macOS |
|---|---|---|
| `<open>` | `google-chrome` | `open -a "Google Chrome"` |
| `<copy>` | `xclip -selection clipboard` | `pbcopy` |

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

* `install`: Open page for user to install a new script, copying content from the clipboard
  - You need to know which script. If it's not obvious which one we're working on, ask the user.
  - You need to know if the user wants to install the raw script, or a script with a pointer to the local file. If it's not clear, ask.
  - Use `install-raw` or `install-pointer` as below to copy script contents to the clipboard.
  - Open the `new` page as above.
  - Give the user a task formatted as a checklist: "Script <name> copied to clipboard. Paste and save in the browser."

* `install-raw`: Install a copy of the raw script contents.
  - Follow instructions in `install` above.
  - To copy the script to the clipboard, use `cat <script> | <copy>`

* `install-pointer`: Install a script that dynamically loads the content from a local file.
  - Follow instructions in `install` above.
  - To copy the script to the clipboard, use `"${CLAUDE_SKILL_DIR}/scripts/convert-to-file-pointer.py" <script> | <copy>`
  - The pointer's `file://` `@require` loads only when Tampermonkey's
    "Allow access to file URLs" is on, on its `chrome://extensions`
    details page. Tell the person to check it, or the script runs with
    no body.

* `reinstall`: Redo install steps from above to update a script.
  - This works the same, but we need to give the user an additional task:
    "After saving, remove or disable the old version."

## Picking up edits to a script

* If installed with `install-pointer` (the default during development):
  the body is re-read from the local file, so the user just reloads
  the target page. **No action needed after an edit.**
  - Exception: the metadata block lives in the *installed* stub, not
    the local file, so changes to `@match`, `@grant`, `@require` etc.
    need a `reinstall`.
* If installed with `install-raw`: the full script contents were copied
  into Tampermonkey, so *any* edit needs a `reinstall` to take effect.
