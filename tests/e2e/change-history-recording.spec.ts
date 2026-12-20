// What the change history records (docs/change-history.md) beyond the
// page's own changes in change-history.spec.ts: an add that fails
// partway, sm-dev's commands but not its test collections, imports, and
// the page-load and tab-focus checks.

import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';

test.describe('change history recording', () => {
  test("removing an sm-dev run's test collection is not recorded", async ({ extensionContext, extensionId, sm }) => {
    const pushed = await sm.writeRunScript({
      run: 'history-run',
      text: '// ==UserScript==\n// @name Pushed\n// @match https://example.com/*\n// ==/UserScript==\n',
    });
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/history.html`);
    await page.evaluate(async (id) => {
      const client = await import('./extension/worker-client.js' as string);
      await client.removeCollection(id);
    }, pushed.collectionId);
    expect(await sm.getCollections()).toHaveLength(0);
    await page.reload();
    await expect(page.locator('.history-empty')).toHaveText('No changes have been recorded yet.');
    await page.close();
  });

  test('an add whose first refresh fails is still recorded', async ({ extensionContext, extensionId, sm }) => {
    const dir = ScriptsDir.create();
    dir.write({ relativePath: 'a.user.js', meta: { name: 'Alpha', match: ['https://example.com/*'] }, body: '' });
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/history.html`);
    try {
      await sm.failCollectionWrites('QUOTA_BYTES quota exceeded');
      const failed = await page.evaluate(async (path) => {
        const client = await import('./extension/worker-client.js' as string);
        return await client.createCollection({ kind: 'location', path }).then(() => false, () => true);
      }, dir.path);
      expect(failed).toBe(true);
      expect(await sm.getCollections()).toHaveLength(1);
      await expect(page.locator('.entry .entry-action')).toHaveText(['Add collection']);
      await expect(page.locator('.entry .entry-summary')).toHaveText('No scripts');
    } finally {
      await sm.failCollectionWrites(null);
      dir.cleanup();
    }
    await page.close();
  });

  // Each entry as `action trigger: its script changes`, oldest first.
  function recordedEntries(page: Page): Promise<string[]> {
    return page.evaluate(async () => {
      const { readHistory } = await import('./extension/change-history.js' as string);
      const { entries } = await readHistory();
      return entries.map((e: { action: string; trigger: string; scripts: { change: string; name: string }[] }) => (
        `${e.action} ${e.trigger}: ${e.scripts.map((s) => `${s.change} ${s.name}`).join(', ')}`));
    });
  }

  test("sm-dev's commands on a person's collections are recorded", async ({
    extensionContext, extensionId, sm, getServiceWorker,
  }) => {
    const dir = ScriptsDir.create();
    const meta = { name: 'Alpha', match: ['https://example.com/*'] };
    dir.write({ relativePath: 'a.user.js', meta, body: '' });
    const target = (await sm.createCollection({ kind: 'scripts', name: 'Mine' }))!;
    const managed = async (name: string, ...args: unknown[]) => (await getServiceWorker()).evaluate(
      async ([n, a]) => (self as unknown as { SourceMonkey: { managed: Record<string, (...x: unknown[]) => Promise<unknown>> } })
        .SourceMonkey.managed[n as string](...(a as unknown[])), [name, args] as const,
    );
    const { script } = await managed('installScript', path.join(dir.path, 'a.user.js'), null) as { script: { id: string } };
    dir.write({ relativePath: 'a.user.js', meta, body: 'console.log("edited");' });
    await managed('refreshScript', script.id);
    await managed('moveScript', script.id, target.id);
    await managed('uninstallScript', script.id);

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/history.html`);
    await expect.poll(async () => (await recordedEntries(page)).sort()).toEqual([
      'install-script sm-dev: added Alpha',
      'move-script sm-dev: added Alpha',
      'move-script sm-dev: removed Alpha',
      'refresh sm-dev: updated Alpha',
      'remove-script sm-dev: removed Alpha',
    ]);
    await page.close();
    dir.cleanup();
  });

  test('an import is recorded', async ({ extensionContext, extensionId }) => {
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/history.html`);
    await page.evaluate(async () => {
      const client = await import('./extension/worker-client.js' as string);
      await client.importScripts({
        source: { manager: 'Test', file: 'backup.json' },
        into: { newCollectionName: 'Imported' },
        installs: [{ name: 'Alpha', enabled: true, text: '// ==UserScript==\n// @name Alpha\n// ==/UserScript==\n' }],
        updates: [],
      });
    });
    expect(await recordedEntries(page)).toEqual(['import ui: added Alpha']);
    await page.close();
  });

  for (const trigger of ['page-load', 'tab-focus'] as const) {
    test(`an edit found by the ${trigger} check is recorded`, async ({
      extensionContext, extensionId, fixtureServer, sm,
    }) => {
      const dir = ScriptsDir.create();
      dir.write({
        relativePath: 'live.user.js',
        meta: { name: 'Live', match: [`${fixtureServer.baseUrl}/*`], runAt: 'document-end' },
        body: `document.title = 'v1';`,
      });
      await sm.addCollection(dir.path);
      await sm.syncNow();
      const history = await extensionContext.newPage();
      await history.goto(`chrome-extension://${extensionId}/history.html`);
      const page = await extensionContext.newPage();
      await page.goto(`${fixtureServer.baseUrl}/target.html`);
      await expect(page).toHaveTitle('v1');
      if (trigger === 'tab-focus') await history.bringToFront();
      dir.rewriteBody('live.user.js', `document.title = 'version 2';`);
      await sm.clearUpdateRateLimit();
      if (trigger === 'tab-focus') await page.bringToFront();
      else await page.reload();
      await expect.poll(() => recordedEntries(history)).toEqual([`refresh ${trigger}: updated Live`]);
      await page.close();
      await history.close();
      dir.cleanup();
    });
  }
});
