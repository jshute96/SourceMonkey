# Firefox

SourceMonkey's experimental Firefox version. It is the same code as the
Chrome extension, built into `dist-firefox/` with a manifest of its own.

- It needs Firefox 154 or newer.
- `sm-dev` and the test harness that other repos install work only with
  Chromium.
- It isn't published anywhere. See
  [Trying it](#trying-it).

## Trying it

1. Run `pnpm run build`.
2. In Firefox, open `about:debugging#/runtime/this-firefox`, click
   **Load Temporary Add-on** and select `dist-firefox/manifest.json`.
3. On SourceMonkey's collections page, click **Allow user scripts** and
   accept Firefox's prompt.
4. For local files, open `about:addons`, select SourceMonkey, and turn on
   **Access local files on your computer** under Permissions. Then keep a
   tab open on any local folder or file (see [Local files](#local-files)).

Firefox removes a temporary add-on when it closes. Installing it for good
needs a signed add-on, or Firefox Developer Edition or Nightly with
`xpinstall.signatures.required` off.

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
A content script in a tab that shows a local file can read them, so every
read runs in such a tab (`src/file-tab-reader.ts`).

- **With no such tab**, reads fail with `NoFileTabError`, whose message
  says to open one.
- **Automatic updates** skip local scripts then, and leave what is stored
  as it is. Having no such tab is normal, not a failure to report.
- **A local stand-in** already in use for a `@require` or `@resource` is
  kept, not replaced by the published file.
- **Modified times** come from the folder's listing, since the read itself
  has none.
- **Links to local files** are plain text, and the install page has no
  **View raw source** or **Continue to file** for one (`canOpenInTab`).
- **Capturing a local `.user.js`** leaves its tab open, since it may be the
  only one that can read files.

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

## Limitations

- **Inline page scripts under a strict CSP:** Firefox blocks a `<script>`
  with inline code that a userscript inserts, by `GM_addElement` or
  itself, when the page's CSP blocks inline scripts. One with a `src`
  works, and so does `GM_addStyle`.
- **A file that doesn't parse:** Firefox then injects none of the script's
  entries, including the one that reports the failure. The parse check at
  install time still finds it.
- **Local files** need an open tab, as described above.
- **Syntax errors** have Firefox's wording, and it can blame the token
  before the one Chrome names.

## Testing

```sh
pnpm run test:firefox
pnpm run test:firefox tests/e2e/injection.spec.ts
```

The `firefox` Playwright project runs the same specs as the
`sourcemonkey` project, in headless Firefox with temporary profiles.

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
