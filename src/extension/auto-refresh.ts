// The daily background refresh: when it runs, and what it refreshes
// (docs/updates.md#daily-background-refresh). Worker only.
//
// One alarm, for the next run. Chrome may keep it across a browser
// restart or drop it, so every worker start makes sure there is one.

import { assertWorkerContext } from '../run-context.js';
import { describeError, getCollections, type StoredCollection } from './script-store.js';
import { isSmDevCollection } from './location-kinds.js';
import { AUTO_REFRESH_KEY, readAutoRefresh } from './collection-settings.js';
import { refreshInBackground } from './script-updater.js';

export const AUTO_REFRESH_ALARM = 'auto-refresh';
// When the schedule last ran, in epoch ms. Set even when automatic
// refresh was off or had nothing to do, so turning it on later doesn't
// look like a missed run.
export const AUTO_REFRESH_LAST_KEY = 'smAutoRefreshLast';

// Local hours the run falls between.
const WINDOW_START_HOUR = 2;
const WINDOW_END_HOUR = 6;
const MINUTE_MS = 60_000;
// How long after Chrome starts, or the computer wakes, a missed run
// waits: the network may not be up yet, and startup is busy.
export const CATCH_UP_DELAY_MS = 5 * MINUTE_MS;
// How late an alarm may fire and still count as on time.
const LATE_MS = 2 * MINUTE_MS;
export const OFFLINE_RETRY_MS = 30 * MINUTE_MS;
// Chrome stops a worker after 30 s with no events or extension API
// calls, and waiting on a fetch is neither.
const KEEP_ALIVE_MS = 20_000;

function atHour(now: number, hour: number, addDays: number): number {
  const d = new Date(now);
  d.setDate(d.getDate() + addDays);
  return d.setHours(hour, 0, 0, 0);
}

// A random time in the first window that starts after `now`.
export function nextRunTime(now: number, random = Math.random()): number {
  const day = atHour(now, WINDOW_START_HOUR, 0) > now ? 0 : 1;
  const start = atHour(now, WINDOW_START_HOUR, day);
  return start + Math.floor(random * (atHour(now, WINDOW_END_HOUR, day) - start));
}

// Whether a window has started since `last`, the last run.
export function missedRun(last: number, now: number): boolean {
  const today = atHour(now, WINDOW_START_HOUR, 0);
  return last < (today <= now ? today : atHour(now, WINDOW_START_HOUR, -1));
}

function schedule(when: number): Promise<void> {
  return chrome.alarms.create(AUTO_REFRESH_ALARM, { when });
}

// Schedule changes run one at a time. The alarm that wakes the worker is
// gone by the time it fires, so the start-up check, run beside it, would
// otherwise take this run for a missed one and schedule it twice.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const done = queue.then(work);
  queue = done.catch(() => undefined);
  return done;
}

// Make the alarm unless there is one.
export function ensureAutoRefreshScheduled(now = Date.now()): Promise<void> {
  return inTurn(() => scheduleIfNone(now));
}

async function scheduleIfNone(now: number): Promise<void> {
  if (await chrome.alarms.get(AUTO_REFRESH_ALARM)) return;
  const last: unknown = (await chrome.storage.local.get(AUTO_REFRESH_LAST_KEY))[AUTO_REFRESH_LAST_KEY];
  if (typeof last !== 'number') {
    // A new install, or the first version with this: nothing was missed.
    await recordRun(now);
  } else if (missedRun(last, now)) {
    await schedule(now + CATCH_UP_DELAY_MS);
    return;
  }
  await schedule(nextRunTime(now));
}

async function recordRun(now: number): Promise<void> {
  assertWorkerContext('write storage');
  await chrome.storage.local.set({ [AUTO_REFRESH_LAST_KEY]: now });
}

// The alarm fired. Chrome fires one whose time passed while the browser
// was closed or the computer asleep as soon as it can, which is when
// it's put off a few minutes.
export async function onAutoRefreshAlarm(scheduledTime: number, now = Date.now()): Promise<void> {
  if (await inTurn(() => reschedule(scheduledTime, now))) await runAutoRefresh();
}

// Schedule the run after this alarm. Returns whether to refresh now.
async function reschedule(scheduledTime: number, now: number): Promise<boolean> {
  if (now - scheduledTime > LATE_MS) {
    await schedule(now + CATCH_UP_DELAY_MS);
    return false;
  }
  if (!navigator.onLine && await autoRefreshOn()) {
    console.info('[SourceMonkey] automatic refresh: no network, trying again later');
    await schedule(now + OFFLINE_RETRY_MS);
    return false;
  }
  // Before the run, so one that is cut off isn't started over.
  await recordRun(now);
  await schedule(nextRunTime(now));
  return true;
}

async function autoRefreshOn(): Promise<boolean> {
  return readAutoRefresh((await chrome.storage.local.get(AUTO_REFRESH_KEY))[AUTO_REFRESH_KEY]);
}

// The refresh itself, for the alarm and `collections.html?auto_refresh`.
// Returns what it did, as logged to the worker's console.
export async function runAutoRefresh(): Promise<string> {
  const outcome = await refreshAllowed();
  console.info(`[SourceMonkey] automatic refresh: ${outcome}`);
  return outcome;
}

// The collections the refresh covers. A turned-off one counts, as in
// Refresh All.
export function autoRefreshTargets(collections: readonly StoredCollection[]): StoredCollection[] {
  return collections.filter((c) => c.autoRefresh !== false && !isSmDevCollection(c.path));
}

// Run `work`, making an extension call now and then so Chrome doesn't
// stop the worker in the middle. A refresh a page asks for has the
// page's heartbeat instead (docs/worker-writes.md#the-message-api).
export async function keepingAlive<T>(work: () => Promise<T>): Promise<T> {
  const beat = setInterval(() => void chrome.runtime.getPlatformInfo(), KEEP_ALIVE_MS);
  try {
    return await work();
  } finally {
    clearInterval(beat);
  }
}

async function refreshAllowed(): Promise<string> {
  if (!(await autoRefreshOn())) return 'nothing done, since it is off in Options';
  if (!navigator.onLine) return 'nothing done, since there is no network';
  const ids = autoRefreshTargets(await getCollections()).map((c) => c.id);
  if (ids.length === 0) return 'nothing done, since no collection allows it';
  try {
    const refreshed = await keepingAlive(() => refreshInBackground(new Set(ids)));
    return `refreshed ${refreshed.size} of ${ids.length} collection${ids.length === 1 ? '' : 's'}`;
  } catch (err) {
    return `failed: ${describeError(err)}`;
  }
}
