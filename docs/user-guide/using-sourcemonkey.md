# Using SourceMonkey

This guide covers using SourceMonkey to install and run userscripts.
To write and develop your own scripts, see
[Local development](local-development.md).

## Contents

- [Installing SourceMonkey](#installing-sourcemonkey)
- [Collections](#collections)
- [Adding scripts and collections](#adding-scripts-and-collections)
- [Script install page](#script-install-page)
- [The collections page](#the-collections-page)
- [The script page](#the-script-page)
- [The toolbar icon and popup](#the-toolbar-icon-and-popup)
- [Updating scripts](#updating-scripts)
- [Change history](#change-history)
- [Backups: export and import](#backups-export-and-import)
- [Options](#options)
- [How scripts run](#how-scripts-run)
- [Design details](#design-details)

## Installing SourceMonkey

SourceMonkey requires Chrome 152 or newer.

1. Install the extension from the
   [Chrome Web Store](https://chromewebstore.google.com/detail/sourcemonkey/cgeoigcimmclmhiamjicgccmojfdgkkd).
   - The extension opens an intro page after it's installed, and after each update.
   - Installing SourceMonkey with a Chrome policy or other automation isn't supported.
     Scripts don't run in those installs.
   - In developer mode, to install a release zip or your own build, see
     [Installing an unpacked build](../development.md#installing-an-unpacked-build).
2. Open `chrome://extensions` and, for SourceMonkey, enable:
   - **Pin to toolbar**, so the SourceMonkey icon is visible.
   - **Allow User Scripts**. Without it, Chrome can't run scripts.
   - **Allow access to file URLs**, if you want to load scripts from
     local disk.
3. Double-click the SourceMonkey toolbar icon to open the
   [collections page](#the-collections-page).
   - On the first run, it shows a box of suggested scripts to install,
     such as SourceMonkey's example scripts.

## Collections

SourceMonkey arranges scripts in **collections**. Each collection has a
section on the [collections page](#the-collections-page), and you can
enable or disable a whole collection at once.

Collection types:

- **Scripts collections** hold scripts installed individually.
  - SourceMonkey creates `Scripts from local disk`, `Scripts from web`
    and `Scripts from GitHub` the first time you install a script from
    each source. You can also create your own scripts collections.
  - One scripts collection can hold scripts from local disk, the web
    and GitHub together.
- **Directory collections** load all userscripts (`*.user.js`) under a
  local directory, including subdirectories.
- **GitHub collections** load all userscripts in a GitHub repo, or in a
  repo directory.
- **Manifest collections** load the scripts listed in a manifest file
  (`script_manifest.json`). See
  [Manifest files](local-development.md#manifest-files).
- **`sm-dev` test collections** hold the scripts an
  [`sm-dev`](sm-dev.md) run loads into its browser for testing.
  SourceMonkey removes them when the run ends.

## Adding scripts and collections

### With `Add` on the collections page

Enter a path or URL in the **Add** box and click **Add**. The path can be:

- **A `.user.js` file**, as a URL or local path.
- **A directory** containing userscripts, as an absolute path or a `file://`
  URL.
- **A GitHub URL**. A repo or a `/tree/…`
  directory URL adds a collection. A `/blob/…` file URL opens the
  install page for that script.
- **A `script_manifest.json` file**, as a URL or local path.
- **A name**, or nothing, to create a new scripts collection.

Adding a script opens the [install page](#script-install-page).
Adding a collection opens a dialog box to set up the collection.

### Installing scripts from web links

By default, when you click a link to a `.user.js` file in your browser (on Greasy
Fork, GitHub, your own disk or anywhere else), SourceMonkey redirects the link
to open the install page for that script.

To let Chrome handle these links instead (for example, when another
userscript manager installs them), turn off
**Redirect .user.js links to script install page**
on the [Options](#options) page.

## Script install page

The install page opens when you **Add** a script or click a web link to a script.

- The install page shows the script's source and a summary of its
  headers. It checks the script and its `@require` libraries, and
  reports any errors.
- The install page suggests a default collection to use. You can pick another collection,
  or create a new one.
- Under **Network access**, the sites the script asks to contact are
  highlighted. You can choose whether to allow each one before
  installing. See [Network access](#network-access).
- Click **Install** to install the script.
- If the script is already installed, the page lists the installed
  copies. You can open or update each one, or install another copy.

## The collections page

The collections page lists all collections and their scripts. To open
it, double-click the SourceMonkey toolbar icon, or click the
SourceMonkey title in the toolbar popup.

- The header at the top of the page has:
  - A switch that turns [script injection off](#turning-script-injection-off).
  - A bell, which opens the [change history](#change-history).
  - **Help**, which opens this guide.
  - **Options**, which opens the [Options](#options) page.
  - **Update All**, which checks all collections for updates.
  - A **⋯** menu, with additional commands, including [Export and Import](#backups-export-and-import).
- Below the header, the **Add** box adds scripts or collections.
- Then the page lists collections, and the scripts in each collection.
- Each collection has controls to enable or disable it, update,
  remove or move it, and do other actions.

### Script status

Each script row shows a status. Click it to open the script's log,
which usually has more details. The script's own page also shows the
reason after the status.

| Status | Meaning |
| --- | --- |
| `OK` | The script is loaded and registered. |
| `INVALID` | The script can't run: its headers are bad or missing, a `@require` file didn't load, or it has a syntax error. |
| `REJECTED` | The script is valid, but Chrome refused to register it. |
| `UPDATE FAILED` | The last update failed. The script still runs its last good copy. |
| `ERROR` / `WARNING` | The script loaded, but it has logged errors or warnings this session. |

Chips after a script's name or location show newer versions or changes
that haven't been loaded:

- `UPDATE AVAILABLE` means an update would load a new version: the
  local file changed on disk, or a new version was found online and
  hasn't been loaded yet.
- `OUTDATED` means a newer version is available at the script's
  `@downloadURL`, when that isn't the URL the script was installed from.
  Scripts update only from their original install location. See
  [Update URLs](#update-urls).
- `DELETED` means the local file was deleted since SourceMonkey last
  read it.
- `UPDATE AVAILABLE` after a collection's name means it has changes
  that haven't been loaded. This can include scripts that will be
  added or removed.

### Reordering, moving and removing scripts

- To change the order of collections, use the move buttons on each
  collection.
- To move a script from one scripts collection to another, use the
  **Move…** button in the **Collection** row on the script's page. The
  script keeps its log and its stored values.
- To uninstall a script, use the trash can on its script page.
  - Scripts from a directory, GitHub or manifest collection can't be
    uninstalled individually. Remove the collection instead.

### Turning script injection off

The switch in the header of the collections page and the toolbar popup
turns script injection off, so no scripts run on pages you load.

- Collections and scripts keep their own settings. Turn the switch back
  on to run the same scripts as before.
- Scripts already running on a page keep running until you reload it.
- Manual scripts can still be run from the popup.

## The script page

Click a script's name to open its script page. It shows the script's
headers, its code (including its `@require` files) and its status. The
**Log** tab lists the script's errors and other log messages.

### Network access

A script can ask to contact sites other than the page it runs on, as you,
with your cookies. **Network access** lists those sites. For each one, choose:

- **Allow**: the script can contact the site.
- **Deny**: the script can't contact it.
- **Ask**: SourceMonkey asks you when the script tries to contact it.

**All other sites** covers the sites that aren't listed. It appears if the
script asked for `@connect *` permission, or if you chose **Allow all
sites** when asked.

- When you install a script, the sites it declares are allowed by default.
  If it's already installed, the install page starts with your current settings.
- When a script update adds a site, permission defaults to **Ask**, so you get a
  chance to review new permissions. To allow new sites automatically, turn
  on **Trust script updates in this collection** in the collection's options.
  It's on by default for directory and manifest collections.

### Duplicate scripts: Other versions

A script can be installed more than once: the same URL in two
collections, or the same `@name` and `@namespace` from two places.

- The script page lists all copies in an **Other versions** panel. From
  there you can enable, update, open or remove each copy.
- Enabling one copy disables the others (ignoring disabled collections).
  - To enable more than one copy, Ctrl-click the checkbox (Cmd-click on
    a Mac).
- Scripts with more than one copy show a green versions icon with the
  number of copies. Click it to pick which copy is enabled.
- The **Compare** column shows whether each copy's code matches the one
  on screen. **DIFF** opens a page comparing the two copies' headers and
  files.

### Making local editable copies of scripts

SourceMonkey doesn't edit installed scripts. A script installed from a URL
always runs the version at that URL.

To edit a script, make a copy of the script on local disk, and edit that
copy in any editor.

- **Make local copy…**, under the heading of the script page, writes a
  copy of the script into `SourceMonkey/` in the browser's Downloads
  folder.
  - The copy goes into the **Scripts copied in Downloads** collection,
    and runs in place of the original.
  - In the dialog, you can rename the file, change the version and
    description, and copy the script's `@require` and `@resource` files
    beside it.
  - Leave **Download URL** checked to include a `@downloadURL` linking to
    the original script location, so SourceMonkey can tell you when the
    original has a newer version, and can open the diff view to compare
    it with your copy.
  - SourceMonkey picks up your edits to the copy, as for any
    [local script](local-development.md).
- To delete a local copy, use the trash can on the copy's script page.
  - It deletes the file from disk and removes the script from
    SourceMonkey.
  - SourceMonkey deletes files only for local copies it made. It never
    deletes other files on disk.

## The toolbar icon and popup

When viewing a web page, the SourceMonkey toolbar icon shows how many scripts
match the page, colored by their status.

If the icon isn't in the toolbar, click Chrome's **Extensions** button
(the puzzle piece), then click the pin beside SourceMonkey.

The colors mean:

| Color | Meaning |
| --- | --- |
| **Green** | All scripts are running. |
| **Orange** | Scripts are missing, unexpected, or still loading. |
| **Purple** | Scripts were updated, enabled or disabled. Reload the page to apply the change. |
| **Red** | A script had an error, Chrome refused to register a script, or user scripts are disabled in Chrome. |
| **Gray** | No scripts ran, because script injection is off, or the page was reloaded with **Reload page with no userscripts**. |

Hover over the icon for a more detailed summary. Double-click it to
open the collections page.

Click the icon to open the **Active scripts** popup, which shows more
detailed status for the scripts matching the page, grouped by collection. From
there you can:

- Turn script injection off or on.
- Enable or disable scripts and collections.
- Pick which copy of a script is enabled, from the green versions icon.
- Click a script to open its script page, or click its status to open
  its log.
- Run a script's menu commands (from `GM_registerMenuCommand`).
- Run a manual script (`@run-at context-menu`), which runs only when
  you explicitly start it.
- Reload the page with no userscripts, with only one script, or excluding
  some script. Use these to test scripts on their own when multiple
  scripts run on the same page.

## Updating scripts

By default, SourceMonkey updates scripts automatically (once per day), and when
you use a page they run on.

When a script on the current page is running an older version than what's
installed, the toolbar icon turns purple.
Reload the page to start the new version.

### Automatic updates

- **Once per day**, SourceMonkey checks for updates in the background.
  The bell button on the collections page (which opens the history
  page) is highlighted when there are new changes.
- **When you load a page**, SourceMonkey checks scripts running on
  it for updates.
- **For scripts from local disk**, SourceMonkey checks for updated files
  **when you switch to a tab**. When you edit a local script and
  switch back to Chrome, SourceMonkey installs the update immediately.

**To turn off automatic updates**:

- For all collections, turn off **Update scripts automatically** on the
  Options page.
- For one collection, turn it off in the collection list under **Show
  collections** on the Options page, or in the collection's options.

When automatic updates are off, only an Update button loads a new
version. SourceMonkey still checks if newer versions are available, once
per day and when you load a page. Scripts and collections with changes
that haven't been loaded show an `UPDATE AVAILABLE` chip on the
collections page and the script page.

A script can also show an `OUTDATED` chip, whether automatic updates are
on or off. It means a newer version is available at a different URL. See
[Update URLs](#update-urls).

For both, the script page also shows the newer version. Use **DIFF** to
see what changed. For an available update, use **Update** to load it.

### Updating scripts manually

Update buttons check for updates right away, and load any new version:

- **Update All**, on the collections page, checks all collections.
- A collection's update button checks that collection.
- A script page's update button checks that script.

After updates, the collections page shows a status with update counts.
Click that status to open the history page with details on what changed.

### Update URLs

Each script updates only from the URL it was installed from.

Some scripts list a different URL as their `@downloadURL`.

- SourceMonkey checks the version at that URL, and shows an
  `OUTDATED` chip when it's newer than the installed version. Hover
  over the chip to see the version and URL.
- The script page shows the URL when its version differs from the
  installed one.
- If the script also has an `@updateURL`, SourceMonkey reads the version
  from there. It should have the same version as the `@downloadURL`.
- A script with only an `@updateURL` uses it as the `@downloadURL` too.
- Use **DIFF** to compare that version with the installed one, and
  **Install…** to install it from that URL as another copy.
- SourceMonkey doesn't install the script from that location.
  - To get updates from that URL, install the script from it.
  - This stops a published script from overwriting your local version.

See [Local development](local-development.md#picking-up-edits-automatically)
for additional details on working with local scripts.

## Change history

The history page lists the changes to your collections: collections
added and removed, and scripts added, updated and removed, with their
versions.

Deleted collections or scripts can be reinstalled from the history page,
providing a way to **undo deletions**.

- Open the history page with the bell on the collections page. When there
  are new changes from background updates, the bell is highlighted and
  shows the count (in red if there's an error).
- Open the history for one collection or one script from the collection's
  **⋯** menu or the script page. A script's history includes its other
  copies, unless you uncheck **Show other copies**.
- To get back something you removed, use **Install…** on a script or
  **Re-add collection** on a collection. Both use the original location.

## Backups: export and import

- To export, use **Export all collections…** in the collections page's **⋯**
  menu, or **Export this collection…** in a collection's **⋯** menu.
  - The export is a zip file of your scripts with their settings, and
    optionally their stored values.
  - Use it as a backup, or to copy scripts to another machine.
  - Tampermonkey and Violentmonkey can import these backups too.
- To import, use **Import scripts…** in the collections page's **⋯** menu. This can read
  SourceMonkey's exports, and backups from Tampermonkey or
  Violentmonkey. It opens the import dialog, which lists the backup's
  scripts in groups:
  - **New scripts**: choose which collection to add them to, and
    whether to use the backup's enabled state, stored values and
    [connect permissions](#network-access).
  - **Existing scripts with changes**: choose whether to replace the
    installed version, its stored values and its connect permissions.
  - **Directory collections**: directory, manifest and GitHub
    collections in a SourceMonkey backup can be restored with their
    settings.

## Options

The **Options** page can be opened from the collections page or the toolbar context menu.

Options include:

- **Update scripts automatically**: load new versions once per day in the
  background, and when you open a page that uses them. When it's off,
  scripts are marked when a newer version is available, but not updated.
  See [Automatic updates](#automatic-updates).
- **Redirect .user.js links to script install page**: open SourceMonkey's
  [install page](#script-install-page) when you open a
  `.user.js` link. Turn this off to have Chrome show the file instead.
- **Show suggested scripts**: show the box of suggested scripts and
  collections on the collections page.
- **Enable debug logging**: log more details about matching and update
  checks to the extension's service worker console. This is for
  debugging SourceMonkey itself.
- **History**: how many days of [change history](#change-history) to keep,
  and buttons to delete history.
- **Search paths for local `@require` and `@resource` files**: more
  directories where scripts from local disk look for these files. See
  [Local file overrides](local-development.md#local-file-overrides).
- **Downloads folder**: the folder under Downloads where
  [local copies](#making-local-editable-copies-of-scripts) go.
- **Remote control**: whether `sm-dev` can manage this browser's
  collections and scripts, with this browser's name and port for it, and
  buttons to open the connection page and to turn it off. See
  [Your everyday browser](sm-dev-reference.md#your-everyday-browser---remote).
- **GitHub authentication**: a GitHub token, to load scripts from
  private repos and to raise GitHub's limit on how many requests
  SourceMonkey can make.

## How scripts run

- As in Tampermonkey and Violentmonkey, scripts run in the page's own
  JavaScript context, so they can read the page's globals by name.
- Unless it has `@grant none`, a script gets its own `window`.
  - What the script (or a library it loads) sets on `window` stays
    separate from the page.
  - `unsafeWindow` is the page's `window`.
- To run a script separately from the page's JavaScript, use
  `@inject-into content` or `@sandbox DOM`.
- A script gets only the `GM_*` and `GM.*` APIs it lists in `@grant`.
  `@require`d libraries get the same APIs as their script.
- SourceMonkey catches errors a script throws, at install time or while
  it runs (including later errors from timers, event listeners and
  promises).
  - They show on the script's **Log** tab.
  - Each error's stack trace links to the line that threw it, including
    in a `@require` file.

For the APIs and headers SourceMonkey supports, and how they compare
with other managers, see
[Supported GM APIs](supported-GM-APIs.md) and
[Supported headers](supported-headers.md).

## Design details

These design docs describe how SourceMonkey behaves in more detail:

- [Updates](../updates.md): when scripts are checked for updates, and
  how update URLs are handled.
- [Script enablement](../script-enablement.md): how enabling one copy
  of a script disables the others.
- [Install capture](../install-capture.md): how `.user.js` links open
  the install page.
- [Export](../export.md) and [import](../import.md): what a backup
  holds, and the import dialog's choices.
- [Injection modes](../injection-modes.md): the page and content
  worlds, and `@inject-into` and `@sandbox`.
