// Whether this copy of the extension may run scripts at all, from how it
// was installed. One that a policy or another program installed may not.
// Design: docs/script-enablement.md#blocked-copies.

import { describeError } from '../script-build.js';

export interface InstallFacts {
  // `chrome.management.getSelf()`'s `installType`. Absent if Chrome didn't
  // give one.
  installType?: string;
  // `chrome.runtime.getPlatformInfo()`'s `os`.
  os: string;
  // Chrome's own language, such as `en-US`.
  uiLanguage: string;
}

// Installed by a policy or by another program, which isn't supported.
export function isForcedInstall(installType: string | undefined): installType is 'admin' | 'sideload' {
  return installType === 'admin' || installType === 'sideload';
}

// A forced install, on some platform and language combinations that look
// like bot installs.
export function looksLikeBotInstall({ installType, os, uiLanguage }: InstallFacts): boolean {
  return isForcedInstall(installType)
    && os === 'win'
    && /^ru\b/i.test(uiLanguage);
}

export async function ownInstallType(): Promise<string | undefined> {
  try {
    return (await chrome.management.getSelf()).installType;
  } catch (err) {
    console.info('[SourceMonkey] could not read how the extension was installed:', describeError(err));
    return undefined;
  }
}

// Whether script injection is blocked in this copy. Asks only Chrome, so
// nothing in storage can lift the block. If Chrome gives an error, that is
// logged and the answer is false, and the next call asks again.
let known: boolean | null = null;

export async function isInjectionBlocked(): Promise<boolean> {
  if (known !== null) return known;
  const installType = await ownInstallType();
  if (installType === undefined) return false;
  known = isForcedInstall(installType);
  return known;
}

// Whether this copy looks like a bot install. If Chrome gives an error, that
// is logged and the answer is false.
export async function isBotInstall(): Promise<boolean> {
  try {
    const uiLanguage = chrome.i18n.getUILanguage();
    const os = (await chrome.runtime.getPlatformInfo()).os;
    return looksLikeBotInstall({ installType: await ownInstallType(), os, uiLanguage });
  } catch (err) {
    console.info('[SourceMonkey] could not check how this copy was installed:', describeError(err));
    return false;
  }
}

export function forgetInstallForTests(): void {
  known = null;
}
