# Firefox

SourceMonkey's experimental Firefox version. It is the same code as the
Chrome extension, built into `dist-firefox/` with a manifest of its own.

- It needs Firefox 154 or newer.
- It isn't published anywhere. Install it from a build, as described
  below.

## Installing it

1. Run `pnpm run build`, which writes `dist-firefox/`.
2. Open Firefox's debugging page:
   - Open **Extensions and themes** from the Firefox menu, or press
     Ctrl+Shift+A (Cmd+Shift+A on macOS).
   - Click the gear button, then **Debug Add-ons**.
   - Or enter `about:debugging#/runtime/this-firefox` in the address bar.
3. Click **Load Temporary Add-on** and select `dist-firefox/manifest.json`.
   SourceMonkey's collections page opens.
4. Click **Allow user scripts** there, and accept Firefox's prompt.
5. Pin the toolbar button: click the Extensions (puzzle piece) button,
   then the gear beside SourceMonkey, then **Pin to Toolbar**.

### Allowing local files

To use scripts from local disk:

1. Right-click SourceMonkey's toolbar button and choose
   **Manage Extension**.
2. On the **Permissions and data** tab, turn on **Access local files on
   your computer**.
3. Open `file:///`, or any other local folder, in a tab. SourceMonkey can
   read local files only while at least one such tab is open
   ([why](#local-files)).
4. To keep that tab, you can pin it: right-click the tab and choose
   **Pin Tab**. It shrinks to an icon at the left of the tab bar, and
   Firefox opens it again when it restarts.

### After restarting Firefox

Firefox removes a temporary add-on when it closes, unlike Chrome, which
keeps an unpacked extension.

- Load it again with steps 2 and 3 above. Collections and settings are
  still there.
- After a new build, click **Reload** beside SourceMonkey on the debugging
  page.
- To keep it installed, it has to be signed by Mozilla. Firefox Developer
  Edition and Nightly also take an unsigned one, zipped, with
  `xpinstall.signatures.required` set to false in `about:config`.

## Limitations

- **Local scripts, directories and manifests need a local file tab open**,
  to add or update them. Without one, automatic updates skip them, and
  scripts already installed still run.
- **Local files that Firefox would download**, such as `.wasm`, can't be
  used as a `@resource`.
- **Local files can't be opened from SourceMonkey's pages.** Their
  locations are plain text, not links.
- **Inline page scripts are blocked on sites with a strict CSP** (content
  security policy), when a userscript inserts a `<script>` with its code
  inline. One with a `src` works, and so does `GM_addStyle`.
- **A script with a syntax error that the install check missed fails
  silently.** Firefox then also skips the code that would report it.
- **Syntax errors** have Firefox's wording, and may point slightly before
  the place Chrome names.
- **`sm-dev` doesn't drive Firefox.** Develop and test scripts in Chromium.

## One codebase

- `src/browser.ts` tells which browser the code runs in (`isFirefox`), by
  the scheme of the extension's own URL.
- Chrome takes its own path wherever the two differ, so a Firefox change
  doesn't affect it.
- Text a person reads names the browser through `browserName()`. The build
  rewrites the name in the HTML pages.

## The manifest

`scripts/firefox-manifest.mjs` makes it from `src/manifest.json`:

- **Background page:** Firefox has no extension service workers, so
  `background.html` runs the same module. Firefox suspends it when idle,
  as Chrome does a worker, and the same saved state brings it back
  ([worker-restart.md](worker-restart.md)).
- **`userScripts` is optional:** Firefox grants it only when the person
  accepts a prompt, from a click.
- **No `offscreen` or `favicon`:** Firefox has neither. The background page
  holds the [parse check](parse-check.md)'s frame itself.
- **Its own CSP:** Firefox's default turns `http:` requests into `https:`.

## User scripts permission

- The banner on SourceMonkey's pages has a button that asks for it
  (`user-scripts-access.ts`).
- Taking the permission away deletes the registrations and removes the
  message listener. Granting it again sets both up from scratch
  (`installPermissionListener`, `syncAfterPermissionGrant`).

## Local files

Firefox doesn't let an extension read `file:` URLs, or open one in a tab.
A content script in a page that shows a local file can read that file, and
no other. So each read loads the file in a hidden frame, in a tab the
person has open on any local file or folder (`src/file-tab-reader.ts`).

- **The frame is sandboxed**, so an HTML file's scripts don't run.
- **It is in a closed shadow root**, so the tab's own page can't reach it.
- **Userscripts don't run in it**, even ones that match `file:` pages.
- **Only a few frames load at once**, and the rest wait, since each slows
  the others down.
- **A symbolic link to a folder** loads as the folder it leads to, under
  that folder's URL.
- **A file Firefox would download** rather than show, such as `.wasm` or
  one of an unknown type, can't be read.
- **Tabs showing JSON, PDF, SVG or XML** don't count, since a frame can't
  be added there.

- **With no such tab**, reads fail with `NoFileTabError`, whose message
  says to open one.
- **The tab used is marked not to be unloaded** when memory is short. One
  unloaded already, such as an unpinned tab after a restart, counts only
  once it has been selected.
- **The collections page** shows a banner while there are local scripts and
  no such tab.
- **Automatic updates** skip local scripts then, and leave what is stored
  as it is. Having no such tab is normal, not a failure to report.
- **A local stand-in** already in use for a `@require` or `@resource` is
  kept, not replaced by the published file.
- **Modified times** come from the folder's listing, since the read itself
  has none.
- **Links to local files** are plain text, and the install page has no
  **View raw source** or **Continue to file** for one (`canOpenInTab`).
- **Capturing a local `.user.js`** leaves its tab on the file, where a web
  script's goes back or closes, since it may be the only one that can read
  files.

## Injection

- **Ports in `@match`:** Firefox accepts a pattern with a port and never
  matches it. One without matches every port. Scripts are registered
  without the port, and the wrapper's matcher checks it.
- **`#` in `@include` globs:** Firefox tests globs without the URL's
  fragment. Scripts are registered with the glob cut there, and the
  wrapper's matcher applies the whole rule.
- **Messages to pages:** the isolated world has no `runtime.onMessage`. The
  background page runs a call there that hands the message to listeners
  in `__smPushListeners` (`tab-push.ts`).
- **The isolated world** has no `chrome.runtime.id`, and its `globalThis`
  isn't `window`.

## Testing

```sh
pnpm run test:firefox
pnpm run test:firefox tests/e2e/injection.spec.ts
```

The `firefox` Playwright project runs the same specs as the
`sourcemonkey` project, in headless Firefox with temporary profiles.

Playwright changes some of Firefox's settings. The fixture sets back those
that would hide failures people meet, such as the rule that a local page
can read only its own file (`tests/fixtures/firefox-launch.ts`).

- **The browser:** `scripts/firefox-test-browser.mjs` downloads a fixed
  release into `~/.cache/sourcemonkey-test-firefox`. It never uses an
  installed Firefox.
- **The patch:** Firefox's automation leaves out extension pages and some
  tabs an extension opens. The download script changes those checks in its
  copy. Nothing that runs pages or extensions changes.
- **The launcher:** `tests/fixtures/firefox-launch.ts` makes Firefox look
  like Chromium to the specs: a handle on the background page, Chrome's
  extension URLs, and how Playwright reports pages and scrolls.
- **The open file tab:** the launcher keeps one open, so specs can read
  local files. `firefox-local-files.spec.ts` covers having none.
- **Skips:** a spec skips with `test.skip(IN_FIREFOX, why)`. Most are for
  what Firefox doesn't have or Playwright can't do in it:
  - Playwright can't answer the background page's requests, grant
    clipboard access or use CDP.
  - `install-events.spec.ts` starts Chromium itself, so the project leaves
    it out.
