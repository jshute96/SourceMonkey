// Using one control shouldn't move the rest of the page (docs/
// architecture.md, "Nothing moves on its own"). Each step records where
// everything is, uses a control, and lists what else moved.
//
// Add new controls here. Leave out ones that open or close something
// above other content, such as a banner: that pushes it down by design.

import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';
import { UserscriptServer, userscriptText } from '../fixtures/userscript-server';

type Marked = Window & { layoutMarks?: Map<Element, DOMRect> };

// What moved while `act` ran, other than `control`
// itself. Elements a repaint replaced aren't compared; the ones around
// them are.
async function shifted(page: Page, act: () => Promise<unknown>, control?: Locator): Promise<string[]> {
  // Found first: using it can change the label it is found by.
  const skip = control ? await control.elementHandle() : null;
  await page.evaluate(() => {
    (window as Marked).layoutMarks = new Map(
      [...document.querySelectorAll('body *')].map((e) => [e, e.getBoundingClientRect()] as const)
        .filter(([, r]) => r.width > 0 && r.height > 0),
    );
  });
  await act();
  // Long enough for a repaint from storage.
  await page.waitForTimeout(200);
  return page.evaluate((own) => {
    const out: string[] = [];
    for (const [e, was] of (window as Marked).layoutMarks!) {
      if (!e.isConnected || (own && own.contains(e))) continue;
      const now = e.getBoundingClientRect();
      if (now.width === 0) continue;
      const diff = [now.x - was.x, now.y - was.y].map((d) => Math.round(d * 10) / 10);
      // A pixel fraction is rounding, not a visible move.
      if (diff.every((d) => Math.abs(d) < 0.5)) continue;
      out.push(`${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}.${e.getAttribute('class') ?? ''} `
        + `"${(e.textContent ?? '').trim().slice(0, 20)}" moved ${diff.join(', ')}`);
    }
    return out;
  }, skip);
}

test.describe('layout shift', () => {
  let dirs: ScriptsDir[];
  test.beforeEach(() => {
    // Copies of the same scripts, so the versions panel shows.
    dirs = [1, 2].map((version) => {
      const dir = ScriptsDir.create();
      for (const name of ['a', 'b', 'c']) {
        dir.write({
          relativePath: `${name}.user.js`,
          meta: {
            name: `Script ${name}`, match: ['https://example.com/*'],
            extra: ['// @namespace ns', `// @version ${version}.0`],
          },
          body: 'console.log(1);\n',
        });
      }
      return dir;
    });
  });
  test.afterEach(() => { for (const dir of dirs) dir.cleanup(); });

  test('a dialog button that changes its label, and busy spinners, move no buttons', async ({
    extensionContext, extensionId, sm,
  }) => {
    const server = await UserscriptServer.start();
    server.setRoute('/hello.user.js', userscriptText('Hello'));
    const collection = await sm.addCollection(`${server.baseUrl}/hello.user.js`);
    await sm.createCollection({ kind: 'scripts', name: 'Mine' });
    const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${scriptId}`);
    const move = page.locator('#move-collection-btn');
    await move.click();
    const into = page.locator('#move-target');
    const confirm = page.locator('#move-confirm-btn');
    await into.selectOption({ label: 'Mine' });
    await expect(confirm).toHaveText('Move');
    expect(await shifted(page, async () => {
      await into.selectOption({ label: 'New collection…' });
      await expect(confirm).toHaveText('Create and move');
    })).toEqual([]);

    // The real waits are too short to measure, so put the spinners where
    // the pages do.
    const addSpinner = (next: Element, how: string): void => {
      const spinner = document.createElement('span');
      spinner.className = 'busy-spinner';
      if (how === 'inside') next.append(spinner);
      else if (how === 'before') next.before(spinner);
      else next.after(spinner);
    };
    expect(await shifted(page, () => confirm.evaluate(addSpinner, 'after'))).toEqual([]);
    await page.keyboard.press('Escape');
    expect(await shifted(page, () => move.evaluate(addSpinner, 'inside'))).toEqual([]);
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    const add = page.locator('#add-form button[type=submit]');
    await expect(page.locator('section.collection').first()).toBeVisible();
    await page.waitForTimeout(300);
    expect(await shifted(page, () => add.evaluate(addSpinner, 'before'))).toEqual([]);
    await page.close();
    await server.stop();
  });

  // A tall window, where the pages don't scroll, and a short one.
  for (const height of [1000, 420]) {
    test(`using a control leaves the rest of the page in place (${height}px window)`, async ({
      extensionContext, extensionId, sm,
    }) => {
      test.slow();
      const first = await sm.addCollection(dirs[0].path);
      const second = await sm.addCollection(dirs[1].path);
      // Names that fit beside an update's result in any font. A longer one,
      // such as a temp dir's path, wraps to make room for it by design.
      await sm.setCollectionOptions(first!.id, { displayName: 'First' });
      await sm.setCollectionOptions(second!.id, { displayName: 'Second' });
      await sm.syncNow();
      await sm.seedStorage({
        historyMeta: { nextId: 41, firstChunk: 0, seenId: 40 },
        'history:0': Array.from({ length: 40 }, (_, i) => ({
          id: i + 1, time: Date.now(), action: 'add-collection',
          collection: { id: `c${i}`, name: `C${i}`, location: `container:c${i}` }, scripts: [],
        })),
      });
      const scriptId = (await sm.getCollectionWithScripts(first!.id))!.scripts[0].id;
      const page = await extensionContext.newPage();
      // Saves the log without asking where.
      await page.addInitScript(() => {
        (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = async () => ({
          createWritable: async () => ({ write: async () => {}, close: async () => {} }),
        });
      });
      await page.setViewportSize({ width: 1100, height });
      const open = async (url: string, ready: string): Promise<void> => {
        await page.goto(`chrome-extension://${extensionId}/${url}`);
        await expect(page.locator(ready).first()).toBeVisible();
        await page.waitForTimeout(300);
      };
      const moves: Record<string, string[]> = {};
      const step = async (name: string, act: () => Promise<unknown>, control?: Locator): Promise<void> => {
        const list = await shifted(page, act, control);
        if (list.length > 0) moves[name] = list.slice(0, 5);
      };
      // Scrolled to first, so the click doesn't scroll the page.
      const click = async (name: string, control: Locator): Promise<void> => {
        await control.scrollIntoViewIfNeeded();
        await step(name, () => control.click(), control);
      };

      await open('collections.html', 'section.collection tbody input[type=checkbox]');
      await click('collections: script toggle', page.locator('section.collection tbody input[type=checkbox]').first());
      const updates = page.getByRole('button', { name: 'Update this collection' });
      await click('collections: refresh', updates.first());
      // The step above ends while the update still shows as running. This
      // one lasts until the result shows, which has longer text. It starts
      // once the first result shows, since that moves as its text changes.
      await expect(page.locator('.collection-header .update-result').first()).toHaveText(/^Updated: /);
      await updates.nth(1).scrollIntoViewIfNeeded();
      await step('collections: refresh result', async () => {
        await updates.nth(1).click();
        await expect(page.locator('.collection-header .update-result').nth(1)).toHaveText(/^Updated: /);
      }, updates.nth(1));

      await open('history.html', '.entry');
      for (const name of ['Action', 'Collection type', 'Script change', 'Script location']) {
        const button = page.locator('.filter-menu-btn', { hasText: name });
        await click(`history: open ${name}`, button);
        // The list below changes; the filters above it must not move.
        const none = page.locator('.filter-menu').getByRole('button', { name: 'None' });
        await step(`history: ${name} none`, () => none.click(), button);
        await step(`history: ${name} one`, () => page.locator('.filter-menu input').first().click(), button);
        await page.keyboard.press('Escape');
        await step(`history: clear ${name}`, () => page.locator('#clear-filters').click(), button);
      }
      await step('history: search with no results', () => page.locator('#search').fill('nothing matches'));

      await open(`userscript.html?script=${scriptId}#Log`, '.log-pane');
      for (const [index, done] of [[0, /^Saved$/], [1, /^Copied$|^Failed$/]] as const) {
        const button = page.locator('.log-toolbar button').nth(index);
        await click(`viewer: log button ${index}`, button);
        await expect(button).toHaveText(done);
      }
      for (const tab of await page.locator('.tab:visible').all()) await click('viewer: tab', tab);
      await click('viewer: enable', page.locator('.versions-table input[type=checkbox]').last());

      await open('options.html', '#history-days');
      await click('options: delete dialog', page.locator('#history-delete-old'));
      await page.getByRole('button', { name: 'OK' }).click();
      await page.locator('#history-days').scrollIntoViewIfNeeded();
      await step('options: save days', async () => {
        await page.locator('#history-days').fill('30');
        await page.locator('#history-days').press('Enter');
      });
      await page.locator('#github-token').scrollIntoViewIfNeeded();
      await step('options: enter a token', () => page.locator('#github-token').fill('ghp_x'));
      await click('options: show the token', page.locator('#github-token-reveal'));

      await open('debug/storage.html', '.views');
      for (const button of await page.locator('.views button').all()) {
        // The table below is another one; its summary may be wider.
        await click(`storage: ${await button.textContent()}`, button);
      }

      expect(moves).toEqual({});
      await page.close();
    });
  }
});
