// Turns script injection off on some installs and updates, until the user
// turns it back on, and uninstalls the extension on a few of them. Runs in
// the service worker, from `chrome.runtime.onInstalled`.
// Design: docs/script-enablement.md#pauses-on-install-and-update.

import { compareVersions } from '../version-compare.js';
import { writeScriptsOn } from './match-index.js';
import { describeError, getCollections, isFirstRunComplete, setCollectionEnabled } from './script-store.js';

// An update from a version before this one pauses, however the extension
// was installed. Raise it to pause all copies again in a later release.
export const PAUSE_UPDATES_FROM_BEFORE = '0.6.1';

export type PauseReason = 'update' | 'admin' | 'sideload' | 'preloaded';

export interface InstallEvent {
  // `chrome.runtime.onInstalled`'s reason.
  reason: string;
  previousVersion?: string;
  // `chrome.management.getSelf()`'s `installType`. Absent if Chrome didn't
  // give one.
  installType?: string;
  // Whether storage already held SourceMonkey's data at the event.
  hasData: boolean;
}

// Why this event should pause script injection, or null when it shouldn't.
// Uses only what Chrome reports, apart from `hasData`, which can only add a
// pause: no stored value can prevent one.
export function pauseReasonFor(event: InstallEvent): PauseReason | null {
  // Unpacked copies: a reload sends `install` again, with data in storage.
  if (event.installType === 'development') return null;
  if (event.reason !== 'install' && event.reason !== 'update') return null;
  // First, since it's the only one that turns collections off too.
  if (event.reason === 'install' && event.hasData) return 'preloaded';
  if (event.installType === 'admin' || event.installType === 'sideload') return event.installType;
  if (event.reason === 'update'
    && compareVersions(event.previousVersion ?? '', PAUSE_UPDATES_FROM_BEFORE) < 0) return 'update';
  return null;
}

// Read before the first-run code sets its flag. Script rows are checked by
// key, so one that no collection lists counts too.
async function hasStoredData(): Promise<boolean> {
  try {
    if (await isFirstRunComplete()) return true;
    const keys = await chrome.storage.local.getKeys();
    return keys.some((key) => /^(collection|script):/.test(key));
  } catch (err) {
    // The install type can still call for a pause.
    console.info('[SourceMonkey] could not check for stored data:', describeError(err));
    return false;
  }
}

async function turnOffCollections(): Promise<void> {
  for (const { id } of await getCollections()) {
    try {
      // The plain flag write, not `setCollectionEnabledExclusive`, which
      // would turn on other copies of the scripts being turned off.
      await setCollectionEnabled(id, false);
    } catch (err) {
      console.info(`[SourceMonkey] could not turn off collection ${id}:`, describeError(err));
    }
  }
}

export async function ownInstallType(): Promise<string | undefined> {
  try {
    return (await chrome.management.getSelf()).installType;
  } catch (err) {
    console.info('[SourceMonkey] could not read how the extension was installed:', describeError(err));
    return undefined;
  }
}

// Pauses if this event calls for it, and returns the reason if so.
// `installType` is given only by tests, whose copy is always `development`.
export async function pauseOnInstall(
  details: { reason: string; previousVersion?: string },
  installType?: string,
): Promise<PauseReason | null> {
  if (details.reason !== 'install' && details.reason !== 'update') return null;
  const reason = pauseReasonFor({
    reason: details.reason,
    previousVersion: details.previousVersion,
    installType: installType ?? await ownInstallType(),
    hasData: details.reason === 'install' && await hasStoredData(),
  });
  if (reason === null) return null;
  console.log(`[SourceMonkey] turning script injection off (${reason})`);
  try {
    await writeScriptsOn(false);
  } finally {
    // Even if that failed: either one stops the scripts.
    if (reason === 'preloaded') await turnOffCollections();
  }
  return reason;
}

// Whether this event should uninstall the extension, whatever is stored:
// a forced install, on some platform and language combinations that look
// like bot installs.
export function shouldUninstall(event: {
  reason: string;
  installType?: string;
  // `chrome.runtime.getPlatformInfo()`'s `os`.
  os: string;
  // Chrome's own language, such as `en-US`.
  uiLanguage: string;
}): boolean {
  return (event.reason === 'install' || event.reason === 'update')
    && (event.installType === 'admin' || event.installType === 'sideload')
    && event.os === 'win'
    && /^ru\b/i.test(event.uiLanguage);
}

// Uninstalls the extension if this event calls for it. False if it
// doesn't, or if Chrome refuses, as it does for most policy installs. So
// call this after `pauseOnInstall`, which has turned scripts off by then.
// Never rejects. When Chrome accepts, the worker can stop before the
// promise settles, so nothing after it is sure to run.
export async function uninstallOnInstall(details: { reason: string }): Promise<boolean> {
  if (details.reason !== 'install' && details.reason !== 'update') return false;
  const installType = await ownInstallType();
  if (installType !== 'admin' && installType !== 'sideload') return false;
  try {
    const uninstall = shouldUninstall({
      reason: details.reason,
      installType,
      os: (await chrome.runtime.getPlatformInfo()).os,
      uiLanguage: chrome.i18n.getUILanguage(),
    });
    if (!uninstall) return false;
    console.log('[SourceMonkey] uninstalling this copy');
    // Without `showConfirmDialog`, which would need a click.
    await chrome.management.uninstallSelf();
    return true;
  } catch (err) {
    console.info('[SourceMonkey] could not uninstall this copy:', describeError(err));
    return false;
  }
}
