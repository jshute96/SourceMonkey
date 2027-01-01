import test from 'node:test';
import assert from 'node:assert/strict';

import { parseHeader } from '../../dist/userscript-header.js';
import {
  PROBE_MIN_INTERVAL_MS,
  probeIsFresh,
  probeLabel,
  probeTarget,
  storedProbe,
} from '../../dist/version-probe.js';

// Build a parsed header from `@tag value` lines, so each test names
// only the tags it cares about.
function header(...lines) {
  return parseHeader([
    '// ==UserScript==',
    '// @name        Probe Test',
    ...lines.map((l) => `// ${l}`),
    '// ==/UserScript==',
    '',
  ].join('\n'));
}

const OWN = 'https://example.com/scripts/thing.user.js';

const META = 'https://example.com/scripts/thing.meta.js';
const ELSEWHERE = 'https://elsewhere.example/thing.user.js';

test('probeTarget: nothing declared → nothing to probe', () => {
  assert.equal(probeTarget(header('@version 1.0'), OWN), null);
  assert.equal(probeTarget(null, OWN), null);
});

test('probeTarget: a script loaded from its download URL has nothing to probe', () => {
  assert.equal(probeTarget(header(`@downloadURL ${OWN}`), OWN), null);
  assert.equal(probeTarget(header(`@updateURL ${OWN}`), OWN), null);
  // The Greasy Fork shape. The refresh covers the script's own URL, and
  // the `.meta.js` is only a shortcut to it.
  assert.equal(probeTarget(header(`@downloadURL ${OWN}`, `@updateURL ${META}`), OWN), null);
  // Compared canonically: the default port is dropped.
  assert.equal(probeTarget(header('@downloadURL https://example.com:443/scripts/thing.user.js'), OWN), null);
});

test('probeTarget: a download URL elsewhere, read through the update URL when there is one', () => {
  assert.deepEqual(probeTarget(header(`@downloadURL ${ELSEWHERE}`), OWN), { url: ELSEWHERE, kind: 'download' });
  assert.deepEqual(probeTarget(header(`@downloadURL ${ELSEWHERE}`, `@updateURL ${META}`), OWN),
    { url: ELSEWHERE, kind: 'download', checkUrl: META });
  // An update URL that is the same file, or our own copy, is no shortcut.
  for (const update of [ELSEWHERE, OWN]) {
    assert.deepEqual(probeTarget(header(`@downloadURL ${ELSEWHERE}`, `@updateURL ${update}`), OWN),
      { url: ELSEWHERE, kind: 'download' });
  }
  // A local copy of a published script.
  assert.deepEqual(probeTarget(header(`@downloadURL ${OWN}`), 'file:///home/user/scripts/thing.user.js'),
    { url: OWN, kind: 'download' });
});

test('probeTarget: an update URL alone acts as the download URL too', () => {
  assert.deepEqual(probeTarget(header(`@updateURL ${ELSEWHERE}`), OWN), { url: ELSEWHERE, kind: 'update' });
  assert.deepEqual(probeTarget(header('@downloadURL none', `@updateURL ${ELSEWHERE}`), OWN),
    { url: ELSEWHERE, kind: 'update' });
  assert.equal(probeLabel('update'), 'update URL');
});

test('probeTarget: only absolute http(s) URLs qualify', () => {
  // A file:// update URL would turn a header line into a host-file
  // read; a relative one has no meaning for a fixed upstream home.
  for (const url of ['file:///etc/passwd', './thing.meta.js', 'not a url', '']) {
    assert.equal(probeTarget(header(`@updateURL ${url}`), OWN), null);
    assert.equal(probeTarget(header(`@downloadURL ${url}`), OWN), null);
  }
});

// ---------- storedProbe and probeIsFresh ----------

const target = { url: ELSEWHERE, kind: 'download' };
const probe = (extra = {}) => ({ ...target, version: '1.0', checkedAt: 1000, ...extra });

test('storedProbe: only a row for the download URL the script names now', () => {
  assert.deepEqual(storedProbe([probe()], target), probe());
  assert.equal(storedProbe([probe({ url: META })], target), null);
  assert.equal(storedProbe([probe()], null), null);
  // Saved before each script had one URL to check.
  assert.equal(storedProbe([probe({ kind: undefined, kinds: ['download'] })], target), null);
  assert.equal(storedProbe(undefined, target), null);
});

test('probeIsFresh: until the interval passes, failed or not', () => {
  for (const row of [probe(), probe({ version: undefined, error: 'Unable to fetch: The request timed out' })]) {
    assert.equal(probeIsFresh([row], target, 1000 + PROBE_MIN_INTERVAL_MS - 1), true);
    assert.equal(probeIsFresh([row], target, 1000 + PROBE_MIN_INTERVAL_MS), false);
  }
});

test('probeIsFresh: a changed URL is checked at once', () => {
  assert.equal(probeIsFresh(undefined, target, 1000), false);
  assert.equal(probeIsFresh([probe({ kind: undefined })], target, 1000), false);
  assert.equal(probeIsFresh([probe({ url: META })], target, 1000), false);
  assert.equal(probeIsFresh([probe()], { ...target, checkUrl: META }, 1000), false);
});
