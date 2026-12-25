// Installs and updates that turn script injection off
// (src/extension/install-pause.ts). A test's copy is always
// `development`, which never pauses, so these pass the install type in.

import { test, expect } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';

const BANNER = '#scripts-off-banner';

test.describe('pauses on install and update', () => {
  const dirs: ScriptsDir[] = [];
  test.afterEach(() => { for (const dir of dirs.splice(0)) dir.cleanup(); });

  function scriptsDir(base: string, name = 'Late'): ScriptsDir {
    const dir = ScriptsDir.create();
    dirs.push(dir);
    dir.write({
      relativePath: 'late.user.js',
      meta: { name, match: [`${base}/*`] },
      body: `document.title = 'late ran';`,
    });
    return dir;
  }

  test('an update stops scripts until they are turned back on, then a later one does not', async ({
    extensionContext, extensionId, fixtureServer, sm,
  }) => {
    await sm.addCollection(scriptsDir(fixtureServer.baseUrl).path);
    expect(await sm.pauseOnInstall({ reason: 'update', previousVersion: '0.6.0' }, 'normal')).toBe('update');
    await sm.syncNow();
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page).toHaveTitle('target');

    const collections = await extensionContext.newPage();
    await collections.goto(`chrome-extension://${extensionId}/collections.html`);
    await expect(collections.locator(BANNER)).toBeVisible();
    // The collection keeps its own switch on.
    await expect(collections.locator('.collection-toggle').getByRole('switch')).toBeChecked();
    await collections.locator('#scripts-on-button').click();
    await expect(collections.locator(BANNER)).toBeHidden();
    await sm.syncNow();
    await page.reload();
    await expect(page).toHaveTitle('late ran');

    expect(await sm.pauseOnInstall({ reason: 'update', previousVersion: '0.6.1' }, 'normal')).toBeNull();
    await expect(collections.locator(BANNER)).toBeHidden();
    await page.close();
    await collections.close();
  });

  test('a policy install pauses again on each update', async ({ extensionContext, extensionId, sm }) => {
    const collections = await extensionContext.newPage();
    await collections.goto(`chrome-extension://${extensionId}/collections.html`);
    for (const previousVersion of ['0.6.0', '0.6.1', '0.7.0']) {
      expect(await sm.pauseOnInstall({ reason: 'update', previousVersion }, 'admin')).toBe('admin');
      await expect(collections.locator(BANNER)).toBeVisible();
      await collections.locator('#scripts-on-button').click();
      await expect(collections.locator(BANNER)).toBeHidden();
    }
    await collections.close();
  });

  test('a new install with scripts already stored turns the collections off too', async ({
    extensionContext, extensionId, fixtureServer, sm,
  }) => {
    const first = await sm.addCollection(scriptsDir(fixtureServer.baseUrl).path);
    const second = await sm.addCollection(scriptsDir(fixtureServer.baseUrl, 'Other').path);
    expect(await sm.pauseOnInstall({ reason: 'install' }, 'normal')).toBe('preloaded');
    const collections = await extensionContext.newPage();
    await collections.goto(`chrome-extension://${extensionId}/collections.html`);
    for (const id of [first!.id, second!.id]) {
      expect((await sm.getCollectionWithScripts(id))!.collection.enabled).toBe(false);
    }

    // Turning script injection on isn't enough to run them.
    await collections.locator('#scripts-on-button').click();
    await expect(collections.locator(BANNER)).toBeHidden();
    await sm.syncNow();
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page).toHaveTitle('target');
    await collections.locator('.collection-toggle').getByRole('switch').first().check();
    await sm.syncNow();
    await page.reload();
    await expect(page).toHaveTitle('late ran');
    await page.close();
    await collections.close();
  });

  test('a genuine first install, and an unpacked copy, do not pause', async ({ getServiceWorker, sm }) => {
    // The reset sets the first-run flag; a new install starts without it.
    await (await getServiceWorker()).evaluate(() => chrome.storage.local.remove('firstRunComplete'));
    expect(await sm.pauseOnInstall({ reason: 'install' }, 'normal')).toBeNull();
    await (await getServiceWorker()).evaluate(() => chrome.storage.local.set({ firstRunComplete: true }));
    expect(await sm.pauseOnInstall({ reason: 'install' }, 'development')).toBeNull();
    // This copy's own type, as Chrome reports it.
    expect(await sm.pauseOnInstall({ reason: 'install' })).toBeNull();
    expect(await sm.pauseOnInstall({ reason: 'install' }, 'normal')).toBe('preloaded');
  });
});
