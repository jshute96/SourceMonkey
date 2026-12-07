# Supported `GM_*` / `GM.*` APIs

This page lists the `GM_*` and `GM.*` APIs SourceMonkey supports,
what each one does, and how it compares with Tampermonkey (TM),
Violentmonkey (VM) and Greasemonkey 4 (GM4).

- For the headers, including `@grant` and `@connect`, see
  [Supported headers](supported-headers.md).
- See [GM-APIs.md](../GM-APIs.md) for how the APIs are built, and
  [GM-API-strategy.md](../GM-API-strategy.md) for why.

## Status legend

| Symbol | Meaning |
|:------:|---------|
| ✅ | **Supported**: a script that grants the API can call it. |

The APIs SourceMonkey doesn't support are listed under
[Not supported](#not-supported).

## Granting

A script declares the APIs it uses with `@grant`:

```js
// @grant GM_setValue
// @grant GM.getValue       // GM4 form, the same API
// @grant unsafeWindow
```

- Granting either the `GM_x` or the `GM.x` form allows both:
  `GM_setValue` and `GM.setValue`.
  - The tables below list each API by its `GM_` name. The `GM.` form
    has the same name, except for two whose capitalization differs:
    - `GM_xmlhttpRequest` is `GM.xmlHttpRequest`.
    - `GM_getResourceURL` is `GM.getResourceUrl`.
- Every `GM.` form returns a Promise, as in GM4 and TM. The `GM_` form
  returns its value directly.
  - `GM.addStyle` and `GM.addElement` return the element, and
    `GM.openInTab` returns its control object. Each of these values has
    a `then` on it, so it works both as the value and as a Promise, as
    in VM.
- `@grant none` and no `@grant` line both give the script no `GM_*`
  APIs. They differ in what the script's `window` is, as in TM and VM:
  - With `@grant none`, `window` is the page's own `window`, so the
    page can see what the script sets on it.
  - With no `@grant` line, `window` is the script's own sandbox, as for
    a script that grants APIs. The page's variables are still
    reachable through `unsafeWindow`.
- A name SourceMonkey doesn't recognize (e.g. TM-only `GM_audio`, or a typo
  like `GM_setvalue`) is ignored. Calling it throws a `ReferenceError`,
  and the script's Log tab names the unknown grant.

---

## Always available

These need no `@grant`, and every script has them, including
`@grant none` scripts.

| API | Status | TM | VM | GM4 | Notes |
|-----|:------:|:--:|:--:|:--:|-------|
| `GM_info` | ✅ | ✓ | ✓ | ✓ | Information about the script and SourceMonkey: see [`GM_info` fields](#gm_info-fields) below. |
| `unsafeWindow` | ✅ | ✓ | ✓ |   | The page's own `window`. Works without a grant: see [`unsafeWindow`](#unsafewindow) below. |
| `cloneInto` / `exportFunction` / `createObjectIn` | ✅ | ✓ | ✓ |   | Firefox's helpers for passing values into the page. Chrome doesn't need them, so they pass their values through, as in TM and VM. |
| `exports` / `module` / `define` | ✅ | ✓ | ✓ |   | Defined as `undefined`, as in TM and VM, so libraries loaded with `@require` set their global variables. See [Module names](#module-names) below. |

### `GM_info` fields

- `GM_info.script` has the script's `name`, `version`, `namespace`,
  `description`, `matches`, `includes`, `excludes`, `grant` and
  `runAt`.
  - `grant` lists each granted API by its `GM_` name, so
    `@grant GM.setValue` shows up as `GM_setValue`. TM and VM list the
    `@grant` lines as written.
- `GM_info.scriptMetaStr` is the script's whole `==UserScript==` header,
  as written.
- `GM_info.scriptHandler` is `"SourceMonkey"`, and `GM_info.version`
  is SourceMonkey's version.
- `GM_info.uuid` is the id SourceMonkey stores the script under.
- Code in a script's `@require` files can read `GM_info` too.

**Tip:** To see the whole object, install the
[`GM_info` example script](../../userscripts/examples/gm-info/gm-info.user.js)
and open its [example page](https://jshute96.github.io/SourceMonkey/userscripts/examples/gm-info/gm-info.html).
That page shows the live `GM_info` from each running manager.
When more than one manager is running the script, the page compares
their `GM_info` values in a table.

### `unsafeWindow`

- `unsafeWindow` is the page's own `window`. Reading, writing and
  calling through it reach the page's own variables and functions.
- Unless the script has `@grant none`, its own `window` is a separate
  sandbox, so `unsafeWindow === window` is `false`, as in TM and VM on
  Chrome. With `@grant none`, `window` is the page's own `window`.
- **A script can use `unsafeWindow` without granting it.** Neither TM
  nor VM requires the grant, so many scripts never declare it.
  `GM_info.script.grant` still lists only the declared grants.
- A script that asks for the isolated world (`@inject-into content` or
  `@sandbox DOM`) can't reach the page's variables, even through
  `unsafeWindow`, and SourceMonkey logs a warning. See
  [`@inject-into` and `@sandbox` values](supported-headers.md#inject-into-and-sandbox-values).

### Module names

`exports`, `module` and `define` are names that module systems (such
as Node.js and RequireJS) provide. Many JavaScript libraries check for
them when they load:

- If the names are there, the library registers itself with that
  module system.
- If not, the library sets a global variable instead, such as `_` for
  Lodash.

SourceMonkey defines these names as `undefined` in every script, as TM
and VM do. So a library loaded with `@require` always sets its global
variable for the script to use, even on a page that has its own module
system.

- A script can refer to these names without an error.
- If the page has its own `define`, the script can use it through
  `unsafeWindow.define`.
- A script can assign to these names or declare its own.

---

## Non-GM grants

<!-- Heading kept free of backticks and `_`: GitHub keeps the
     underscore in the slug, so "Non-`GM_*` grants" would anchor as
     `#non-gm_-grants` and every link below would 404. -->

Tampermonkey's `@grant` accepts these names outside the `GM_*` /
`GM.*` pattern. TM rejects any other (`window.open`, `window.alert`,
…). GM4 has none of the `window.*` grants.

| Grant | Status | TM | VM | GM4 | Notes |
|-------|:------:|:--:|:--:|:--:|-------|
| `none` | ✅ | ✓ | ✓ | ✓ | No GM APIs, and the script's `window` is the page's own. Any other `@grant` lines on the script are ignored, with a warning on its Log tab. `GM_info` still works. |
| `unsafeWindow` | ✅ | ✓ | ✓ |   | Optional: see [`unsafeWindow`](#unsafewindow) above. |
| `window.onurlchange` | ✅ | ✓ |   |   | Reports URL changes in a single-page app. VM doesn't support it. See [`window.onurlchange`](#windowonurlchange) below. |
| `window.close` | ✅ | ✓ | ✓ (2.6.2+) |   | Closes the tab the script runs in. See [`window.close` / `window.focus`](#windowclose--windowfocus) below. |
| `window.focus` | ✅ | ✓ | ✓ (2.12.10+) |   | Brings the tab the script runs in to the front. See [`window.close` / `window.focus`](#windowclose--windowfocus) below. |

Any other name is ignored, like any other unrecognized `@grant`.

### `window.close` / `window.focus`

Both give the script its own `window.close` and `window.focus`, which
SourceMonkey carries out. The browser restricts the page's versions.

- `window.close()` closes **this** tab. The page's own call works only
  for a tab that page code opened with `window.open`.
  - SourceMonkey won't close the last open tab, since that would quit
    the browser. TM refuses it too.
- `window.focus()` brings **this** tab to the front: it selects the tab
  in its window and raises the window, restoring it first if it was
  minimized. The page's own call does nothing for a background tab.
  - Whether the window comes forward is up to the desktop's window
    manager. Some Linux desktops flash the taskbar entry instead.
    Selecting the tab works regardless.
- Both take no arguments and return `undefined` at once. The tab
  changes shortly after, so the tab may not have closed yet when the
  next statement runs.
- The replacement is on the granting script's own `window`
  (`window.close()`, `self.close()`, bare `close()`). The page's own
  `window.close` and `window.focus` don't change, so a site can't tell
  that a script has the grant.
- **Scripts in the isolated world share the grant.** All of them share one
  isolated world, so if one script there grants `window.close`, the
  others on the same page can call it too. TM keeps the grant to the
  one script. In the page's world, each script has its own.
- A refused close or focus is logged to the page console and to the
  script's Log tab.

### `window.onurlchange`

How a script uses it:

- `window.onurlchange === null` when the grant took effect, and
  `undefined` when it didn't. That's TM's documented feature test.
- `window.addEventListener('urlchange', handler)` adds a handler. The
  handler receives a plain `{ url }` object with the new absolute URL,
  as in TM. It isn't a DOM `Event`.
- `window.onurlchange = fn` sets a handler too. It runs in order with
  the `addEventListener` handlers. Setting it to `null` removes only
  that handler.
- `removeEventListener('urlchange', handler)` removes a handler.

What fires it, matching Tampermonkey 5.5.0:

| Event | Fires? |
|-------|:------:|
| `history.pushState` | ✅ |
| `history.replaceState` | ✅ |
| back / forward within the same page | ✅ |
| fragment change (`location.hash = …`) | ✅ |
| `history.replaceState` to the *same* URL | ✅ (as in TM) |
| initial page load | ❌ (handle the starting URL directly, then listen, as TM's own examples do) |
| loading a new page, or a reload | ❌ (the script runs again on the new page) |
| navigation in a frame, seen from the top frame | ❌ (each frame gets only its own events, as in TM) |

Differences from TM:

- Once one script on a page grants `window.onurlchange`, other
  SourceMonkey scripts on that page can use it too. TM keeps the grant
  to the one script.
- The event arrives shortly after the URL changes, not during the
  `pushState` call. TM's is delayed too.

See [GM-APIs.md](../GM-APIs.md#windowonurlchange) for details.

---

## Logging

| API | Status | TM | VM | GM4 | Notes |
|-----|:------:|:--:|:--:|:--:|-------|
| `GM_log` | ✅ | ✓ | ✓ | ✓ | Logs to the page console like `console.log`, prefixed with `[SourceMonkey:<id>]`, where `<id>` is `GM_info.uuid`, and to the script's Log tab as text. In the console, `%c` / `%o` formatting and DevTools object inspection still work. |

---

## Storage

Each script has its own stored values: `GM_listValues` from one script
never returns another script's keys.

**Stored values keep their type.** TM and VM accept only values JSON
can represent. SourceMonkey also stores these, and they come back as
themselves on the next page load:

- `Date`, `RegExp`, `Map`, `Set` and `Error`
- `undefined`, `NaN`, `±Infinity`, `-0` and `BigInt`
- typed arrays, `ArrayBuffer` and `DataView`

Class prototypes, `Blob` / `File` and shared references aren't kept,
and a circular reference throws. See
[GM-APIs-storage.md](../GM-APIs-storage.md) for details.

| API | Status | TM | VM | GM4 | Notes |
|-----|:------:|:--:|:--:|:--:|-------|
| `GM_setValue` | ✅ | ✓ | ✓ | ✓ | Saves a value. `getValue` on the same page sees it at once, and it's saved in the background soon after. |
| `GM_getValue` | ✅ | ✓ | ✓ | ✓ | Returns a value, or `defaultValue` for a key that isn't set. |
| `GM_deleteValue` | ✅ | ✓ | ✓ | ✓ | Deletes a value. Saved like `setValue`. |
| `GM_listValues` | ✅ | ✓ | ✓ | ✓ | Returns the keys that are set. |
| `GM_getValues` | ✅ | ✓ | ✓ |   | Returns multiple values. See [Storage calls](#storage-calls) below. |
| `GM_setValues` | ✅ | ✓ | ✓ |   | `setValue` for each key of the object. A value that can't be stored throws before any of them is saved. |
| `GM_deleteValues` | ✅ | ✓ | ✓ |   | `deleteValue` for each key in the array. Anything but an array is ignored, as in TM. |
| `GM_addValueChangeListener` | ✅ | ✓ | ✓ |   | Calls `cb(key, oldValue, newValue, remote)` when a value changes. See [Storage calls](#storage-calls) below. |
| `GM_removeValueChangeListener` | ✅ | ✓ | ✓ |   | Removes a listener, given the id `add…` returned. |

### Storage calls

`GM_getValues` takes one of:

- An array of keys. It returns an object with the ones that are set.
- An object of `{ key: default }`. It returns every key, with the
  default for one that isn't set.
- Nothing. It returns all values, as in TM.

`GM_addValueChangeListener` calls its listener:

- For a change in the same tab, with `remote` set to `false`.
- For a change from another tab, with `remote` set to `true`.
- Not for a write that changes nothing, such as setting the same
  number again or deleting a key that isn't set, as in TM.
- For every `setValue` of an object, even one equal to the old value.
  TM and VM skip that call.

### Storage caveats

- A write reaches the script's other tabs shortly after, not at once.
  A page loaded after the write always sees it.
- If SourceMonkey doesn't respond within 10 seconds when a page loads,
  no script runs, and the page console shows why. A script
  that uses stored values also doesn't run when its values can't be
  read. Reload to try again.
- Userscripts aren't isolated from each other: one script could change
  another script's stored values.

---

## DOM injection

The page's Content Security Policy (CSP) doesn't apply to elements
these calls add, so they work even on pages with a strict
`script-src 'self'`, as in Tampermonkey. A `<style>` or `<script>` the
script appends itself (`document.head.appendChild(…)`) belongs to the
page, and the page's CSP applies to it.

| API | Status | TM | VM | GM4 | Notes |
|-----|:------:|:--:|:--:|:--:|-------|
| `GM_addStyle` | ✅ | ✓ | ✓ |   | Adds a `<style>` to `document.head` (or to `document.documentElement` before there's a head), and returns it. |
| `GM_addElement` | ✅ | ✓ | ✓ |   | Creates an element and adds it to the page. See [`GM_addElement`](#gm_addelement) below. |

### `GM_addElement`

- `GM_addElement(parent, tag, attrs?)` adds the element to `parent`.
- `GM_addElement(tag, attrs?)` picks the parent by tag, as VM does:
  - `script`, `style`, `link`, `meta`, `title` and `base` go in
    `<head>`.
  - Every other tag goes in `<body>`.
  - TM puts every tag in `<head>`, so `GM_addElement('p', …)` ends up
    in different places in the two managers.
- `attrs` sets the element's attributes.
  - `textContent` in `attrs` sets the element's text.
  - An attribute set to `false` is left out, and one set to `true` is
    set to `""`.
  - `innerHTML` isn't read from `attrs`. Set it on the returned
    element instead.
- Returns the element.

---

## Clipboard

| API | Status | TM | VM | GM4 | Notes |
|-----|:------:|:--:|:--:|:--:|-------|
| `GM_setClipboard` | ✅ | ✓ | ✓ |   | Copies text to the clipboard. Returns a Promise, so a script can wait for the copy; TM's `GM_setClipboard` returns `undefined`. Only plain text is supported, so the `type` argument is ignored. The copy can fail when the page doesn't have focus. |

---

## XHR

| API | Status | TM | VM | GM4 | Notes |
|-----|:------:|:--:|:--:|:--:|-------|
| `GM_xmlhttpRequest`<br>`GM.xmlHttpRequest` (case is different) | ✅ | ✓ | ✓ | ✓ | Sends an HTTP request to the page's own site, or to other sites as `@connect` and the user allow, with the user's cookies. Returns `{ abort }`. The `GM.` form returns a Promise of the response, with `abort` on it. The response comes back in pieces, with progress events, and has no size limit. |

### XHR details object

`GM_xmlhttpRequest(details)` takes these fields:

| Field | Notes |
|-------|-------|
| `method` | Default `GET`. |
| `url` | Required. A `URL` object works too. A relative URL is read relative to the page, as in TM and VM. Without one, the error goes to `onerror` when it's given (as in VM), and is thrown otherwise. |
| `headers` | An object of headers to send. Any header works, including ones the browser normally forbids a script to set: see [Forbidden headers](#forbidden-headers). |
| `data` | The body, in any form XMLHttpRequest's `send()` takes: a string, `FormData`, `URLSearchParams`, `Blob` / `File`, `ArrayBuffer`, a typed array or `DataView`. Anything else is sent as `String(data)`. The Content-Type follows from the body unless `headers` sets one. |
| `binary` | `true` sends a string `data` as bytes, one per character (its low 8 bits). |
| `timeout` | Milliseconds. Aborts the request and calls `ontimeout`. |
| `responseType` | `text` (default), `json`, `blob`, `arraybuffer`, `document` or `stream`. With `stream` (as in TM), `response` is a `ReadableStream` of the body's bytes, from `onloadstart` on. |
| `overrideMimeType` | Its charset decodes the text in place of the response's. (`text/plain; charset=x-user-defined` gives one character per byte, for reading binary data from `responseText`.) Its type is also the `blob`'s type, and picks how a `document` is parsed. |
| `context` | Any value. Every response object has it as `context`. |
| `nocache` / `revalidate` | TM's: `nocache` skips the browser's cache, and `revalidate` checks a cached copy with the server first. |
| `redirect` | TM's: `'error'` makes a redirect fail the request with `onerror`. Any other value follows redirects. |
| `anonymous` | `true` sends the request without the user's cookies. Default `false`: see [Credentials](#credentials). |
| `onload`, `onerror`, `ontimeout`, `onabort` | Final callbacks: exactly one of them runs. |
| `onloadstart` | Runs when the request starts, with `readyState: 1`. |
| `onreadystatechange` | Runs at `readyState` 2 (headers received), 3 (body arriving) and 4 (just before the final callback), as with XMLHttpRequest. |
| `onprogress` | Runs for each piece of the body, with `lengthComputable`, `loaded` and `total` beside the response fields. For text, `responseText` is the text so far. |
| `onloadend` | Runs after the final callback, with the same object. |

- A callback that throws shows on the script's Log tab, like any other
  uncaught error in the script.
- TM's `cookie`, `fetch`, `proxy`, `cookiePartition`, `user`,
  `password` and `upload` fields aren't supported.
- `GM.xmlHttpRequest` resolves with the response on `onload`. It
  rejects with the object that `onerror`, `ontimeout` or `onabort` gets.
  The callbacks in `details` run too.

### XHR response shape

For `responseType: 'text'` (default) and `'json'`:

| Field | Notes |
|-------|-------|
| `status` | HTTP status number. |
| `statusText` | HTTP status text. |
| `responseURL` / `finalUrl` | Final URL after redirects. |
| `responseText` | The body as text, decoded with `overrideMimeType`'s charset, else the response's, else UTF-8. JSON is always UTF-8. |
| `response` | Same as `responseText` for `text`. The parsed value for `json`, or `null` if the body isn't valid JSON. |
| `responseHeaders` | The headers as `Name: value` lines, each ending in `\r\n`, as in TM and VM. |
| `readyState` | `4` (done) in the final callbacks, 1 to 3 in the earlier ones. |

Other response types:

- `blob`, `arraybuffer` and `document`: `response` is the `Blob`,
  `ArrayBuffer` or `Document`. `responseText` is empty, except for
  `document`.
- `stream`: `response` is the `ReadableStream` in every callback, and
  `responseText` is empty. The stream closes when the body is done. On
  a failure, reading it throws the error. Cancelling it aborts the
  request.

Failed requests:

- `ontimeout` and `onabort` get `readyState: 4`, `status: 0`, an empty
  `statusText`, `responseText` and `responseHeaders`, and
  `response: null`. `finalUrl` is as far as the request got.
- `onerror` gets the same, plus `error`, which describes what went wrong.
- After `abort()`, `onreadystatechange` doesn't run, as in TM.
  `onabort` runs after `abort()` returns.

### `@connect` gating

A request can go to the page's own site (the same scheme, host and
port), or to a host its `@connect` lines allow. See
[`@connect` values](supported-headers.md#connect-values) for how to
write them.

For any other host, SourceMonkey asks the user in a prompt, as TM
does:

- **Allow once** or **Cancel** applies only to the requests waiting.
  The next request asks again. Closing the prompt counts as **Cancel**.
- **Allow** (that site), **Allow all sites** and **Deny** last until
  the user resets them under **Network access** on the script's page,
  or removes the script.
- A request whose prompt gets no answer in 4 minutes fails, and the
  prompt closes. A script can have at most 3 prompts open at once.

A refused request calls `onerror`, with an error that explains why.

A script that grants `GM_xmlhttpRequest` but has no `@connect` gets a
note on its Log tab, since its requests to other sites will open the
prompt.

See [connect-permissions.md](../connect-permissions.md) for details.

### Credentials

- Requests carry the user's cookies for the target site by default, as
  in Tampermonkey and Violentmonkey. Reading another site as the
  signed-in user is the main reason to use `GM_xmlhttpRequest`.
- `SameSite=Lax` and `SameSite=Strict` cookies are sent too.
- `anonymous: true` sends a request without cookies or saved HTTP
  logins.
- On a few sites that Chrome doesn't let extensions access (such as
  the Chrome Web Store), a request with cookies can fail where one
  without them works. Use `anonymous: true` there.

See [GM-APIs.md](../GM-APIs.md#gm_xmlhttprequest) for details on how
cookies are handled.

### Forbidden headers

The browser normally refuses to let a script set some request headers.
The web standards call them *forbidden request headers*. They include
`Origin`, `Referer`, `Cookie`, `Host`, `User-Agent`, `Content-Length`,
`Accept-Encoding`, and all headers starting with `Sec-` or `Proxy-`.

- `GM_xmlhttpRequest` sends them anyway: set them in `headers` like
  any other header.
  - A wrong value can break the request, such as a wrong
    `Content-Length`.
- `Sec-Fetch-Site` tells a server whether a request came from its own
  pages. A request from an extension always sends `none`, which no
  page can send.
  - Some sites refuse API requests that don't come from their own
    pages. To reach those, the script sets
    `'Sec-Fetch-Site': 'same-origin'`.
  - SourceMonkey never sets this header on its own, since it gets
    around a check the site added on purpose. A script can send it
    only to hosts that `@connect` or the user allowed.
- `Origin` is left out by default. Otherwise it would show
  `chrome-extension://<id>`, which tells the site nothing useful and
  shows that the user runs SourceMonkey. A script can set its own.
- A `Cookie` header the script sets replaces the browser's own cookies
  for that request. A script can use it to send a different login, or
  none.

See [xhr-header-surgery.md](../xhr-header-surgery.md) for details on
how SourceMonkey sets these headers, and its limits.

### What `@connect` grants

- `@connect <host>` lets the script act as the signed-in user on that
  host, not just read pages from it. `@connect *`, or answering the
  prompt with **Allow**, gives the same for every host. The prompt and
  the **Network access** tooltip on the script's page both explain
  this.
- A redirect to a host `@connect` doesn't allow still sends that
  request, with the user's cookies. The script can't read the
  response, but the request reaches that host.

### XHR caveats

- An HTTP error status (404, 500, …) calls `onload` with that status,
  as with XMLHttpRequest. Only a failure to reach the server calls
  `onerror`, such as a name that doesn't resolve or a refused
  connection.
- There's no upload progress (`upload.onprogress`).
- Two requests to the same URL at the same time each send only their
  own `headers`.
- A redirect doesn't carry the headers the script set. A `Cookie` the
  script set isn't sent there, so the user's own cookies go to the
  redirect target instead.
- If SourceMonkey can't set the forbidden headers a request asks for,
  the request fails rather than going out without them.
- There's no default `timeout`, as in TM and VM. But a request fails
  with `onerror` when the server sends no response headers within 2
  minutes, or sends nothing at all within 5 minutes. A download that
  has started can take as long as it needs.
- Closing the tab cancels its requests.

---

## Notifications

| API | Status | TM | VM | GM4 | Notes |
|-----|:------:|:--:|:--:|:--:|-------|
| `GM_notification` | ✅ | ✓ | ✓ |   | Shows a system notification. See [Notification call shape](#notification-call-shape) below. |

### Notification call shape

- `GM_notification(details, ondone?)`: TM's current form.
- `GM_notification(text, title?, image?, onclick?)`: the older form.
- Returns a Promise of the notification's id.

### Details fields

- `text` (required), `title`, `image`, `timeout` (milliseconds before
  the notification closes), `silent` and `tag`.
- `details.onclick` runs when the user clicks the notification. It can
  run before `ondone`.
- `details.ondone` (or the `ondone` argument) runs when the
  notification closes.
- Without `image`, the notification shows SourceMonkey's icon.

### Notification caveats

- The operating system has to allow Chrome's notifications.
- If the tab that showed the notification closes before the user
  clicks or dismisses it, `onclick` and `ondone` never run.
- A click can also be lost if SourceMonkey restarts in the background
  while the notification is showing. The notification itself
  stays on screen.

---

## Tabs

| API | Status | TM | VM | GM4 | Notes |
|-----|:------:|:--:|:--:|:--:|-------|
| `GM_openInTab` | ✅ | ✓ | ✓ |   | Opens a URL in a new tab, and returns an object for controlling it. See [Open-in-tab call shape](#open-in-tab-call-shape) below. |
| `GM_getTab` | ✅ | ✓ |   |   | Gets this script's data for the current tab. See [Per-tab data](#per-tab-data) below. |
| `GM_saveTab` | ✅ | ✓ |   |   | Saves this script's data for the current tab. |
| `GM_getTabs` | ✅ | ✓ |   |   | Gets this script's data for every tab that has some, by tab id. |

### Open-in-tab call shape

- `GM_openInTab(url, options?)` takes these options:
  - `active`: `true` switches to the new tab.
  - `loadInBackground`: the opposite of `active`.
  - `insert`: `true` puts the new tab next to the current one. Chrome
    treats this as a hint, so the exact position isn't guaranteed.
- `GM_openInTab(url, loadInBackground)` is TM's older form.
- The returned object has `close()`, `closed` and `onclose`.
  - `onclose` runs when the tab closes, whether the user closed it,
    the script called `close()`, or something else closed it.
  - `GM.openInTab` returns the same object, which also works as a
    Promise of itself.
- If the tab that opened them closes, the new tabs stay open (as in
  TM and VM), and their `onclose` doesn't run.

### Per-tab data

- `GM_getTab(callback)` calls `callback(tab)` with this script's
  object for the tab it runs in, or `{}` if nothing was saved there.
- `GM_saveTab(tab, callback?)` saves a shallow copy of `tab`, and calls
  `callback()` once it's saved.
- `GM_getTabs(callback)` calls `callback(tabs)`, where `tabs` is
  `{ [tabId]: tab }` for each tab where the script called `GM_getTab`
  or `GM_saveTab`.
- Without a callback, each returns a Promise of the same value. That's
  what the `GM.` forms do.
- The data stays through navigation and reloads in the tab. It's
  deleted when the tab closes or the browser quits.
- Frames share their tab's data.
- The data is saved as JSON, so values JSON can't hold, such as
  functions and `undefined`, are dropped.

---

## Downloads

| API | Status | TM | VM | GM4 | Notes |
|-----|:------:|:--:|:--:|:--:|-------|
| `GM_download` | ✅ | ✓ | ✓ |   | Saves a file to the browser's download folder. See [Download call shape](#download-call-shape) below. |

### Download call shape

- `GM_download(details)`, where `details` has
  `{ url, name, headers, saveAs, timeout, onload, onerror, onprogress, ontimeout, onabort }`.
- `GM_download(url, name)` is TM's short form.
- `url` is required; without one, the call throws. A relative URL is
  read relative to the page, as in TM.
- `name` is optional (TM requires it). Without it, the browser picks
  the file name from the URL or the server's response.
- `name` can include folders (`pics/cat.png`), under the download
  folder. An absolute path or a `..` is refused.
- `onabort` is SourceMonkey's own addition: see
  [Download callbacks](#download-callbacks).
- `GM_download` returns `{ abort() }`.
- `GM.download` returns a Promise, with `abort` on it, as in TM.
  - It resolves with what `onload` gets.
  - On a failure, including `abort()`, it rejects with what `onerror`
    or `ontimeout` gets. If the script passed that callback, the
    Promise resolves with the callback's argument instead, as in TM.

### Download transports

| URL | How it's downloaded | What works |
|-----|---------------------|------------|
| `http:` / `https:` | Chrome's download manager | Everything: the `saveAs` dialog, `headers`, `timeout`, progress, and Chrome's warnings for dangerous files. |
| `blob:` / `data:` | A download link clicked in the page | `saveAs`, `headers`, `timeout` and progress are ignored. `onload` runs once the browser has the download, not when it's finished. |
| anything else | refused | `onerror` with `not_permitted`. |

Most scripts that save media build the file in the page and pass a
`blob:` URL from `URL.createObjectURL(...)`. Only the page can read
that URL, so the download has to start there.

### Download callbacks

| Callback | Runs when | Argument |
|----------|-----------|----------|
| `onload` | The download is complete. For `blob:` and `data:` URLs, when the browser has the download. | `{ downloadId, filename, finalUrl, totalBytes }` |
| `onerror` | The download was refused or interrupted. | `{ error, details }`: see [Download error values](#download-error-values). |
| `onprogress` | Every half second or so while the file downloads (`http(s)` only). | `{ lengthComputable, loaded, total }` |
| `ontimeout` | `details.timeout` passed. The download is cancelled. | `{}` |
| `onabort` | The script called `abort()`. TM doesn't have this callback. | `{ error: 'download_canceled', details }` |

### Download error values

These are TM's documented values. For an interrupted download,
`details` has `current` and `previous`, as in TM: `current` holds
Chrome's reason, such as `USER_CANCELED`. Some scripts check it, for
example to stop retrying after the user cancels. Failures that never
reached Chrome's download manager have `details.message` instead.

| `error` | When SourceMonkey gives it |
|---------|----------------------------|
| `not_permitted` | The URL isn't `http(s)`, `blob:` or `data:`, the `name` leaves the download folder, or SourceMonkey doesn't have the `downloads` permission. |
| `not_succeeded` | Chrome's download manager refused the download, or it was interrupted. `details.current` gives Chrome's reason, such as `NETWORK_FAILED`, `USER_CANCELED` or `FILE_ACCESS_DENIED`. |
| `not_supported` | SourceMonkey couldn't handle the download (an internal error). |
| `download_canceled` | The script called `abort()`. |
| `not_enabled` | Never given. In TM, it means downloads are turned off; SourceMonkey has no such setting. |
| `not_whitelisted` | Never given. In TM, it means the file type isn't on TM's allowed list; SourceMonkey relies on Chrome's warnings for dangerous files instead. |

### `@connect` does not gate downloads

`GM_download` can download from any host, whatever the script's
`@connect` lines say. TM doesn't check `@connect` for downloads either.

- Scripts usually download from hosts they can't list in advance,
  such as video servers and signed per-file URLs. Checking `@connect`
  would mean a prompt for nearly every download.
- The file goes to the user's disk, not back to the script, so the
  script can't read what it downloaded.
- The download shows in Chrome's downloads list, and Chrome warns
  about dangerous file types.

A download still sends a request with the user's cookies, and with
any headers the script chooses. So a script with `GM_download` can
send a request to any site, even though it can't read the response.

### Download caveats

- `abort()` ends the call in the page at once, then cancels the
  download. For `blob:` and `data:` URLs, the browser already has the
  download, so `abort()` only stops `onload` from running.
- For `blob:` and `data:` URLs, `onload` doesn't mean the file is on
  disk. It runs a quarter second after the browser takes the download,
  so a script can safely call `URL.revokeObjectURL` in `onload`.
- Closing the tab doesn't stop its downloads, but their callbacks
  don't run any more.
- After a browser restart or crash, the callbacks don't run either,
  even if the file finishes downloading.
- Failed downloads show as warnings on the script's Log tab.
  Successful ones aren't logged.

---

## Menu commands

| API | Status | TM | VM | GM4 | Notes |
|-----|:------:|:--:|:--:|:--:|-------|
| `GM_registerMenuCommand` | ✅ | ✓ | ✓ |   | Adds a command under the script's row in the **Active scripts** popup. See [Menu-command call shape](#menu-command-call-shape) below. |
| `GM_unregisterMenuCommand` | ✅ | ✓ | ✓ |   | Removes a command. An unknown id is ignored. |

TM and VM show these commands in their own toolbar popups.

### Menu-command call shape

- `GM_registerMenuCommand(name, callback, accessKeyOrOpts?)`:
  - `name`: the command's label.
  - `callback`: required. Runs when the user chooses the command.
  - `accessKeyOrOpts.id`: an id of your own. Registering the same id
    again updates that command instead of adding another, as in TM
    and VM.
- Returns the command's id. Pass it to `GM_unregisterMenuCommand` to
  remove the command.
- A label the script registers more than once in a tab (without the
  same `id`) shows once. Choosing it runs every registration, in the
  order they were made, as in TM.
  - The same goes for frames: a script that registers a label in the
    top frame and in its iframes shows it once, and choosing it runs
    it in each frame.
  - Each registration still has its own id. Removing one keeps the
    command for the rest.

### Menu lifecycle

- A page's commands stay through URL changes in a single-page app
  (`history.pushState`). Loading a new page clears them, and the
  script registers its commands again when it runs there.
- Going back or forward to a page Chrome kept in memory doesn't bring
  its commands back, since the script doesn't run again. Registering
  the commands again on the `pageshow` event avoids this.
- If SourceMonkey restarts in the background, a page's commands
  disappear from the popup until the page reloads.

---

## Resource lookups

These read the files a script lists with `@resource`. See
[`@resource`](supported-headers.md#resource) for how to declare them.

| API | Status | TM | VM | GM4 | Notes |
|-----|:------:|:--:|:--:|:--:|-------|
| `GM_getResourceText` | ✅ | ✓ | ✓ | ✓ | Returns the file's text, decoded as UTF-8. For binary files, use `GM_getResourceURL`. Returns `undefined` for an unknown name, as VM does (TM returns `null`). |
| `GM_getResourceURL`<br>`GM.getResourceUrl` (case is different) | ✅ | ✓ | ✓ | ✓ | Returns a `blob:` URL for the file, as VM does (TM returns a `data:` URL). `GM_getResourceURL(name, false)` returns a `data:` URL, for pages that block `blob:` URLs. Repeat calls give the same URL. Returns `undefined` for an unknown name (TM returns `null`). |

---

## Not supported

Granting any of these logs a warning on the script's Log tab and in
the page console. Calling one throws a `ReferenceError`.

- `GM_cookie`: reads and changes cookies for any site. TM has it, and VM since 2.35.1.
- `GM_audio`, `GM_webRequest`: TM only.
- `GM.bootstrap`, `GM_NEXT_API_FROM_TM` and similar: TM's newer and
  experimental APIs.
