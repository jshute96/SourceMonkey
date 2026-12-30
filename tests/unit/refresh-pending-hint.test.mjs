// Tests for `refreshPendingHint` (src/extension/file-changes.ts): the
// tooltip of a collection's "refresh pending" chip, from what's on disk
// and the http(s) scripts with a new copy found online.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pendingOnDisk, refreshPendingHint } from '../../dist/extension/file-changes.js';
import { pendingSummary } from '../../dist/script-display.js';

const disk = { manifest: false, modified: 1, deleted: 0, added: 0 };

test('nothing pending', () => {
  assert.equal(refreshPendingHint(null), '');
  assert.equal(refreshPendingHint({ ...disk, modified: 0 }, 0), '');
});

test('on disk, online, or both', () => {
  assert.equal(refreshPendingHint(disk), 'Updates available from local files: 1 script updated\nClick Refresh to load.');
  assert.equal(refreshPendingHint(null, 2), 'Updates available online: 2 scripts updated\nClick Refresh to load.');
  assert.equal(refreshPendingHint(disk, 1),
    'Updates available from local files: 1 script updated\nUpdates available online: 1 script updated\nClick Refresh to load.');
});

test('the counts, the first naming what is counted', () => {
  assert.equal(pendingSummary({ modified: 1, added: 2, deleted: 1 }), '1 script updated, 2 new, 1 deleted');
  assert.equal(pendingSummary({ modified: 0, added: 2, deleted: 1 }), '2 scripts new, 1 deleted');
  assert.equal(pendingSummary({ manifest: true, modified: 2, added: 0, deleted: 0 }), 'Manifest updated, 2 scripts updated');
  assert.equal(pendingSummary({ manifest: true, modified: 0, added: 0, deleted: 0 }), 'Manifest updated');
});

test('a deleted file counts for a directory, but not for a manifest that still lists it', async () => {
  // No such folder, so only the states given are counted.
  const root = '/sourcemonkey-no-such-folder';
  const files = [{ fsPath: `${root}/a.user.js`, state: 'missing' }];
  assert.equal((await pendingOnDisk(`${root}/`, null, files)).deleted, 1);
  const manifest = `${root}/script_manifest.json`;
  const counts = await pendingOnDisk(manifest, { path: manifest }, files);
  assert.deepEqual(counts, { modified: 0, deleted: 0, added: 0 });
  assert.equal(refreshPendingHint(counts), '');
});
