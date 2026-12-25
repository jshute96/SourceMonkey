// When an install or update turns script injection off
// (src/extension/install-pause.ts). The writes are covered by
// tests/e2e/install-pause.spec.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.chrome ??= {
  runtime: { getManifest: () => ({ version: '0.0.0-test' }) },
  storage: { onChanged: { addListener() {} } },
};
const { pauseReasonFor, PAUSE_UPDATES_FROM_BEFORE } = await import('../../dist/extension/install-pause.js');

const install = (installType, hasData = false) => pauseReasonFor({ reason: 'install', installType, hasData });
const update = (installType, previousVersion) =>
  pauseReasonFor({ reason: 'update', installType, previousVersion, hasData: false });

test('a normal new install does not pause', () => {
  assert.equal(install('normal'), null);
  assert.equal(install('other'), null);
  assert.equal(install(undefined), null);
});

test('a forced install pauses, on install and on every update', () => {
  for (const type of ['admin', 'sideload']) {
    assert.equal(install(type), type);
    assert.equal(update(type, '0.5.5'), type);
    assert.equal(update(type, '99.0.0'), type);
  }
});

test('a new install with data already in storage pauses, however it was installed', () => {
  for (const type of ['normal', 'admin', 'sideload', 'other', undefined]) {
    assert.equal(install(type, true), 'preloaded');
  }
});

test('an update pauses once, by the version it came from', () => {
  assert.equal(PAUSE_UPDATES_FROM_BEFORE, '0.6.1');
  assert.equal(update('normal', '0.5.5'), 'update');
  assert.equal(update('normal', '0.6.0'), 'update');
  assert.equal(update('normal', '0.6.1'), null);
  assert.equal(update('normal', '0.10.0'), null);
  // Chrome gave no version or no install type.
  assert.equal(update('normal', undefined), 'update');
  assert.equal(update(undefined, '0.6.0'), 'update');
});

test('unpacked copies and other events never pause', () => {
  assert.equal(install('development', true), null);
  assert.equal(update('development', '0.5.5'), null);
  assert.equal(pauseReasonFor({ reason: 'chrome_update', installType: 'admin', hasData: true }), null);
});
