// The global switch that turns script injection off, on the toolbar popup,
// the collections page and the welcome page. It overrides the
// switch on each collection and script without changing them, sm-dev's test
// collections included. Manual scripts ignore it.
// Design: docs/script-enablement.md#the-global-switch.

import { assertWorkerContext } from '../run-context.js';
import { isInjectionBlocked } from './install-block.js';

// `chrome.storage.local` key: false when script injection is off. Absent
// means on.
export const SCRIPTS_ON_KEY = 'smScriptsOn';

export function parseScriptsOn(value: unknown): boolean {
  return value !== false;
}

// Whether scripts are injected: the switch, and off in a blocked copy
// (install-block.ts) whatever the switch is.
export async function readScriptsOn(): Promise<boolean> {
  if (await isInjectionBlocked()) return false;
  const got = await chrome.storage.local.get(SCRIPTS_ON_KEY);
  return parseScriptsOn(got[SCRIPTS_ON_KEY]);
}

// Turn the switch on or off. Worker only: pages call the same name in
// worker-client.ts, and the popup sends `POPUP_SET_ENABLED_MESSAGE`.
// The match index and the registration sync pick the change up from
// its storage event.
export async function setScriptsOn(on: boolean): Promise<void> {
  assertWorkerContext('write storage');
  if (on) await chrome.storage.local.remove(SCRIPTS_ON_KEY);
  else await chrome.storage.local.set({ [SCRIPTS_ON_KEY]: false });
}
