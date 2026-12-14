// The collections page's suggestion box: collections and scripts a new
// user may want to install. While it's on, it lists every suggestion
// that isn't installed, so one added by an update shows up there too.
//
// - Closing the box turns it off (`SHOW_SUGGESTIONS_KEY`), and only the
//   Options page's "Show suggested scripts" checkbox turns it back on.
//
// See [docs/suggestions.md].

import { getValue, type ParsedHeader } from './userscript-header.js';

// `chrome.storage.local` key: whether the box shows, a boolean. Absent
// means on.
export const SHOW_SUGGESTIONS_KEY = 'smShowSuggestions';

export interface Suggestion {
  // Names the suggestion's row on the page.
  id: string;
  // Also the name a suggested collection is added under.
  title: string;
  // A list shows as bullets. Text in `**…**` shows in bold.
  description: string | readonly string[];
  // A collection is added in place; a script opens its install page.
  kind: 'collection' | 'script';
  // Where the title links to, for more about it.
  infoUrl: string;
  // A site named in the title: that part of the title links to the
  // site instead of `infoUrl`.
  siteLink?: { text: string; url: string };
  // What installing it adds or opens.
  location: string;
  // Collection paths that count as this collection being installed.
  collectionPaths?: readonly string[];
  // The script's `@namespace` and any of its `@name`s, so a copy
  // installed from any location counts.
  scriptIdentity?: { namespace: string; names: readonly string[] };
}

const PAGES = 'https://jshute96.github.io/SourceMonkey';
const REPO = 'https://github.com/jshute96/SourceMonkey/tree/main';
// On github.com, which renders it.
const README = 'https://github.com/jshute96/SourceMonkey/blob/main/userscripts/README.md';

export const SUGGESTIONS: readonly Suggestion[] = [
  {
    id: 'sourcemonkey-example-com',
    title: 'SourceMonkey example scripts for example.com',
    description: 'Scripts that run on example.com, showing userscript features and manager behaviors.',
    kind: 'collection',
    infoUrl: 'https://github.com/jshute96/SourceMonkey/blob/main/userscripts/example.com/README.md',
    siteLink: { text: 'example.com', url: 'https://example.com/' },
    location: `${PAGES}/userscripts/example.com/script_manifest.json`,
    collectionPaths: [
      `${REPO}/userscripts/example.com`,
      `${PAGES}/userscripts/example.com/script_manifest.json`,
    ],
  },
  {
    id: 'sourcemonkey-examples',
    title: 'SourceMonkey API and header demos',
    description: 'Demo pages, with scripts showing the GM_* APIs and headers SourceMonkey supports.',
    kind: 'collection',
    // On github.com, which renders it; GitHub Pages serves it as plain text.
    infoUrl: 'https://github.com/jshute96/SourceMonkey/blob/main/userscripts/api-examples/README.md',
    // The GitHub Pages copy, not the GitHub folder: listing a folder
    // goes through GitHub's API, which rate-limits unauthenticated use.
    location: `${PAGES}/userscripts/api-examples/script_manifest.json`,
    collectionPaths: [
      `${REPO}/userscripts/api-examples`,
      `${PAGES}/userscripts/api-examples/script_manifest.json`,
      // The folder's old location. Its manifest stays there and lists
      // the scripts at the new location.
      `${REPO}/userscripts/examples`,
      `${PAGES}/userscripts/examples/script_manifest.json`,
    ],
  },
  {
    id: 'sourcemonkey-greasyfork',
    title: 'SourceMonkey scripts for Greasy Fork',
    description: [
      '**Show test results for all scripts tested with SourceMonkey.**',
      'Allow tools to open pre-filled upload forms from a URL.',
    ],
    kind: 'collection',
    infoUrl: `${README}#greasy-fork-helpers`,
    siteLink: { text: 'Greasy Fork', url: 'https://greasyfork.org/' },
    location: `${PAGES}/userscripts/greasyfork/script_manifest.json`,
    collectionPaths: [
      `${REPO}/userscripts/greasyfork`,
      `${PAGES}/userscripts/greasyfork/script_manifest.json`,
    ],
  },
];

// The suggestions the box lists: every one that isn't installed. An
// empty list means no box.
export function pendingSuggestions(
  collectionPaths: readonly string[],
  headers: readonly (ParsedHeader | null)[],
  suggestions: readonly Suggestion[] = SUGGESTIONS,
): Suggestion[] {
  const paths = new Set(collectionPaths);
  const hasScript = (id: { namespace: string; names: readonly string[] }): boolean => headers.some((h) => (
    h !== null
    && id.names.includes(getValue(h, 'name')?.trim() ?? '')
    && (getValue(h, 'namespace')?.trim() ?? '') === id.namespace
  ));
  return suggestions.filter((s) => (
    !s.collectionPaths?.some((p) => paths.has(p))
    && !(s.scriptIdentity && hasScript(s.scriptIdentity))
  ));
}
