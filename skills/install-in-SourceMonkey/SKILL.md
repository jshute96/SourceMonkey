---
name: install-in-SourceMonkey
description: Interact with the SourceMonkey chrome extension for installing or editing userscripts.
---

## With sm-dev: check this first

`sm-dev` can make these changes in the person's own browser and report
what happened, which opening a link can't. Use it when it's available:
`npx sm-dev` in a repo with the `sourcemonkey` dev dependency (`pnpm
sm-dev` in SourceMonkey's own repo).

1. Use `sm-dev remote list` to see whether their browser is set up. One
   listed as `not connected` is set up too: `--remote` wakes it.
2. If it isn't, ask whether to pair it with `sm-dev`. If they agree, tell
   them a connection page will open, where they can read what it allows and
   pair the browser by clicking **Allow**. Then run `sm-dev remote connect`,
   which waits up to 2 minutes for them.
   - It prints a link. Give it to them if the page doesn't open, or opens in
     the wrong browser or profile.
3. If they decline, or `sm-dev` isn't available or has no `remote` command,
   use the links in the rest of this skill.

| To do this | Use |
|---|---|
| See the scripts on the current tab | `sm-dev --remote status` |
| See the scripts on all open tabs | `sm-dev --remote tabs` |
| Find a script and its ID | `sm-dev --remote script find <name>`, or `script find https://example.com/page` for the scripts that match a page |
| List all scripts | `sm-dev --remote script list` |
| Install a script | `sm-dev --remote script install /path/file.user.js` |
| Add a directory | `sm-dev --remote collection add /path/directory` (`--allow-empty` if it has no scripts yet) |
| Pick up added, removed or renamed files | `sm-dev --remote collection update-file /path` |
| Update one collection | `sm-dev --remote collection C3 update` |

- These change the person's real browser, so only make the changes they
  asked for.
- `script install` and `collection add` act at once, with no page where the
  person reviews the script. Before installing a script neither you nor they
  wrote, read it, and tell them what it does and which sites it can connect
  to (`@connect`).
- After adding a script to a directory that has a `script_manifest.json`,
  update that file too (see
  [Manifest files](#manifest-files-script_manifestjson)).
- Report a failure's message to them. Don't retry with a link unless the
  problem is connecting.
- When to refresh is the same either way; see
  [Picking up edits to a script](#picking-up-edits-to-a-script).

## Setup for the commands

In the commands below, replace these placeholders:

- `<control-page>`: SourceMonkey's control page,
  `chrome-extension://cgeoigcimmclmhiamjicgccmojfdgkkd/collections.html`.
  The host is the extension ID. It's the same for the Chrome Web Store
  install and for unpacked builds, which set a fixed key.
- `<open>`: this system's command to open a page in Chrome, from the
  table.

| | Linux | macOS | Windows |
|---|---|---|---|
| `<open>` | `google-chrome` | `open -a "Google Chrome"` | `start chrome` |

In a file or directory path, write a space as `%20`, and percent-encode
`%`, `&`, `#` and `+`. On Windows, write a path with its drive and `/`
between its parts: `C:/Users/me/scripts`. In Git Bash, `cygpath -m <path>`
gives that form for a path such as `/c/Users/me/scripts`. Write a `^` as
`%5E` there, since `start` drops it.

If Chrome isn't found, ask the person to install it or to name the
browser that has SourceMonkey.

## Pushing a script for a quick try

Installing is for a script the person keeps. While iterating, run it
with `sm-dev start <script> --detach` instead (see the
`SourceMonkey-dev` skill): it pushes the file's text into a test
collection of the run's own, which only the run's tabs use and which
is removed when the run ends. Nothing on disk is scanned for it, so no
refresh command applies.

## Available actions

* `dashboard`: List existing scripts
  - Run `<open> "<control-page>"`

* `install`: Add a new script, pointing at an individual script's file.
  - Run `<open> "<control-page>?add=/path/file.user.js"`
  - Point the filename at the absolute path.
  - Update the manifest file if it exists (see below).

* `install-directory`: Add a directory source. SourceMonkey will add all scripts under that directory (up to two levels down).
  - Run `<open> "<control-page>?add=/path/directory"`
  - Point the filename at the absolute path.
  - If the directory has no scripts yet, like while setting up a new
    repo, add `&allow_empty` to the URL. Without it, the dialog warns
    that no scripts were found, and the person has to click **Create**
    a second time.
  - Typically run once, for the directory holding the repo's scripts.
  - This opens a **Create collection (requested from link)** dialog in
    the person's Chrome, with the directory filled in. Nothing is added
    until they click **Create**. Tell them so in these words, at the end
    of your message, where they'll see it:

    > SourceMonkey should have opened a tab in Chrome showing the
    > Create collection dialog, pre-filled with `<directory>`. **Click
    > `Create` now** to create the collection.

    Don't ask them to say when it's done, unless your next step needs
    the collection, such as `refresh-file`. Then wait for them.
  - If the directory is already a collection, the dialog says it's
    already registered, and the Create button is disabled. The person
    can click **Open** beside the message to go to that collection, and
    nothing changes.
  - After adding or removing scripts under this directory, use the
    `refresh-file` command, naming the new/removed file or the directory
    itself, so SourceMonkey picks up the change.

* `refresh-file`: Re-scan only what covers one file or directory:
  **the default refresh.**
  - Run `<open> "<control-page>?refresh_file=/abs/path"`
  - The path is a file or a directory, as an absolute path.
  - It refreshes every local collection whose scanned directory overlaps
    the path, plus any individually-added local script pointing at it.
    Overlapping collections are re-scanned whole, which notices files
    added, renamed, or deleted.
  - If the person reports an **Update file (requested from link):
    Nothing was updated** dialog saying no local collection or installed
    script covers the path, the directory was never added. Run `install-directory` for the
    repo's scripts directory, and tell them to click **Create** (see
    `install-directory`).

* `refresh-local`: Re-scan every local collection, skipping the web ones.
  - Run `<open> "<control-page>?refresh_local"`
  - Use when the change spans several unrelated local directories and
    naming one path wouldn't cover it.

* `refresh`: Re-scan **everything**, including every http(s) and GitHub
  collection.
  - Run `<open> "<control-page>?refresh"`
  - Only when you actually want remote collections re-fetched.

All three open a browser tab, so don't fire them speculatively: one
refresh once the change is complete, not one per edit. **None is needed
after editing an existing script, header included, for a page it already
runs on**; see [Picking up edits to a script](#picking-up-edits-to-a-script).

## Picking up edits to a script

SourceMonkey re-reads local script files on every page load, so for a
page the script *already* targets, the person just reloads the page. No
`refresh`, and nothing for us to do after an edit.

That covers header changes too (`@grant`, `@run-at`, `@require`,
`@match` and the rest): SourceMonkey re-reads a local script whenever
its tab comes to the front or loads, so the next reload of a page the
script already runs on uses the new header.

A refresh is needed only when the set of scripts changes (a file added,
removed or renamed), or when a script should start running on a page
where it doesn't run now (such as a `@match` added for another site).
Then `refresh-file` on the affected path is enough.

That covers local `@require` files too, including a local file
overriding a remote URL (see below): reloading the page re-reads them
as well. A `@require` actually fetched over http(s) is *not* re-checked
on reload, so editing what it points at needs a refresh.

## Local overrides for remote `@require`s

For library development, SourceMonkey **reads local files in place of
http references**. For a script run from a local file, if a file exists
under the script's own directory (or under the directory of the
collection it came from) whose path matches any suffix of the
requested `@require` host and path, that local file is read instead of 
fetching the URL. So a shared `lib/` at the top of a scripts directory is
reachable from a script nested anywhere inside it.

Extra directories can be added to the search path on SourceMonkey's
Options page.

The effect is that a script can keep its published `@require
https://…/lib/foo.js` line unchanged and still be developed against the
local `lib/foo.js`, with no path juggling between development and
publishing. Since the resolved file is local, edits to it are picked up
by a plain page reload.

## Manifest files (`script_manifest.json`)

* SourceMonkey uses `script_manifest.json` files as an alternative way to find and load userscripts.
* **Write it as an object with a `scripts` array, one entry per script,
  each with a `path` relative to the manifest's own location:**

  ```json
  {
    "scripts": [
      { "path": "sub/one.user.js" },
      { "path": "sub/two.user.js", "greasyfork": { "id": 590960 } }
    ]
  }
  ```

  A bare array (just the `scripts` value, with no wrapper) also works,
  and is what older manifests look like.

  SourceMonkey ignores every field but `path`, so a repo can keep its
  own metadata on each entry (like `greasyfork` above, recording where
  a script is published).
* SourceMonkey also ignores keys beside `scripts`, so a repo can keep
  its own lists there (shared `@require` libraries, say).
* If `script_manifest.json` exists, update it after adding a new userscript,
  following its current format.
