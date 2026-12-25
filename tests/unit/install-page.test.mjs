// Which install and update events open the page about them, and what
// happens while Chrome has no window (src/extension/install-page.ts).

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

let store;
let opened;
let hasWindow;
let full;
let tabs;
globalThis.chrome = {
  runtime: {
    getManifest: () => ({ version: '0.0.0-test' }), getURL: (path) => `chrome-extension://id/${path}`,
    ContextType: { TAB: 'TAB' },
    getContexts: async () => tabs.map((documentUrl, tabId) => ({ tabId, windowId: 1, documentUrl })),
  },
  storage: {
    onChanged: { addListener() {} },
    local: {
      get: async (key) => (key in store ? { [key]: store[key] } : {}),
      set: async (items) => {
        if (full) throw new Error('kQuotaBytes quota exceeded');
        Object.assign(store, items);
      },
      remove: async (key) => { delete store[key]; },
    },
  },
  tabs: {
    create: async ({ url }) => {
      if (!hasWindow) throw new Error('No current window');
      opened.push(url);
    },
    update: async (tabId, { url }) => { tabs[tabId] = url; },
  },
};
const { installPageFor, openPendingInstallPage, showInstallPage } = await import('../../dist/extension/install-page.js');

beforeEach(() => { store = {}; opened = []; hasWindow = true; full = false; tabs = []; });

test('an install and an update each have a page, however installed', () => {
  for (const installType of ['normal', 'admin', 'sideload', 'other', undefined]) {
    assert.equal(installPageFor({ reason: 'install', version: '0.6.1', installType }), 'install');
    assert.equal(installPageFor({ reason: 'update', previousVersion: '0.6.0', version: '0.6.1', installType }), 'update');
  }
});

test('unpacked copies, the same version and other events have none', () => {
  assert.equal(installPageFor({ reason: 'install', version: '0.6.1', installType: 'development' }), null);
  assert.equal(installPageFor({ reason: 'update', previousVersion: '0.6.0', version: '0.6.1', installType: 'development' }), null);
  assert.equal(installPageFor({ reason: 'update', previousVersion: '0.6.1', version: '0.6.1', installType: 'normal' }), null);
  assert.equal(installPageFor({ reason: 'chrome_update', version: '0.6.1', installType: 'normal' }), null);
});

test('the page opens once', async () => {
  await Promise.all([showInstallPage('install'), openPendingInstallPage()]);
  await openPendingInstallPage();
  assert.deepEqual(opened, ['chrome-extension://id/welcome.html']);
  assert.deepEqual(store, {});
});

test('with no window, the page waits for one', async () => {
  hasWindow = false;
  await showInstallPage('update');
  await openPendingInstallPage();
  assert.deepEqual(opened, []);
  hasWindow = true;
  await openPendingInstallPage();
  assert.deepEqual(opened, ['chrome-extension://id/welcome.html?updated']);
  assert.deepEqual(store, {});
});

test('a tab left from an earlier update is reused', async () => {
  tabs = ['chrome-extension://id/collections.html', 'chrome-extension://id/welcome.html'];
  await showInstallPage('update');
  assert.deepEqual(opened, []);
  assert.deepEqual(tabs, ['chrome-extension://id/collections.html', 'chrome-extension://id/welcome.html?updated']);
  assert.deepEqual(store, {});
});

test('the page opens when storage is full', async () => {
  full = true;
  await showInstallPage('install');
  assert.deepEqual(opened, ['chrome-extension://id/welcome.html']);
});
