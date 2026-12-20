// Tests for `refreshPendingHint` (src/extension/file-changes.ts): the
// tooltip of a collection's "refresh pending" chip, from what's on disk
// and the http(s) scripts with a new copy found online.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refreshPendingHint } from '../../dist/extension/file-changes.js';

const disk = { manifest: false, modified: 1, deleted: 0, added: 0 };

test('nothing pending', () => {
  assert.equal(refreshPendingHint(null), '');
  assert.equal(refreshPendingHint({ ...disk, modified: 0 }, 0), '');
});

test('on disk, online, or both', () => {
  assert.equal(refreshPendingHint(disk), '1 file modified on disk. Refresh to load.');
  assert.equal(refreshPendingHint(null, 2), '2 new versions found online. Refresh to load.');
  assert.equal(refreshPendingHint(disk, 1), '1 file modified on disk. 1 new version found online. Refresh to load.');
});
