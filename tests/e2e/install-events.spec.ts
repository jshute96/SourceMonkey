// What Chrome's own install and update events do: the page each opens
// (src/extension/install-page.ts), and the uninstall on a forced install
// (src/extension/install-pause.ts). Each test loads a copy of the built
// extension whose answers about itself are replaced, in its own browser: a
// test's copy is always `development`, and Chrome's language and OS are the
// machine's.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, test, expect, type BrowserContext, type Page } from '@playwright/test';

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist');

const INSTALL_TYPE = '(await chrome.management.getSelf()).installType';
const NORMAL = { [INSTALL_TYPE]: `'normal'` };
const FORCED = {
  [INSTALL_TYPE]: `'sideload'`,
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
  replacements: Record<string, string>, { previousVersion }: { previousVersion?: string } = {},
): Promise<{ ctx: BrowserContext; opened: string[] }> {
  const extension = path.join(tmp, 'extension');
  fs.cpSync(DIST, extension, { recursive: true });
  replaceIn(path.join(extension, 'extension', 'install-pause.js'), replacements);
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

test('an install opens the install page', async () => {
  const { ctx: context, opened } = await launch(NORMAL);
  await expect.poll(() => findPage(context, '/welcome.html') !== undefined).toBe(true);
  await expect(findPage(context, '/welcome.html')!.locator('#scripts-state-text')).toHaveText('Script injection is on.');
  expect(opened.filter((url) => url.includes('collections.html'))).toEqual([]);
});

test('an update opens the update page', async () => {
  const { ctx: context, opened } = await launch(NORMAL, { previousVersion: '0.6.0' });
  await expect.poll(() => findPage(context, '/welcome.html?updated') !== undefined).toBe(true);
  const page = findPage(context, '/welcome.html?updated')!;
  await expect(page.locator('h1')).toHaveText(/^SourceMonkey extension updated to /);
  // An update from this version pauses.
  await expect(page.locator('#scripts-state-text')).toHaveText('Script injection is off.');
  expect(opened.filter((url) => /collections\.html|welcome\.html$/.test(url))).toEqual([]);
});

test('an unpacked copy opens the collections page, and not the install page', async () => {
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

test('when Chrome refuses, the copy stays, with scripts off and the install page open', async () => {
  const { ctx: context } = await launch({
    ...FORCED,
    'chrome.management.uninstallSelf()': `Promise.reject(new Error('refused'))`,
  });
  await expect.poll(() => findPage(context, '/welcome.html') !== undefined).toBe(true);
  await expect(findPage(context, '/welcome.html')!.locator('#scripts-state-text')).toHaveText('Script injection is off.');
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
