# Suggestion Box

The collections page shows a "Suggested scripts" box of collections
and scripts to install, above the collections. It is how a new install
finds the example scripts: nothing is installed until the user asks.

The list is `SUGGESTIONS` in `src/suggestions.ts`. Each title
links to more about it (`infoUrl`). A site named in a title
(`siteLink`, such as example.com) links to the site instead:

- **SourceMonkey example scripts for example.com**: the `userscripts/example.com`
  manifest on GitHub Pages. Add collection adds it in place, named after the
  suggestion, with no dialog.
- **SourceMonkey API and header demos**: the `userscripts/api-examples` manifest on
  GitHub Pages, added the same way.
  - Not the GitHub folder: listing one goes through GitHub's API, which
    rate-limits unauthenticated use.
  - The folder used to be `userscripts/examples`. Its manifest stays
    there for collections added from it, and lists the scripts in
    `userscripts/api-examples` by relative path.
- **SourceMonkey scripts for Greasy Fork**: the `userscripts/greasyfork`
  manifest on GitHub Pages, added the same way. Its description is a
  list, which the box shows as bullets, and text in `**…**` shows in
  bold.

A suggestion can also be a single script (`kind: 'script'`). Its
Install button opens the script's install page in a new tab. None of
the current suggestions is a script.

## What shows

- **Installed suggestions are left out.**
  - A collection counts as installed when a collection has one of its
    `collectionPaths` (the GitHub folder, or the GitHub Pages manifest,
    at the folder's current or old location).
  - A script counts when any installed script has its `@namespace` and
    `@name` (or an earlier `@name`), from wherever it was installed.
- **No box when nothing is left.** When every suggestion is installed,
  or the box is off, the page shows no box.
- The box repaints with the page, so it updates as installs land, from
  this tab or another.
- A suggestion added by an update shows in the box like the others,
  while the box is on.

## Closing it

- The × button turns the box off: it stores `"smShowSuggestions": false`
  through the worker's `writeSetting`.
- The box stays off until the Options checkbox "Show suggested scripts",
  the same setting, turns it back on. Updates don't change it.

## First run

A new install opens the install and update page, whose **Open
SourceMonkey** button leads to the box on the collections page. An unpacked copy opens the
collections page itself. See [storage.md](storage.md#first-run).

## sm-dev

Browsers sm-dev starts have the box off: `"smShowSuggestions": false`
is set with `firstRunComplete` when the profile is prepared
(`primeFirstRun` in `src/harness/extension-launch.ts`).
