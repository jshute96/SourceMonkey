# <img src="../site-icons/icon-jshute96.github.io_SourceMonkey_userscripts_example.com_example-icon.png" width="24" height="24" alt=""> example.com: Error buttons

## Summary

Adds two "Error" buttons to example.com whose click
handlers throw unhandled exceptions. One throws from the script
body, and one from `@require`'d library code. A third, "Warning", makes
the manager log a warning for the script, without throwing.

Exercises how a userscript manager reports an error thrown at
runtime, and in particular whether a stack frame originating in
`@require`'d code is attributed to that file and its own line
numbers, or to an offset into the combined injected source.

## Visible changes

- A bullet under "Installed userscripts" reads
  `error-buttons.user.js: adds [Error] [Error from @require] [Warning]
  buttons`, where each
  `[…]` is a real `<button>` element embedded inline in the bullet
  text. The filename is rendered as inline `<code>`.
- Clicking either Error button does nothing visible; DevTools console
  shows the thrown error.
- Clicking Warning does nothing visible either. In SourceMonkey the
  script's popup row turns to Warning and its Log gets a warning.

## Implementation

### Why two buttons

The second one is the point of the script: it probes how a manager
reports **stack traces** for frames that originate in `@require`'d
code. If a manager concatenates `@require`'d files into the script's
own injected source, it then has to map such a frame back to that
library's own filename and line numbers — otherwise the frame surfaces
as an offset into the combined source. Which of those actually happens,
and in which manager, is what this script exists to determine; we
haven't recorded a verified answer yet.

- **Error** — the control case. The click handler calls
  `throwFromScriptBody()`, a local function in `error-buttons.user.js`,
  which throws. Both top frames should name `error-buttons.user.js`.
- **Error from @require** — the handler calls `smExampleThrowFromRequire()`
  in `error-thrower.js`, which throws one frame deeper still. If frames
  map back correctly, the top two name `error-thrower.js` at its own
  line numbers, with `error-buttons.user.js`'s handler beneath them.

Click both and compare. What DevTools shows (it applies the injected
entry's source map) may differ from what a manager's own log pane shows
(it parses raw `err.stack` strings, and may not). Record the observed
results here once you've run it.

### The Warning button

- A script can't emit a warning directly: SourceMonkey doesn't capture
  `console.warn`, and `GM_log` is always info.
- So it calls `GM_download` with a `file://` URL, which SourceMonkey
  refuses (`not_permitted`) and logs as a warning from the tab.
- `@grant GM_download` would normally move the script to the isolated
  world, so `@inject-into page` keeps it in the page, where the Error
  buttons have always run. SourceMonkey and Violentmonkey honor that;
  Tampermonkey ignores `@inject-into` and runs the script in its
  sandbox.

### How the buttons are built

All the buttons are passed as DOM nodes directly into
`smExampleAddInstalledScript`'s variadic description parts, so they
render inside the bullet's `<li>` rather than as separate UI
elements elsewhere on the page.

The script is idempotent on `BUTTON_ID`: if that button is already
present (e.g. a re-injection), it logs and returns before
re-registering any button. `REQUIRE_BUTTON_ID` and `WARNING_BUTTON_ID`
are not guarded separately — all the buttons are created together in a
single pass, so the first ID's presence implies the others'. Since
`smExampleAddInstalledScript` is itself not idempotent on the bullet
content, that one guard is also what keeps the bullet from
duplicating.

### What we assume stays stable

- `document.body` exists at `@run-at document-idle`.
- The shared helper's global (`smExampleAddInstalledScript`) and `error-thrower.js`'s
  `smExampleThrowFromRequire` are visible in this sandbox because
  managers run @require'd files in the same scope as the userscript
  body.
