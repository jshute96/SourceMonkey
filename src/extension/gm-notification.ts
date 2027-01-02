// SW-side `GM_notification` dispatcher.
//
// chrome.notifications wrapping. The page sends a details object
// describing the notification; we call chrome.notifications.create
// and remember the (chromeNotificationId ↔ originator + requestId)
// mapping so onClicked / onClosed can be routed back.
//
// chrome.notifications has its own assigned-id mechanism (we can
// pass an explicit notificationId or "" to have Chrome assign one).
// We always let Chrome assign — keeps our requestId space cleanly
// page-side and avoids collisions between userscripts.
//
// The mapping is kept in session storage (`session-mirror.ts`): a
// notification often stays up longer than the idle worker, and its
// click or close has to reach the page after a fresh worker starts.
// Every export that reads or changes it waits for the restore first.

import { isFirefox } from '../browser.js';
import { dropEntriesForOriginator } from './gm-originator-map.js';
import { hasAllowedScheme, WEB_SCHEMES } from './gm-url-scheme.js';
import { sessionMirror } from './session-mirror.js';

export interface GmNotificationDetails {
  text: string;
  title: string;
  image: string;
  timeout: number;
  silent: boolean;
  tag: string;
}

export interface GmNotificationShowPayload {
  scriptId: string;
  requestId: string;
  details: GmNotificationDetails;
}

export interface GmNotificationShowResult {
  ok: boolean;
  notificationId?: string;
  error?: string;
}

interface NotificationEntry {
  originatorTabId: number;
  requestId: string;
  // Which userscript called GM_notification. Kept so the SW can stamp
  // click / close events with that script's execution world — see
  // `pushWorld` in background.ts.
  scriptId: string;
  // When to close it (epoch ms), for details.timeout > 0.
  closeAt?: number;
}

const byChromeId = new Map<string, NotificationEntry>();

// The auto-close timers, by Chrome id. A timer doesn't keep the worker
// running, so an alarm backs up each one (`closeAlarmName`), and a
// restore sets the timers again.
const timers = new Map<string, ReturnType<typeof setTimeout>>();

const CLOSE_ALARM_PREFIX = 'sm:gm-notification-close:';
const closeAlarmName = (chromeId: string): string => CLOSE_ALARM_PREFIX + chromeId;

function armClose(chromeId: string, closeAt: number): void {
  timers.set(chromeId, setTimeout(() => closeNow(chromeId), Math.max(0, closeAt - Date.now())));
}

function closeNow(chromeId: string): void {
  // onClosed then delivers the page's ondone the usual way.
  try { chrome.notifications.clear(chromeId); } catch { /* gone */ }
}

function disarmClose(chromeId: string): void {
  clearTimeout(timers.get(chromeId));
  timers.delete(chromeId);
  void chrome.alarms?.clear(closeAlarmName(chromeId)).catch(() => undefined);
}

const mirror = sessionMirror('sm:gm-notifications', {
  snapshot: () => Object.fromEntries(byChromeId),
  restore: (stored, liveTabIds) => {
    if (!stored || typeof stored !== 'object') return false;
    let dropped = false;
    for (const [chromeId, entry] of Object.entries(stored as Record<string, NotificationEntry>)) {
      if (liveTabIds && !liveTabIds.has(entry.originatorTabId)) { dropped = true; continue; }
      byChromeId.set(chromeId, entry);
      if (entry.closeAt !== undefined) armClose(chromeId, entry.closeAt);
    }
    return dropped;
  },
});

// The alarm behind an auto-close timer went off: the worker may have
// been stopped while the timer was pending. Other alarms are ignored.
export async function onCloseAlarm(name: string): Promise<void> {
  if (!name.startsWith(CLOSE_ALARM_PREFIX)) return;
  await mirror.ready();
  const chromeId = name.slice(CLOSE_ALARM_PREFIX.length);
  if (byChromeId.has(chromeId)) closeNow(chromeId);
}

// One string for the two guards that check the same thing: this one and
// `handleNotificationShow` in `background.ts`, which rejects before it
// ever calls in here. Names the browser permission the reader would go
// looking for rather than the API object we happened to test.
export const NOTIFICATIONS_UNAVAILABLE =
  'this browser will not show notifications to SourceMonkey; check the extension\'s notification permission';

// Page-supplied notification image. Chrome fetches `iconUrl` from the
// privileged extension context, so we only honor http(s) / data: URLs.
// A `file://` or `chrome-extension://` image would let a script probe
// local files / packaged resources through the extension; reject those
// and fall back to the default icon.
function isAllowedIconUrl(image: string): boolean {
  return hasAllowedScheme(image, [...WEB_SCHEMES, 'data:']);
}

// Pick the icon URL chrome.notifications wants. The user-supplied
// image is preferred when it's an allowed scheme; otherwise we fall
// back to the extension's own icon so chrome.notifications doesn't
// reject the create call (iconUrl is required by the API).
function pickIconUrl(image: string): string {
  if (image && isAllowedIconUrl(image)) return image;
  try { return chrome.runtime.getURL('icons/icon-128.png'); }
  catch { return ''; }
}

export async function showGmNotification(
  payload: GmNotificationShowPayload,
  originatorTabId: number,
): Promise<GmNotificationShowResult> {
  // Defense in depth — handleNotificationShow already guards this,
  // but a future direct caller (test surface, retry path) shouldn't
  // crash if the API is missing.
  if (!chrome.notifications) {
    return { ok: false, error: NOTIFICATIONS_UNAVAILABLE };
  }
  await mirror.ready();
  const d = payload.details;
  const options: chrome.notifications.NotificationOptions<true> = {
    type: 'basic',
    iconUrl: pickIconUrl(d.image),
    title: d.title || 'SourceMonkey',
    message: d.text,
    // Firefox refuses an option it doesn't have.
    ...(isFirefox() ? {} : { silent: d.silent }),
  };
  try {
    // The installed @types/chrome declares the callback form only,
    // but chrome.notifications.create is Promise-returning in MV3.
    // Wrap to avoid the type mismatch and stay forward-compatible.
    const chromeId = await new Promise<string>((res, rej) => {
      try {
        chrome.notifications.create('', options, (id) => {
          if (chrome.runtime.lastError) {
            rej(new Error(chrome.runtime.lastError.message ?? 'notifications.create failed'));
            return;
          }
          res(id);
        });
      } catch (e) { rej(e); }
    });
    const entry: NotificationEntry = {
      originatorTabId,
      requestId: payload.requestId,
      scriptId: payload.scriptId,
    };
    if (d.timeout > 0) {
      entry.closeAt = Date.now() + d.timeout;
      armClose(chromeId, entry.closeAt);
      // Chrome may round the alarm up to 30 seconds; the timer covers a
      // shorter timeout while this worker runs.
      void chrome.alarms?.create(closeAlarmName(chromeId), { when: entry.closeAt }).catch(() => undefined);
    }
    byChromeId.set(chromeId, entry);
    mirror.save();
    return { ok: true, notificationId: chromeId };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// Called by the SW's chrome.notifications.onClicked listener.
export async function takeForClicked(chromeId: string): Promise<{
  originatorTabId: number;
  requestId: string;
  // See takeRequestForClosedTab in gm-tab.ts — the SW stamps the
  // event with the owning script's execution world.
  scriptId: string;
} | null> {
  await mirror.ready();
  const entry = byChromeId.get(chromeId);
  if (!entry) return null;
  // Don't delete the entry on click — TM's `onclick` is NOT terminal.
  // The user may click then the notification auto-closes (or stays
  // open until they dismiss); we still want to deliver ondone later.
  return {
    originatorTabId: entry.originatorTabId,
    requestId: entry.requestId,
    scriptId: entry.scriptId,
  };
}

// Called by the SW's chrome.notifications.onClosed listener.
// Terminal — we free the entry.
export async function takeForClosed(chromeId: string): Promise<{
  originatorTabId: number;
  requestId: string;
  scriptId: string;
} | null> {
  await mirror.ready();
  const entry = byChromeId.get(chromeId);
  if (!entry) return null;
  disarmClose(chromeId);
  byChromeId.delete(chromeId);
  mirror.save();
  return {
    originatorTabId: entry.originatorTabId,
    requestId: entry.requestId,
    scriptId: entry.scriptId,
  };
}

// Drop every entry whose originator tab just closed. Best-effort
// matches GM_openInTab's dropOriginator. The chrome notifications
// themselves stay on screen — chrome.notifications survive tab close
// (they're per-extension, not per-tab) — but with the originator
// gone we have nobody to route the eventual events to.
export async function dropOriginator(originatorTabId: number): Promise<string[]> {
  await mirror.ready();
  const dropped = dropEntriesForOriginator(byChromeId, originatorTabId, () => undefined);
  // The timers go with the entries: nothing is left to hear the close.
  for (const chromeId of dropped) disarmClose(chromeId);
  if (dropped.length > 0) mirror.save();
  return dropped;
}
