# Local development

This guide covers developing your own userscripts with SourceMonkey.
You keep the scripts on local disk and edit them in your own editor (or with a coding agent).
SourceMonkey runs the latest version each time you reload a page.

For installing and running scripts in general, see
[Using SourceMonkey](using-sourcemonkey.md).

## Contents

- [Setting up](#setting-up)
- [Picking up edits automatically](#picking-up-edits-automatically)
- [Paths to dependency files](#paths-to-dependency-files)
- [Local file overrides](#local-file-overrides)
- [Manifest files](#manifest-files)
- [Design details](#design-details)

## Setting up

1. Allow SourceMonkey to read local files: on `chrome://extensions`,
   enable **Allow access to file URLs** for SourceMonkey.
2. Keep your userscripts in a local directory. It might be a checkout
   of a GitHub repo.
3. Add that directory as a collection: enter its path in the **Add** box
   on the collections page.
   - SourceMonkey loads all userscripts (`*.user.js`) under the
     directory.
4. Edit your scripts in any editor, then reload the page they run on.

- You develop the same file that you publish. You don't need a separate
  "local" version of the script.
- To run the same scripts on other machines, push them to GitHub and add
  the repo as a collection there. SourceMonkey loads the current version
  of each script from the repo.
- For tools to run and test scripts in a test browser, see
  [sm-dev](sm-dev.md).

## Picking up edits automatically

For scripts on local disk, SourceMonkey finds and runs the latest
version automatically. You don't need to update anything after editing
a script.

- **Each time you load or reload a page**, SourceMonkey checks its
  scripts for changes. A script you just saved usually runs the new
  version on that same reload.
- **When you switch to a tab**, SourceMonkey checks its scripts too. If
  the page is still running an older version of a script, the toolbar
  icon turns purple. Reload the page to run the latest version.
- SourceMonkey checks each script at most once every 10 seconds. A
  second edit soon after the first can take a moment to show up.
- If you turn off automatic updates, for all collections or for one,
  SourceMonkey doesn't pick up edits this way. Use the collection's
  Update button after editing. See
  [Automatic updates](using-sourcemonkey.md#automatic-updates).

### New, renamed and deleted scripts

To pick up newly added script files, update the
collection on the collections page, or use **Update All**. Edits to
existing files don't need an update.

### Updating from other tools

Other tools (such as an editor command or a build script) can start an
update by opening one of these URLs:

- `chrome-extension://<id>/collections.html?update` updates all
  collections.
- `chrome-extension://<id>/collections.html?update_local` updates
  only collections on local disk.
- `chrome-extension://<id>/collections.html?update_file=<path>`
  updates the collections and scripts that cover that file or
  directory. This also finds a
  file you added, renamed or deleted. The page opens scrolled to what
  changed.

`<id>` is the extension's ID. SourceMonkey's default ID is
`cgeoigcimmclmhiamjicgccmojfdgkkd`, whether it's installed from the
Chrome Web Store, a release zip or a build from source.

## Paths to dependency files

Scripts load dependency files with the `@require`, `@resource` and `@icon`
headers.

- **Absolute URLs** work in all userscript managers, so use them in
  scripts you publish. With [local file overrides](#local-file-overrides),
  SourceMonkey can still load these files from local disk while you
  work on them.
- **Relative paths** (such as `../lib/util.js`) also work in
  SourceMonkey. They resolve against the script's own location.
  - A script from local disk can use relative paths only to files under
    its own directory.
  - A script from the web can use relative paths to any URL.
    This also works in Violentmonkey.
  - Tampermonkey doesn't support relative paths.

## Local file overrides

For scripts from local disk, SourceMonkey can load `@require` and
`@resource` files from local disk in place of their URLs. This lets you
edit a script and its libraries together, without changing their URLs.

- SourceMonkey looks for a local file whose path matches the end of the
  URL's host and path.
  - For example, `https://example.com/lib/util.js` can match
    `lib/util.js` or `example.com/lib/util.js`.
- It searches these directories in order:
  1. The script's own directory.
  2. The directory of the collection the script came from. A shared
     `lib/` at the top of a collection works for all scripts in it.
  3. The **Search paths** on the Options page, if you add any.
- If no local file matches, SourceMonkey loads the URL.

Local scripts can read any file under these directories as an
`@require` or `@resource`, so add only directories you trust.

## Manifest files

A **manifest file** (`script_manifest.json`) lists the scripts in a
collection.

- For a local directory or a GitHub directory URL, SourceMonkey can
  list the files inside it to find the scripts.
- Other web hosting sites might not have a way to list a directory's
  files. For scripts there, put a `script_manifest.json` in the
  top directory, and add the manifest's URL as the collection.
  The manifest gives SourceMonkey the list of scripts directly.

A manifest is a JSON array of paths, or an object with a `scripts`
array:

```json
["foo.user.js", "sub/bar.user.js", "https://example.com/baz.user.js"]
```

```json
{ "scripts": ["foo.user.js", "sub/bar.user.js"] }
```

Each entry can also be an object with a `path` field:

```json
{
  "scripts": [
    { "path": "foo.user.js", "note": "my fork of upstream" },
    { "path": "sub/bar.user.js" }
  ]
}
```

- SourceMonkey ignores the other fields in these objects. You can add
  your own fields to track more details about each script. (The
  [`userscript-collections`](../../skills/userscript-collections/SKILL.md)
  skill does this.)
- Relative paths resolve against the manifest's location. The same
  manifest works from a web server and from local disk.
- SourceMonkey loads only entries that end in `.user.js`.

To make a manifest for a directory of userscripts, use
`sm-dev manifest <dir> --create`. To update it later, use
`sm-dev manifest <dir>`, adding `--prune` to remove deleted scripts.
See `sm-dev help manifest`.

## Design details

These design docs describe how local development works in more detail:

- [Local file overrides](../local-file-overrides.md): how local files
  are matched to `@require` and `@resource` URLs.
- [Updates](../updates.md): when local scripts are checked for changes.
- [File access](../file-access.md): how SourceMonkey reads local
  directories.
