// When an install or update turns script injection off, or uninstalls the
// extension (src/extension/install-pause.ts). The pause's writes are
// covered by tests/e2e/install-pause.spec.ts, and the uninstall in a real
// browser by tests/e2e/install-events.spec.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.chrome ??= {
  runtime: { getManifest: () => ({ version: '0.0.0-test' }) },
  storage: { onChanged: { addListener() {} } },
};
const {
  pauseReasonFor, uninstallOnInstall, PAUSE_UPDATES_FROM_BEFORE,
} = await import('../../dist/extension/install-pause.js');
const { forgetInstallForTests, isBotInstall, isInjectionBlocked, looksLikeBotInstall } = await import('../../dist/extension/install-block.js');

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

const FORCED = { installType: 'admin', os: 'win', uiLanguage: 'ru' };

test('a forced install on some platforms and languages looks like a bot install', () => {
  for (const installType of ['admin', 'sideload']) {
    for (const uiLanguage of ['ru', 'ru-RU']) {
      assert.equal(looksLikeBotInstall({ ...FORCED, installType, uiLanguage }), true);
    }
  }
});

test('anything else does not', () => {
  for (const other of [
    { installType: 'normal' }, { installType: 'development' }, { installType: 'other' }, { installType: undefined },
    { os: 'mac' }, { os: 'linux' },
    { uiLanguage: 'en-US' }, { uiLanguage: 'uk' }, { uiLanguage: 'run' }, { uiLanguage: '' },
  ]) {
    assert.equal(looksLikeBotInstall({ ...FORCED, ...other }), false, JSON.stringify(other));
  }
});

// As Chrome would answer for such an install. Returns the uninstall calls.
function stubChrome(t, { installType = 'sideload', uninstallSelf = async () => {} } = {}) {
  const before = globalThis.chrome;
  forgetInstallForTests();
  t.after(() => { globalThis.chrome = before; forgetInstallForTests(); });
  const calls = [];
  globalThis.chrome = {
    ...before,
    runtime: { ...before.runtime, getPlatformInfo: async () => ({ os: 'win' }) },
    i18n: { getUILanguage: () => 'ru' },
    management: {
      getSelf: async () => ({ installType }),
      uninstallSelf: async (...args) => { calls.push(args); await uninstallSelf(); },
    },
  };
  return calls;
}

test('policy and sideloaded copies are blocked, on any platform and language', async (t) => {
  for (const [installType, blocked] of [
    ['admin', true], ['sideload', true], ['normal', false], ['development', false], ['other', false],
  ]) {
    stubChrome(t, { installType });
    globalThis.chrome.runtime.getPlatformInfo = async () => ({ os: 'linux' });
    globalThis.chrome.i18n.getUILanguage = () => 'en-US';
    assert.equal(await isInjectionBlocked(), blocked, installType);
    assert.equal(await isBotInstall(), false, installType);
  }
});

test('uninstallOnInstall asks Chrome to uninstall, with no prompt', async (t) => {
  const calls = stubChrome(t);
  assert.equal(await uninstallOnInstall({ reason: 'update' }), true);
  assert.deepEqual(calls, [[]]);
});

test('uninstallOnInstall does not uninstall a normal install', async (t) => {
  const calls = stubChrome(t, { installType: 'normal' });
  assert.equal(await uninstallOnInstall({ reason: 'install' }), false);
  assert.deepEqual(calls, []);
});

test('uninstallOnInstall reports false when Chrome refuses', async (t) => {
  const calls = stubChrome(t, {
    installType: 'admin', uninstallSelf: async () => { throw new Error('cannot be modified by user'); },
  });
  assert.equal(await uninstallOnInstall({ reason: 'install' }), false);
  assert.equal(calls.length, 1);
});

test('uninstallOnInstall does nothing when Chrome cannot answer', async (t) => {
  const fail = async () => { throw new Error('no answer'); };
  const calls = stubChrome(t);
  globalThis.chrome.runtime.getPlatformInfo = fail;
  assert.equal(await uninstallOnInstall({ reason: 'install' }), false);
  globalThis.chrome.management.getSelf = fail;
  assert.equal(await uninstallOnInstall({ reason: 'install' }), false);
  assert.deepEqual(calls, []);
});

test('uninstallOnInstall ignores other events', async (t) => {
  const calls = stubChrome(t);
  assert.equal(await uninstallOnInstall({ reason: 'chrome_update' }), false);
  assert.deepEqual(calls, []);
});

test('a failed check is asked again, and an answer is kept', async (t) => {
  stubChrome(t);
  const { getSelf } = globalThis.chrome.management;
  globalThis.chrome.management.getSelf = async () => { throw new Error('no answer'); };
  assert.equal(await isInjectionBlocked(), false);
  globalThis.chrome.management.getSelf = getSelf;
  assert.equal(await isInjectionBlocked(), true);
  globalThis.chrome.management.getSelf = async () => ({ installType: 'normal' });
  assert.equal(await isInjectionBlocked(), true);
});
