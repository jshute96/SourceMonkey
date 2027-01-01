// Tests for src/extension/collection-settings.ts: unset settings read as
// on, and the backup spelling round-trips.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  readToggles, togglesFromBackup, togglesGiven, togglesToBackup, togglesToStore, trustsNewSites,
} from '../../dist/extension/collection-settings.js';

test('a setting is on unless it is false', () => {
  assert.deepEqual(readToggles({}), { localFiles: true, autoRefresh: true });
  assert.deepEqual(readToggles({ autoRefresh: false }), { localFiles: true, autoRefresh: false });
  assert.deepEqual(togglesToStore({ localFiles: true, autoRefresh: false }), { autoRefresh: false });
  assert.deepEqual(togglesGiven({ localFiles: undefined, autoRefresh: true }), { autoRefresh: true });
});

test('backups keep each setting, and an older one means on', () => {
  assert.deepEqual(togglesToBackup({ autoRefresh: false }), { local_files: true, auto_refresh: false });
  assert.deepEqual(togglesFromBackup({ local_files: false, auto_refresh: false }), { localFiles: false, autoRefresh: false });
  assert.deepEqual(togglesFromBackup({ local_files: false }), { localFiles: false, autoRefresh: true });
});

test('trustConnect defaults by the kind of collection, and is kept only when set', () => {
  for (const path of ['/home/me/s', '/home/me/s/script_manifest.json', 'https://e.com/script_manifest.json']) {
    assert.equal(trustsNewSites({ path }), true);
    assert.equal(trustsNewSites({ path, trustConnect: false }), false);
  }
  assert.equal(trustsNewSites({ path: 'container:http' }), false);
  assert.equal(trustsNewSites({ path: 'container:http', trustConnect: true }), true);
  assert.deepEqual(togglesToStore({ trustConnect: true }), { trustConnect: true });
  assert.deepEqual(togglesToBackup({ trustConnect: false }), { local_files: true, auto_refresh: true, trust_connect: false });
  assert.deepEqual(togglesFromBackup({ trust_connect: false }), { localFiles: true, autoRefresh: true, trustConnect: false });
});
