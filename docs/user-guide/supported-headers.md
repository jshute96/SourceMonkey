# Supported Userscript Headers

This page lists the userscript headers SourceMonkey reads and what each
one does. For scripts that also run in Tampermonkey (TM), Violentmonkey
(VM) or Greasemonkey 4 (GM4), it notes where those managers differ.

A script's headers are in a comment block at the top of the file:

```js
// ==UserScript==
// @name        Example
// @match       https://example.com/*
// @grant       GM_setValue
// ==/UserScript==
```

- The block starts with `// ==UserScript==` and ends with
  `// ==/UserScript==`.
- Each line in between is `// @<header> <value>` with the header name and
  its value.
  - Some headers, like `@noframes`, take no value.
  - Some headers, like `@match` and `@grant`, can be given more than once.

For the `GM_*` APIs a script can grant, see
[Supported GM APIs](supported-GM-APIs.md).

## Contents

- [Example pages](#example-pages)
- [How to read this page](#how-to-read-this-page)
- [Identity and display](#identity-and-display)
- [URL matching](#url-matching)
  - [`@match` patterns](#match-patterns)
  - [`@include` and `@exclude` patterns](#include-and-exclude-patterns)
  - [`.tld` hosts](#tld-hosts)
- [Execution control](#execution-control)
  - [`@run-at` values](#run-at-values)
  - [`@inject-into` and `@sandbox` values](#inject-into-and-sandbox-values)
- [`GM_*` API access](#gm_-api-access)
  - [`@connect` values](#connect-values)
- [External resources](#external-resources)
  - [`@require`, `@resource` and `@icon` URLs](#require-resource-and-icon-urls)
  - [`@require`](#require)
  - [`@resource`](#resource)
- [Updating scripts](#updating-scripts)
- [Locale suffixes](#locale-suffixes)
- [Hash fragments on `@require` and `@resource` URLs](#hash-fragments-on-require-and-resource-urls)
- [Local files in place of a declared URL](#local-files-in-place-of-a-declared-url)
- [Unsupported headers](#unsupported-headers)

## Example pages

SourceMonkey has example pages for many of these headers. Each page
runs one or more userscripts that use the headers, and shows what they
did. Sections with an example page link to it. To install the examples,
see [Example pages](supported-GM-APIs.md#example-pages) in the GM APIs
reference.

## How to read this page

Most sections have a table of headers. The **SourceMonkey** column
shows what SourceMonkey does with each header:

- ✅ **Honored**: SourceMonkey reads the value and acts on it.
- 👁 **Displayed only**: SourceMonkey shows the value on the script
  page, but doesn't act on it.
- ⚪ **Ignored**: SourceMonkey accepts the header, but it has no effect.
  A script can still read some of these from `GM_info.script`: see
  [Unsupported headers](#unsupported-headers).

A ✓ in the **TM**, **VM** or **GM4** column means the header is
documented on that manager's reference page. An empty cell means it
isn't. A manager may still accept the header, but scripts can't rely
on it. The reference pages are:

- **TM**: [tampermonkey.net/documentation.php](https://www.tampermonkey.net/documentation.php)
- **VM**: [violentmonkey.github.io/api/metadata-block](https://violentmonkey.github.io/api/metadata-block/)
- **GM4**: [wiki.greasespot.net/Metadata_Block](https://wiki.greasespot.net/Metadata_Block)

Where VM acts on an undocumented header (`@antifeature`, `@updateURL`),
the Notes column mentions it.

The text below a table describes what SourceMonkey does. Notes for
headers SourceMonkey ignores describe what they do in other managers.
**In other managers**, at the end of a section, lists where TM, VM or GM4 behave
differently. A script that runs in more than one manager shouldn't rely
on those details.

---

## Identity and display

| Header | SourceMonkey | TM | VM | GM4 | Notes |
|-----|:----------:|:--:|:--:|:--:|-------|
| `@name` | ✅ | ✓ | ✓ | ✓ | The script's name, shown in SourceMonkey's pages and logs. A script with no `@name` can't be installed. |
| `@namespace` | ✅ | ✓ | ✓ | ✓ | Together with `@name`, identifies the script. Two installed scripts with the same pair are copies of one script: see [Duplicate scripts](using-sourcemonkey.md#duplicate-scripts-other-versions). |
| `@version` | ✅ | ✓ | ✓ | ✓ | Shown on the script page, and compared with the `@version` at `@downloadURL` (see [Updating scripts](#updating-scripts)). |
| `@description` | 👁 | ✓ | ✓ | ✓ | Shown on the script page. |
| `@author` | ⚪ | ✓ |   |   | The script's author. |
| `@copyright` | ⚪ | ✓ |   |   | The script's copyright notice. |
| `@homepageURL` / `@homepage` | 👁 | ✓ | ✓ |   | The script's home page. SourceMonkey shows it as the **Homepage** link on the script page. |
| `@website` / `@source` | 👁 | ✓ |   |   | Aliases of `@homepageURL`, also shown as the **Homepage** link. When a script has more than one of these headers, `@homepage` comes first, then `@homepageURL`, `@website` and `@source`. |
| `@supportURL` | ⚪ | ✓ | ✓ |   | A page for support requests. TM and VM link it from their script lists. |
| `@icon` | ✅ | ✓ | ✓ | ✓ | The icon shown beside the script in SourceMonkey's pages, in place of the site's favicon. Takes the same URLs as `@require`: see [`@require`, `@resource` and `@icon` URLs](#require-resource-and-icon-urls). |
| `@iconURL` / `@defaulticon` | ✅ | ✓ |   |   | Aliases of `@icon`. When a script has more than one, SourceMonkey uses `@icon` first, then `@iconURL`, then `@defaulticon`. |
| `@icon64` / `@icon64URL` | ✅ | ✓ |   |   | A 64×64 icon. SourceMonkey uses it only when the script has none of the headers above, since SourceMonkey shows icons at 16×16. |
| `@tag` | ⚪ | ✓ | ✓ |   | Labels the script, for TM and VM to organize scripts in their dashboards. |
| `@antifeature` | ⚪ | ✓ |   |   | Declares ads, tracking or similar in the script. Greasy Fork shows it, and VM shows it on its install page. |
| `@license` | ⚪ |   |   |   | The script's license. Script sites such as Greasy Fork and OpenUserJS show it. |

---

## URL matching

These headers can repeat, and their order doesn't matter. A script needs at
least one `@match` or `@include`. It runs on a page when at least one
`@match` or `@include` matches the page's URL and no `@exclude` does.

| Header | SourceMonkey | TM | VM | GM4 | Notes |
|-----|:----------:|:--:|:--:|:--:|-------|
| `@match` | ✅ | ✓ | ✓ | ✓ | A match pattern: see [`@match` patterns](#match-patterns). |
| `@include` | ✅ | ✓ | ✓ | ✓ | A glob or a `/regex/`: see [`@include` and `@exclude` patterns](#include-and-exclude-patterns). |
| `@exclude` | ✅ | ✓ | ✓ | ✓ | The same patterns as `@include`. An `@exclude` match wins over any `@match` or `@include`. |
| `@exclude-match` | ⚪ |   | ✓ |   | In VM, excludes pages with a match pattern. SourceMonkey doesn't support it yet, so its patterns don't exclude anything. |

**In other managers:** TM and VM read some `@match` and `@include`
patterns differently: see
[match-rules.md](../match-rules.md#compared-with-other-managers).

### `@match` patterns

A pattern has the form `<scheme>://<host><path>`, or is `<all_urls>`
for every http, https, file and ftp page.

**Example:** [`#hash` in matching](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/headers-match-hash/headers-match-hash.html).

- **Scheme**: `http`, `https`, `file` or `ftp`, or `*` for http and
  https.
  - With no scheme (`example.com/*`), the pattern matches http and
    https.
  - A scheme containing `*` matches the schemes it fits: `http*://` is
    http and https.
  - A `file` pattern has no host, so the path follows `file://`
    directly: `file:///home/me/*`.
- **Host**: one of these, optionally followed by a `:port`.
  - `*` matches any host.
  - `*.example.com` matches example.com and all its subdomains.
    `*example.com` means the same.
  - `example.com` matches that host only.
  - A host ending in `.tld` matches that name under any public suffix
    (see [`.tld` hosts](#tld-hosts)).
  - A `*` anywhere else in the host (`www.*.com`, `example.*`) isn't
    allowed.
  - With no port, or with `:*`, any port matches.
- The host is **case-insensitive**: `Example.com` matches
  `example.com`.
- **Path**: starts with `/`. A `*` matches any text, including `/`
  and `?`.
  - The path is matched with the URL's `?query`, so
    `/search?q=*` works.
  - The URL's `#fragment` is not part of the match. To match on the
    fragment, use `@include`.
  - The path is **case-sensitive**: `/Docs/*` doesn't match `/docs/`.
  - With no path (`https://example.com`), the pattern matches only
    the site's root page.

A `@match` pattern that doesn't fit these rules is skipped, with a
warning on the script's Log tab. The script still runs where its other
patterns match. A script whose `@match` patterns are all skipped, and
that has no `@include`, is marked invalid and doesn't run.

### `@include` and `@exclude` patterns

Each pattern is a glob or a regex, matched against the whole URL,
including any `#fragment`. Matching is **case-insensitive**.

**Examples:** [Regex `@include`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/headers-include-regex/headers-include-regex.html), [`#hash` in matching](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/headers-match-hash/headers-match-hash.html).

- **Glob**: `*` matches any text. Every other character (including
  `?`) matches itself.
  - The glob has to cover the whole URL, so `*://example.com/*`
    matches all pages on example.com, while `example.com` matches
    nothing.
  - `*` alone matches every page.
- **Regex**: a pattern that starts and ends with `/` is a JavaScript
  [regular expression](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Regular_expressions).
  - It matches when it's found anywhere in the URL. Use `^` and `$` to
    match the whole URL.
  - Slashes inside it don't need escaping:
    `/^https://example\.com/(a|b)/`.
  - Flags after the closing slash (`/.../i`) aren't supported. The
    pattern is then read as a glob, which matches nothing.

### `.tld` hosts

A host ending in `.tld` (`*://www.google.tld/*`) means that name under
any public suffix, such as `google.com`, `google.de` or `google.co.uk`.
It works in `@match` patterns and in `@include` and `@exclude` globs,
but not in a `/regex/`.

- Public suffixes are the ones domain registries hand out names under,
  from the ICANN section of the Public Suffix List. Hosting suffixes
  like `github.io` and local names like `.lan` don't count.

---

## Execution control

| Header | SourceMonkey | TM | VM | GM4 | Notes |
|-----|:----------:|:--:|:--:|:--:|-------|
| `@run-at` | ✅ | ✓ | ✓ | ✓ (partial) | When the script runs: see [`@run-at` values](#run-at-values) below. |
| `@inject-into` | ✅ |   | ✓ |   | Chooses the world the script runs in: see [`@inject-into` and `@sandbox` values](#inject-into-and-sandbox-values) below. |
| `@noframes` | ✅ | ✓ | ✓ | ✓ | Runs the script in the top frame only. Without it, a script runs in every frame whose own URL it matches: see [frames.md](../frames.md). Example: [Iframes and `@noframes`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/frames/frames.html). |
| `@run-in` | ⚪ | ✓ (5.3+) |   |   | In TM, chooses which kinds of tab the script runs in, such as incognito tabs or Firefox containers. |
| `@sandbox` | ✅ | ✓ (4.18+) |   |   | Chooses the world the script runs in: see [`@inject-into` and `@sandbox` values](#inject-into-and-sandbox-values) below. |
| `@unwrap` | ⚪ | ✓ | ✓ |   | In TM and VM, runs the script without the manager's wrapper code. SourceMonkey always runs the script inside its own wrapper, which reports the script's errors. |
| `@top-level-await` | ⚪ |   | ✓ |   | In VM, allows `await` at the top level of the script. TM has a setting for this instead. Chrome can't run a userscript as a module, so SourceMonkey can't support it. |

### `@run-at` values

**Examples:** [`@run-at`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/headers-run-at/headers-run-at.html), [`@run-at context-menu`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/run-at-context-menu/run-at-context-menu.html).

- `document-start`: as the page starts loading, before its DOM is
  built. Until the page's `<head>` exists, `document.head` gives the
  `<html>` element, so `document.head.appendChild(style)` works right
  away.
- `document-body`: once `document.body` exists.
- `document-end`: at `DOMContentLoaded`.
- `document-idle` (the default): when the page is almost loaded (just
  before `load`), or 200ms after `DOMContentLoaded` if `load` is slow.
- `context-menu`: a manual script, which never runs on page load.
  - To run it, click the SourceMonkey toolbar icon to open the
    **Active scripts** popup, and choose **Manual script: Run now**
    under the script's row. With [sm-dev](sm-dev.md), use the `menu` command.
  - See [manual-scripts.md](../manual-scripts.md) for details on
    manual scripts.
- Any other value runs at `document-idle`, with a warning in the Log
  tab and from `sm-dev validate`.

See [injection.md](../injection.md#run-at-gating) for details on how
SourceMonkey times each value.

**In other managers:**

- TM runs `context-menu` scripts from a right-click menu item.
- GM4's docs say only `document-end` is reliable.

### `@inject-into` and `@sandbox` values

Both headers choose the world a script runs in.

**Examples:** [`@inject-into`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/headers-inject-into/headers-inject-into.html), [`unsafeWindow`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/unsafe-window/unsafe-window.html).

| World | The script can reach | `@inject-into` values | `@sandbox` values |
|-------|----------------------|-----------------------|-------------------|
| **The page's world** | The page's DOM, and its JavaScript variables by bare name (`$`) or through `unsafeWindow` | `page`, `auto` | `raw`, `JavaScript` |
| **The isolated world** | The page's DOM only. `unsafeWindow` doesn't reach the page's variables. | `content` | `DOM` |

- With neither header, a script runs in the page's world.
- When a script has both headers, `@inject-into` wins, except for
  `@inject-into auto`, which leaves the choice to `@sandbox`.
- In both worlds, the script's own `window` doesn't show the page's
  variables. The exception is a `@grant none` script in the page's
  world, whose `window` is the page's own.
- A script in the isolated world that uses `unsafeWindow` gets a
  warning that it can't reach the page's variables.
- Running in the page's world has costs: the page can see and
  interfere with the script, and the page's Content Security Policy
  (CSP) applies to what the script adds to the DOM. See
  [injection.md](../injection.md#costs-of-running-in-main) for details.

See [injection.md](../injection.md#execution-world) for details on the
two worlds.

**In other managers:**

- VM uses `@inject-into`, and TM uses `@sandbox`. A script can give
  both.
- TM gives `@sandbox JavaScript` a separate world only on Firefox.

---

## `GM_*` API access

| Header | SourceMonkey | TM | VM | GM4 | Notes |
|-----|:----------:|:--:|:--:|:--:|-------|
| `@grant none` | ✅ | ✓ | ✓ | ✓ | No GM APIs, and the script's `window` is the page's own. Any other `@grant` lines on the script are ignored, with a warning on its Log tab. |
| `@grant <api>` | ✅ | ✓ | ✓ | ✓ | Allows the script to call the named API, such as `GM_setValue` or `window.close`. A name SourceMonkey doesn't recognize is ignored, with a warning on the Log tab. See [Granting access to GM APIs](supported-GM-APIs.md#granting-access-to-gm-apis) for details. |
| `@connect` | ✅ | ✓ | ✓ |   | Lists the hosts the script's `GM_xmlhttpRequest` calls can reach without asking: see [`@connect` values](#connect-values) below. |
| `@webRequest` | ⚪ | ✓ |   |   | An experimental TM header for changing the page's network requests. |

### `@connect` values

**Examples:** [`@connect`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/xmlhttp-connect/xmlhttp-connect.html), [Dialog boxes](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/dialogs/dialogs.html).

- `*`: ignored. SourceMonkey asks before each new site instead, and
  you can choose **Allow all sites** in that prompt.
- `self`: the hosts in the script's own `@match` and `@include`
  patterns, and the page's host.
  - It matches those hosts exactly, not their subdomains.
- `example.com`: that host and its subdomains. It matches whole name
  parts only, so not `evilexample.com`. An IP address or a one-part
  name like `localhost` matches only itself.
- `*.example.com`: the same as `example.com`.
- A URL (`https://example.com/path`) counts as its host.

How requests are checked:

- A request to the page's own origin never needs `@connect`.
- A request to any other `http:` or `https:` host that `@connect`
  doesn't list opens a prompt asking whether to allow it.
  - SourceMonkey remembers **Allow**, **Allow all sites** and **Deny**
    for that script. **Allow once** and **Cancel** apply only to the
    requests waiting.
- You can set any site to **Ask**, **Allow** or **Deny** on the script's
  page. A site that an update adds to `@connect` can start as **Ask**.
  See
  [Network access](using-sourcemonkey.md#network-access).
- A `data:` URL never needs `@connect`, since it contacts no site.
- A request to a local file (a `file:` URL) or any other kind of URL
  is always refused.
- `@connect` doesn't apply to `GM_download`, which can reach any host.
  See [supported-GM-APIs.md](supported-GM-APIs.md#connect-does-not-gate-downloads).
- A script that grants `GM_xmlhttpRequest` but has no `@connect`, or
  only `@connect *`, gets a note on its Log tab, since its requests to
  other sites will open the prompt.

See [connect-permissions.md](../connect-permissions.md) for details.

**In other managers:**

- In TM and VM, `@connect self` also allows subdomains of the script's
  `@match` and `@include` hosts and the page's host.
- TM asks in a prompt for a host `@connect` doesn't list only if the
  script has no `@connect` or includes `@connect *`. Otherwise, it
  refuses the request without asking.
- TM doesn't check `@connect` for `GM_download` either.
- VM doesn't enforce `@connect` at all.

---

## External resources

| Header | SourceMonkey | TM | VM | GM4 | Notes |
|-----|:----------:|:--:|:--:|:--:|-------|
| `@require` | ✅ | ✓ | ✓ | ✓ | A JavaScript file that runs before the script's own code: see [`@require`](#require) below. |
| `@resource` | ✅ | ✓ | ✓ | ✓ | `@resource <name> <url>` declares a file the script can read by name with `GM_getResourceText` or `GM_getResourceURL`: see [`@resource`](#resource) below. |

### `@require`, `@resource` and `@icon` URLs

Each URL can be:

- An absolute `http://` or `https://` URL.
- A `data:` URL.
- A path relative to the script's own URL (`lib/util.js`).
  - From a script loaded from the web, the path can go up
    (`../lib/util.js`) or start at the site's root (`/lib/util.js`).
  - From a local script, the path can't go up with `..` or start with
    `/`. It can only reach files in the script's directory or its
    subdirectories.

An absolute `file://` URL isn't accepted, and neither is a
`tampermonkey://vendor/` URL.

SourceMonkey downloads these files when it loads or updates the
script, not on each page load. Each `@require` or `@resource` file can
be up to 2 MB, and an `@icon` up to 128 KB.

**In other managers:**

- TM needs an absolute URL.
- VM reads a relative path against the URL the script was installed
  from, as SourceMonkey does for a script from the web. A relative path
  in a local script works only in SourceMonkey.

### `@require`

**Example:** [`@require` scope](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/require-scope/require-scope.html).

- Required files run before the script's code, in the order listed.
  A URL listed twice runs once.
- The script can use the top-level functions and variables a required
  file defines.
- DevTools shows each required file separately, with its own line
  numbers.
- The URL doesn't need to end in `.js`.
- A file that isn't UTF-8 text, or is an HTML page (usually a login
  page served instead of the file), counts as a failed download.

See [requires.md](../requires.md) for details.

### `@resource`

**Examples:** [`GM_getResourceText` / `GM_getResourceURL`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-resource/gm-resource.html), [A `@resource` that doesn't load](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/resource-missing/resource-missing.html).

- Each line gives a name and a URL:
  `// @resource logo https://example.com/logo.png`. The file can be of
  any type.
- `GM_getResourceText(name)` gives its text, and
  `GM_getResourceURL(name)` a `blob:` URL for it (or a `data:` URL if
  given `false` as a second argument).
- If a name is declared twice, the first one counts.
- A resource that fails to download doesn't stop the script. The
  getters then give `""`.

See [resources.md](../resources.md) for details.

**In other managers:** VM uses the last of two resources with the same
name, and its getters give the URL of a resource that failed to
download.

---

## Updating scripts

SourceMonkey updates every script from the URL it was installed from.
It notices a change to a local file by the file's size and modified
time, and a change at a web URL by asking the server whether the file
changed since the last download.

`@downloadURL` can point at a copy of the script elsewhere. SourceMonkey
shows when that copy is newer, but never updates from it. When it's the
URL the script was installed from, normal updates cover it.
See [updates.md](../updates.md).

| Header | SourceMonkey | TM | VM | GM4 | Notes |
|-----|:----------:|:--:|:--:|:--:|-------|
| `@updateURL` | ✅ | ✓ |   |   | A small file, usually a `.meta.js`, with the same `@version` as the `@downloadURL`. SourceMonkey reads the version from it in place of the whole script. Without a `@downloadURL`, it's used as both, and has to be a `.user.js`. It has to be an absolute `http:` or `https:` URL. VM reads it too, though its docs don't list it. |
| `@downloadURL` | ✅ | ✓ | ✓ |   | SourceMonkey checks it for a newer `@version`, and marks the script with an OUTDATED chip when it finds one. It has to be an absolute `http:` or `https:` URL ending in `.user.js`. SourceMonkey never updates the script from it, so a script can't move its own updates to a site you didn't install it from. The script page has an Install button to install it from there as another copy. |

---

## Locale suffixes

Any header may carry a locale suffix, such as `@name:de` or
`@description:fr`. SourceMonkey accepts them, but always shows the
value without a suffix.

---

## Hash fragments on `@require` and `@resource` URLs

A `@require` or `@resource` URL may end in a `#sha256=…` (or `md5`,
`sha1`, `sha384`, `sha512`) fragment. SourceMonkey accepts the
fragment, but doesn't check the hash yet.

The script page and Log tab show these URLs without the hash.

**In other managers:** TM documents the full syntax. VM and GM4 don't
document these hashes.

---

## Local files in place of a declared URL

A published script usually points at its libraries with absolute URLs,
such as `@require https://example.com/lib/util.js`. While you edit a
local copy of the script, you usually want it to use your local copies
of those libraries too.

For a script loaded from local disk, SourceMonkey does this for you:

- For each `@require`, `@resource` and `@icon` URL, SourceMonkey looks
  for a local file whose path matches the end of the URL, such as
  `lib/util.js`.
- If it finds one, it loads that file instead of the URL.
- The script's headers don't change, so the same file works when
  published.

See [Local file overrides](local-development.md#local-file-overrides)
for which directories SourceMonkey searches.

---

## Unsupported headers

SourceMonkey accepts any other header, and ignores it. A script can
still read it:

- `GM_info.scriptMetaStr` holds the script's whole `==UserScript==`
  block, as written, in every manager.
- `GM_info.script` has the values of `@author`, `@copyright`,
  `@license`, `@homepage` and `@supportURL`.
