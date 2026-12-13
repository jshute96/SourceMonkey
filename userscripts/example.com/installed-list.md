# example.com: Installed-list helper

## Summary

Shared `@require`-able helper rather than a userscript of its own.
Lets each example.com userscript register a bullet under a single
"Installed userscripts" section at the bottom of the page.

Exercises `@require` end to end: loading a helper by URL, and multiple
separately-sandboxed scripts collaborating through the live DOM.

## Visible changes

- Adds an `<h2>Installed userscripts</h2>` and a `<ul>` at the bottom
  of `<body>` the first time a script registers itself.
- Each registering script adds one `<li>` listing its name and a
  short description of what it does. The bullets are sorted by
  filename.
- The heading and list are up to 44rem wide, wider than example.com's
  26em `<body>`, so most bullets fit on one line. Their text is
  left-aligned.
- A horizontal rule above the heading separates the section from the
  page, at the section's width.

## Implementation

### Why it exists

It's an example for checking that `@require` actually works
end-to-end in each manager. The example.com scripts are tiny
and otherwise unrelated; the shared `@require` lets them collaborate
on one DOM section.

### How scripts use it

Each script adds the directive:

```
// @require https://jshute96.github.io/SourceMonkey/userscripts/example.com/installed-list.js
```

It's a full URL because some userscript managers don't resolve
relative `@require` paths. For a script installed from a local
directory, SourceMonkey reads the local `installed-list.js` in place
of the URL. Other managers download the copy on GitHub, so they get
changes to it only after a push. The manager runs the file in the
userscript's sandbox immediately before the body. The body then calls:

- `smExampleAddInstalledScript(filename, ...descriptionParts)` —
  idempotently creates the heading + `<ul>` on first call (looked
  up by ID), then appends a `<li>`. `filename` is the full
  userscript basename (e.g. `'bold-on-hover.user.js'`) and is
  rendered as inline `<code>`. Each `descriptionParts` entry may be
  a string or a DOM Node — pass `smExampleCode('Error')` to embed an
  inline `<code>` segment mid-sentence.
- `smExampleCode(text)` — returns a `<code>` element with `text` as
  its content. Use for inline code/keyword formatting inside a
  bullet description.
- `smExampleAppendAboveInstalledList(node)` — inserts arbitrary UI
  above the heading if the section already exists, otherwise appends
  to body. Used by `error-buttons` so the button stays visible above
  the bullet list.

### What we assume stays stable

- example.com's `<body>` is the right container for both the
  trailing installed-list and any per-script UI we add.
- Each example.com userscript runs in its own sandbox (separate
  copies of these top-level `function` declarations and constants).
  The collaboration is via the live DOM, keyed off the heading and
  list IDs.
