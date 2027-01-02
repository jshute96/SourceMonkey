// Firefox reads local files only through a tab that shows one. What
// SourceMonkey does while there is no such tab. See docs/firefox.md.
import * as fs from 'node:fs';
import { test, expect, IN_FIREFOX } from '../fixtures/extension';
import { ScriptsDir, fileUrl } from '../fixtures/scripts-dir';
import type { BrowserContext } from '@playwright/test';

const NO_TAB = 'Firefox can only read local files while at least one other tab is open on a file: URL';

async function withoutFileTabs(ctx: BrowserContext, work: () => Promise<void>): Promise<void> {
  const tabs = ctx.pages().filter((p) => p.url().startsWith('file:'));
  const urls = tabs.map((p) => p.url());
  // Left open, showing something else, so no window closes.
  for (const tab of tabs) await tab.goto('about:blank');
  try {
    await work();
  } finally {
    for (const [i, tab] of tabs.entries()) await tab.goto(urls[i]!);
  }
}

test.describe('no tab that can read local files', () => {
  test.skip(!IN_FIREFOX, 'Chrome reads them itself');
  let dir: ScriptsDir;
  test.beforeEach(() => {
    dir = ScriptsDir.create();
    dir.write({ relativePath: 'a.user.js', meta: { name: 'A', match: ['https://e.com/*'] }, body: 'void 1;' });
  });
  test.afterEach(() => { dir.cleanup(); });

  test('an automatic update leaves local scripts as they are, and an Update says why it failed', async ({ extensionContext, sm }) => {
    const { id } = (await sm.addCollection(dir.path))!;
    const before = (await sm.getCollectionWithScripts(id))!;
    await withoutFileTabs(extensionContext, async () => {
      fs.appendFileSync(`${dir.path}/a.user.js`, '// edited\n');
      await extensionContext.serviceWorkers()[0]!.evaluate(async (ids) => {
        const client = await import('/extension/script-updater.js' as string);
        await client.refreshInBackground(new Set(ids));
        client.requestOpportunisticScriptChecks(ids.slice(1));
      }, [id, before.scripts[0]!.id]);
      await new Promise((r) => setTimeout(r, 300));
      const after = (await sm.getCollectionWithScripts(id))!;
      expect(after.collection.scanError).toBeUndefined();
      expect(after.scripts).toEqual(before.scripts);

      await sm.updateCollection(id, 'manual');
      expect((await sm.getCollectionWithScripts(id))!.collection.scanError).toContain(NO_TAB);
    });
    await sm.updateCollection(id, 'manual');
    const fixed = (await sm.getCollectionWithScripts(id))!;
    expect(fixed.collection.scanError).toBeUndefined();
    expect(fixed.scripts[0]!.size).toBeGreaterThan(before.scripts[0]!.size!);
  });

  test('the install preview says what to do', async ({ extensionContext, extensionId, sm: _sm }) => {
    await withoutFileTabs(extensionContext, async () => {
      const page = await extensionContext.newPage();
      await page.goto(`chrome-extension://${extensionId}/userscript.html?preview=${encodeURIComponent(fileUrl(`${dir.path}/a.user.js`))}`);
      await expect(page.locator('#message')).toContainText(NO_TAB);
      await page.close();
    });
  });

  test('a script opened from a web page\'s tab keeps that tab on the file, so everything local can be read', async ({ extensionContext, extensionId, fixtureServer, sm }) => {
    await withoutFileTabs(extensionContext, async () => {
      const tab = await extensionContext.newPage();
      await tab.goto(`${fixtureServer.baseUrl}/target.html`);
      const url = fileUrl(`${dir.path}/a.user.js`);
      const opened = extensionContext.waitForEvent('page', (p) => p.url().includes('preview='));
      await tab.goto(url);
      const preview = await opened;
      await preview.locator('#install-btn').click();
      await preview.waitForURL(/script=/);
      // Longer than it takes to leave a captured web script.
      await preview.waitForTimeout(1500);
      expect(tab.url()).toBe(url);

      const [collection] = await sm.getCollections();
      fs.appendFileSync(`${dir.path}/a.user.js`, '// edited\n');
      await sm.updateCollection(collection!.id, 'manual');
      const [script] = (await sm.getCollectionWithScripts(collection!.id))!.scripts;
      expect(script!.bodyText).toContain('// edited');
      expect(script!.refreshError).toBeUndefined();

      fs.writeFileSync(`${dir.path}/script_manifest.json`, JSON.stringify({ name: 'Mine', scripts: [{ path: 'a.user.js' }] }));
      for (const location of [dir.path, `${dir.path}/script_manifest.json`]) {
        const page = await extensionContext.newPage();
        await page.goto(`chrome-extension://${extensionId}/collections.html?add=${encodeURIComponent(location)}`);
        await page.locator('dialog[open]').getByRole('button', { name: 'Create' }).click();
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        await page.close();
      }
      await expect.poll(async () => (await sm.getCollections()).length).toBe(3);
      await preview.close();
      await tab.close();
    });
  });

  test('adding a directory says to open a local tab, and works once one is open', async ({ extensionContext, extensionId, sm: _sm }) => {
    await withoutFileTabs(extensionContext, async () => {
      const page = await extensionContext.newPage();
      await page.goto(`chrome-extension://${extensionId}/collections.html?add=${encodeURIComponent(dir.path)}`);
      const dialog = page.locator('dialog[open]');
      await expect(dialog).toContainText(NO_TAB);
      const tab = await extensionContext.newPage();
      await tab.goto(fileUrl(dir.path));
      await page.bringToFront();
      await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
      await expect(dialog).not.toContainText(NO_TAB);
      await expect(dialog.getByRole('button', { name: 'Create' })).toBeEnabled();
      await page.close();
      await tab.close();
    });
  });

  test('the collections page asks for a local tab while there are local scripts and none is open', async ({ extensionContext, extensionId, sm }) => {
    const page = await extensionContext.newPage();
    const banner = page.locator('#no-file-tab-banner');
    await withoutFileTabs(extensionContext, async () => {
      await page.goto(`chrome-extension://${extensionId}/collections.html`);
      await page.waitForTimeout(500);
      await expect(banner).toHaveCount(0);
    });
    await sm.addCollection(dir.path);
    await withoutFileTabs(extensionContext, async () => {
      await expect(banner).toContainText('Open file:/// in a tab');
    });
    await expect(banner).toHaveCount(0);
    await page.close();
  });

  test('the tab read through is kept from being unloaded', async ({ extensionContext, sm }) => {
    await sm.addCollection(dir.path);
    await expect.poll(() => extensionContext.serviceWorkers()[0]!.evaluate(async () => (
      (await chrome.tabs.query({ url: 'file:///*' })).some((t) => t.autoDiscardable === false)
    ))).toBe(true);
  });

  test('a local page can read only its own file, and SourceMonkey still reads the others', async ({ extensionContext, sm }) => {
    const read = await extensionContext.serviceWorkers()[0]!.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url: 'file:///*' });
      const [r] = await chrome.scripting.executeScript({
        target: { tabId: tab!.id! }, args: [url], func: (u: string) => fetch(u).then(() => 'read', () => 'refused'),
      });
      return r!.result;
    }, fileUrl(`${dir.path}/a.user.js`));
    // If this fails, the test browser is laxer than a person's.
    expect(read).toBe('refused');

    const { id } = (await sm.addCollection(dir.path))!;
    expect((await sm.getCollectionWithScripts(id))!.scripts).toHaveLength(1);
    // The frames are gone afterwards, as are any left by a page that was
    // closed during a read, which are on a timer.
    await expect.poll(() => extensionContext.serviceWorkers()[0]!.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: 'file:///*' });
      const [r] = await chrome.scripting.executeScript({
        target: { tabId: tab!.id! }, func: () => document.querySelectorAll('html > div').length,
      });
      return r!.result;
    }), { timeout: 12_000 }).toBe(0);
  });

  test('a userscript for local pages doesn\'t run in the frames files are read through', async ({ extensionContext, sm }) => {
    dir.write({ relativePath: 'all.user.js', meta: { name: 'all', match: ['file:///*'], grant: ['GM_setValue'] },
      body: 'GM_setValue(location.pathname.split("/").pop(), 1);' });
    for (const name of ['read', 'other']) fs.writeFileSync(`${dir.path}/${name}.txt`, name);
    const { id } = (await sm.addCollection(dir.path))!;
    await sm.syncNow();
    const script = (await sm.getCollectionWithScripts(id))!.scripts.find((s) => s.fileUrl.endsWith('all.user.js'))!;
    // Frames that stay: a real one is gone too soon to tell whether a
    // script started in it. The names are those of a real one and not.
    await extensionContext.serviceWorkers()[0]!.evaluate(async (folder) => {
      const [tab] = await chrome.tabs.query({ url: 'file:///*' });
      await chrome.scripting.executeScript({
        target: { tabId: tab!.id! }, args: [folder],
        func: async (from: string) => {
          for (const [file, name] of [['read', 'sourcemonkey-read-1'], ['other', 'other']]) {
            const frame = document.createElement('iframe');
            frame.setAttribute('sandbox', 'allow-same-origin');
            frame.name = name!;
            frame.src = `${from}/${file}.txt`;
            const loaded = new Promise((resolve) => { frame.onload = resolve; });
            document.documentElement.append(frame);
            await loaded;
            setTimeout(() => frame.remove(), 3000);
          }
        },
      });
    }, fileUrl(dir.path));
    // The one added last, so the first had its chance.
    await expect.poll(async () => Object.keys(await sm.getGmValues(script.id))).toContain('other.txt');
    await extensionContext.pages()[0]!.waitForTimeout(300);
    expect(Object.keys(await sm.getGmValues(script.id))).toEqual(['other.txt']);
  });

  test('a folder that is a symbolic link is read, as are many folders at once', async ({ sm }) => {
    for (let i = 0; i < 60; i++) {
      dir.write({ relativePath: `sub${i}/s.user.js`, meta: { name: `s${i}`, match: ['https://e.com/*'] }, body: '' });
    }
    const link = `${dir.path}-link`;
    fs.symlinkSync(dir.path, link, 'junction');
    try {
      const added = await Promise.all([sm.addCollection(dir.path), sm.addCollection(link)]);
      await sm.updateAllCollections('manual');
      for (const collection of added) {
        const got = (await sm.getCollectionWithScripts(collection!.id))!;
        expect(got.collection.scanError).toBeUndefined();
        expect(got.scripts.filter((s) => s.status === 'ok' && !s.refreshError)).toHaveLength(61);
      }
    } finally {
      fs.rmSync(link);
    }
  });

  test('a local page can\'t reach the frame a file is read through', async ({ extensionContext, sm }) => {
    await withoutFileTabs(extensionContext, async () => {
      fs.writeFileSync(`${dir.path}/page.html`, `<script>
        window.seen = 0;
        new MutationObserver(() => { seen += document.querySelectorAll('iframe').length + window.length; })
          .observe(document, { childList: true, subtree: true });
      </script>`);
      const page = await extensionContext.newPage();
      await page.goto(fileUrl(`${dir.path}/page.html`));
      const { id } = (await sm.addCollection(dir.path))!;
      expect((await sm.getCollectionWithScripts(id))!.scripts).toHaveLength(1);
      expect(await page.evaluate(() => (window as unknown as { seen: number }).seen)).toBe(0);
      await page.close();
    });
  });

  test('a local JSON file\'s tab, which scripts can\'t run in, doesn\'t count', async ({ extensionContext, extensionId, sm }) => {
    await sm.addCollection(dir.path);
    fs.writeFileSync(`${dir.path}/x.json`, '{}');
    await withoutFileTabs(extensionContext, async () => {
      const json = await extensionContext.newPage();
      await json.goto(fileUrl(`${dir.path}/x.json`));
      const page = await extensionContext.newPage();
      await page.goto(`chrome-extension://${extensionId}/collections.html`);
      await expect(page.locator('#no-file-tab-banner')).toBeVisible();
      await page.close();
      await json.close();
    });
  });
});
