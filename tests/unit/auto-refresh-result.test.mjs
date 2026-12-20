// Tests for src/extension/auto-refresh-result.ts: how the Options page
// words the last daily refresh.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newOutcome, outcomeChanges, readAutoRefreshResult, runSummary, withEarlierOutcomes } from '../../dist/extension/auto-refresh-result.js';

const run = (...outcomes) => ({
  time: 5, collections: Object.fromEntries(outcomes.map((o, i) => [`c${i}`, { ...newOutcome(5), ...o }])),
});

test('a run adds up its collections', () => {
  assert.equal(runSummary(run({}, {})), 'No changes.');
  assert.equal(runSummary(run({ updated: 1 }, { updated: 1, failed: 1 })), '2 scripts updated, 1 failed.');
  assert.equal(runSummary(run({ added: 1 }, { error: 'Not found' })), '1 script added. Refresh failed for 1 collection.');
  assert.equal(runSummary({ ...run(), error: 'Out of space.' }), 'Refresh failed: Out of space.');
});

test('scripts still failing, and collections from earlier runs, are not news', () => {
  assert.equal(runSummary(run({ stillFailing: 2 }, { time: 1, updated: 3 })), 'No changes.');
});

test('one collection', () => {
  assert.equal(outcomeChanges({ ...newOutcome(5), updated: 2, removed: 1 }), '2 updated, 1 removed');
});

test('no stored result', () => {
  assert.equal(readAutoRefreshResult(undefined), null);
});

test('a collection left out of a run keeps its earlier outcome until it is removed', () => {
  const outcome = (time) => ({ ...newOutcome(time), updated: 1 });
  const before = { time: 1, collections: { ran: outcome(1), excluded: outcome(1), removed: outcome(1) } };
  const after = withEarlierOutcomes({ time: 5, collections: { ran: outcome(5) } }, before, ['ran', 'excluded', 'new']);
  assert.deepEqual(after, { time: 5, collections: { ran: outcome(5), excluded: outcome(1) } });
  assert.deepEqual(withEarlierOutcomes({ time: 5, collections: {} }, null, ['new']).collections, {});
});
