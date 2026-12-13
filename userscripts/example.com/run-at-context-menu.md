# <img src="../site-icons/icon-jshute96.github.io_SourceMonkey_userscripts_example.com_example-icon.png" width="24" height="24" alt=""> example.com: Run from context menu

## Summary

Runs only when chosen from the right-click menu on
example.com, and shows how many times it has run on the page.

Exercises `@run-at context-menu`. The script doesn't run on page
load, and each choice from the menu runs it again on the same page.

## Visible changes

- After the first run, a bullet under "Installed userscripts" reads
  `run-at-context-menu.user.js: ran from context menu 1 time`.
- Each later run updates the count in that bullet.
- A reload clears the bullet until the script runs again.

## Implementation

Each run is a fresh execution of the script, so the run count is kept
in the page: a `data-runs` attribute on the bullet's `<span>`
(`#sm-example-run-at-context-menu-count`). The first run creates the bullet
through `smExampleAddInstalledScript`; later runs find the `<span>` by
id and update it.

### What we assume stays stable

- The shared `smExampleAddInstalledScript` global is in scope, because
  managers run `@require`d files in the script's scope before the
  body.
