// Unit tests for changing a script's stored connect permissions while an
// update is being written.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const stored = {};
globalThis.chrome = {
  storage: {
    local: {
      get: async (key) => (key in stored ? { [key]: structuredClone(stored[key]) } : {}),
      set: async (items) => { Object.assign(stored, structuredClone(items)); },
      remove: async (key) => { delete stored[key]; },
    },
  },
};
const { applyBackupGrants, applyConnectChoices, connectGrantsKey, setConnectHost, setConnectSite } = await import('../../dist/extension/connect-grants.js');
const { mutate } = await import('../../dist/extension/store-lock.js');
const { parseHeader } = await import('../../dist/userscript-header.js');

const header = (...connect) => parseHeader(`// ==UserScript==
// @name X
${connect.map((c) => `// @connect ${c}`).join('\n')}
// ==/UserScript==`);
const KEY = connectGrantsKey('s');

// Make a change while an update that adds `new.com` holds the lock.
async function duringUpdate(change) {
  let current = header('a.com', 'b.com');
  stored[KEY] = { hosts: [], declared: { 'a.com': 'allow', 'b.com': 'deny' } };
  const update = mutate(async () => {
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    current = header('a.com', 'b.com', 'new.com');
    stored[KEY] = { hosts: [], declared: { 'a.com': 'allow', 'b.com': 'deny', 'new.com': 'ask' } };
  });
  await Promise.all([update, change(async () => current)]);
  return stored[KEY];
}

test('a change made during an update keeps the site it added as Ask', async () => {
  const want = { hosts: [], declared: { 'a.com': 'allow', 'b.com': 'allow', 'new.com': 'ask' } };
  assert.deepEqual(await duringUpdate((read) => setConnectSite('s', read, 'b.com', 'allow')), want);
  assert.deepEqual(await duringUpdate((read) => applyConnectChoices('s', read, { sites: [['b.com', 'allow']], allSites: 'ask' })), want);
  assert.deepEqual(await duringUpdate((read) => applyBackupGrants('s', read, { hosts: [], declared: { 'b.com': 'allow' } })), want);
});

test('a change to a script that is gone stores nothing', async () => {
  delete stored[KEY];
  await setConnectSite('s', async () => undefined, 'a.com', 'deny');
  await setConnectHost('s', async () => undefined, 'a.com', 'allow');
  assert.equal(KEY in stored, false);
});
