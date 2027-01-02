// The "Allow User Scripts" probe and the text that explains it being
// off, shared by the banner on the collections page and the welcome
// page, and the popup's bar.
//
// The toggle lives on `chrome://extensions`. While it's off nothing
// injects, though matching still works (the badge counts scripts).
// In Firefox it is a permission SourceMonkey asks for, which Firefox
// grants only from a click, so the fix is a button there.
//
// Pages ask here, since Chrome tells them nothing when it changes:
// turning it on or off changes `chrome.userScripts` in open pages at
// once, with no event.

import { browserName, isFirefox } from '../browser.js';
import { extensionSettingsFixLine } from './file-access.js';
import { SCRIPTS_BLOCKED_DETAIL, SCRIPTS_BLOCKED_HEADING, USER_SCRIPTS_OFF_HEADING } from './popup-view.js';

export { USER_SCRIPTS_OFF_HEADING };

export type UserScriptsState = { usable: true } | { usable: false; error?: string };

// Whether chrome.userScripts is callable. The namespace's presence only
// confirms the permission is in the manifest; the toggle still has to be
// on before a call works.
//
// Returns Chrome's error message so a page can show anything that isn't
// the routine "toggle is off" case. That case has no error: with the
// toggle off, Chrome leaves `chrome.userScripts` out, and the banner's
// fix line already says what to do. Asks for no scripts by id, so the
// call returns none: the popup probes on every redraw.
export async function probeUserScriptsApi(): Promise<UserScriptsState> {
  if (!chrome.userScripts) return { usable: false };
  try {
    await chrome.userScripts.getScripts({ ids: [] });
    return { usable: true };
  } catch (err) {
    return { usable: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// The fix, as a line of the page's own: "Open extension settings and
// enable "Allow User Scripts" for SourceMonkey."
export function userScriptsFixLine(tag: 'p' | 'span'): HTMLElement {
  return isFirefox() ? permissionLine(tag) : extensionSettingsFixLine(tag, 'Allow User Scripts');
}

// Firefox's: a button that asks for the permission. Reloads the page
// once it's granted, since the page drew itself without it. The worker
// hears of the grant itself (`installPermissionListener`).
function permissionLine(tag: 'p' | 'span'): HTMLElement {
  const line = document.createElement(tag);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'allow-user-scripts';
  button.textContent = 'Allow user scripts';
  button.addEventListener('click', () => {
    // First thing in the click, or Firefox refuses to ask.
    chrome.permissions.request({ permissions: ['userScripts'] }).then((granted) => {
      if (granted) location.reload();
    }).catch((err: unknown) => {
      console.info('[SourceMonkey] could not ask for the user scripts permission:', err);
    });
  });
  line.append(button);
  return line;
}

// The banner for a page's body. `error` is the probe's.
export function renderUserScriptsBanner(error?: string): HTMLElement {
  const div = document.createElement('div');
  // Red: nothing runs until it's fixed. The popup's bar matches.
  div.className = 'banner banner-error';

  const heading = document.createElement('strong');
  heading.textContent = USER_SCRIPTS_OFF_HEADING;
  div.appendChild(heading);

  // The raw API error, so a failure other than the toggle being off
  // (a revoked permission, say) isn't masked by the toggle advice.
  if (error) {
    const detail = document.createElement('p');
    detail.className = 'banner-detail';
    // Only Chrome's own message is in code type.
    const message = document.createElement('code');
    message.textContent = error;
    detail.append(`${browserName()} reported: `, message);
    div.appendChild(detail);
  }

  div.appendChild(userScriptsFixLine('p'));
  return div;
}

// The banner for a copy that may not run scripts (install-block.ts). A page
// shows it in place of its other notices: none of them matter until this
// one is fixed.
export function renderBlockedBanner(): HTMLElement {
  const div = document.createElement('div');
  div.className = 'banner banner-error scripts-blocked-banner';
  const heading = document.createElement('strong');
  heading.textContent = SCRIPTS_BLOCKED_HEADING;
  const detail = document.createElement('p');
  detail.textContent = SCRIPTS_BLOCKED_DETAIL;
  div.append(heading, detail);
  return div;
}

// Calls `recheck` when the person comes back to this page, perhaps from
// changing the toggle. Coming back to this tab fires `visibilitychange`;
// coming back to this window from another one fires only `focus`. Both
// run one recheck, since a return can fire both.
export function onReturnToPage(recheck: () => void): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const schedule = (): void => {
    timer ??= setTimeout(() => {
      timer = null;
      recheck();
    }, 50);
  };
  window.addEventListener('focus', schedule);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule();
  });
}
