// What the Firefox version does differently, where no browser is needed.
// See docs/firefox.md.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { firefoxManifest } from '../../scripts/firefox-manifest.mjs';
import { browserName, canOpenInTab, isBackgroundPage, isFirefox } from '../../dist/browser.js';
import { NoFileTabError, fetchThroughFileTab } from '../../dist/file-tab-reader.js';
import { withoutHash, withoutPort } from '../../dist/url-match.js';

const realLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
const at = (url) => Object.defineProperty(globalThis, 'location', { value: new URL(url), configurable: true });
afterEach(() => {
  if (realLocation) Object.defineProperty(globalThis, 'location', realLocation);
  else delete globalThis.location;
  delete globalThis.chrome;
});

test('the manifest asks for user scripts at run time and drops what Firefox lacks', () => {
  const chrome = JSON.parse(readFileSync(new URL('../../src/manifest.json', import.meta.url), 'utf8'));
  const made = firefoxManifest(chrome);
  assert.deepEqual(made.optional_permissions, ['userScripts']);
  for (const gone of ['userScripts', 'offscreen', 'favicon']) assert.ok(!made.permissions.includes(gone), gone);
  assert.deepEqual(made.background, { page: 'background.html' });
  assert.equal(made.key, undefined);
  assert.equal(made.minimum_chrome_version, undefined);
  assert.equal(made.version, chrome.version);
  assert.equal(made.content_security_policy.sandbox, chrome.content_security_policy.sandbox);
});

test('the browser is told by the extension\'s own URL', () => {
  assert.equal(isFirefox(), false);
  at('chrome-extension://abc/collections.html');
  assert.equal(browserName(), 'Chrome');
  assert.equal(canOpenInTab('file:///a.user.js'), true);
  at('moz-extension://abc/collections.html');
  assert.equal(browserName(), 'Firefox');
  assert.equal(isBackgroundPage(), false);
  assert.equal(canOpenInTab('file:///a.user.js'), false);
  assert.equal(canOpenInTab('https://e.com/a.user.js'), true);
  at('moz-extension://abc/background.html');
  assert.equal(isBackgroundPage(), true);
});

test('patterns are registered without a port, and globs without a fragment', () => {
  for (const [given, want] of [
    ['http://localhost:8080/*', 'http://localhost/*'],
    ['*://e.com:*/a:1/*', '*://e.com/a:1/*'],
    ['http://[::1]:80/*', 'http://[::1]/*'],
    ['https://e.com/x:80/*', 'https://e.com/x:80/*'],
    ['<all_urls>', '<all_urls>'],
  ]) assert.equal(withoutPort(given), want);
  for (const [given, want] of [['*://e.com/*#part', '*://e.com/*'], ['#*', '*'], ['*e.com*', '*e.com*']]) {
    assert.equal(withoutHash(given), want);
  }
});

// Runs the injected reader here, against a folder of `files`.
function fakeTabs(tabs, files = {}) {
  const fetchFile = async (url) => {
    if (files[url] === undefined) throw new TypeError('no');
    return new Response(files[url], { headers: { 'content-type': url.endsWith('/') ? 'application/http-index-format' : 'text/plain' } });
  };
  globalThis.chrome = {
    tabs: { query: async () => tabs, update: async () => {} },
    scripting: {
      executeScript: async ({ func, args }) => {
        const real = globalThis.fetch;
        globalThis.fetch = fetchFile;
        try { return [{ result: await func(...args) }]; } finally { globalThis.fetch = real; }
      },
    },
  };
}

test('a local read goes through a tab, and takes its modified time from the folder', async () => {
  fakeTabs([{ id: 1, discarded: true }]);
  await assert.rejects(fetchThroughFileTab('file:///d/a.js'), NoFileTabError);
  const time = 'Sat, 02 Jan 2027 03:04:05 GMT';
  fakeTabs([{ id: 2 }], {
    'file:///d/a%20b.js': 'x',
    'file:///d/': `300: file:///d/\n200: filename content-length last-modified file-type\n201: a%20b.js 1 ${encodeURIComponent(time)} FILE \n`,
  });
  const got = await fetchThroughFileTab('file:///d/a%20b.js');
  assert.equal(await got.text(), 'x');
  assert.equal(got.headers.get('last-modified'), time);
  await assert.rejects(fetchThroughFileTab('file:///d/gone.js'), TypeError);
});

test('a local read stops when its caller gives up', async () => {
  fakeTabs([{ id: 1 }]);
  globalThis.chrome.scripting.executeScript = () => new Promise(() => {});
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 10);
  await assert.rejects(fetchThroughFileTab('file:///d/a.js', stop.signal), { name: 'AbortError' });
});
