// What the Update buttons say they did: Update All's box and a
// collection's header on the collections page, the script page's Update,
// and the badges in its versions table. Also the history page's filter
// for one update, which the first two link to.

import { test, expect } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';
import { allScripts } from '../fixtures/sw-api';

test.describe('update results', () => {
  let dir: ScriptsDir;
  test.beforeEach(() => { dir = ScriptsDir.create(); });
  test.afterEach(() => { dir.cleanup(); });

  // Each version has a different length, so a refresh sees a new size.
  function write(relativePath: string, name: string, version: string): string {
    return dir.write({
      relativePath,
      meta: { name, match: ['https://example.com/*'], extra: [`// @version     ${version}`] },
      body: `console.log(${JSON.stringify(version)});`,
    });
  }

  test('Update All shows its result until closed, and links to its changes', async ({
    extensionContext, extensionId, sm,
  }) => {
    write('a.user.js', 'Alpha', '1.0');
    const added = (await sm.addCollection(dir.path))!;
    await sm.syncNow();
    // An earlier change, in an entry of its own.
    write('a.user.js', 'Alpha', '1.0.0.0');
    await sm.updateCollection(added.id, 'manual', 'force', 'background');
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    const box = page.locator('#update-all-result');
    await expect(box).toBeHidden();

    await page.locator('#refresh-all').click();
    await expect(box).toHaveText('Update all: Updating\u2026');
    await expect(box.locator('.update-box-text')).toHaveText('Update all: No changes');
    await expect(box.locator('a')).toHaveCount(0);

    write('a.user.js', 'Alpha', '1.0.1');
    write('b.user.js', 'Beta', '2.0');
    await page.locator('#refresh-all').click();
    await expect(box.locator('.update-box-text')).toHaveText('Update all: 1 script updated, 1 added');

    const [history] = await Promise.all([extensionContext.waitForEvent('page'), box.locator('a').click()]);
    await expect(history.locator('.entry')).toHaveCount(1);
    await expect(history.locator('.entry .script-row .change-badge')).toHaveText(['Updated', 'Added']);
    const filter = history.locator('#filter-update');
    await expect(filter).toHaveText(/^Update at \d\d:\d\d \u00d7$/);
    await filter.click();
    await expect(filter).toBeHidden();
    await expect(history.locator('.entry')).toHaveCount(2);
    await expect(history).not.toHaveURL(/update=/);

    await box.getByRole('button', { name: 'Close' }).click();
    await expect(box).toBeHidden();
    await history.close();
    await page.close();
  });

  test('a collection shows its result, and its link keeps the collection filter', async ({
    extensionContext, extensionId, sm,
  }) => {
    write('a.user.js', 'Alpha', '1.0');
    const added = (await sm.addCollection(dir.path))!;
    await sm.syncNow();
    write('a.user.js', 'Alpha', '1.0.0.0');
    await sm.updateCollection(added.id, 'manual', 'force', 'background');
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    const section = page.locator(`section.collection[data-collection-id="${added.id}"]`);
    const result = section.locator('.update-result');
    const update = section.locator('button.refresh-collection');

    await update.click();
    await expect(result).toHaveText('Updating\u2026');
    await expect(result).toHaveText('Updated: No changes');

    write('a.user.js', 'Alpha', '1.0.1');
    await update.click();
    await expect(result).toHaveText('Updated: 1 changed');
    const [history] = await Promise.all([extensionContext.waitForEvent('page'), result.locator('a').click()]);
    await expect(history.locator('.entry .script-row')).toHaveCount(1);
    await history.locator('#filter-update').click();
    await expect(history.locator('#filter-collection')).toHaveValue(added.id);
    await expect(history.locator('.entry')).toHaveCount(2);
    await history.close();
    await page.close();
  });

  test('failures show in red, without a link', async ({ extensionContext, extensionId, sm }) => {
    write('a.user.js', 'Alpha', '1.0');
    const added = (await sm.addCollection(dir.path))!;
    await sm.syncNow();
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    const section = page.locator(`section.collection[data-collection-id="${added.id}"]`);
    const result = section.locator('.update-result');
    const breakScript = (extra: string) => dir.write({
      relativePath: 'a.user.js', meta: { name: '', match: ['https://example.com/*'] }, body: extra,
    });

    breakScript('');
    await section.locator('button.refresh-collection').click();
    await expect(result.locator('.update-failed')).toHaveText('Update failed: 1 script');
    await expect(result.locator('a')).toHaveCount(0);

    // Still invalid in the same way, which is no change.
    await section.locator('button.refresh-collection').click();
    await expect(result).toHaveText('Updated: No changes');

    breakScript('// Still broken, with new content.');
    await page.locator('#refresh-all').click();
    const box = page.locator('#update-all-result');
    await expect(box.locator('.update-failed')).toHaveText('1 script failed');
    await expect(box.locator('a')).toHaveCount(0);
    await expect(result).toHaveText('');
    await page.close();
  });

  test('?update shows the result of Update All, with its link', async ({ extensionContext, extensionId, sm }) => {
    write('a.user.js', 'Alpha', '1.0');
    await sm.addCollection(dir.path);
    await sm.syncNow();
    write('a.user.js', 'Alpha', '1.0.1');
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html?update`);
    const link = page.locator('#update-all-result a');
    await expect(link).toHaveText('1 script updated');
    const [history] = await Promise.all([extensionContext.waitForEvent('page'), link.click()]);
    await expect(history.locator('.entry .script-row')).toHaveCount(1);
    await history.close();
    await page.close();
  });

  test('the script page and its versions table show what was updated', async ({
    extensionContext, extensionId, sm,
  }) => {
    const path = write('a.user.js', 'Alpha', '1.0');
    await sm.addCollection(dir.path);
    await sm.addCollection(path);
    await sm.syncNow();
    const [first, second] = await allScripts(sm);
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${first.id}`);
    const result = page.locator('#update-result');

    await page.locator('#refresh-btn').click();
    await expect(result).toHaveText('Updating\u2026');
    await expect(result).toHaveText('Updated: No changes');

    write('a.user.js', 'Alpha', '1.0.1');
    await page.locator('#refresh-btn').click();
    await expect(result).toHaveText('Updated: 1.0 \u2192 1.0.1');
    await expect(result.locator('a')).toHaveCount(0);

    const status = (id: string) => page.locator(`#other-versions tr[data-script-id="${id}"] td.col-status`);
    const updateAll = page.locator('#other-versions').getByRole('button', { name: 'Update all' });
    await updateAll.click();
    await expect(status(second.id)).toHaveText('Updating\u2026');
    await expect(updateAll).toBeDisabled();
    await expect(page.locator('#refresh-btn')).toBeDisabled();
    await expect(status(first.id).locator('.update-badge')).toHaveText('No changes');
    await expect(status(second.id).locator('.update-badge')).toHaveText('Updated');
    await expect(status(second.id).locator('.update-badge')).toHaveAttribute('title', 'Updated: 1.0 \u2192 1.0.1');
    await expect(updateAll).toBeEnabled();
    // The page's own result was about an earlier update.
    await expect(result).toHaveText('');

    // One row's button updates, and labels, only that copy.
    await page.locator(`#other-versions tr[data-script-id="${second.id}"] td.col-actions button`).click();
    await expect(status(second.id).locator('.update-badge')).toHaveText('No changes');
    await expect(status(first.id).locator('.update-badge')).toHaveCount(0);

    // A failure shows as the row's own status.
    dir.write({ relativePath: 'a.user.js', meta: { name: '', match: ['https://example.com/*'] }, body: '' });
    await updateAll.click();
    await expect(status(second.id)).toHaveText('INVALID');
    await page.close();
  });

  test('a long collection name and a long result each get half the space', async ({
    extensionContext, extensionId, sm,
  }) => {
    write('a.user.js', 'Alpha', '1.0');
    await sm.addCollection(dir.path);
    const page = await extensionContext.newPage();
    await page.setViewportSize({ width: 800, height: 400 });
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    const title = page.locator('.collection-title');
    const show = (name: string, result: string) => title.evaluate((el, [n, r]) => {
      el.querySelector('.collection-display-name')!.textContent = n;
      const res = el.querySelector<HTMLElement>('.update-result')!;
      res.textContent = r;
      const lines = (e: Element) => {
        const range = document.createRange();
        range.selectNodeContents(e);
        return new Set([...range.getClientRects()].map((c) => Math.round(c.top))).size;
      };
      return {
        name: lines(el.querySelector('.collection-display-name')!), result: lines(res),
        share: res.getBoundingClientRect().width / el.getBoundingClientRect().width,
      };
    }, [name, result]);
    const longName = 'A collection with quite a long name that needs multiple lines of its header';
    const longResult = 'Updated: 12 changed, 11 added, 10 removed, 13 failed';

    // A short one takes only what it needs, and the other has the rest.
    expect(await show('Short', 'Updated: 2 changed, 1 added')).toMatchObject({ name: 1, result: 1 });
    const shortResult = await show(longName, 'Updated: 1 changed');
    expect(shortResult.result).toBe(1);
    expect(shortResult.share).toBeLessThan(0.45);
    const both = await show(longName, longResult);
    expect(both.name).toBeGreaterThan(1);
    expect(both.result).toBeGreaterThan(1);
    expect(both.share).toBeLessThanOrEqual(0.51);
    expect(both.share).toBeGreaterThan(0.4);
  });
});
