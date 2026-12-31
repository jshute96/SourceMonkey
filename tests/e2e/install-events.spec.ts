// What Chrome's own install and update events do: the page each opens
// (src/extension/install-page.ts), the uninstall on a forced install
// (src/extension/install-pause.ts), and the block on running scripts in
// one (src/extension/install-block.ts). Each test loads a copy of the
// built extension whose answers about itself are replaced, in its own
// browser: a test's copy is always `development`, and Chrome's language and
// OS are the machine's.

import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, test, expect, type BrowserContext, type Page } from '@playwright/test';

import { stopServiceWorker, wakeServiceWorker } from '../fixtures/worker-stop';

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist');

const INSTALL_TYPE = '(await chrome.management.getSelf()).installType';
const NORMAL = { [INSTALL_TYPE]: `'normal'` };
const SIDELOADED = { [INSTALL_TYPE]: `'sideload'` };
// One that looks like a bot install, so it's uninstalled.
const FORCED = {
  ...SIDELOADED,
  '(await chrome.runtime.getPlatformInfo()).os': `'win'`,
  'chrome.i18n.getUILanguage()': `'ru'`,
};

let tmp: string;
let ctx: BrowserContext | undefined;
test.beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sourcemonkey-install-events-')); });
test.afterEach(async () => {
  await ctx?.close();
  ctx = undefined;
  fs.rmSync(tmp, { recursive: true, force: true });
});

function replaceIn(file: string, replacements: Record<string, string>): void {
  let code = fs.readFileSync(file, 'utf8');
  for (const [from, to] of Object.entries(replacements)) {
    expect(code.split(from), from).toHaveLength(2);
    code = code.replace(from, () => to);
  }
  fs.writeFileSync(file, code);
}

// Starts a browser with the changed copy. Returns the URL of each page
// that opens. With `previousVersion`, the event becomes an update from it:
// Chrome only ever sends `install` for an unpacked copy.
async function launch(
  replacements: Record<string, string>, { previousVersion, refuseUninstall }: { previousVersion?: string; refuseUninstall?: boolean } = {},
): Promise<{ ctx: BrowserContext; opened: string[] }> {
  const extension = path.join(tmp, 'extension');
  fs.cpSync(DIST, extension, { recursive: true });
  replaceIn(path.join(extension, 'extension', 'install-block.js'), replacements);
  if (refuseUninstall) {
    replaceIn(path.join(extension, 'extension', 'install-pause.js'), {
      'chrome.management.uninstallSelf()': `Promise.reject(new Error('refused'))`,
    });
  }
  if (previousVersion) {
    replaceIn(path.join(extension, 'extension', 'background.js'), {
      'chrome.runtime.onInstalled.addListener((details) => {':
        `chrome.runtime.onInstalled.addListener(() => { const details = { reason: 'update', previousVersion: '${previousVersion}' };`,
    });
  }
  ctx = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const opened: string[] = [];
  ctx.on('page', (page) => {
    opened.push(page.url());
    page.on('framenavigated', (frame) => opened.push(frame.url()));
  });
  opened.push(...ctx.pages().map((page) => page.url()));
  return { ctx, opened };
}

async function installedExtensions(context: BrowserContext): Promise<string[]> {
  const page = await context.newPage();
  await page.goto('chrome://extensions');
  const names = await page.evaluate(async () => {
    const api = (chrome as unknown as {
      developerPrivate: { getExtensionsInfo(): Promise<{ name: string }[]> };
    }).developerPrivate;
    return (await api.getExtensionsInfo()).map((e) => e.name);
  });
  await page.close();
  return names;
}

function findPage(context: BrowserContext, ending: string): Page | undefined {
  return context.pages().find((page) => page.url().endsWith(ending));
}

test('an install opens the welcome page', async () => {
  const { ctx: context, opened } = await launch(NORMAL);
  await expect.poll(() => findPage(context, '/welcome.html') !== undefined).toBe(true);
  await expect(findPage(context, '/welcome.html')!.locator('#scripts-state-text')).toHaveText('Script injection is on.');
  expect(opened.filter((url) => url.includes('collections.html'))).toEqual([]);
});

test('an update opens the welcome page with its update form', async () => {
  const { ctx: context, opened } = await launch(NORMAL, { previousVersion: '0.6.0' });
  await expect.poll(() => findPage(context, '/welcome.html?updated') !== undefined).toBe(true);
  const page = findPage(context, '/welcome.html?updated')!;
  await expect(page.locator('h1')).toHaveText(/^SourceMonkey extension updated to /);
  // An update from this version pauses.
  await expect(page.locator('#scripts-state-text')).toHaveText('Script injection is off.');
  expect(opened.filter((url) => /collections\.html|welcome\.html$/.test(url))).toEqual([]);
});

test('an unpacked copy opens the collections page, and not the welcome page', async () => {
  const { ctx: context, opened } = await launch({});
  await expect.poll(() => findPage(context, '/collections.html') !== undefined).toBe(true);
  expect(opened.filter((url) => url.includes('welcome.html'))).toEqual([]);
});

for (const [name, event] of [['install', {}], ['update', { previousVersion: '0.6.0' }]] as const) {
  test(`a forced copy is uninstalled on an ${name}, and opens no page`, async () => {
    const { ctx: context, opened } = await launch(FORCED, event);
    await expect.poll(() => installedExtensions(context)).toEqual([]);
    expect(opened.filter((url) => url.startsWith('chrome-extension:'))).toEqual([]);
  });
}

test('when Chrome refuses, the copy stays, with scripts blocked and the welcome page open', async () => {
  const { ctx: context } = await launch(FORCED, { refuseUninstall: true });
  await expect.poll(() => findPage(context, '/welcome.html') !== undefined).toBe(true);
  await expect(findPage(context, '/welcome.html')!.locator('.banner-error')).toContainText('Script injection is blocked.');
  await expect(findPage(context, '/welcome.html')!.locator('#scripts-toggle')).toHaveCount(0);
  expect(await installedExtensions(context)).toEqual(['SourceMonkey']);
});

test('a page still to open opens once, with the next window', async () => {
  const { ctx: context } = await launch(NORMAL);
  await expect.poll(() => findPage(context, '/welcome.html') !== undefined).toBe(true);
  // As if Chrome had no window for an update's page.
  await findPage(context, '/welcome.html')!.goto('about:blank');
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  await expect.poll(() => worker.evaluate(async () => Object.keys(await chrome.storage.local.get('installPage')))).toEqual([]);
  await worker.evaluate(() => chrome.storage.local.set({ installPage: 'update' }));
  await worker.evaluate(async () => { await Promise.all([chrome.windows.create({}), chrome.windows.create({})]); });
  await expect.poll(() => findPage(context, '/welcome.html?updated') !== undefined).toBe(true);
  await expect.poll(() => worker.evaluate(async () => Object.keys(await chrome.storage.local.get('installPage')))).toEqual([]);
  expect(context.pages().filter((page) => page.url().includes('/welcome.html'))).toHaveLength(1);
});

// The normal copy shows that the same steps do run scripts.
for (const [name, facts, runs] of [['normal', NORMAL, true], ['sideloaded', SIDELOADED, false]] as const) {
  test(`a ${name} copy ${runs ? 'runs' : 'never runs'} scripts with the switch on`, async () => {
    const script = (title: string, extra: string) => `// ==UserScript==\n// @name ${title}\n// @match http://127.0.0.1/*\n${extra}// ==/UserScript==\n`
      + `document.documentElement.dataset.${title} = 'ran';`;
    const files: Record<string, string> = {
      '/s/script_manifest.json': JSON.stringify({ name: 'T', scripts: [{ path: 'auto.user.js' }, { path: 'manual.user.js' }] }),
      '/s/auto.user.js': script('auto', ''),
      '/s/manual.user.js': script('manual', '// @run-at context-menu\n'),
    };
    const server = http.createServer((req, res) => {
      res.setHeader('Content-Type', req.url?.endsWith('.js') ? 'text/javascript' : req.url?.endsWith('.json') ? 'application/json' : 'text/html');
      res.end(files[req.url ?? ''] ?? '<title>page</title>page');
    });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const { ctx: context } = await launch(facts);
      await expect.poll(() => findPage(context, '/welcome.html') !== undefined).toBe(true);
      const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
      const id = new URL(worker.url()).host;
      const settings = await context.newPage();
      await settings.goto('chrome://extensions');
      await settings.evaluate((extensionId) => (chrome as unknown as {
        developerPrivate: { updateExtensionConfiguration(c: object): Promise<void> };
      }).developerPrivate.updateExtensionConfiguration({ extensionId, userScriptsAccess: true }), id);

      type Surface = {
        addCollection(url: string): Promise<unknown>;
        syncNow(): Promise<void>;
        getCollections(): Promise<{ id: string }[]>;
        setCollectionEnabled(id: string, on: boolean): Promise<unknown>;
        checkPendingWithoutTabForTests(id: string, url: string, tld: boolean): Promise<{ action: string }>;
        runManualScript(tabId: number, scriptId: string): Promise<{ ok: boolean; error?: string }>;
      };
      const registered = await worker.evaluate(async (url) => {
        const sm = (self as unknown as { SourceMonkey: Surface }).SourceMonkey;
        await sm.addCollection(url);
        // As someone turning the switch on in storage would.
        await chrome.storage.local.set({ smScriptsOn: true });
        await sm.syncNow();
        return (await chrome.userScripts.getScripts()).filter((s) => s.js?.some((j) => j.code?.includes('dataset.auto'))).length;
      }, `${base}/s/script_manifest.json`);
      expect(registered).toBe(runs ? 1 : 0);

      const page = await context.newPage();
      await page.goto(`${base}/page`);
      const manual = await worker.evaluate(async (url) => {
        const sm = (self as unknown as { SourceMonkey: Surface }).SourceMonkey;
        const tab = (await chrome.tabs.query({ url: 'http://127.0.0.1/*' })).find((t) => t.url === url)!;
        const rows = Object.entries(await chrome.storage.local.get(null)) as [string, { relativePath?: string }][];
        const key = rows.find(([k, row]) => k.startsWith('script:') && row.relativePath === 'manual.user.js')![0];
        return sm.runManualScript(tab.id!, key.slice('script:'.length));
      }, `${base}/page`);
      expect(manual.ok).toBe(runs);
      // The answer to a script still registered from before a block.
      const decision = await worker.evaluate(async (url) => {
        const sm = (self as unknown as { SourceMonkey: Surface }).SourceMonkey;
        const rows = Object.entries(await chrome.storage.local.get(null)) as [string, { relativePath?: string }][];
        const key = rows.find(([k, row]) => k.startsWith('script:') && row.relativePath === 'auto.user.js')![0];
        return sm.checkPendingWithoutTabForTests(key.slice('script:'.length), url, false);
      }, `${base}/page`);
      expect(decision.action).toBe(runs ? 'run' : 'skip');
      if (runs) {
        await expect.poll(() => page.evaluate(() => ({ ...document.documentElement.dataset }))).toEqual({ auto: 'ran', manual: 'ran' });
        const collections = await context.newPage();
        await collections.goto(`chrome-extension://${id}/collections.html`);
        await expect(collections.locator('.suggestions')).toBeVisible();
        return;
      }
      expect(manual.error).toContain('Script injection is blocked.');
      // Long enough for a script to have run.
      await page.waitForTimeout(500);
      expect(await page.evaluate(() => ({ ...document.documentElement.dataset }))).toEqual({});

      const tabId = await worker.evaluate(async (url) => (
        (await chrome.tabs.query({ url: 'http://127.0.0.1/*' })).find((t) => t.url === url)!.id
      ), `${base}/page`);
      // Each page would show a banner for this too.
      await settings.evaluate((extensionId) => (chrome as unknown as {
        developerPrivate: { updateExtensionConfiguration(c: object): Promise<void> };
      }).developerPrivate.updateExtensionConfiguration({ extensionId, userScriptsAccess: false }), id);
      const collections = await context.newPage();
      await collections.goto(`chrome-extension://${id}/collections.html`);
      await expect(collections.locator('.banner-error')).toContainText('Script injection is blocked.');
      // The only notice, though the normal copy would suggest scripts here.
      await expect(collections.locator('.collection')).toHaveCount(1);
      await expect(collections.locator('.banner:visible')).toHaveCount(1);
      await expect(collections.locator('.suggestions')).toHaveCount(0);
      await expect(collections.locator('#scripts-on-button')).toHaveCount(0);
      await expect(collections.locator('#scripts-switch')).toBeDisabled();
      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${id}/popup.html?tab=${tabId}`);
      await expect(popup.locator('.banner-row')).toHaveCount(1);
      await expect(popup.locator('.banner-row')).toContainText('Script injection is blocked.');
      await expect(popup.locator('.empty-page')).toHaveCount(0);
      await expect(popup.getByRole('button', { name: 'Turn on' })).toHaveCount(0);
      // The welcome page doesn't add that the collection is off.
      await worker.evaluate(async () => {
        const sm = (self as unknown as { SourceMonkey: Surface }).SourceMonkey;
        await sm.setCollectionEnabled((await sm.getCollections())[0]!.id, false);
      });
      const welcome = await context.newPage();
      await welcome.goto(`chrome-extension://${id}/welcome.html`);
      await expect(welcome.locator('#script-count')).toHaveText('2 scripts in 1 collection.');
      const scriptId = await worker.evaluate(async () => (
        Object.keys(await chrome.storage.local.get(null)).find((k) => k.startsWith('script:'))!.slice('script:'.length)
      ));
      for (const query of [`preview=${encodeURIComponent(`${base}/s/auto.user.js`)}`, `script=${scriptId}`]) {
        const viewer = await context.newPage();
        await viewer.goto(`chrome-extension://${id}/userscript.html?${query}`);
        await expect(viewer.locator('.scripts-blocked-banner')).toContainText('Script injection is blocked.');
      }
      await popup.bringToFront();
      // At the toolbar popup's size here, which is shorter than the menu.
      await popup.setViewportSize({ width: 480, height: 101 });
      await popup.locator('.page-header button.more-menu').click();
      const heights = await popup.evaluate(() => [
        document.querySelector('.menu')!.getBoundingClientRect().bottom, document.body.offsetHeight,
      ]);
      expect(heights[0]).toBeLessThan(heights[1]);
    } finally {
      server.close();
    }
  });
}

test('a copy that becomes blocked unregisters its scripts when its worker next starts', async () => {
  const server = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/javascript');
    res.end('// ==UserScript==\n// @name Auto\n// @match http://127.0.0.1/*\n// ==/UserScript==\n');
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  try {
    // Reported as normal until the test changes it.
    const { ctx: context } = await launch({
      [INSTALL_TYPE]: `((await chrome.storage.session.get('testInstallType')).testInstallType ?? 'normal')`,
    });
    await expect.poll(() => findPage(context, '/welcome.html') !== undefined).toBe(true);
    const welcome = findPage(context, '/welcome.html')!;
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const id = new URL(worker.url()).host;
    const settings = await context.newPage();
    await settings.goto('chrome://extensions');
    await settings.evaluate((extensionId) => (chrome as unknown as {
      developerPrivate: { updateExtensionConfiguration(c: object): Promise<void> };
    }).developerPrivate.updateExtensionConfiguration({ extensionId, userScriptsAccess: true }), id);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await worker.evaluate(async (url) => {
      const sm = (self as unknown as { SourceMonkey: { addCollection(u: string): Promise<unknown>; syncNow(): Promise<void> } }).SourceMonkey;
      await sm.addCollection(url);
      await sm.syncNow();
      await chrome.storage.session.set({ testInstallType: 'sideload' });
    }, `${base}/auto.user.js`);
    // From an open page, which doesn't start the worker.
    const registered = () => welcome.evaluate(async () => (await chrome.userScripts.getScripts()).length);

    await stopServiceWorker(context, id);
    expect(await registered()).toBeGreaterThan(0);
    await wakeServiceWorker(context, `${base}/page`);
    await expect.poll(registered).toBe(0);
  } finally {
    server.close();
  }
});
