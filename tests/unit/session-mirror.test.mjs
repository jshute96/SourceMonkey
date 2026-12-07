// Unit tests for `sessionMirror`, which keeps a worker table in
// session storage across worker restarts (docs/worker-restart.md).

import { test } from 'node:test';
import { strict as assert } from 'node:assert';

const stored = {};
let writes = 0;
let liveTabs = [1, 2];

globalThis.chrome = {
  storage: {
    session: {
      get: async (key) => (key in stored ? { [key]: structuredClone(stored[key]) } : {}),
      set: async (items) => {
        writes++;
        await new Promise((r) => setTimeout(r, 5));
        Object.assign(stored, structuredClone(items));
      },
    },
  },
  tabs: { query: async () => liveTabs.map((id) => ({ id })) },
};

const { sessionMirror } = await import('../../dist/extension/session-mirror.js');

// A table of tabId → value, as the worker modules keep.
function makeTable(key) {
  const rows = new Map();
  const mirror = sessionMirror(key, {
    snapshot: () => Object.fromEntries(rows),
    restore: (got, live) => {
      let dropped = false;
      for (const [k, v] of Object.entries(got)) {
        const tabId = Number(k);
        if (rows.has(tabId)) continue;
        if (live && !live.has(tabId)) { dropped = true; continue; }
        rows.set(tabId, v);
      }
      return dropped;
    },
  });
  return { rows, mirror };
}

test('a new mirror restores what an earlier one saved, newer rows winning', async () => {
  const first = makeTable('t1');
  await first.mirror.ready();
  first.rows.set(1, 'old');
  first.rows.set(2, 'kept');
  first.mirror.save();
  await first.mirror.settle();

  // A fresh worker: a row added before the restore finishes wins.
  const second = makeTable('t1');
  second.rows.set(1, 'new');
  await second.mirror.ready();
  assert.deepEqual(Object.fromEntries(second.rows), { 1: 'new', 2: 'kept' });
});

test('the restore drops rows for closed tabs and writes the trimmed table', async () => {
  stored.t2 = { 1: 'a', 3: 'closed' };
  const table = makeTable('t2');
  await table.mirror.ready();
  await table.mirror.settle();
  assert.deepEqual(Object.fromEntries(table.rows), { 1: 'a' });
  assert.deepEqual(stored.t2, { 1: 'a' });
});

test('a change made during a write gets a write of its own', async () => {
  const table = makeTable('t3');
  await table.mirror.ready();
  const before = writes;
  table.rows.set(1, 'first');
  table.mirror.save();
  // Coalesced with the first: no write has started yet.
  table.mirror.save();
  await new Promise((r) => setTimeout(r, 1));
  // The first write is in flight now.
  table.rows.set(2, 'second');
  table.mirror.save();
  await table.mirror.settle();
  assert.deepEqual(stored.t3, { 1: 'first', 2: 'second' });
  assert.equal(writes - before, 2);
});

test('a save before the restore keeps the stored rows', async () => {
  stored.t4 = { 2: 'stored' };
  const table = makeTable('t4');
  table.rows.set(1, 'early');
  table.mirror.save();
  await table.mirror.settle();
  assert.deepEqual(stored.t4, { 1: 'early', 2: 'stored' });
});
