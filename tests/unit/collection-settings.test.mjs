// Tests for src/extension/collection-settings.ts: unset settings read as
// on, and the backup spelling round-trips.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  readToggles, togglesFromBackup, togglesGiven, togglesOff, togglesToBackup,
} from '../../dist/extension/collection-settings.js';

test('a setting is on unless it is false', () => {
  assert.deepEqual(readToggles({}), { localFiles: true, autoRefresh: true });
  assert.deepEqual(readToggles({ autoRefresh: false }), { localFiles: true, autoRefresh: false });
  assert.deepEqual(togglesOff({ localFiles: true, autoRefresh: false }), { autoRefresh: false });
  assert.deepEqual(togglesGiven({ localFiles: undefined, autoRefresh: true }), { autoRefresh: true });
});

test('backups keep each setting, and an older one means on', () => {
  assert.deepEqual(togglesToBackup({ autoRefresh: false }), { local_files: true, auto_refresh: false });
  assert.deepEqual(togglesFromBackup({ local_files: false, auto_refresh: false }), { localFiles: false, autoRefresh: false });
  assert.deepEqual(togglesFromBackup({ local_files: false }), { localFiles: false, autoRefresh: true });
});
