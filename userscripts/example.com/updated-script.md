# <img src="../site-icons/icon-jshute96.github.io_SourceMonkey_userscripts_example.com_example-icon.png" width="24" height="24" alt=""> example.com: Updated script

## Summary

Shows the value of a `VERSION_LABEL` constant from its
own source file in a bullet on example.com.

Exercises change propagation: edit the constant, reload the page, and
the bullet says whether the manager picked the edit up. That also
shows which install mode the script is running under.

## Visible changes

- A bullet appears under "Installed userscripts" reading
  `updated-script.user.js: shows running version: 1.0.6, label: V10`
  (the filename rendered as inline `<code>`). `1.0.6` is the header's
  `@version`, read from `GM_info`, and `V10` is the current value of
  `VERSION_LABEL`.

## Implementation

Edit `VERSION_LABEL` in the source file, save, then reload the
target page in the browser. If the bullet text updates, change
propagation is working as expected for the current install style:

- For a `install-pointer` install, every page load re-fetches the
  source from disk, so any edit lands immediately.
- For an `install-raw` install, only `@updateURL`-driven updates
  refresh the body; an edit on disk won't appear until reinstalling.

So this script doubles as a "which install mode am I in?" diagnostic
without needing to open Tampermonkey's dashboard.

### What we assume stays stable

- The shared `smExampleAddInstalledScript` global is in scope because
  Tampermonkey runs `@require`'d files in the userscript sandbox
  before the body.
