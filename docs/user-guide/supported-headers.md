# Supported Userscript Headers

This page lists the userscript header tags (`// @tag value`)
SourceMonkey reads, what each one does, and how it compares with
Tampermonkey (TM), Violentmonkey (VM) and Greasemonkey 4 (GM4).

For the `GM_*` APIs a script can grant, see
[Supported GM APIs](supported-GM-APIs.md).

## Status legend

| Symbol | Meaning |
|:------:|---------|
| ✅ | **Honored**: SourceMonkey reads the value and changes behavior accordingly. |
| 👁 | **Displayed only**: shown on the script page, but not acted on. |
| ⚪ | **Ignored**: accepted, but it has no effect. |

## "Also in" columns

A ✓ in the **TM / VM / GM4** columns means the tag is *documented*
on that manager's canonical reference page (URLs below). An empty
cell means the tag is not documented there. A manager may still
silently accept the line, but users can't rely on it as an official
feature.

- **TM** = Tampermonkey, [tampermonkey.net/documentation.php](https://www.tampermonkey.net/documentation.php)
- **VM** = Violentmonkey, [violentmonkey.github.io/api/metadata-block](https://violentmonkey.github.io/api/metadata-block/)
- **GM4** = Greasemonkey 4, [wiki.greasespot.net/Metadata_Block](https://wiki.greasespot.net/Metadata_Block)

Where VM acts on an undocumented tag (`@antifeature`, `@updateURL`),
the Notes column mentions it.

---

## Identity and display

| Tag | SourceMonkey | TM | VM | GM4 | Notes |
|-----|:----------:|:--:|:--:|:--:|-------|
| `@name` | ✅ | ✓ | ✓ | ✓ | Required: a script with no `@name` can't be installed. Shown as the script's name in SourceMonkey's pages and logs. |
| `@namespace` | ✅ | ✓ | ✓ | ✓ | `@namespace` and `@name` together are the script's unique identifier, as in TM, VM and GM. SourceMonkey treats two installed scripts with the same pair as copies of one script, wherever they came from. Copies of the same script are listed under **Other versions** on the script page, and enabling one disables the others (see [Duplicate scripts](using-sourcemonkey.md#duplicate-scripts-other-versions)). |
| `@version` | ✅ | ✓ | ✓ | ✓ | Shown on the script page, and compared with the `@version` at `@updateURL` or `@downloadURL` (see [Updates](#updates)). |
| `@description` | 👁 | ✓ | ✓ | ✓ | Shown on the script page. |
| `@author` | ⚪ | ✓ |   |   | Not in VM's or GM4's documented tags. |
| `@copyright` | ⚪ | ✓ |   |   | Documented only by TM. |
| `@homepage` / `@website` / `@source` | ⚪ | ✓ |   |   | TM treats these as aliases for `@homepageURL`. |
| `@homepageURL` | ⚪ | ✓ | ✓ |   | The canonical form. Links the "home" icon in TM/VM's script list. |
| `@supportURL` | ⚪ | ✓ | ✓ |   | Links the "?" icon in TM/VM's script list. |
| `@icon` | ✅ | ✓ | ✓ | ✓ | The icon shown beside the script in SourceMonkey's pages, in place of the site's favicon. Takes the same URLs as `@require`: see [`@require`, `@resource` and `@icon` URLs](#require-resource-and-icon-urls). |
| `@iconURL` / `@defaulticon` | ✅ | ✓ |   |   | TM's aliases of `@icon`. When a script has more than one, `@icon` comes first, then `@iconURL`, then `@defaulticon`. |
| `@icon64` / `@icon64URL` | ✅ | ✓ |   |   | TM's 64×64 icon. Used only when the script has none of the tags above, since SourceMonkey shows icons at 16×16. |
| `@tag` | ⚪ | ✓ (5.0+) | ✓ |   | Labels that TM and VM use to organize scripts in their dashboards. |
| `@antifeature` | ⚪ | ✓ |   |   | Declares ads, tracking or similar in the script. Greasy Fork shows it, and VM shows it on its install page. |
| `@license` | ⚪ |   |   |   | Not documented by TM, VM or GM4. Script sites such as Greasy Fork and OpenUserJS show it. |

---

## URL matching

These tags can repeat, and order doesn't matter. A script needs at
least one `@match` or `@include`. It runs on a page when at least one
`@match` or `@include` matches the page's URL and no `@exclude` does.

| Tag | SourceMonkey | TM | VM | GM4 | Notes |
|-----|:----------:|:--:|:--:|:--:|-------|
| `@match` | ✅ | ✓ | ✓ | ✓ | A match pattern: see [`@match` patterns](#match-patterns). |
| `@include` | ✅ | ✓ | ✓ | ✓ | A glob or a `/regex/`: see [`@include` and `@exclude` patterns](#include-and-exclude-patterns). |
| `@exclude` | ✅ | ✓ | ✓ | ✓ | The same patterns as `@include`. An `@exclude` match wins over any `@match` or `@include`. |
| `@exclude-match` | ⚪ |   | ✓ |   | VM-specific: an `@exclude` written as a match pattern. Not supported yet, so its patterns don't exclude anything. |

How TM and VM read the same patterns, where they differ:
[match-rules.md](../match-rules.md#compared-with-other-managers).

### `@match` patterns

A pattern has the form `<scheme>://<host><path>`, or is `<all_urls>`
for every http, https, file and ftp page.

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
  - A name ending in `.tld` matches it under any domain suffix (see
    [`.tld` hosts](#tld-hosts)).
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
patterns match.

### `@include` and `@exclude` patterns

Each pattern is a glob or a regex, matched against the whole URL,
including any `#fragment`. Matching is **case-insensitive**.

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
any public suffix, such as `google.com`, `google.de` or
`google.co.uk`, as in Tampermonkey. It works in `@match` patterns and in
`@include` and `@exclude` globs, but not in a `/regex/`.

- Public suffixes are the ones domain registries hand out names under,
  from the ICANN section of the Public Suffix List. Hosting suffixes
  like `github.io` and local names like `.lan` don't count.

---

## Execution control

| Tag | SourceMonkey | TM | VM | GM4 | Notes |
|-----|:----------:|:--:|:--:|:--:|-------|
| `@run-at` | ✅ | ✓ | ✓ | ✓ (partial) | When the script runs: see [`@run-at` values](#run-at-values) below. |
| `@inject-into` | ✅ |   | ✓ |   | VM-specific. Chooses the world the script runs in: see [`@inject-into` and `@sandbox` values](#inject-into-and-sandbox-values) below. |
| `@noframes` | ✅ | ✓ | ✓ | ✓ | Runs the script in the top frame only. Without it, a script runs in every frame whose own URL it matches, as in TM and VM: see [frames.md](../frames.md). |
| `@run-in` | ⚪ | ✓ (5.3+) |   |   | In TM, chooses which kinds of tab the script runs in, such as incognito tabs or Firefox containers. |
| `@sandbox` | ✅ | ✓ (4.18+) |   |   | TM's tag for choosing the world the script runs in: see [`@inject-into` and `@sandbox` values](#inject-into-and-sandbox-values) below. |
| `@unwrap` | ⚪ | ✓ | ✓ |   | In TM and VM, runs the script without the manager's wrapper code. SourceMonkey always runs the script inside its own wrapper, which reports the script's errors. |
| `@top-level-await` | ⚪ | ✓ | ✓ |   | In TM and VM, allows `await` at the top level of the script. Chrome can't run a userscript as a module, so SourceMonkey can't support this. |

### `@run-at` values

- `document-start`: as the page starts loading, before its DOM is
  built.
- `document-body`: once `document.body` exists.
- `document-end`: at `DOMContentLoaded`.
- `document-idle` (the default): when the page is almost loaded (just
  before `load`), or 200ms after `DOMContentLoaded` if `load` is slow.
- `context-menu`: a manual script, which never runs on page load.
  - To run it, click the SourceMonkey toolbar icon to open the
    **Active scripts** popup, and choose **Run this script** under the
    script's row. With [sm-dev](sm-dev.md), use the `menu` command.
  - Tampermonkey runs these from a right-click menu item instead.
  - See [manual-scripts.md](../manual-scripts.md) for details on
    manual scripts.
- Any other value runs at `document-idle`, with a warning in the Log
  tab and from `sm-dev validate`.

In GM4, only `document-end` is reliable, by its own docs.
See [injection.md](../injection.md#run-at-gating) for details on how
SourceMonkey times each value.

### `@inject-into` and `@sandbox` values

Both tags choose the world a script runs in. VM uses `@inject-into`,
and TM uses `@sandbox`.

| World | The script can reach | `@inject-into` values | `@sandbox` values |
|-------|----------------------|-----------------------|-------------------|
| **The page's world** | The page's DOM, and its JavaScript variables by bare name (`$`) or through `unsafeWindow` | `page`, `auto` | `raw`, `JavaScript` |
| **The isolated world** | The page's DOM only. `unsafeWindow` doesn't reach the page's variables. | `content` | `DOM` |

- With neither tag, a script runs in the page's world.
- When a script has both tags, `@inject-into` wins, except for
  `@inject-into auto`, which leaves the choice to `@sandbox`.
- In both worlds, the script's own `window` doesn't show the page's
  variables, as in TM and VM. The exception is a `@grant none` script
  in the page's world, whose `window` is the page's own.
- A script in the isolated world that uses `unsafeWindow` gets a
  warning that it can't reach the page's variables.
- TM gives `@sandbox JavaScript` a separate world only on Firefox.
- Running in the page's world has costs: the page can see and
  interfere with the script, and the page's Content Security Policy
  (CSP) applies to what the script adds to the DOM. See
  [injection.md](../injection.md#costs-of-running-in-main) for details.

See [injection.md](../injection.md#execution-world) for details on the
two worlds.

---

## GM_* API access

| Tag | SourceMonkey | TM | VM | GM4 | Notes |
|-----|:----------:|:--:|:--:|:--:|-------|
| `@grant none` | ✅ | ✓ | ✓ | ✓ | No GM APIs, and the script's `window` is the page's own. Any other `@grant` lines on the script are ignored, with a warning on its Log tab. |
| `@grant <api>` | ✅ | ✓ | ✓ | ✓ | Allows the script to call the named API, such as `GM_setValue` or `window.close`. A name SourceMonkey doesn't recognize is ignored, with a warning on the Log tab. See [Granting](supported-GM-APIs.md#granting) for details. |
| `@connect` | ✅ | ✓ | ✓ |   | Lists the hosts the script's `GM_xmlhttpRequest` calls can reach without asking: see [`@connect` values](#connect-values) below. |
| `@webRequest` | ⚪ | ✓ |   |   | An experimental TM tag that works only in TM's older Manifest V2 version. |

### `@connect` values

- `*`: any host.
- `self`: the hosts in the script's own `@match` and `@include`
  patterns, and the page's host.
- `example.com`: that host and its subdomains. It matches whole name
  parts only, so not `evilexample.com`. An IP address or a one-part
  name like `localhost` matches only itself.
- `*.example.com`: the same as `example.com`.
- A URL (`https://example.com/path`) counts as its host.

How requests are checked:

- A request to the page's own origin never needs `@connect`.
- A request to any other host that `@connect` doesn't list opens a
  prompt asking whether to allow it, as in TM. SourceMonkey remembers
  the answer for that script.
- `@connect` doesn't apply to `GM_download`, which can reach any host,
  as in TM. See
  [supported-GM-APIs.md](supported-GM-APIs.md#connect-does-not-gate-downloads).
- VM doesn't enforce `@connect` at all.
- A script that grants `GM_xmlhttpRequest` but has no `@connect` gets
  a note on its Log tab, since its requests to other sites will open
  the prompt.

See [connect-permissions.md](../connect-permissions.md) for details.

---

## External resources

| Tag | SourceMonkey | TM | VM | GM4 | Notes |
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

An absolute `file://` URL isn't accepted, and neither is TM's
`tampermonkey://vendor/` scheme.

In other managers:

- TM and GM4 need an absolute URL.
- VM reads a relative path against the URL the script was installed
  from, as SourceMonkey does for a script from the web. A relative path
  in a local script works only in SourceMonkey.

SourceMonkey downloads these files when it loads or refreshes the
script, not on each page load. Each file can be up to 2 MB.

### `@require`

- Required files run before the script's code, in the order listed,
  as in TM and VM. A URL listed twice runs once.
- The script can use the top-level functions and variables a required
  file defines.
- DevTools shows each required file separately, with its own line
  numbers.
- The URL doesn't need to end in `.js`.
- A file that isn't UTF-8 text, or is an HTML page (usually a login
  page served instead of the file), counts as a failed download.

See [requires.md](../requires.md) for details.

### `@resource`

- Each line gives a name and a URL:
  `// @resource logo https://example.com/logo.png`. The file can be of
  any type.
- `GM_getResourceText(name)` gives its text, and
  `GM_getResourceURL(name)` a `blob:` URL for it (or a `data:` URL if
  given `false` as a second argument).
- If a name is declared twice, the first one counts. TM refuses such a
  script, and VM uses the last one.
- A resource that fails to download doesn't stop the script. The
  getters then give `""`, as in TM (VM gives the URL).

See [resources.md](../resources.md) for details.

---

## Updates

SourceMonkey updates every script from the URL it was installed from.
It notices a change to a local file by the file's size and modified
time, and a change at a web URL by asking the server whether the file
changed since the last download.

`@updateURL` and `@downloadURL` can point at a newer copy elsewhere.
SourceMonkey shows what version that copy has, but never updates from
it.
See [updates.md](../updates.md).

| Tag | SourceMonkey | TM | VM | GM4 | Notes |
|-----|:----------:|:--:|:--:|:--:|-------|
| `@updateURL` | ✅ | ✓ |   | ✓ | SourceMonkey checks it for a newer `@version`, and marks the script OUTDATED when it finds one. Must be an absolute `http(s)` URL. VM reads it too, though its docs don't list it. |
| `@downloadURL` | ✅ | ✓ | ✓ | ✓ | Checked the same way as `@updateURL`. SourceMonkey never downloads the script from it, so a script can't move its own updates to a site you didn't install it from. |
| `@installURL` | ⚪ | ✓ |   |   | TM-specific. |

---

## Locale suffixes

Any tag may carry a locale suffix, such as `@name:de` or
`@description:fr`. SourceMonkey accepts them, but always shows the
value without a suffix.

---

## Hash fragments on `@require` and `@resource` URLs

A `@require` or `@resource` URL may end in a `#sha256=…` (or `md5`,
`sha1`, `sha384`, `sha512`) fragment. SourceMonkey accepts the
fragment, but doesn't check the hash yet.
TM documents the full syntax. VM and GM4 don't document these
hashes.

The script page and Log tab show these URLs without the hash.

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
- The script's header doesn't change, so the same file works when
  published.

See [Local file overrides](local-development.md#local-file-overrides)
for which directories SourceMonkey searches.

---

## Other tags

SourceMonkey accepts any other tag, and ignores it. A script can still
read it from `GM_info.scriptMetaStr`, which holds the raw header in
every manager.
