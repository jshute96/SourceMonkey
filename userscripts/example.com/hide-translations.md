# <img src="../site-icons/icon-jshute96.github.io_SourceMonkey_userscripts_example.com_example-icon.png" width="24" height="24" alt=""> example.com: Hide translated text

## Summary

example.com now repeats its one paragraph in Arabic, Chinese, French,
Russian and Spanish as well as English. This script removes the extra
copies and keeps only the paragraph in your browser's language.

## Visible changes

* The page shows one paragraph and the "Learn more" link. The book icon
  above the paragraph stays.
* A bullet under "Installed userscripts" (from `installed-list.js`, shared
  with the other example.com scripts) shows what the script does.

## Implementation

* The served HTML has one English `<p>`. The page's `/s.js` runs at the
  end of `<body>` and inserts a `<p lang=..>` per other language after
  it. It sets `lang="en"` on the English one, then moves the paragraph
  matching `navigator.languages` (English when none match) to the top
  of `<body>`, ahead of the rest.
* `s.js` is a synchronous script, so it has finished by `document-end`.
  The script then removes each `body > p[lang] ~ p[lang]`: every
  `lang` paragraph after the first one.
* It assumes all copies are `<body>`'s direct children with a `lang`
  attribute, and that the chosen one comes before the others.
