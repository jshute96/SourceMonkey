// The daily background refresh (docs/updates.md#daily-background-refresh),
// started with `collections.html?auto_update`: which collections it
// takes, and the settings that control it. When it runs is in
// tests/unit/auto-refresh.test.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { test, expect, EXTENSION_SCHEME } from '../fixtures/extension';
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
    const url = `${EXTENSION_SCHEME}//${extensionId}/collections.html`;
    await page.goto(url);
    const dialog = page.locator('dialog.collection-dialog');
    const allow = dialog.getByLabel('Allow automatic updates');
    const note = dialog.locator('.dlg-auto-refresh');
    const edit = page.locator(`section.collection[data-collection-id="${off.id}"] button.edit-collection`);
    await edit.click();
    await expect(allow).toBeChecked();
    await expect(note).toContainText('Automatic updates are enabled on the global options page.');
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
    await page.goto(`${url}?auto_update`);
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

    // Options shows the run.
    await page.goto(`${EXTENSION_SCHEME}//${extensionId}/options.html`);
    const last = page.locator('#auto-refresh-last');
    await expect(last).toHaveText(
      /^Last automatic update: \d{4}-\d\d-\d\d \d\d:\d\d:\d\d\. 1 script updated\. See history\.$/,
    );

    // A script that starts failing is counted once, not on each run.
    const single = makeDir('Single');
    const file = path.join(single.dir.path, 'Single.user.js');
    await sm.addCollection(file);
    fs.rmSync(file);
    await page.goto(`${url}?auto_update`);
    await expect(page).toHaveURL(url);
    await page.goto(`${EXTENSION_SCHEME}//${extensionId}/options.html`);
    await expect(last).toContainText('1 script failed. See history.');
    await page.goto(`${url}?auto_update`);
    await expect(page).toHaveURL(url);
    await page.goto(`${EXTENSION_SCHEME}//${extensionId}/options.html`);
    await expect(last).toContainText('No changes.');

    // The table has each collection's setting and last automatic refresh.
    const count = page.locator('#auto-refresh-count');
    await expect(count).toHaveText('Enabled for 2 of 3 collections.');
    await page.getByRole('button', { name: 'Show collections' }).click();
    const row = (id: string) => page.locator('#auto-refresh-collections tbody tr')
      .filter({ has: page.locator(`a[href$="#collection-${id}"]`) });
    await expect(page.locator('#auto-refresh-collections tbody tr')).toHaveCount(3);
    await expect(row(on.id)).toContainText('No changes');
    await expect(row(off.id)).toContainText('Never');
    await expect(page.locator('#auto-refresh-collections tbody')).toContainText('1 still failing');
    const box = row(off.id).getByRole('checkbox');
    await expect(box).not.toBeChecked();
    await box.check();
    await expect(count).toHaveText('Enabled for 3 of 3 collections.');
    await expect(box).toBeFocused();
    expect((await sm.getCollections()).find((c) => c.id === off.id)).toMatchObject({ autoRefresh: true });
    await page.getByLabel('Update scripts automatically').uncheck();
    await expect(count).toHaveText('Automatic updates are off.');
    await page.getByRole('button', { name: 'Hide collections' }).click();
    await expect(box).toBeHidden();
    await page.close();
  });

  test('updates nothing while it is off in Options, and says so in the console', async ({
    extensionContext, extensionId, sm,
  }) => {
    const { dir, write } = makeDir('Alpha');
    const added = (await sm.addCollection(dir.path))!;
    await sm.syncNow();

    const options = await extensionContext.newPage();
    const page = await extensionContext.newPage();
    const url = `${EXTENSION_SCHEME}//${extensionId}/collections.html`;
    await page.goto(url);
    await page.locator(`section.collection[data-collection-id="${added.id}"] button.edit-collection`).click();
    const note = page.locator('dialog.collection-dialog .dlg-auto-refresh');
    await expect(note).toContainText('Automatic updates are enabled');

    // The open dialog follows the setting.
    await options.goto(`${EXTENSION_SCHEME}//${extensionId}/options.html`);
    const box = options.getByLabel('Update scripts automatically');
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect(note).toContainText('Automatic updates are disabled');
    await expect(note).toContainText('This collection will not be updated automatically.');

    write('1.0.1');
    const logged = page.waitForEvent('console', (m) => m.text().includes('automatic refresh: nothing updated'));
    await page.goto(`${url}?auto_update`);
    await logged;
    await expect(page).toHaveURL(url);
    await expect(page.locator('#open-history .bell-badge')).toBeHidden();
    await options.close();
    await page.close();
  });

  test('Options keeps the last outcome of a collection that is excluded, unread or not in a run', async ({
    extensionContext, extensionId, sm, getServiceWorker,
  }) => {
    const kept = makeDir('Kept');
    const gone = makeDir('Gone');
    const keptId = (await sm.addCollection(kept.dir.path))!.id;
    const goneId = (await sm.addCollection(gone.dir.path))!.id;
    const options = await extensionContext.newPage();
    const page = await extensionContext.newPage();
    const url = `${EXTENSION_SCHEME}//${extensionId}/collections.html`;
    const run = async (): Promise<void> => {
      await page.goto(`${url}?auto_update`);
      await expect(page).toHaveURL(url);
    };
    await options.goto(`${EXTENSION_SCHEME}//${extensionId}/options.html`);
    await options.getByRole('button', { name: 'Show collections' }).click();
    const last = options.locator('#auto-refresh-last');
    const row = (id: string) => options.locator('#auto-refresh-collections tbody tr')
      .filter({ has: options.locator(`a[href$="#collection-${id}"]`) });

    kept.write('1.0.1');
    gone.dir.cleanup();
    await run();
    await expect(last).toContainText('1 script updated. Update failed for 1 collection. See history.');
    await expect(row(keptId)).toContainText('1 updated');
    await expect(row(goneId)).toContainText('Update failed: ');

    // Excluding one, from here, keeps its outcome and the focus on a link.
    const link = row(goneId).locator('a[href*="#collection-"]');
    // In front: in Firefox only that tab's page has the focus.
    await options.bringToFront();
    await link.focus();
    await sm.setCollectionOptions(keptId, { autoRefresh: false });
    await expect(row(keptId).getByRole('checkbox')).not.toBeChecked();
    await expect(link).toBeFocused();
    await run();
    await expect(last).toContainText('No changes. Update failed for 1 collection.');
    await expect(row(keptId)).toContainText('1 updated');

    // A run whose result can't be saved, and one that does nothing, leave
    // the last result.
    const before = await last.textContent();
    const sw = await getServiceWorker();
    await sw.evaluate(() => {
      const area = chrome.storage.local;
      const set = area.set.bind(area);
      area.set = ((items: Record<string, unknown>) => 'smAutoRefreshResult' in items
        ? Promise.reject(new Error('Out of space')) : set(items)) as typeof area.set;
      (self as unknown as { restoreSet: () => void }).restoreSet = () => { area.set = set; };
    });
    const logged = page.waitForEvent('console', (m) => /automatic refresh: No changes/.test(m.text()));
    await run();
    await logged;
    await sw.evaluate(() => (self as unknown as { restoreSet: () => void }).restoreSet());
    await sm.setCollectionOptions(goneId, { autoRefresh: false });
    await run();
    expect(await last.textContent()).toBe(before);

    await sm.removeCollection(goneId);
    await expect(options.locator('#auto-refresh-collections tbody tr')).toHaveCount(1);
    await options.close();
    await page.close();
  });
});
