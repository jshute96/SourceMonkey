// Messages from the worker to the scripts on a page: GM_xmlhttpRequest's
// events, value changes, menu picks and so on. The bridge and the GM
// runtime, both in the isolated (USER_SCRIPT) world, take them.
//
// Chrome delivers `tabs.sendMessage` to `runtime.onMessage` there.
// Firefox gives user scripts no `onMessage`, so there we run a call in
// that world that hands the message to the same listeners, which they
// keep in `__smPushListeners`. The page can't see that world's globals.

import { isFirefox } from '../browser.js';

/** Which of the tab's documents to send to. All of them when empty. */
export interface PushTarget {
  frameId?: number;
  documentId?: string;
}

// What a send to a page with none of our scripts fails with in Chrome.
const NO_RECEIVER = 'Could not establish connection. Receiving end does not exist.';

/** Sends `message` to our listeners in `tabId`. Rejects when it reaches none. */
export async function pushToTab(tabId: number, message: unknown, target: PushTarget = {}): Promise<unknown> {
  if (!isFirefox()) return chrome.tabs.sendMessage(tabId, message, target);
  // Runs on the page's side of each document asked for.
  const code = `(() => {
    const listeners = globalThis.__smPushListeners;
    if (!listeners) return false;
    const message = JSON.parse(${JSON.stringify(JSON.stringify(message))});
    for (const listener of listeners) try { listener(message); } catch {}
    return true;
  })()`;
  const api = chrome.userScripts as unknown as {
    execute(injection: unknown): Promise<{ result?: unknown }[]>;
  };
  const results = await api.execute({
    target: {
      tabId,
      ...(target.documentId !== undefined ? { documentIds: [target.documentId] }
        : target.frameId !== undefined ? { frameIds: [target.frameId] } : { allFrames: true }),
    },
    js: [{ code }],
    world: 'USER_SCRIPT',
    injectImmediately: true,
  });
  if (!results.some((r) => r.result === true)) throw new Error(NO_RECEIVER);
  return undefined;
}
