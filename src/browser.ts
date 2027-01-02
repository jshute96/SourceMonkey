// Which browser the extension is running in, for the few places where
// Firefox needs something different (docs/firefox.md). One build of the
// code runs in both.
//
// The extension's own URL tells them apart: it is there in every
// context from the start, and a user agent can be changed. Under Node
// (sm-dev, unit tests) there is no location, and the answer is Chrome,
// the browser sm-dev drives.

/** The page Firefox runs the background script in. See background.html. */
export const BACKGROUND_PAGE = 'background.html';

function ownLocation(): { protocol?: string; pathname?: string } | undefined {
  return (globalThis as { location?: { protocol?: string; pathname?: string } }).location;
}

export function isFirefox(): boolean {
  return ownLocation()?.protocol === 'moz-extension:';
}

/** Whether this code runs in the extension itself, not in Node. */
export function inExtension(): boolean {
  const protocol = ownLocation()?.protocol;
  return protocol === 'chrome-extension:' || protocol === 'moz-extension:';
}

/**
 * Whether this is Firefox's background page. Firefox has no extension
 * service workers, so the background script runs in a page there, and
 * has a `document`.
 */
export function isBackgroundPage(): boolean {
  return isFirefox() && ownLocation()?.pathname === `/${BACKGROUND_PAGE}`;
}

/**
 * Whether the extension can open `url` in a tab. Firefox lets no
 * extension open a `file:` URL, by a link or through the tabs API.
 */
export function canOpenInTab(url: string): boolean {
  return !(isFirefox() && url.startsWith('file:'));
}

/** The browser's name, for text a person reads. */
export function browserName(): string {
  return isFirefox() ? 'Firefox' : 'Chrome';
}
