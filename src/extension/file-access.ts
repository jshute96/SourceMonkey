// The "Allow access to file URLs" probe and the banner that explains a
// failed `file://` read, shared by every extension page that can hit
// one (collections page, script viewer / install preview).
//
// The toggle lives on `chrome://extensions` and is invisible from a
// fetch's point of view: with it off, reading a local file fails with
// the same opaque error a missing file produces (see
// [docs/file-access.md]). So a page that couldn't read a local file
// asks here whether the toggle is the reason, and shows a banner that
// names it and links to the page that fixes it.
//
// Firefox has the same setting under another name, in its Add-ons
// Manager, which an extension can't open (docs/firefox.md#local-files).
//
// Page-only — `chrome.extension` is not exposed to the service worker.

import { isFirefox } from '../browser.js';

// Whether the per-extension file-access toggle is on. Callback-style
// API, so it gets a promise wrapper.
//
// Never rejects. Callers use this to decide whether to *explain* a
// failure, and an explanation is not worth taking a page down for — a
// probe that throws (API renamed, unexpected context) reports "allowed"
// so the banner stays away and everything else renders as usual.
export function isFileSchemeAccessAllowed(): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      chrome.extension.isAllowedFileSchemeAccess((allowed) => resolve(allowed));
    } catch {
      resolve(true);
    }
  });
}

// The banner itself. It gives no step after turning the setting on:
// changing it restarts the extension, which closes this page.
export function renderFileAccessBanner(): HTMLElement {
  const div = document.createElement('div');
  div.className = 'banner';

  const heading = document.createElement('strong');
  heading.textContent = 'File access is disabled.';
  div.appendChild(heading);

  const explain = document.createElement('p');
  explain.textContent = 'SourceMonkey can\'t read local files.';
  div.appendChild(explain);

  div.appendChild(isFirefox() ? firefoxFileAccessFixLine() : extensionSettingsFixLine('p', 'Allow access to file URLs'));

  return div;
}

function firefoxFileAccessFixLine(): HTMLElement {
  const line = document.createElement('p');
  const code = (text: string): HTMLElement => {
    const el = document.createElement('code');
    el.textContent = text;
    return el;
  };
  line.append(
    'Open ', code('about:addons'), ', select SourceMonkey, and turn on "', code('Access local files on your computer'),
    '" under "Permissions and data".',
  );
  return line;
}

// The fix for a setting on the extension's details page, as a line of
// the page's own: "Open extension settings and enable "<setting>" for
// SourceMonkey." The file access banner and the "Allow User Scripts"
// banners share it, so they read alike.
export function extensionSettingsFixLine(tag: 'p' | 'span', setting: string): HTMLElement {
  const line = document.createElement(tag);
  const name = document.createElement('code');
  name.textContent = setting;
  line.append('Open ', extensionDetailsLink('extension settings'), ' and enable "', name, '" for SourceMonkey.');
  return line;
}

// A link to the extension's details page, reading `text`. chrome:// URLs
// are blocked from <a href> navigation, so we use a click handler that
// calls chrome.tabs.create — that path is allowed from extension pages.
// Rendered as an <a> so it looks/behaves like any other link.
function extensionDetailsLink(text: string): HTMLElement {
  const url = `chrome://extensions/?id=${chrome.runtime.id}`;
  const a = document.createElement('a');
  a.href = url;
  a.textContent = text;
  a.className = 'chrome-text-link';
  a.addEventListener('click', (event) => {
    event.preventDefault();
    // Caught, not dropped: an unhandled rejection in an extension page
    // is filed under chrome://extensions/?errors, which is the panel
    // this banner is trying to send the user to — arriving there to
    // find SourceMonkey's own error would be its own kind of confusing.
    // A `chrome://` target has no realistic failure, so there is
    // nothing to say beyond leaving the link inert.
    chrome.tabs.create({ url }).catch(() => { /* nothing to fall back to */ });
  });
  return a;
}
