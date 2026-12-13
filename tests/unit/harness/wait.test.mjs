// Unit tests for wait.ts's pure parts (compiled to lib/harness/):
// `wait`'s delays, the message when a tab doesn't settle, and where a
// request goes, for learning what a page does in the background.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { notSettledMessage, parseDelay, requestPlace } = await import('../../../lib/harness/wait.js');

test('parseDelay takes ms and s', () => {
  assert.equal(parseDelay('100ms'), 100);
  assert.equal(parseDelay('5s'), 5000);
  assert.equal(parseDelay('1.5s'), 1500);
  assert.equal(parseDelay('5'), null);
  assert.equal(parseDelay('5m'), null);
  assert.equal(parseDelay('-1s'), null);
});

test('notSettledMessage lists what was busy, capitalizing only its own first word', () => {
  assert.equal(
    notSettledMessage({ n: 1 }, 5000, ['2 requests pending (/api/poll, /ads.js)', 'the DOM is still changing (div#ticker)']),
    'T1 did not settle within 5s: 2 requests pending (/api/poll, /ads.js); the DOM is still changing (div#ticker)',
  );
  // A script's name stays as it is.
  assert.equal(
    notSettledMessage({ n: 2 }, 1500, ['scripts not started yet: Slow', 'a request just finished']),
    'T2 did not settle within 1.5s: Scripts not started yet: Slow; a request just finished',
  );
});

test('notSettledMessage says what later waits ignore', () => {
  assert.equal(
    notSettledMessage({ n: 1 }, 5000, ['1 request pending (/v1/segment/abc)'], ['requests to cdn.example/v1/segment/']),
    'T1 did not settle within 5s: 1 request pending (/v1/segment/abc). Later waits on this page ignore requests to cdn.example/v1/segment/, since it keeps making them.',
  );
});

test('requestPlace: the host and path, and the folder it is in', () => {
  assert.deepEqual(requestPlace('https://cdn.example/v1/segment/abc?x=1'), { path: 'cdn.example/v1/segment/abc', folder: 'cdn.example/v1/segment/' });
  assert.deepEqual(requestPlace('https://gql.example/gql'), { path: 'gql.example/gql', folder: 'gql.example/' });
  assert.deepEqual(requestPlace('blob:https://ads.example/c2'), { path: 'blob:https://ads.example', folder: 'blob:https://ads.example' });
  assert.deepEqual(requestPlace('data:text/plain,hi'), { path: 'data:', folder: 'data:' });
});
