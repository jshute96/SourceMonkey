// The uninstall on a forced install (src/extension/install-pause.ts), from
// Chrome's own install event. Each test loads a copy of the built extension
// whose answers about itself are replaced, in its own browser: a test's copy
// is always `development`, and Chrome's language and OS are the machine's.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, test, expect, type BrowserContext } from '@playwright/test';

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist');

const FORCED = {
  '(await chrome.management.getSelf()).installType': `'sideload'`,
  '(await chrome.runtime.getPlatformInfo()).os': `'win'`,
  'chrome.i18n.getUILanguage()': `'ru'`,
};

let tmp: string;
let ctx: BrowserContext | undefined;
test.beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sourcemonkey-uninstall-')); });
test.afterEach(async () => {
  await ctx?.close();
  ctx = undefined;
  fs.rmSync(tmp, { recursive: true, force: true });
});

// Starts a browser with the changed copy. Returns the URL of each page
// that opens.
async function launch(replacements: Record<string, string>): Promise<{ ctx: BrowserContext; opened: string[] }> {
  const extension = path.join(tmp, 'extension');
  fs.cpSync(DIST, extension, { recursive: true });
  const file = path.join(extension, 'extension', 'install-pause.js');
  let code = fs.readFileSync(file, 'utf8');
  for (const [from, to] of Object.entries(replacements)) {
    expect(code.split(from), from).toHaveLength(2);
    code = code.replace(from, () => to);
  }
  fs.writeFileSync(file, code);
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

test('a forced install is uninstalled, and opens no page', async () => {
  const { ctx: context, opened } = await launch(FORCED);
  await expect.poll(() => installedExtensions(context)).toEqual([]);
  expect(opened.filter((url) => url.includes('collections.html'))).toEqual([]);
});

test('when Chrome refuses, the copy stays, with scripts off and the first-run page open', async () => {
  const { ctx: context } = await launch({
    ...FORCED,
    'chrome.management.uninstallSelf()': `Promise.reject(new Error('refused'))`,
  });
  const collections = () => context.pages().find((page) => page.url().endsWith('/collections.html'));
  await expect.poll(() => collections() !== undefined).toBe(true);
  await expect(collections()!.locator('#scripts-off-banner')).toBeVisible();
  expect(await installedExtensions(context)).toEqual(['SourceMonkey']);
});
