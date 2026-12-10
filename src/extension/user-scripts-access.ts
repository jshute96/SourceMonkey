// The "Allow User Scripts" probe and the text that explains it being
// off, shared by the collections page's banner and the popup's bar.
//
// The toggle lives on `chrome://extensions`. While it's off nothing
// injects, though matching still works (the badge counts scripts).
// Pages ask here, since Chrome tells them nothing when it changes:
// turning it on or off changes `chrome.userScripts` in open pages at
// once, with no event.

import { extensionSettingsFixLine } from './file-access.js';
import { USER_SCRIPTS_OFF_HEADING } from './popup-view.js';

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
  return extensionSettingsFixLine(tag, 'Allow User Scripts');
}
