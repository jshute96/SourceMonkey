// Tests for src/extension/auto-refresh.ts: when the daily background
// refresh runs, and catching up on one that was missed.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
const alarms = new Map();
const event = { addListener() {}, removeListener() {} };
const area = {
  onChanged: event,
  async get(keys) {
    const list = typeof keys === 'string' ? [keys] : keys ?? [...store.keys()];
    return Object.fromEntries(list.filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))]));
  },
  async set(items) { for (const [k, v] of Object.entries(items)) store.set(k, v); },
  async remove() {},
};
globalThis.chrome = {
  runtime: { getURL: (p) => `chrome-extension://test/${p}`, onMessage: event, onConnect: event },
  storage: { local: area, session: area, onChanged: event },
  alarms: {
    async get(name) { return alarms.get(name); },
    async create(name, info) { alarms.set(name, info); },
  },
};
let online = true;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { get onLine() { return online; }, userAgent: '' } });

const {
  AUTO_REFRESH_ALARM, AUTO_REFRESH_LAST_KEY, CATCH_UP_DELAY_MS, OFFLINE_RETRY_MS,
  autoRefreshTargets, collectionOutcome, ensureAutoRefreshScheduled, keepingAlive, missedRun, nextRunTime, onAutoRefreshAlarm, runAutoRefresh,
} = await import('../../dist/extension/auto-refresh.js');

const at = (day, hour, minute = 0) => new Date(2026, 5, day, hour, minute).getTime();
const scheduled = () => alarms.get(AUTO_REFRESH_ALARM)?.when;

beforeEach(() => {
  store.clear();
  alarms.clear();
  online = true;
});

test('the next run is in the next window to start, from 2 to 6', () => {
  assert.equal(nextRunTime(at(10, 1), 0), at(10, 2));
  assert.equal(nextRunTime(at(10, 2), 0), at(11, 2));
  assert.equal(nextRunTime(at(10, 15), 0.5), at(11, 4));
  assert.ok(nextRunTime(at(10, 15), 0.999999) < at(11, 6));
});

test('a run is missed when a window has started since the last one', () => {
  assert.equal(missedRun(at(10, 3), at(10, 20)), false);
  assert.equal(missedRun(at(10, 3), at(11, 1)), false);
  assert.equal(missedRun(at(10, 3), at(11, 9)), true);
  assert.equal(missedRun(at(8, 3), at(10, 1)), true);
});

test('a new install waits for the next window', async () => {
  await ensureAutoRefreshScheduled(at(10, 9));
  assert.ok(scheduled() >= at(11, 2) && scheduled() < at(11, 6));
  assert.equal(store.get(AUTO_REFRESH_LAST_KEY), at(10, 9));
});

test('a missed run is made up 5 minutes after Chrome starts', async () => {
  store.set(AUTO_REFRESH_LAST_KEY, at(9, 3));
  await ensureAutoRefreshScheduled(at(10, 9));
  assert.equal(scheduled(), at(10, 9) + CATCH_UP_DELAY_MS);
  // A later worker start leaves it as it is.
  await ensureAutoRefreshScheduled(at(10, 9, 2));
  assert.equal(scheduled(), at(10, 9) + CATCH_UP_DELAY_MS);
});

test('a late alarm waits 5 minutes, and one on time runs and schedules the next', async () => {
  await onAutoRefreshAlarm(at(10, 3), at(10, 9));
  assert.equal(scheduled(), at(10, 9) + CATCH_UP_DELAY_MS);
  assert.equal(store.has(AUTO_REFRESH_LAST_KEY), false);
  await onAutoRefreshAlarm(at(10, 9, 5), at(10, 9, 5));
  assert.ok(scheduled() >= at(11, 2) && scheduled() < at(11, 6));
  assert.equal(store.get(AUTO_REFRESH_LAST_KEY), at(10, 9, 5));
});

test('an alarm that wakes the worker runs once, whichever comes first', async () => {
  for (const order of [0, 1]) {
    alarms.clear();
    store.set(AUTO_REFRESH_LAST_KEY, at(9, 3));
    const now = at(10, 3);
    const steps = [() => onAutoRefreshAlarm(now, now), () => ensureAutoRefreshScheduled(now)];
    if (order) steps.reverse();
    await Promise.all(steps.map((step) => step()));
    assert.ok(scheduled() >= at(11, 2));
  }
});

test('it covers turned-off collections, but not excluded ones or sm-dev test collections', () => {
  const collections = [
    { id: 'on', path: 'file:///a/', enabled: true },
    { id: 'off', path: 'file:///b/', enabled: false, autoRefresh: true },
    { id: 'excluded', path: 'file:///c/', enabled: true, autoRefresh: false },
    { id: 'sm-dev', path: 'container:sm-dev:run1', enabled: true },
  ];
  assert.deepEqual(autoRefreshTargets(collections).map((c) => c.id), ['on', 'off']);
});

test('a long refresh calls the extension API every 20 seconds until it ends', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let calls = 0;
  chrome.runtime.getPlatformInfo = async () => { calls++; };
  let fail;
  const run = keepingAlive(() => new Promise((_, reject) => { fail = reject; }));
  t.mock.timers.tick(65_000);
  assert.equal(calls, 3);
  fail(new Error('stopped'));
  await assert.rejects(run, /stopped/);
  t.mock.timers.tick(60_000);
  assert.equal(calls, 3);
});

test('with no network it tries again later', async () => {
  online = false;
  await onAutoRefreshAlarm(at(10, 3), at(10, 3));
  assert.equal(scheduled(), at(10, 3) + OFFLINE_RETRY_MS);
  assert.equal(store.has(AUTO_REFRESH_LAST_KEY), false);
  // Also with updates off, since it still checks for newer versions.
  alarms.clear();
  store.set('smAutoRefresh', false);
  await onAutoRefreshAlarm(at(10, 3), at(10, 3));
  assert.equal(scheduled(), at(10, 3) + OFFLINE_RETRY_MS);
});

test('while it is off, a run updates nothing but still counts', async () => {
  store.set('smAutoRefresh', false);
  assert.match(await runAutoRefresh(), /no collections/);
  // sm-dev's test collections don't count.
  store.set('collections', ['s']);
  store.set('collection:s', { id: 's', path: 'container:sm-dev:run1', scriptIds: ['x'], enabled: true });
  assert.match(await runAutoRefresh(), /no collections/);
  store.set('collections', ['c']);
  store.set('collection:c', { id: 'c', path: 'container:c', scriptIds: [], enabled: true });
  assert.match(await runAutoRefresh(), /nothing updated.*off in Options/);
  await onAutoRefreshAlarm(at(10, 3), at(10, 3));
  assert.equal(store.get(AUTO_REFRESH_LAST_KEY), at(10, 3));
});

test("a collection's outcome counts its changes, and the scripts that were already failing", () => {
  const changes = [
    { change: 'updated', scriptId: 'a' }, { change: 'failed', scriptId: 'b' }, { change: 'moved-to', scriptId: 'c' },
  ];
  const scripts = [{ id: 'a' }, { id: 'b', refreshError: 'x' }, { id: 'd', refreshError: 'x' }];
  const none = { time: 5, updated: 0, added: 0, removed: 0, failed: 0, stillFailing: 0 };
  assert.deepEqual(collectionOutcome(5, changes, { collection: {}, scripts }, undefined),
    { ...none, updated: 1, failed: 1, stillFailing: 1 });
  assert.deepEqual(collectionOutcome(5, [], { collection: { scanError: 'Not found' }, scripts: [] }, undefined),
    { ...none, error: 'Not found' });
  assert.match(collectionOutcome(5, [], undefined, 'Out of space').error, /could not be saved.*Out of space/);
  // Removed during the run.
  assert.equal(collectionOutcome(5, [], undefined, undefined), null);
});
