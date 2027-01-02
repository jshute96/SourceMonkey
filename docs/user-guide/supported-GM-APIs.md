# Supported `GM_*` / `GM.*` APIs

This page lists the `GM_*` and `GM.*` APIs SourceMonkey supports and
what each one does. For scripts that also run in Tampermonkey (TM),
Violentmonkey (VM) or Greasemonkey 4 (GM4), it notes where those
managers differ.

- For the headers, including `@grant` and `@connect`, see
  [Supported headers](supported-headers.md).
- See [GM-APIs.md](../GM-APIs.md) for how the APIs are built, and
  [GM-API-strategy.md](../GM-API-strategy.md) for why.

## Contents

- [Example pages](#example-pages)
- [How to read this page](#how-to-read-this-page)
- [`GM_*` and `GM.*` forms](#gm_-and-gm-forms)
- [Granting access to GM APIs](#granting-access-to-gm-apis)
- [Always available](#always-available)
  - [`GM_info`](#gm_info)
  - [`unsafeWindow`](#unsafewindow)
  - [`cloneInto`, `exportFunction`, `createObjectIn`](#cloneinto-exportfunction-createobjectin)
  - [Module names](#module-names)
- [Non-GM grants](#non-gm-grants)
  - [`window.close` / `window.focus`](#windowclose--windowfocus)
  - [`window.onurlchange`](#windowonurlchange)
- [Logging](#logging)
  - [`GM_log`](#gm_log)
- [Storage](#storage)
  - [`GM_setValue`](#gm_setvalue)
  - [`GM_getValue`](#gm_getvalue)
  - [`GM_deleteValue`](#gm_deletevalue)
  - [`GM_listValues`](#gm_listvalues)
  - [`GM_getValues`](#gm_getvalues)
  - [`GM_setValues`](#gm_setvalues)
  - [`GM_deleteValues`](#gm_deletevalues)
  - [`GM_addValueChangeListener`](#gm_addvaluechangelistener)
  - [`GM_removeValueChangeListener`](#gm_removevaluechangelistener)
  - [Storage caveats](#storage-caveats)
- [DOM injection](#dom-injection)
  - [`GM_addStyle`](#gm_addstyle)
  - [`GM_addElement`](#gm_addelement)
- [Clipboard](#clipboard)
  - [`GM_setClipboard`](#gm_setclipboard)
- [HTTP requests](#http-requests)
  - [`GM_xmlhttpRequest`](#gm_xmlhttprequest)
- [Notifications](#notifications)
  - [`GM_notification`](#gm_notification)
- [Tabs](#tabs)
  - [`GM_openInTab`](#gm_openintab)
  - [`GM_getTab`](#gm_gettab)
  - [`GM_saveTab`](#gm_savetab)
  - [`GM_getTabs`](#gm_gettabs)
  - [Per-tab data](#per-tab-data)
- [Downloads](#downloads)
  - [`GM_download`](#gm_download)
- [Menu commands](#menu-commands)
  - [`GM_registerMenuCommand`](#gm_registermenucommand)
  - [`GM_unregisterMenuCommand`](#gm_unregistermenucommand)
  - [Menu lifecycle](#menu-lifecycle)
- [Resource lookups](#resource-lookups)
  - [`GM_getResourceText`](#gm_getresourcetext)
  - [`GM_getResourceURL`](#gm_getresourceurl)
- [Not supported](#not-supported)

## Example pages

SourceMonkey has example pages for most of these APIs. Each page runs
one or more userscripts that call the APIs, and shows what the calls
did. Sections with an example page link to it.

- To try them in SourceMonkey, add the examples as a collection: on the
  collections page, add
  `https://jshute96.github.io/SourceMonkey/userscripts/api-examples/script_manifest.json`.
  After you first install SourceMonkey, the collections page suggests adding
  this collection.
- In another manager, install the scripts you want one by one. Each
  example's page links to its scripts, and the
  [examples directory](https://github.com/jshute96/SourceMonkey/tree/main/userscripts/api-examples)
  has all the example scripts.
- The [examples index page](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/index.html)
  links to all the example pages. See the
  [examples README](../../userscripts/api-examples/README.md) for more details,
  including how to run them in a test browser with `sm-dev`.

## How to read this page

Each API, or small group of related APIs, has its own section:

- The section starts with a table of the managers that have the API.
  - ✅ under **SourceMonkey** means SourceMonkey supports it. The APIs
    it doesn't support are listed under [Not supported](#not-supported).
  - ✓ under **TM**, **VM** or **GM4** means that manager documents it.
- Below the table, the section describes what the API does in
  SourceMonkey, with its signatures and details.
- **In other managers**, at the end of a section, lists where TM, VM
  or GM4 behave differently, or lack an option. A script that runs in
  more than one manager shouldn't rely on those details.

## `GM_*` and `GM.*` forms

Most APIs come in two forms:

- `GM_setValue` and the other `GM_*` functions are the older form. TM
  and VM have them, and most scripts use them.
  - They're **synchronous**: they **return their result directly**.
    `const n = GM_getValue('count', 0);`
  - The ones that finish later, such as `GM_xmlhttpRequest`, take
    callbacks for the result instead.
- `GM.setValue` and the other `GM.*` functions are the form
  Greasemonkey 4 introduced. GM4 has only these.
  - They're **asynchronous**: they **return a Promise** of the result,
    so a script waits for it.
    `const n = await GM.getValue('count', 0);`
  - A `GM.` call starts its work right away. Its Promise resolves when
    the work is done.
    - For `GM.log`, `GM.setValue` and the other calls whose work is done
      at once, the Promise resolves at once. A script doesn't need to
      wait for it: the message is already logged, and `GM.getValue`
      already sees the new value.
    - For `GM.xmlHttpRequest`, `GM.download` and the other calls that
      finish later, the Promise resolves when they finish.

SourceMonkey supports both forms for all `GM_*` APIs:

- Each section below is headed by the API's `GM_` name, and its
  signatures show the `GM_` form, plus the `GM.` form where it differs.
  - The `GM.` form has the same name, except for two whose
    capitalization differs: `GM_xmlhttpRequest` is `GM.xmlHttpRequest`,
    and `GM_getResourceURL` is `GM.getResourceUrl`.
- Every `GM.` form takes the same arguments as the `GM_` form, and
  returns a Promise of what the `GM_` form returns.
  Where the `GM_` form throws, the `GM.` form's Promise rejects.
  - `GM.xmlHttpRequest` and `GM.download` return a Promise of the
    result that arrives later, not of the `{ abort }` object. See their
    sections.
  - `GM.addStyle` and `GM.addElement` return the element, and
    `GM.openInTab` returns its control object. Each of these values has
    a `then` on it, so it works both as the value and as a Promise.
- `GM.setValue` doesn't wait for the value to be saved to disk, since
  `GM_setValue` doesn't either. Other tabs see the value shortly after.

**In other managers:** TM's `GM.addStyle`, `GM.addElement` and
`GM.openInTab` return only a Promise, so `GM.addStyle(css).remove()`
doesn't work there. VM's `GM.addStyle` and `GM.addElement` give the
element with a `then`, as SourceMonkey's do.

**Example:** [`GM_` vs `GM.` return values](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-return-values/gm-return-values.html).

## Granting access to GM APIs

A script has to list each API it calls with `@grant`. The few APIs
under [Always available](#always-available) are the exception: every
script has them.

```js
// @grant GM_setValue
// @grant GM.getValue
// @grant window.close
```

- Granting either the `GM_x` or the `GM.x` form allows both:
  `GM_setValue` and `GM.setValue`.
- Calling a `GM_` function the script didn't grant throws a
  `ReferenceError`.
- `@grant none` and no `@grant` line both give the script no `GM_*`
  APIs. They differ in what the script's `window` is:
  - With `@grant none`, `window` is the page's own `window`, so the
    page can see what the script sets on it.
  - With no `@grant` line, `window` is the script's own sandbox, as for
    a script that grants APIs. The page's variables are still
    reachable through `unsafeWindow`.
- A name SourceMonkey doesn't recognize (such as `GM_audio`, or a
  typo like `GM_setvalue`) is ignored. Calling it throws a
  `ReferenceError`, and the script's Log tab names the unknown grant.

---

## Always available

These need no `@grant`, and every script has them, including
`@grant none` scripts.

### `GM_info`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ | ✓ |

Gives the script information about itself and about the userscript
manager.

**Example:** [`GM_info`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-info/gm-info.html).
The page shows the whole object. When more than one manager runs the
example script, the page compares their `GM_info` values in a table.

```js
GM_info    // an object
GM.info    // the same object
```

- `GM_info.script` holds values from the script's header:
  - `name`: the `@name` value, or the script's file path when it has
    none.
  - `version`, `namespace` and `description`: strings, `""` when the
    header has none.
  - `matches`, `includes`, `excludes`, `grant`, `require` and
    `connect`: arrays of the header's values, in order.
    - `grant` lists each granted API by its `GM_` name, so
      `@grant GM.setValue` shows up as `GM_setValue`.
  - `run-at`: the `@run-at` value, or `""` when the header has none.
  - `resources`: an array of `{ name, url }`, one for each `@resource`,
    with the URL as written.
  - `noframes`: `true` when the script has `@noframes`.
  - `author`, `homepage`, `icon`, `icon64`, `supportURL`, `updateURL`,
    `downloadURL`, `copyright` and `license`: the header's value, or
    `null` when it has none.
- `GM_info.scriptMetaStr` is the script's whole `==UserScript==`
  header, as written.
- `GM_info.scriptHandler` is `"SourceMonkey"`, and `GM_info.version`
  is SourceMonkey's version.
- `GM_info.uuid` is the id SourceMonkey stores the script under.
- `GM_info.scriptWillUpdate` is always `true`, since SourceMonkey
  re-reads every script from where it came from.
- `GM_info.userAgentData` has the browser's `brands`, `mobile` and
  `platform`, from `navigator.userAgentData`.
- The object isn't frozen, so a script can add to it.
- Code in a script's `@require` files can read `GM_info` too.

**In other managers:**

- Each manager has its own set of `GM_info` fields, and some name the
  same field differently. Check their docs:
  [TM](https://www.tampermonkey.net/documentation.php?locale=en&q=GM_info),
  [VM](https://violentmonkey.github.io/api/gm/#gm_info) and
  [GM4](https://wiki.greasespot.net/GM.info).
- TM and VM list the `@grant` lines in `grant` as written.
- TM names the list of `@require` URLs `requires`. VM names it
  `require`, as SourceMonkey does.

### `unsafeWindow`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ | ✓ |

Lets the script reach the page's own `window`, with the page's variables
and functions.

**Example:** [`unsafeWindow`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/unsafe-window/unsafe-window.html).

```js
unsafeWindow    // the page's own window
```

- In the page's world, a script's own `window` is a separate sandbox,
  so `unsafeWindow === window` is `false`. With `@grant none`,
  `window` is the page's own `window`.
- **A script can use `unsafeWindow` without granting it.**
  `GM_info.script.grant` still lists only the declared grants.
- A script that asks for the isolated world (`@inject-into content` or
  `@sandbox DOM`) can't reach the page's variables, even through
  `unsafeWindow`, and SourceMonkey logs a warning. See
  [`@inject-into` and `@sandbox` values](supported-headers.md#inject-into-and-sandbox-values).

**In other managers:** TM and VM don't require the grant either, so
many scripts never declare it.

### `cloneInto`, `exportFunction`, `createObjectIn`

| API | SourceMonkey | TM | VM | GM4 |
|-----|:------------:|:--:|:--:|:--:|
| `cloneInto` | ✅ | ✓ | ✓ |   |
| `exportFunction` | ✅ | ✓ | ✓ |   |
| `createObjectIn` | ✅ | ✓ | ✓ |   |

Firefox's helpers for passing values into the page. On Chrome, they pass
values through unchanged.

```js
cloneInto(obj)                          // → obj
exportFunction(fn, target, options?)    // → fn
createObjectIn(target, options?)        // → a new empty object
```

- They don't copy anything.
- With `options.defineAs`, `exportFunction` and `createObjectIn` also
  set `target[options.defineAs]` to the function or the new object.
- A script can declare its own functions with these names, which then
  replace these.

### Module names

| API | SourceMonkey | TM | VM | GM4 |
|-----|:------------:|:--:|:--:|:--:|
| `exports` | ✅ | ✓ | ✓ |   |
| `module` | ✅ | ✓ | ✓ |   |
| `define` | ✅ | ✓ | ✓ |   |

These are defined as `undefined`, so that libraries loaded with
`@require` set their global variables.

```js
exports    // undefined
module     // undefined
define     // undefined
```

`exports`, `module` and `define` are names that module systems (such
as Node.js and RequireJS) provide. Many JavaScript libraries check for
them when they load:

- If the names are there, the library registers itself with that
  module system.
- If not, the library sets a global variable instead, such as `_` for
  Lodash.

SourceMonkey defines these names as `undefined` in every script. So a
library loaded with `@require` always sets its global variable for the
script to use, even on a page that has its own module system.

- A script can refer to these names without an error.
- If the page has its own `define`, the script can use it through
  `unsafeWindow.define`.
- A script can assign to these names or declare its own.

---

## Non-GM grants

<!-- Heading kept free of backticks and `_`: GitHub keeps the
     underscore in the slug, so "Non-`GM_*` grants" would anchor as
     `#non-gm_-grants` and every link below would 404. -->

Besides the `GM_*` / `GM.*` APIs, `@grant` takes these names:

- `@grant none` gives the script no `GM_*` APIs, and makes its
  `window` the page's own. See [Granting access to GM APIs](#granting-access-to-gm-apis).
- `@grant unsafeWindow` is optional: see [`unsafeWindow`](#unsafewindow).
- `window.close`, `window.focus` and `window.onurlchange` are
  described in the sections below.
- Any other `window.*` name, such as `window.open`, is ignored, like
  any other unrecognized `@grant`.

**In other managers:** TM accepts the same names, and rejects any
other `window.*` name. GM4 has none of the `window.*` grants.

### `window.close` / `window.focus`

| API | SourceMonkey | TM | VM | GM4 |
|-----|:------------:|:--:|:--:|:--:|
| `window.close` | ✅ | ✓ | ✓ (2.6.2+) |   |
| `window.focus` | ✅ | ✓ | ✓ (2.12.10+) |   |

Let the script close its tab, or bring its tab to the front.

**Example:** [`window.close` / `window.focus`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/window-close-focus/window-close-focus.html).

```js
// @grant window.close
// @grant window.focus
window.close()    // → undefined
window.focus()    // → undefined
```

Both give the script its own `window.close` and `window.focus`.
SourceMonkey closes or focuses the tab itself, where the browser would
refuse the page's own call.

- `window.close()` closes **this** tab. The page's own call works only
  for a tab that page code opened with `window.open`.
  - SourceMonkey won't close the last open tab, since that would quit
    the browser.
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
- **Scripts in the isolated world share the grant.** Scripts with
  `@inject-into content` or `@sandbox DOM` all share one isolated
  world, so if one script there grants `window.close`, the others on
  the same page can call it too. In the page's world, each script has
  its own.
- A refused close or focus is logged to the page console and to the
  script's Log tab.
- In a frame, `window.close()` stays the page's own, which does
  nothing there.

**In other managers:** TM keeps the grant to the script that declares
it.

### `window.onurlchange`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ |   |   |

Tells the script when the page's URL changes in a single-page app.

**Example:** [`window.onurlchange`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/window-onurlchange/window-onurlchange.html).

```js
// @grant window.onurlchange
window.onurlchange                              // null when granted
window.addEventListener('urlchange', handler)   // handler({ url })
window.onurlchange = handler
window.removeEventListener('urlchange', handler)
```

How a script uses it:

- `window.onurlchange === null` when the grant took effect, and
  `undefined` when it didn't, so a script can test for it.
- `window.addEventListener('urlchange', handler)` adds a handler. The
  handler receives a plain `{ url }` object with the new absolute URL.
  It isn't a DOM `Event`.
- `window.onurlchange = fn` sets a handler too. It runs in order with
  the `addEventListener` handlers. Setting it to `null` removes only
  that handler.
- `removeEventListener('urlchange', handler)` removes a handler.

What fires it:

| Event | Fires? |
|-------|:------:|
| `history.pushState` | ✅ |
| `history.replaceState` | ✅ |
| back / forward within the same page | ✅ |
| fragment change (`location.hash = …`) | ✅ |
| `history.replaceState` to the *same* URL | ✅ |
| initial page load | ❌ (handle the starting URL directly, then listen) |
| loading a new page, or a reload | ❌ (the script runs again on the new page) |
| navigation in a frame, seen from the top frame | ❌ (each frame gets only its own events) |

Other details:

- Once one script on a page grants `window.onurlchange`, other
  SourceMonkey scripts on that page can use it too.
- The event arrives shortly after the URL changes, not during the
  `pushState` call.
- In the page's world, `window.onurlchange` is on the page's own
  `window`, so a site can tell that a script has the grant. The page
  can't send `urlchange` events or see the handlers.

See [GM-APIs.md](../GM-APIs.md#windowonurlchange) for details.

**In other managers:**

- What fires the event matches Tampermonkey 5.5.0, whose event also
  arrives shortly after the URL changes.
- TM keeps the grant to the script that declares it.

---

## Logging

### `GM_log`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ |   |

Logs a message to the page console and to the script's Log tab.

**Example:** [`GM_log`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-log/gm-log.html).

```js
GM_log(...args)    // → undefined
```

- Logs `args` to the page console like `console.log`, prefixed with
  `[SourceMonkey:<id>]`, where `<id>` is `GM_info.uuid`. In the console,
  `%c` / `%o` formatting and DevTools object inspection still work.
- Also adds `args` to the script's Log tab, as text.

---

## Storage

Each script has its own stored values: `GM_listValues` from one script
never returns another script's keys.

**Stored values keep their type.** Values aren't limited to what JSON
can represent. SourceMonkey also stores these, and they come back as
themselves on the next page load:

- `Date`, `RegExp`, `Map`, `Set` and `Error`
- `undefined`, `NaN`, `±Infinity`, `-0` and `BigInt`
- typed arrays, `ArrayBuffer` and `DataView`

Class prototypes, `Blob` / `File` and shared references aren't kept,
and a circular reference throws. See
[GM-APIs-storage.md](../GM-APIs-storage.md) for details.

### `GM_setValue`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ | ✓ |

Saves a value for the script.

**Example:** [GM storage](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-storage/gm-storage.html).

```js
GM_setValue(key, value)    // → undefined
```

- Saves `value` under the string `key`.
- `value` can be any of the types above. One that can't be stored,
  such as an object with a circular reference, throws, and nothing is
  saved.
- `GM_getValue` on the same page sees the new value at once. It's
  saved in the background soon after, and the script's other tabs
  see it shortly after that.
- Calls the [value-change listeners](#gm_addvaluechangelistener) for
  `key`, if the value changed.
- Changing an object after passing it to `GM_setValue`, or one that
  `GM_getValue` returned, isn't supported. Call `GM_setValue` with the
  changed object instead.

### `GM_getValue`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ | ✓ |

Reads a value the script saved.

**Example:** [GM storage](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-storage/gm-storage.html).

```js
GM_getValue(key, defaultValue?)    // → the value, or defaultValue
```

- Returns the value saved under `key`, or `defaultValue` when `key`
  isn't set (`undefined` if no default is given).

### `GM_deleteValue`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ | ✓ |

Deletes a value the script saved.

**Example:** [GM storage](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-storage/gm-storage.html).

```js
GM_deleteValue(key)    // → undefined
```

- Deletes the value saved under `key`. It's saved like `GM_setValue`.
- Calls the value-change listeners for `key`, if it was set.

### `GM_listValues`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ | ✓ |

Lists the keys of the values the script saved.

**Example:** [GM storage](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-storage/gm-storage.html).

```js
GM_listValues()    // → an array of keys
```

### `GM_getValues`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ |   |

Reads multiple saved values at once.

**Example:** [GM storage](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-storage/gm-storage.html).

```js
GM_getValues(keys)        // → { key: value }
GM_getValues(defaults)    // → { key: value }
GM_getValues()            // → { key: value }
```

- Given an array of keys, it returns an object with the ones that are
  set.
- Given an object of `{ key: default }`, it returns every key, with
  its default for one that isn't set.
- Given nothing, it returns all values.

### `GM_setValues`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ |   |

Saves multiple values at once.

**Example:** [GM storage](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-storage/gm-storage.html).

```js
GM_setValues(values)    // → undefined
```

- Calls `GM_setValue` for each key of the object `values`.
- If any value can't be stored, it throws before saving any of them.
- Anything but an object is ignored.

### `GM_deleteValues`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ |   |

Deletes multiple saved values at once.

**Example:** [GM storage](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-storage/gm-storage.html).

```js
GM_deleteValues(keys)    // → undefined
```

- Calls `GM_deleteValue` for each key in the array `keys`.
- Anything but an array is ignored.

### `GM_addValueChangeListener`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ |   |

Calls a function when one of the script's saved values changes, in this
tab or another.

**Example:** [GM value-change listeners](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-value-listeners/gm-value-listeners.html).

```js
GM_addValueChangeListener(key, listener)    // → the listener's id
listener(key, oldValue, newValue, remote)
```

- Calls `listener` when the value saved under `key` changes.
  `oldValue` or `newValue` is `undefined` when the key wasn't set, or
  was deleted.
- Throws if `listener` isn't a function.
- It calls the listener:
  - For a change in the same tab, with `remote` set to `false`.
  - For a change from another tab, with `remote` set to `true`.
  - Not for a write that changes nothing, such as setting the same
    number again or deleting a key that isn't set.
  - For every `GM_setValue` of an object, even one equal to the old
    value.
- Returns an id for `GM_removeValueChangeListener`.

**In other managers:** TM and VM don't call the listener when an object
is set equal to the old value.

### `GM_removeValueChangeListener`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ |   |

Removes a listener that `GM_addValueChangeListener` added.

**Example:** [GM value-change listeners](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-value-listeners/gm-value-listeners.html).

```js
GM_removeValueChangeListener(id)    // → undefined
```

- `id` is what `GM_addValueChangeListener` returned. An unknown id is
  ignored.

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

- The page's Content Security Policy (CSP) doesn't apply to elements
  these calls add, so they work even on pages with a strict
  `script-src 'self'`.
- A `<style>` or `<script>` the script appends itself
  (`document.head.appendChild(…)`) belongs to the page, and the page's
  CSP applies to it.
- In the page's world, an element added inside a closed shadow root
  or another frame's document is still under the page's CSP. If the
  page blocks a style there, the Log tab shows a warning.

### `GM_addStyle`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ |   |

Adds CSS to the page.

**Example:** [`GM_addStyle` / `GM_addElement`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-dom/gm-dom.html).

```js
GM_addStyle(css)    // → the <style> element
```

- Adds a `<style>` element with the text `css` to `document.head`, or
  to `document.documentElement` before there's a head.
- Returns the element.

### `GM_addElement`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ |   |

Creates an element and adds it to the page.

**Example:** [`GM_addStyle` / `GM_addElement`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-dom/gm-dom.html).

```js
GM_addElement(tag, attrs?)            // → the element
GM_addElement(parent, tag, attrs?)    // → the element
```

- `tag` is the element's tag name.
- With `parent`, it adds the element to `parent`.
- Without `parent`, it picks the parent by tag:
  - `script`, `style`, `link`, `meta`, `title` and `base` go in
    `<head>`.
  - Every other tag goes in `<body>`.
- `attrs` sets the element's attributes.
  - `textContent` in `attrs` sets the element's text.
  - An attribute set to `false` is left out, and one set to `true` is
    set to `""`.
  - `innerHTML` in `attrs` isn't parsed as HTML: it becomes a plain
    attribute named `innerhtml`. Set `innerHTML` on the returned
    element instead.
- `tag` is required. Without it, the call throws.
- Returns the element.

**In other managers:** VM picks the parent the same way, but TM puts
every tag in `<head>`. So `GM_addElement('p', …)` without a parent ends
up in different places.

---

## Clipboard

### `GM_setClipboard`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ | ✓ |

Copies text to the clipboard.

**Example:** [`GM_setClipboard`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-clipboard/gm-clipboard.html).

```js
GM_setClipboard(text, type?)    // → Promise<void>
```

- `type` is ignored, since only plain text is supported.
- Returns a Promise, so a script can wait for the copy.
- The Promise rejects when the copy fails, which can happen when the
  page doesn't have focus.

**In other managers:** TM and VM return `undefined`.

---

## HTTP requests

### `GM_xmlhttpRequest`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ | ✓ |

Sends an HTTP request to another site, with the user's cookies, and gets
the response.

**Examples:** [`GM_xmlhttpRequest`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-xmlhttp/gm-xmlhttp.html), [`@connect`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/xmlhttp-connect/xmlhttp-connect.html), [Dialog boxes](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/dialogs/dialogs.html).

```js
GM_xmlhttpRequest(details)    // → { abort }
GM.xmlHttpRequest(details)    // → a Promise of the response, with abort on it
```

- The `GM.` form is spelled `GM.xmlHttpRequest`, with a capital `H`.
- A request can go to the page's own site, or to other sites as
  `@connect` and the user allow. See
  [`@connect` gating](#connect-gating).
- `details` holds the request and its callbacks: see
  [Request details](#request-details). Without a `details`
  object, the call throws.
- The response comes back in pieces, with progress events, and has no
  size limit.
- `abort()` cancels the request, and `onabort` runs.

#### Request details

`GM_xmlhttpRequest(details)` takes these fields:

| Field | Notes |
|-------|-------|
| `method` | Default `GET`. |
| `url` | Required. A `URL` object works too. A relative URL is read relative to the page. Without one, the error goes to `onerror` when it's given, and is thrown otherwise. |
| `headers` | An object of headers to send. Any header works, including ones the browser normally forbids a script to set: see [Forbidden headers](#forbidden-headers). |
| `data` | The body, in any form XMLHttpRequest's `send()` takes: a string, `FormData`, `URLSearchParams`, `Blob` / `File`, `ArrayBuffer`, a typed array or `DataView`. Anything else is sent as `String(data)`. The Content-Type follows from the body unless `headers` sets one. |
| `binary` | `true` sends a string `data` as bytes, one per character (its low 8 bits). |
| `timeout` | Milliseconds. Aborts the request and calls `ontimeout`. |
| `responseType` | `text` (default), `json`, `blob`, `arraybuffer`, `document` or `stream`. With `stream`, `response` is a `ReadableStream` of the body's bytes, from `onloadstart` on. |
| `overrideMimeType` | Its charset decodes the text in place of the response's. (`text/plain; charset=x-user-defined` gives one character per byte, for reading binary data from `responseText`.) Its type is also the `blob`'s type, and picks how a `document` is parsed. |
| `context` | Any value. Every response object has it as `context`. |
| `nocache` / `revalidate` | `nocache` skips the browser's cache, and `revalidate` checks a cached copy with the server first. |
| `redirect` | `'error'` makes a redirect fail the request with `onerror`. `'manual'` stops at a redirect and gives `onload` the 3xx response, with its headers and an empty body, without contacting the target. Any other value follows redirects. |
| `anonymous` | `true` sends the request without the user's cookies. Default `false`: see [Credentials](#credentials). |
| `onload`, `onerror`, `ontimeout`, `onabort` | Final callbacks: exactly one of them runs. |
| `onloadstart` | Runs when the request starts, with `readyState: 1`. |
| `onreadystatechange` | Runs at `readyState` 2 (headers received), 3 (body arriving) and 4 (just before the final callback), as with XMLHttpRequest. |
| `onprogress` | Runs for each piece of the body, with `lengthComputable`, `loaded` and `total` beside the response fields. For text, `responseText` is the text so far. |
| `onloadend` | Runs after the final callback, with the same object. |

- A callback that throws shows on the script's Log tab, like any other
  uncaught error in the script.
- The `cookie`, `fetch`, `proxy`, `cookiePartition`, `user`,
  `password` and `upload` fields aren't supported.
- `GM.xmlHttpRequest` resolves with the response on `onload`. It
  rejects with the object that `onerror`, `ontimeout` or `onabort` gets.
  The callbacks in `details` run too.

#### Response object

For `responseType: 'text'` (default) and `'json'`:

| Field | Notes |
|-------|-------|
| `status` | HTTP status number. |
| `statusText` | HTTP status text. |
| `responseURL` / `finalUrl` | Final URL after redirects. |
| `responseText` | The body as text, decoded with `overrideMimeType`'s charset, else the response's, else UTF-8. JSON is always UTF-8. |
| `response` | Same as `responseText` for `text`. The parsed value for `json`, or `null` if the body isn't valid JSON. |
| `responseHeaders` | The headers as `Name: value` lines, each ending in `\r\n`. |
| `readyState` | `4` (done) in the final callbacks, 1 to 3 in the earlier ones. |

Other response types:

- `blob`, `arraybuffer` and `document`: `response` is the `Blob`,
  `ArrayBuffer` or `Document`. `responseText` is empty, except for
  `document`.
- `stream`: `response` is the `ReadableStream` in every callback, and
  `responseText` is empty. The stream closes when the body is done. On
  a failure, reading it throws the error. Canceling it aborts the
  request.

Failed requests:

- `ontimeout` and `onabort` get `readyState: 4`, `status: 0`, an empty
  `statusText`, `responseText` and `responseHeaders`, and
  `response: null`. `finalUrl` is as far as the request got.
- `onerror` gets the same, plus `error`, which describes what went wrong.
- After `abort()`, `onreadystatechange` doesn't run.
  `onabort` runs after `abort()` returns.

#### `@connect` gating

A request can go to the page's own site (the same scheme, host and
port), or to a site its `@connect` lines list. See
[`@connect` values](supported-headers.md#connect-values) for how to
write them.

The user can set each site to **Ask**, **Allow** or **Deny**. A site
that an update adds to `@connect` can start as **Ask**. See
[Network access](using-sourcemonkey.md#network-access).

For any other `http:` or `https:` host, or one set to **Ask**,
SourceMonkey asks the user in a prompt. The prompt's answers:

- **Allow once** or **Cancel** applies only to the requests waiting.
  The next request asks again. Closing the prompt counts as **Cancel**.
- **Allow** (that site), **Allow all sites** and **Deny** last until
  the user changes them under **Network access** on the script's page,
  or removes the script.
- **Allow all sites** doesn't change sites the user has set to **Ask**
  or **Deny**, apart from allowing the one the prompt is about.
- A request whose prompt gets no answer in 4 minutes fails, and the
  prompt closes. A script can have at most 3 prompts open at once.

Requests to other kinds of URL never open the prompt:

- A `data:` URL is always allowed, since it contacts no site.
- A local file (a `file:` URL) is always refused. To use a file that
  comes with the script, list it as a
  [`@resource`](supported-headers.md#resource).
- Any other kind, such as `ws:` or `blob:`, is refused.

A refused request calls `onerror`, with an error that explains why.

`@connect *` is ignored, so a script that has it still asks about each
new site.

A script that grants `GM_xmlhttpRequest` but has no `@connect`, or only
`@connect *`, gets a note on its Log tab, since its requests to other
sites will open the prompt.

See [connect-permissions.md](../connect-permissions.md) for details.

#### Credentials

- Requests carry the user's cookies for the target site by default.
  Reading another site as the signed-in user is the main reason to use
  `GM_xmlhttpRequest`.
- `SameSite=Lax` and `SameSite=Strict` cookies are sent too.
- `anonymous: true` sends a request without cookies or saved HTTP
  logins.
- On a few sites that Chrome doesn't let extensions access (such as
  the Chrome Web Store), a request with cookies can fail where one
  without them works. Use `anonymous: true` there.

See [GM-APIs.md](../GM-APIs.md#gm_xmlhttprequest) for details on how
cookies are handled.

#### Forbidden headers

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

#### What `@connect` grants

- `@connect <host>` lets the script act as the signed-in user on that
  host, not just read pages from it. Answering the prompt with
  **Allow** gives the same for that host, and answering with
  **Allow all sites** gives it for every host the user hasn't set to
  **Ask** or **Deny**. The prompt and
  the **Network access** tooltip on the script's page both explain
  this.
- A redirect to a host `@connect` doesn't allow still sends that
  request, with the user's cookies. The script can't read the
  response, but the request reaches that host. Use
  `redirect: 'manual'` to stop at the redirect instead.

#### Request caveats

- An HTTP error status (404, 500, …) calls `onload` with that status,
  as with XMLHttpRequest. Only a failure to reach the server calls
  `onerror`, such as a name that doesn't resolve or a refused
  connection.
- There's no upload progress (`upload.onprogress`).
- Two requests to the same URL at the same time each send only their
  own `headers`.
- A redirect doesn't carry the forbidden headers the script set, such
  as `Cookie` or `Referer`. Its other headers do carry over.
  - A `Cookie` the script set isn't sent to the redirect target, so
    the user's own cookies go there instead.
- If SourceMonkey can't set the forbidden headers a request asks for,
  the request fails rather than going out without them.
- There's no default `timeout`. But a request fails with `onerror`
  when the server sends no response headers within 2 minutes, or when
  no data arrives for 5 minutes. A response that keeps sending data can
  take as long as it needs.
- Closing the tab cancels its requests.

#### In other managers

- VM doesn't have `nocache`, `revalidate`, `redirect` or the `stream`
  response type.
- In TM, `redirect: 'error'` fails with a generic `status: 408` error,
  so a script can't tell a redirect from a network failure there.
- TM has `cookie`, `fetch`, `proxy`, `cookiePartition`, `user`,
  `password` and `upload`, and VM has `user`, `password` and `upload`.
- TM asks in a prompt for a host `@connect` doesn't list only if the
  script has no `@connect` or includes `@connect *`. Otherwise, it
  refuses the request without asking.
- VM doesn't check `@connect` at all.

---

## Notifications

### `GM_notification`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ | ✓ |

Shows a system notification: a pop-up from Chrome in the corner of the
screen, outside the page, which also goes to the operating system's
notification list.

**Example:** [`GM_notification`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-notification/gm-notification.html).

```js
GM_notification(details, ondone?)                  // → a Promise of the notification's id
GM_notification(text, title?, image?, onclick?)    // older form
```

- `details` has these fields:
  - `text` (required), `title`, `image`, `timeout` (milliseconds before
    the notification closes) and `silent`.
  - `tag` is accepted but ignored.
  - `onclick`: runs when the user clicks the notification. It can run
    before `ondone`.
  - `ondone`: runs when the notification closes. The `ondone`
    argument does the same.
  - `onclick` and `ondone` get no arguments.
- Without an `image` that's an `http:`, `https:` or `data:` URL, the
  notification shows SourceMonkey's icon. Without `title`, the title is
  "SourceMonkey".
- The Promise resolves once the notification shows. Without `text`,
  or if the notification can't be shown, it rejects.

#### Notification caveats

- The operating system has to allow Chrome's notifications.
- If the tab that showed the notification closes before the user
  clicks or dismisses it, `onclick` and `ondone` never run.

**In other managers:** TM replaces an earlier notification with the
same `tag`.

---

## Tabs

### `GM_openInTab`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ | ✓ |

Opens a URL in a new tab, and lets the script close that tab or find out
when it closes.

**Example:** [`GM_openInTab`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-open-in-tab/gm-open-in-tab.html).

```js
GM_openInTab(url, options?)             // → { close(), closed, onclose }
GM_openInTab(url, loadInBackground)     // older form
```

- Opens `url` in a new tab. `url` has to be an absolute `http:` or
  `https:` URL. A `URL` object works too.
  - Without `url`, the call throws.
  - For any other URL, no tab opens: the returned object reports the
    tab closed, and the page console shows why.
- `options` has these fields:
  - `active`: `true` switches to the new tab. This is the default.
  - `loadInBackground`: the opposite of `active`.
  - `insert`: `true` puts the new tab next to the current one. Chrome
    treats this as a hint, so the exact position isn't guaranteed.
  - Other options, such as `setParent`, are ignored.
- The returned object has `close()`, `closed` and `onclose`.
  - `close()` closes the tab.
  - `closed` is `true` once the tab has closed.
  - `onclose` runs when the tab closes, whether the user closed it,
    the script called `close()`, or something else closed it.
- If the tab that opened them closes, the new tabs stay open, and
  their `onclose` doesn't run.

**In other managers:** TM has more options, such as `setParent`.

### `GM_getTab`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ |   |   |

Reads the data the script saved for the current tab.

**Example:** [`GM_getTab` / `GM_saveTab` / `GM_getTabs`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-tab/gm-tab.html).

```js
GM_getTab(callback)    // → undefined; calls callback(tab)
GM_getTab()            // → a Promise of tab
```

- Gets this script's object for the tab it runs in, or `{}` if
  nothing was saved there. See [Per-tab data](#per-tab-data).

### `GM_saveTab`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ |   |   |

Saves data for the current tab, which the script can read again on later
pages in that tab.

**Example:** [`GM_getTab` / `GM_saveTab` / `GM_getTabs`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-tab/gm-tab.html).

```js
GM_saveTab(tab, callback)    // → undefined; calls callback() once saved
GM_saveTab(tab)              // → a Promise, resolved once saved
```

- Saves a shallow copy of `tab` as this script's object for the tab
  it runs in.

### `GM_getTabs`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ |   |   |

Reads the data the script saved for each of its tabs.

**Example:** [`GM_getTab` / `GM_saveTab` / `GM_getTabs`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-tab/gm-tab.html).

```js
GM_getTabs(callback)    // → undefined; calls callback(tabs)
GM_getTabs()            // → a Promise of tabs
```

- Gets `tabs`, an object of `{ [tabId]: tab }`, with this script's
  object for each tab where it called `GM_getTab` or `GM_saveTab`.

### Per-tab data

- The data stays through navigation and reloads in the tab. It's
  deleted when the tab closes or the browser quits.
- Frames share their tab's data.
- The data is saved as JSON, so values JSON can't hold, such as
  functions and `undefined`, are dropped.
- If a call fails, the page console shows why, and the Promise
  rejects.

---

## Downloads

### `GM_download`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ |   |

Saves a file to the browser's download folder.

**Example:** [`GM_download`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-download/gm-download.html).

```js
GM_download(details)       // → { abort }
GM_download(url, name)     // short form
GM.download(details)       // → a Promise, with abort on it
```

- `details` has these fields:
  - `url`: required; without it, the call throws. A `URL` object works
    too, and a relative URL is read relative to the page.
    - A `Blob` or `File` works too. Without a `name`, a
      `File` is saved under its own name, and a `Blob` under a name the
      browser makes up.
  - `name`: the file name. It's optional. Without it,
    the browser picks the name from the URL or the server's response.
    - It can include folders (`pics/cat.png`), under the download
      folder. An absolute path or a `..` is refused.
  - `headers`: an object of headers to send (`http:` and `https:`
    URLs only).
  - `saveAs`: `true` asks the user where to save the file.
  - `timeout`: milliseconds before the download is canceled.
  - `onload`, `onerror`, `onprogress`, `ontimeout` and `onabort`: see
    [Download callbacks](#download-callbacks).
- `abort()` cancels the download.
- The `GM.download` Promise has `abort` on it.
  - It resolves with what `onload` gets.
  - On a failure, including `abort()`, it rejects with what `onerror`
    or `ontimeout` gets. If the script passed that callback, the
    Promise resolves with the callback's argument instead.

#### Download transports

| URL | How it's downloaded | What works |
|-----|---------------------|------------|
| `http:` / `https:` | Chrome's download manager | Everything: the `saveAs` dialog, `headers`, `timeout`, progress, and Chrome's warnings for dangerous files. |
| `blob:` / `data:`, or a `Blob` / `File` | A download link clicked in the page | `saveAs`, `headers`, `timeout` and progress are ignored. `onload` runs once the browser has the download, not when it's finished. |
| anything else | refused | `onerror` with `not_permitted`. |

Most scripts that save media build the file in the page and pass a
`blob:` URL from `URL.createObjectURL(...)`. Only the page can read
that URL, so the download has to start there.

#### Download callbacks

| Callback | Runs when | Argument |
|----------|-----------|----------|
| `onload` | The download is complete. For `blob:` and `data:` URLs, when the browser has the download. | `{ downloadId, filename, finalUrl, totalBytes }` |
| `onerror` | The download was refused or interrupted. | `{ error, details }`: see [Download error values](#download-error-values). |
| `onprogress` | Every half second or so while the file downloads (`http(s)` only). | `{ lengthComputable, loaded, total }` |
| `ontimeout` | `details.timeout` passed. The download is canceled. | `{}` |
| `onabort` | The script called `abort()`. | `{ error: 'download_canceled', details }` |

#### Download error values

- For an interrupted download, `details` has `current` and `previous`.
  `current` holds Chrome's reason, such as `USER_CANCELED`.
  - Some scripts check it, for example to stop retrying after the user
    cancels.
- A failure that never reached Chrome's download manager has
  `details.message` instead.

| `error` | When SourceMonkey gives it |
|---------|----------------------------|
| `not_permitted` | The URL isn't `http(s)`, `blob:` or `data:`, the `name` leaves the download folder, or SourceMonkey doesn't have the `downloads` permission. |
| `not_succeeded` | Chrome's download manager refused the download, or it was interrupted. `details.current` gives Chrome's reason, such as `NETWORK_FAILED`, `USER_CANCELED` or `FILE_ACCESS_DENIED`. |
| `not_supported` | SourceMonkey couldn't start the download. |
| `download_canceled` | The script called `abort()`. |

#### `@connect` does not gate downloads

`GM_download` can download from any host, whatever the script's
`@connect` lines say.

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

#### Download caveats

- `abort()` ends the call in the page at once, then cancels the
  download. For `blob:` and `data:` URLs, the browser already has the
  download, and `abort()` can't cancel it. `onabort` (or `onerror`)
  runs instead of `onload`.
- For `blob:` and `data:` URLs, `onload` doesn't mean the file is on
  disk. It runs a quarter second after the browser takes the download,
  so a script can safely call `URL.revokeObjectURL` in `onload`.
- Closing the tab doesn't stop its downloads, but their callbacks
  don't run any more.
- After a browser restart or crash, the callbacks don't run either,
  even if the file finishes downloading.
- Failed `http:` and `https:` downloads show as warnings on the
  script's Log tab. Successful ones aren't logged.

#### In other managers

- TM and VM require `name`.
- TM doesn't have `onabort`.
- The `error` values are TM's documented ones. TM also gives
  `not_enabled` when its downloads are turned off, and
  `not_whitelisted` for a file type not on its allowed list.
  SourceMonkey has no such settings, and relies on Chrome's warnings
  for dangerous files.
- TM doesn't check `@connect` for downloads either.

---

## Menu commands

A script can add its own commands to SourceMonkey's **Active scripts**
popup, which opens from the SourceMonkey toolbar icon. The commands
show under the script's row, and the user can click one to run it.

### `GM_registerMenuCommand`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ | ✓ |

Adds a command the user can run from the toolbar popup.

**Examples:** [`GM_registerMenuCommand`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-menu/gm-menu.html), [Iframes and `@noframes`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/frames/frames.html).

```js
GM_registerMenuCommand(name, callback, options?)    // → the command's id
```

- `name` is the command's label in the popup.
- `callback` runs when the user chooses the command. It's required:
  without a function, the call throws.
  - `callback` gets no arguments.
- `options.id` sets the command's id. Registering the same id again
  updates that command instead of adding another.
  - The `accessKey`, `autoClose` and `title` options are ignored, and
    so is an access key given as a string.
- Returns the command's id, for `GM_unregisterMenuCommand`.
- A name the script registers more than once in a tab (without the
  same `id`) shows once. Choosing it runs every registration, in the
  order they were made.
  - The same goes for frames: a script that registers a name in the
    top frame and in its iframes shows it once, and choosing it runs
    it in each frame.
  - Each registration still has its own id. Removing one by its id
    keeps the command for the rest. Removing by name removes all of
    them in the same page or iframe.

**In other managers:**

- TM and VM pass `callback` the click or key event.
- In VM, registering a name again without an `id` replaces the earlier
  command, so only the last `callback` runs.
- TM has the `accessKey`, `autoClose` and `title` options.
- TM's command ids are numbers. SourceMonkey's and VM's are strings.

### `GM_unregisterMenuCommand`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ |   |

Removes a menu command.

**Example:** [`GM_registerMenuCommand`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-menu/gm-menu.html).

```js
GM_unregisterMenuCommand(id)    // → undefined
```

- `id` is what `GM_registerMenuCommand` returned. An unknown id is
  ignored.
- `id` can also be the command's name. That removes all the commands
  the script registered with that name in the same page or iframe.

**In other managers:**

- VM accepts the name too. It removes one command, which is the only
  one with that name unless the script gave others their own `id`.
- TM accepts only the id.

### Menu lifecycle

- A page's commands stay through URL changes in a single-page app
  (`history.pushState`). Loading a new page clears them, and the
  script registers its commands again when it runs there.
- Going back or forward to a page Chrome kept in memory doesn't bring
  its commands back, since the script doesn't run again. Registering
  the commands again on the `pageshow` event avoids this.

---

## Resource lookups

These read the files a script lists with `@resource`. See
[`@resource`](supported-headers.md#resource) for how to declare them.

### `GM_getResourceText`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ |   |

Reads the text of a file the script declared with `@resource`.

**Examples:** [`GM_getResourceText` / `GM_getResourceURL`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-resource/gm-resource.html), [A `@resource` that doesn't load](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/resource-missing/resource-missing.html).

```js
GM_getResourceText(name)    // → a string
```

- Returns the text of the resource named `name`, decoded as UTF-8.
  For binary files, use `GM_getResourceURL`.
- Returns `undefined` for an unknown name, and `""` for a resource
  that failed to download.

**In other managers:**

- For an unknown name, TM returns `null`.
- For a resource that failed to download, VM returns its URL in place
  of `""`.

### `GM_getResourceURL`

| SourceMonkey | TM | VM | GM4 |
|:------------:|:--:|:--:|:--:|
| ✅ | ✓ | ✓ | ✓ |

Gives a URL for a file the script declared with `@resource`, such as for
an `<img>`.

**Examples:** [`GM_getResourceText` / `GM_getResourceURL`](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-resource/gm-resource.html), [A `@resource` that doesn't load](https://jshute96.github.io/SourceMonkey/userscripts/api-examples/resource-missing/resource-missing.html).

```js
GM_getResourceURL(name)           // → a blob: URL
GM_getResourceURL(name, false)    // → a data: URL
```

- The `GM.` form is spelled `GM.getResourceUrl`, with `Url` in place
  of `URL`.
- Returns a `blob:` URL for the resource named `name`.
- With `false` as the second argument, it returns a `data:` URL, for
  pages that block `blob:` URLs.
- Repeat calls give the same URL.
- Returns `undefined` for an unknown name, and `""` for a resource
  that failed to download.

**In other managers:**

- TM returns a `data:` URL in place of a `blob:` URL.
- For an unknown name, TM returns `null`.
- For a resource that failed to download, VM returns its URL in place
  of `""`.

---

## Not supported

Granting any of these logs a warning on the script's Log tab and in
the page console. Calling one throws a `ReferenceError`.

- `GM_cookie`: reads and changes cookies for any site. TM has it, and
  VM since 2.35.1.
- `GM_audio` and `GM_webRequest`, which only TM has.
- `GM.bootstrap`, `GM_NEXT_API_FROM_TM` and similar newer and
  experimental TM APIs.
