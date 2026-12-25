// The page about a new install or an update (src/welcome.html).

import type { Page } from '@playwright/test';

import { test, expect } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';

test.describe('install and update page', () => {
  const dirs: ScriptsDir[] = [];
  let page: Page;
  test.beforeEach(async ({ extensionContext }) => { page = await extensionContext.newPage(); });
  test.afterEach(async () => {
    await page.close();
    for (const dir of dirs.splice(0)) dir.cleanup();
  });

  function scriptsDir(...names: string[]): ScriptsDir {
    const dir = ScriptsDir.create();
    dirs.push(dir);
    for (const name of names) {
      dir.write({ relativePath: `${name}.user.js`, meta: { name, match: ['https://example.com/*'] }, body: 'void 0;' });
    }
    return dir;
  }

  // Makes Chrome's answer to the Remove button an error.
  const refuse = (message: string) => page.evaluate((text) => {
    chrome.management.uninstallSelf = (async () => { throw new Error(text); }) as typeof chrome.management.uninstallSelf;
  }, message);

  test('the install form has no release notes link, and the update form has the version', async ({ extensionId, sm }) => {
    await sm.getCollections();
    await page.goto(`chrome-extension://${extensionId}/welcome.html`);
    await expect(page.locator('h1')).toHaveText('SourceMonkey extension installed');
    await expect(page.locator('#whats-new')).toBeHidden();
    await expect(page.locator('#script-count')).toHaveText('No scripts are installed.');

    await page.goto(`chrome-extension://${extensionId}/welcome.html?updated`);
    await expect(page.locator('h1')).toHaveText(/^SourceMonkey extension updated to \d+\.\d+\.\d+$/);
    await expect(page.locator('#whats-new a')).toBeVisible();
  });

  test('the switch and the count follow changes, and the button keeps its width', async ({ extensionId, sm }) => {
    const first = await sm.addCollection(scriptsDir('A', 'B').path);
    await page.goto(`chrome-extension://${extensionId}/welcome.html`);
    const toggle = page.locator('#scripts-toggle');
    await expect(page.locator('#script-count')).toHaveText('2 scripts in 1 collection.');
    await expect(toggle).toHaveText('Turn off');
    const safety = page.locator('.card.safety');
    const width = (await toggle.boundingBox())!.width;
    const below = await safety.boundingBox();
    await toggle.click();
    await expect(page.locator('#scripts-state-text')).toHaveText('Script injection is off.');
    await expect(toggle).toHaveText('Turn on');
    await expect(toggle).toHaveAttribute('title', 'Turn script injection back on');
    expect((await toggle.boundingBox())!.width).toBe(width);
    expect(await safety.boundingBox()).toEqual(below);
    await toggle.click();
    await expect(page.locator('#scripts-state-text')).toHaveText('Script injection is on.');

    const second = await sm.addCollection(scriptsDir('C').path);
    await expect(page.locator('#script-count')).toHaveText('3 scripts in 2 collections.');
    await sm.setCollectionEnabled(first!.id, false);
    // Loaded again, since the text doesn't change.
    await page.reload();
    await expect(page.locator('#script-count')).toHaveText('3 scripts in 2 collections.');
    await sm.setCollectionEnabled(second!.id, false);
    await expect(page.locator('#script-count')).toHaveText('3 scripts in 2 collections. All collections are off.');
  });

  test('a removal that Chrome refuses is explained, and a canceled one is not', async ({ extensionId, sm }) => {
    await sm.getCollections();
    await page.goto(`chrome-extension://${extensionId}/welcome.html`);
    const problem = page.locator('#remove-problem');
    await refuse('Extension abc cannot be modified by user.');
    await page.locator('#remove').click();
    await expect(problem).toContainText('set a policy that blocks uninstall');
    await refuse('Not allowed in kiosk.');
    await page.locator('#remove').click();
    await expect(problem).toHaveText('Chrome could not remove SourceMonkey: Not allowed in kiosk.');
    await refuse('Extension abc uninstall canceled by user.');
    await page.locator('#remove').click();
    await expect(problem).toBeHidden();
  });
});
