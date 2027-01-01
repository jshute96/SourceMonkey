// Tests for src/extension/update-result.ts: what an Update button says
// it did.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  collectionText, countChanges, noCounts, scriptOutcome, updateAllText, versionResult,
} from '../../dist/extension/update-result.js';

const row = (id, extra = {}) => ({ id, status: 'ok', loadedAt: 1, contentHash: 'h1', ...extra });
const count = (prior, next) => {
  const counts = noCounts();
  countChanges(counts, prior, next);
  return counts;
};

test('one script', () => {
  assert.equal(scriptOutcome(row('a'), row('a')), 'unchanged');
  assert.equal(scriptOutcome(row('a'), row('a', { loadedAt: 2 })), 'updated');
  assert.equal(scriptOutcome(row('a'), row('a', { refreshError: 'x' })), 'failed');
  assert.equal(scriptOutcome(row('a'), row('a', { loadedAt: 2, status: 'invalid' })), 'failed');
});

test('a script whose update fails again counts as failed', () => {
  const failing = row('a', { refreshError: 'x' });
  assert.equal(scriptOutcome(failing, failing), 'failed');
  assert.equal(count([failing], [failing]).failed, 1);
});

test('a script that was invalid and still is counts as unchanged', () => {
  const invalid = row('a', { status: 'invalid', errorMessage: 'x' });
  assert.equal(scriptOutcome(invalid, { ...invalid, loadedAt: 2 }), 'unchanged');
  assert.deepEqual(count([invalid], [invalid]), noCounts());
  // New content or a new error is a change, and it still failed.
  assert.equal(scriptOutcome(invalid, { ...invalid, contentHash: 'h2' }), 'failed');
  assert.equal(scriptOutcome(invalid, { ...invalid, errorMessage: 'y' }), 'failed');
  assert.equal(scriptOutcome(undefined, invalid), 'failed');
});

test('counts and their wording', () => {
  const counts = count(
    [row('a'), row('b'), row('c'), row('d')],
    [row('a', { loadedAt: 2, contentHash: 'h2' }), row('b'), row('c', { refreshError: 'x' }), row('e')],
  );
  assert.deepEqual(counts, { updated: 1, added: 1, removed: 1, failed: 1, unread: 0, recorded: true });
  assert.deepEqual(updateAllText(counts), { changes: '1 script updated, 1 added, 1 removed', failures: '1 failed' });
  assert.deepEqual(collectionText(counts), { changes: '1 changed, 1 added, 1 removed', failures: '1 failed' });
});

test('failures alone, and collections that failed', () => {
  assert.deepEqual(updateAllText({ ...noCounts(), failed: 2, unread: 1 }),
    { changes: '', failures: '2 scripts failed, 1 collection failed' });
  assert.deepEqual(updateAllText(noCounts()), { changes: '', failures: '' });
});

test('a recovered script with the same content is not in the history', () => {
  const counts = count([row('a', { refreshError: 'x' })], [row('a')]);
  assert.equal(counts.updated, 1);
  assert.equal(counts.recorded, false);

  const unlisted = noCounts();
  countChanges(unlisted, [], [row('a')], false);
  assert.equal(unlisted.added, 1);
  assert.equal(unlisted.recorded, false);
});

test('versions', () => {
  assert.equal(versionResult('1.2', '1.3'), 'Updated: 1.2 \u2192 1.3');
  assert.equal(versionResult('1.2', '1.2'), 'Updated (same version)');
  assert.equal(versionResult(undefined, '1.2'), 'Updated');
});
