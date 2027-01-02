// Firefox reads local files only through a tab that shows one. What
// SourceMonkey does while there is no such tab. See docs/firefox.md.
import * as fs from 'node:fs';
import { test, expect, IN_FIREFOX } from '../fixtures/extension';
import { ScriptsDir, fileUrl } from '../fixtures/scripts-dir';
import type { BrowserContext } from '@playwright/test';

const NO_TAB = 'Firefox can only read local files while a tab shows one';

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
});
