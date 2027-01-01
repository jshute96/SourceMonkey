// Opens the welcome page (src/welcome.html) after SourceMonkey itself is
// installed or updated.
// Runs in the service worker. Design: docs/storage.md#first-run.

import { assertWorkerContext } from '../run-context.js';
import { findTab } from './page-links.js';
import { describeError } from './script-store.js';

export type InstallPage = 'install' | 'update';

// `chrome.storage.local` key: the page still to open, absent when none.
// Chrome can send the install event while it has no window to open a tab
// in, such as for an update as it starts.
export const INSTALL_PAGE_KEY = 'installPage';

// The page this `chrome.runtime.onInstalled` event calls for, or null for
// none. Uses only what Chrome reports, so no stored value can hide it.
export function installPageFor(event: {
  reason: string;
  previousVersion?: string;
  version: string;
  // `chrome.management.getSelf()`'s, or undefined if Chrome gave none.
  installType?: string;
}): InstallPage | null {
  // Unpacked copies: each reload sends an event.
  if (event.installType === 'development') return null;
  if (event.reason === 'install') return 'install';
  if (event.reason === 'update' && event.previousVersion !== event.version) return 'update';
  return null;
}

export async function showInstallPage(page: InstallPage): Promise<void> {
  assertWorkerContext('write storage');
  try {
    await chrome.storage.local.set({ [INSTALL_PAGE_KEY]: page });
  } catch (err) {
    // Storage may be full. Then this is the only try.
    console.info('[SourceMonkey] could not save that the welcome page is still to open:', describeError(err));
    await openPage(page).catch(logNotOpened);
    return;
  }
  await openPendingInstallPage();
}

function logNotOpened(err: unknown): void {
  console.info('[SourceMonkey] could not open the welcome page yet:', describeError(err));
}

// In the tab left from an earlier install or update, if there is one, so
// they don't pile up.
async function openPage(page: InstallPage): Promise<void> {
  const file = chrome.runtime.getURL('welcome.html');
  const url = page === 'update' ? `${file}?updated` : file;
  const old = await findTab(null, (open) => open === file || open.startsWith(`${file}?`));
  if (old) await chrome.tabs.update(old.tabId, { url, active: true });
  else await chrome.tabs.create({ url });
}

// One at a time, so an install event and a new window can't both open it.
let opening: Promise<void> = Promise.resolve();

// Opens the page if one is still to open. If Chrome can't open a tab now
// (it has no window, or the user is dragging a tab), the page stays for the
// next call. Never rejects.
export function openPendingInstallPage(): Promise<void> {
  opening = opening.then(async () => {
    try {
      const page = (await chrome.storage.local.get(INSTALL_PAGE_KEY))[INSTALL_PAGE_KEY];
      if (page !== 'install' && page !== 'update') return;
      await openPage(page);
      await chrome.storage.local.remove(INSTALL_PAGE_KEY);
    } catch (err) {
      logNotOpened(err);
    }
  });
  return opening;
}
