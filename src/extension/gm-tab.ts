// SW-side `GM_openInTab` dispatcher.
//
// Owns the (requestId ↔ chrome tab id ↔ originator tab id) mapping
// so we can route close events back to the page that opened the tab.
// Per-call state is small; we keep two maps for O(1) lookup either
// way:
//
//   requestState: requestId -> { tabId?, originatorTabId, scriptId }
//   tabIdToRequest: chromeTabId -> requestId
//
// `requestState` is kept in session storage (`session-mirror.ts`), so
// the handle's `close()` and `onclose` still work after Chrome stops an
// idle worker. Every export waits for the restore first.

import { browserName } from '../browser.js';
import { dropEntriesForOriginator } from './gm-originator-map.js';
import { sessionMirror } from './session-mirror.js';
import { hasAllowedScheme, WEB_SCHEMES } from './gm-url-scheme.js';

interface RequestEntry {
  originatorTabId: number;
  // Which userscript called GM_openInTab. Kept so the SW can stamp the
  // close event with that script's execution world — see `pushWorld`
  // in background.ts.
  scriptId: string;
  // Assigned once chrome.tabs.create resolves. Until then the
  // request is "creating".
  tabId: number | null;
  // Set when closeGmTab fires before chrome.tabs.create has
  // resolved. The create callback checks this and immediately
  // removes the freshly-opened tab, so a fast-then-close caller
  // doesn't leak an unwanted tab.
  closeRequested: boolean;
}

const requestState = new Map<string, RequestEntry>();
const tabIdToRequest = new Map<number, string>();

const mirror = sessionMirror('sm:gm-open-tabs', {
  snapshot: () => Object.fromEntries(requestState),
  restore: (stored, liveTabIds) => {
    if (!stored || typeof stored !== 'object') return false;
    let dropped = false;
    for (const [requestId, entry] of Object.entries(stored as Record<string, RequestEntry>)) {
      // Only a gone originator drops the entry. A gone opened tab is
      // often the event that woke this worker, and its close still has
      // to reach the page.
      if (liveTabIds && !liveTabIds.has(entry.originatorTabId)) { dropped = true; continue; }
      requestState.set(requestId, entry);
      if (entry.tabId != null) tabIdToRequest.set(entry.tabId, requestId);
    }
    return dropped;
  },
});

export interface GmTabOpenPayload {
  scriptId: string;
  requestId: string;
  url: string;
  active: boolean;
  // TM's `insert: true` → place the new tab right after the opener.
  // chrome.tabs.create takes an `openerTabId` (which biases Chrome to
  // put the tab next to the opener) — we use that as a best-effort
  // proxy. Exact-positional `insert` (with `index`) would require
  // querying the opener tab's index first; not worth the round-trip
  // for v1.
  insert: boolean;
}

export interface GmTabOpenResult {
  ok: boolean;
  tabId?: number;
  error?: string;
}

// Only http(s) targets are allowed. The URL comes straight from
// page-supplied message payload, so without this gate a script could
// ask the privileged SW to open `file://`, `chrome://`, or
// `chrome-extension://` tabs (local-file disclosure, settings pages,
// other extensions' pages). TM/VM's GM_openInTab is web-oriented;
// restricting to http/https matches the realistic use and closes the
// scheme-smuggling hole.
export function isAllowedTabUrl(url: string): boolean {
  return hasAllowedScheme(url, WEB_SCHEMES);
}

// The refusal a script sees for a URL `isAllowedTabUrl` rejects.
export function tabUrlRefusedMessage(url: string): string {
  return `GM_openInTab: refusing non-http(s) URL ${url}`;
}

// Open a new tab on behalf of a script. Returns the assigned chrome
// tab id (or an error) and stores the originator mapping so close
// events can be routed back.
export async function openGmTab(
  payload: GmTabOpenPayload,
  originatorTabId: number,
  // Run on the new tab before it loads the URL: it opens blank, this
  // runs, then the URL loads. For a tab sm-dev controls, whose claim
  // has to be on the new tab before its scripts ask (sm-dev-link.ts).
  beforeLoad?: (tabId: number) => Promise<void>,
): Promise<GmTabOpenResult> {
  if (!isAllowedTabUrl(payload.url)) {
    return { ok: false, error: tabUrlRefusedMessage(payload.url) };
  }
  // Stash the entry first so a close event arriving between
  // chrome.tabs.create resolving and the page receiving the reply
  // can still find the request. The originator can't have called
  // close() yet because it doesn't have the tabId yet, but the user
  // could theoretically close the new tab manually that fast.
  await mirror.ready();
  requestState.set(payload.requestId, {
    originatorTabId,
    scriptId: payload.scriptId,
    tabId: null,
    closeRequested: false,
  });
  try {
    const created = await chrome.tabs.create({
      url: beforeLoad ? 'about:blank' : payload.url,
      active: payload.active,
      // Bias positioning: when `insert` is true, hint Chrome to place
      // the new tab next to the originator.
      ...(payload.insert ? { openerTabId: originatorTabId } : {}),
    });
    if (created.id == null) {
      requestState.delete(payload.requestId);
      mirror.save();
      return { ok: false, error: `internal error: the tab opened but ${browserName()} reported no id for it` };
    }
    const entry = requestState.get(payload.requestId);
    if (!entry) {
      // Request was already aborted; close the tab we just opened so
      // we don't leak it.
      try { await chrome.tabs.remove(created.id); } catch { /* gone */ }
      return {
        ok: false,
        error: 'internal error: the tab request was dropped before the tab opened',
      };
    }
    entry.tabId = created.id;
    tabIdToRequest.set(created.id, payload.requestId);
    mirror.save();
    if (beforeLoad) {
      try {
        await beforeLoad(created.id);
        // Closed meanwhile, by the script or the person: nothing to load.
        if (!entry.closeRequested) await chrome.tabs.update(created.id, { url: payload.url });
      } catch (err) {
        // The tab opened, so the script is told so. A tab gone before
        // its URL loaded is reported closed by the onRemoved listener.
        console.info('[SourceMonkey] GM_openInTab: could not load the URL into the new tab:', err);
      }
    }
    if (entry.closeRequested) {
      // The page called close() before create resolved. Close
      // immediately — the onRemoved listener will then clear the
      // mapping and route the close event back to the originator.
      try { await chrome.tabs.remove(created.id); } catch { /* gone */ }
    }
    return { ok: true, tabId: created.id };
  } catch (err) {
    requestState.delete(payload.requestId);
    mirror.save();
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// Close a tab by requestId. Idempotent — close on a tab that's
// already gone is a no-op.
export async function closeGmTab(requestId: string): Promise<void> {
  await mirror.ready();
  const entry = requestState.get(requestId);
  if (!entry) return;
  if (entry.tabId == null) {
    // chrome.tabs.create hasn't resolved yet. Flag the entry; the
    // openGmTab path checks closeRequested after create resolves and
    // closes the just-opened tab. Avoids a "open-then-leak" when
    // close() fires faster than create.
    entry.closeRequested = true;
    return;
  }
  const tabId = entry.tabId;
  try { await chrome.tabs.remove(tabId); }
  catch { /* tab already gone; the onRemoved listener handles cleanup */ }
}

// Called by the SW's chrome.tabs.onRemoved listener. Returns the
// originator that needs notifying (or null if this wasn't a
// GM_openInTab-created tab). The caller is responsible for the
// actual sendMessage so this module stays independent of the broader
// message-routing surface.
export async function takeRequestForClosedTab(tabId: number): Promise<{
  originatorTabId: number;
  requestId: string;
  // Which script asked for the tab. The SW needs it to stamp the
  // close event with the script's execution world — see `pushWorld`
  // in background.ts.
  scriptId: string;
} | null> {
  await mirror.ready();
  const requestId = tabIdToRequest.get(tabId);
  if (!requestId) return null;
  tabIdToRequest.delete(tabId);
  const entry = requestState.get(requestId);
  if (!entry) return null;
  requestState.delete(requestId);
  mirror.save();
  return { originatorTabId: entry.originatorTabId, requestId, scriptId: entry.scriptId };
}

// Drop every entry pointing at this originator tab — used when a tab
// containing a userscript that opened other tabs is itself closed.
// The opened tabs stay open (matches TM/VM), but we can't route close
// notifications anywhere useful, so we shed the mapping. Returns the
// dropped requestIds for logging.
export async function dropOriginator(originatorTabId: number): Promise<string[]> {
  await mirror.ready();
  const dropped = dropEntriesForOriginator(requestState, originatorTabId, (entry) => {
    if (entry.tabId != null) tabIdToRequest.delete(entry.tabId);
  });
  if (dropped.length > 0) mirror.save();
  return dropped;
}
