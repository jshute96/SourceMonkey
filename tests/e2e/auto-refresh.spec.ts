// The daily background refresh (docs/updates.md#daily-background-refresh),
// started with `collections.html?auto_refresh`: which collections it
// takes, and the settings that control it. When it runs is in
// tests/unit/auto-refresh.test.mjs.

import { test, expect } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';

test.describe('automatic refresh', () => {
  const dirs: ScriptsDir[] = [];
  test.afterEach(() => {
    for (const dir of dirs.splice(0)) dir.cleanup();
  });

  function makeDir(name: string): { dir: ScriptsDir; write: (version: string) => void } {
    const dir = ScriptsDir.create();
    dirs.push(dir);
    const write = (version: string): void => {
      dir.write({
        relativePath: `${name}.user.js`,
        meta: { name, match: ['https://example.com/*'], extra: [`// @version     ${version}`] },
        body: `console.log(${JSON.stringify(version)});`,
      });
    };
    write('1.0');
    return { dir, write };
  }

  test('refreshes the collections that allow it, and lights the bell', async ({
    extensionContext, extensionId, sm, getServiceWorker,
  }) => {
    const included = makeDir('Included');
    const excluded = makeDir('Excluded');
    const on = (await sm.addCollection(included.dir.path))!;
    // A turned-off collection is refreshed too.
    await sm.setCollectionEnabled(on.id, false);
    const off = (await sm.addCollection(excluded.dir.path))!;
    await sm.syncNow();

    // Turn it off for one collection, in its dialog.
    const page = await extensionContext.newPage();
    const url = `chrome-extension://${extensionId}/collections.html`;
    await page.goto(url);
    const dialog = page.locator('dialog.collection-dialog');
    const allow = dialog.getByLabel('Allow automatic refresh');
    const note = dialog.locator('.dlg-auto-refresh');
    const edit = page.locator(`section.collection[data-collection-id="${off.id}"] button.edit-collection`);
    await edit.click();
    await expect(allow).toBeChecked();
    await expect(note).toContainText('Automatic refresh is enabled on the global options page.');
    await expect(note).toContainText('This collection will be updated automatically.');
    const height = (await dialog.boundingBox())!.height;
    await allow.uncheck();
    await expect(note).toContainText('This collection will not be updated automatically.');
    expect((await dialog.boundingBox())!.height).toBe(height);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
    await edit.click();
    await expect(allow).not.toBeChecked();
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    included.write('1.0.1');
    excluded.write('1.0.1');
    await page.goto(`${url}?auto_refresh`);
    await expect(page).toHaveURL(url);
    await expect(page.locator('#open-history .bell-badge')).toHaveText('1');

    const sw = await getServiceWorker();
    const changes = await sw.evaluate(async () => {
      const entries = (await chrome.storage.local.get('history:0'))['history:0'] as
        { action?: string; scripts: { name: string; change: string; trigger: string }[] }[];
      return entries.filter((e) => e.action === 'background-refresh')
        .flatMap((e) => e.scripts.map((s) => `${s.name} ${s.change} ${s.trigger}`));
    });
    expect(changes).toEqual(['Included updated background']);
    await page.close();
  });

  test('does nothing while it is off in Options, and says so in the console', async ({
    extensionContext, extensionId, sm,
  }) => {
    const { dir, write } = makeDir('Alpha');
    const added = (await sm.addCollection(dir.path))!;
    await sm.syncNow();

    const options = await extensionContext.newPage();
    const page = await extensionContext.newPage();
    const url = `chrome-extension://${extensionId}/collections.html`;
    await page.goto(url);
    await page.locator(`section.collection[data-collection-id="${added.id}"] button.edit-collection`).click();
    const note = page.locator('dialog.collection-dialog .dlg-auto-refresh');
    await expect(note).toContainText('Automatic refresh is enabled');

    // The open dialog follows the setting.
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    const box = options.getByLabel('Refresh automatically');
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect(note).toContainText('Automatic refresh is disabled');
    await expect(note).toContainText('This collection will not be updated automatically.');

    write('1.0.1');
    const logged = page.waitForEvent('console', (m) => m.text().includes('automatic refresh: nothing done'));
    await page.goto(`${url}?auto_refresh`);
    await logged;
    await expect(page).toHaveURL(url);
    await expect(page.locator('#open-history .bell-badge')).toBeHidden();
    await options.close();
    await page.close();
  });
});
