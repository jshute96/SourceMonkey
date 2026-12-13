# Examples that run on [example.com](https://example.com/)

These examples run on a real site and show various userscript features
and manager behaviors.

Each one adds a line to an "Installed userscripts" list at the bottom of the page,
built by `installed-list.js`, a shared `@require` helper
([doc](installed-list.md)). See [all of SourceMonkey's userscript collections](../README.md).

Manifest: [`script_manifest.json`](https://jshute96.github.io/SourceMonkey/userscripts/example.com/script_manifest.json)

<!-- update_readme.py category=default -->
| Site | Script | Doc | Description |
| :---: | --- | --- | --- |
| <img src="../site-icons/icon-jshute96.github.io_SourceMonkey_userscripts_example.com_example-icon.png" width="16" height="16" alt=""> | [example.com: Bold word on hover](bold-on-hover.user.js) | [doc](bold-on-hover.md) | Bolds and reddens the single word under the mouse cursor while hovering over text. |
| <img src="../site-icons/icon-jshute96.github.io_SourceMonkey_userscripts_example.com_example-icon.png" width="16" height="16" alt=""> | [example.com: Config value with context-menu update](config-value.user.js) | [doc](config-value.md) | Adds a "shows the stored message_value: &lt;value&gt;" bullet whose value is set via the userscript context menu and saved in GM storage. |
| <img src="../site-icons/icon-jshute96.github.io_SourceMonkey_userscripts_example.com_example-icon.png" width="16" height="16" alt=""> | [example.com: Error buttons](error-buttons.user.js) | [doc](error-buttons.md) | Adds "Error" buttons that throw when clicked (one from the script body, one from @require'd code), and a "Warning" button that makes the manager log a warning. |
| <img src="../site-icons/icon-jshute96.github.io_SourceMonkey_userscripts_example.com_example-icon.png" width="16" height="16" alt=""> | [example.com: Error on load](error-on-load.user.js) | [doc](error-on-load.md) | Throws an unhandled error during initial injection. |
| <img src="../site-icons/icon-jshute96.github.io_SourceMonkey_userscripts_example.com_example-icon.png" width="16" height="16" alt=""> | [example.com: Hide translated text](hide-translations.user.js) | [doc](hide-translations.md) | Removes the copies of the page's text in other languages, keeping only the one in your browser's language. |
| <img src="../site-icons/icon-jshute96.github.io_SourceMonkey_userscripts_example.com_example-icon.png" width="16" height="16" alt=""> | [example.com: Run from context menu](run-at-context-menu.user.js) | [doc](run-at-context-menu.md) | Runs only when chosen from the right-click menu, and shows how many times it has run on the page. |
| <img src="../site-icons/icon-jshute96.github.io_SourceMonkey_userscripts_example.com_example-icon.png" width="16" height="16" alt=""> | [example.com: Show GM_info](show-gm-info.user.js) | [doc](show-gm-info.md) | Adds a "Show GM_info" button that prints the GM_info payload under the bullet. |
| <img src="../site-icons/icon-jshute96.github.io_SourceMonkey_userscripts_example.com_example-icon.png" width="16" height="16" alt=""> | [example.com: Updated script](updated-script.user.js) | [doc](updated-script.md) | Bullet text includes a version constant so manual edits to the source file are visible on reload. |
