// With automatic updates off (Update scripts automatically on Options, or a
// collection's Allow automatic updates), the checks SourceMonkey starts
// on its own load nothing: a local script isn't read, and an http(s)
// script is only checked for a new copy, shown as UPDATE AVAILABLE
// (docs/updates.md#when-automatic-updates-are-off).

import type { Page } from '@playwright/test';
import { test, expect, EXTENSION_SCHEME } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';
import { UserscriptServer } from '../fixtures/userscript-server';

function scriptText(match: string, version: string): string {
  return [
    '// ==UserScript==',
    '// @name        Live',
    `// @match       ${match}`,
    `// @version     ${version}`,
    '// @run-at      document-end',
    '// ==/UserScript==',
    `document.title = 'v${version}';`,
    '',
  ].join('\n');
}

// Turn automatic updates off or on for a collection, in its own
// setting or in Options.
async function setAutomatic(
  where: 'collection' | 'options', on: boolean, ctx: { page: Page; extensionId: string; sm: SmApi; id: string },
): Promise<void> {
  if (where === 'collection') {
    await ctx.sm.setCollectionOptions(ctx.id, { autoRefresh: on });
    return;
  }
  await ctx.page.goto(`chrome-extension://${ctx.extensionId}/options.html`);
  await ctx.page.getByLabel('Update scripts automatically').setChecked(on);
  // Saved before the test goes on.
  await expect.poll(() => ctx.page.evaluate(
    async () => (await chrome.storage.local.get('smAutoRefresh')).smAutoRefresh !== false)).toBe(on);
}

const NO_CHANGE = 'Checked for updates and found no change';

type SmApi = Parameters<Parameters<typeof test>[2]>[0]['sm'];

test.describe('automatic updates off', () => {
  for (const where of ['collection', 'options'] as const) {
    test(`a local edit is not loaded on reload or tab switch (off in ${where})`, async ({
      extensionContext, extensionId, fixtureServer, sm,
    }) => {
      const dir = ScriptsDir.create();
      try {
        dir.write({
          relativePath: 'live.user.js',
          meta: { name: 'Live', match: [`${fixtureServer.baseUrl}/*`], runAt: 'document-end' },
          body: `document.title = 'v1';`,
        });
        const added = (await sm.addCollection(dir.path))!;
        const other = await extensionContext.newPage();
        const ctx = { page: other, extensionId, sm, id: added.id };
        await setAutomatic(where, false, ctx);
        await sm.syncNow();
        const hash = async () => ((await sm.getCollectionWithScripts(added.id))!.scripts[0] as { contentHash?: string }).contentHash;
        const loaded = await hash();
        const page = await extensionContext.newPage();
        await page.goto(`${fixtureServer.baseUrl}/target.html`);
        await expect(page).toHaveTitle('v1');

        dir.rewriteBody('live.user.js', `document.title = 'v2';`);
        await sm.clearUpdateRateLimit();
        await other.bringToFront();
        await page.bringToFront();
        await page.reload();
        await expect(page).toHaveTitle('v1');
        await page.reload();
        await expect(page).toHaveTitle('v1');
        expect(await hash()).toBe(loaded);

        // The same tab switch loads it with updates on, so the one above
        // did run.
        await setAutomatic(where, true, ctx);
        await sm.clearUpdateRateLimit();
        await other.bringToFront();
        await page.bringToFront();
        await expect.poll(hash).not.toBe(loaded);
        await sm.syncNow();
        await page.reload();
        await expect(page).toHaveTitle('v2');
        await page.close();
        await other.close();
      } finally {
        dir.cleanup();
      }
    });
  }

  for (const where of ['collection', 'options'] as const) test(`a new copy of an http script is found but not loaded, and shown as UPDATE AVAILABLE (off in ${where})`, async ({
    extensionContext, extensionId, fixtureServer, sm,
  }) => {
    const server = await UserscriptServer.start();
    const settings = await extensionContext.newPage();
    try {
      const match = `${fixtureServer.baseUrl}/*`;
      server.setRoute('/live.user.js', scriptText(match, '1'), { etag: '"1"' });
      const added = (await sm.addCollection(`${server.baseUrl}/live.user.js`))!;
      await setAutomatic(where, false, { page: settings, extensionId, sm, id: added.id });
      await sm.syncNow();
      const row = async () => (await sm.getCollectionWithScripts(added.id))!.scripts[0] as {
        id: string; pendingUpdate?: { version?: string };
      };
      const id = (await row()).id;
      const log = async () => (await sm.getScriptLog(id)).map((e) => e.message);
      const BACK = 'The updated script (version 3) is no longer at the script\'s URL. The URL now has the current script (version 2).';
      const page = await extensionContext.newPage();
      await page.goto(`${fixtureServer.baseUrl}/target.html`);
      await expect(page).toHaveTitle('v1');

      server.setRoute('/live.user.js', scriptText(match, '2'), { etag: '"2"' });
      await sm.clearUpdateRateLimit();
      await page.reload();
      await expect.poll(async () => (await row()).pendingUpdate?.version).toBe('2');
      await expect(page).toHaveTitle('v1');
      await expect.poll(log).toContain(`Version 2 (current is 1) is available at the script's URL. Use Update to load it.`);
      expect(await log()).not.toContain(NO_CHANGE);
      // The next check asks about the copy it found, and the server
      // answers that it still has it.
      await sm.clearUpdateRateLimit();
      await page.reload();
      await expect.poll(() => server.countResponses('/live.user.js', 304)).toBeGreaterThan(0);
      await expect(page).toHaveTitle('v1');

      const collections = await extensionContext.newPage();
      await collections.goto(`chrome-extension://${extensionId}/collections.html`);
      // The status stays OK; a chip after the name says what's waiting.
      const status = collections.locator('tr[data-script-id] td.status-cell a');
      const chip = collections.locator('tr[data-script-id] .file-change-chip-pending');
      await expect(status).toHaveText('OK');
      await expect(chip).toHaveText('update available');
      await expect(chip).toHaveAttribute('title', /^Version 2 \(current is 1\) is available at the script's URL\./);
      await expect(chip).toHaveAttribute('href', /^userscript\.html\?script=/);
      await expect(collections.locator('.collection-display-name .file-change-chip-pending'))
        .toHaveAttribute('title', 'Updates available online: 1 script updated\nClick Update to load.');
      const viewer = await extensionContext.newPage();
      await viewer.goto(`chrome-extension://${extensionId}/userscript.html?script=${id}`);
      const viewerChip = viewer.locator('.filename-cell .file-change-chip-pending');
      await expect(viewerChip).toHaveAttribute('title', /^Version 2 \(current is 1\) is available/);
      // The row under Version shows the new copy, with DIFF and Update.
      const online = viewer.locator('#header-summary dt', { hasText: 'Version at URL' });
      await expect(online.locator('+ dd .version-value')).toHaveText('2 (Newer)');
      await expect(online.locator('+ dd button.version-diff')).toHaveAttribute(
        'data-href', `compare.html?preview=${encodeURIComponent(`${server.baseUrl}/live.user.js`)}&other=${id}&as=online`);
      await expect(online.locator('+ dd').getByRole('button', { name: 'Update' })).toBeVisible();

      // Update loads it, and the state goes.
      await sm.updateCollection(added.id, 'manual');
      await expect(chip).toHaveCount(0);
      await expect(viewerChip).toHaveCount(0);
      await expect(online).toHaveCount(0);
      await expect(collections.locator('.collection-display-name .file-change-chip-pending')).toHaveCount(0);
      expect((await row()).pendingUpdate).toBeUndefined();
      await sm.syncNow();
      await page.reload();
      await expect(page).toHaveTitle('v2');

      // A server back on our copy clears a pending one: found by a
      // check, or by an Update that the server answers with a 304.
      for (const clearedBy of ['check', 'refresh'] as const) {
        server.setRoute('/live.user.js', scriptText(match, '3'), { etag: '"3"' });
        await sm.clearUpdateRateLimit();
        await page.reload();
        await expect.poll(async () => (await row()).pendingUpdate?.version).toBe('3');
        server.setRoute('/live.user.js', scriptText(match, '2'), { etag: '"2"' });
        const backs = (await log()).filter((e) => e === BACK).length;
        if (clearedBy === 'check') {
          await sm.clearUpdateRateLimit();
          await page.reload();
        } else {
          await sm.updateCollection(added.id, 'manual');
        }
        await expect.poll(async () => (await row()).pendingUpdate).toBeUndefined();
        await expect(chip).toHaveCount(0);
        await expect(page).toHaveTitle('v2');
        await expect.poll(async () => (await log()).filter((e) => e === BACK).length).toBe(backs + 1);
      }
      for (const p of [page, collections, viewer]) await p.close();
    } finally {
      await settings.close();
      await server.stop();
    }
  });

  test('a script loaded from its download URL shows only the copy an Update would load', async ({
    extensionContext, extensionId, sm,
  }) => {
    const server = await UserscriptServer.start();
    const viewer = await extensionContext.newPage();
    try {
      // Installed from its download URL, as Greasy Fork scripts are.
      const serve = (version: string, updateVersion: string) => {
        const text = (v: string) => scriptText('https://example.com/*', v).replace('// @run-at', [
          `// @downloadURL ${server.baseUrl}/live.user.js`,
          `// @updateURL   ${server.baseUrl}/live.meta.js`,
          '// @run-at'].join('\n'));
        server.setRoute('/live.user.js', text(version), { etag: `"${version}"` });
        server.setRoute('/live.meta.js', text(updateVersion));
      };
      serve('1', '1');
      const added = (await sm.addCollection(`${server.baseUrl}/live.user.js`))!;
      await sm.setCollectionOptions(added.id, { autoRefresh: false });
      const row = async () => (await sm.getCollectionWithScripts(added.id))!.scripts[0] as {
        id: string; pendingUpdate?: { version?: string }; versionProbes?: unknown[];
      };
      const id = (await row()).id;
      const urlVersions = viewer.locator('#header-summary dt', { hasText: 'Version at URL' }).locator('+ dd .version-value');
      const updateUrl = viewer.locator('#header-summary dt', { hasText: 'Update URL' });
      const check = async () => {
        await sm.clearUpdateRateLimit();
        await sm.updateScript(id, 'opportunistic', 'force');
      };

      serve('2', '2');
      await check();
      await expect.poll(row).toMatchObject({ pendingUpdate: { version: '2' } });
      expect((await row()).versionProbes).toBeUndefined();
      await viewer.goto(`chrome-extension://${extensionId}/userscript.html?script=${id}`);
      await expect(urlVersions).toHaveText(['2 (Newer)']);
      await expect(updateUrl).toHaveCount(0);

      // The script's own URL decides, whatever the update URL has.
      serve('2', '3');
      await check();
      await viewer.reload();
      await expect(urlVersions).toHaveText(['2 (Newer)']);
      await expect(updateUrl).toHaveCount(0);
    } finally {
      await viewer.close();
      await server.stop();
    }
  });

  for (const where of ['collection', 'options'] as const) test(`the daily run checks for newer versions without loading them (off in ${where})`, async ({
    extensionContext, extensionId, fixtureServer, sm,
  }) => {
    const server = await UserscriptServer.start();
    const page = await extensionContext.newPage();
    try {
      const match = `${fixtureServer.baseUrl}/*`;
      const elsewhere = (version: string) => scriptText(match, version)
        .replace('// @run-at', `// @downloadURL ${server.baseUrl}/upstream.user.js\n// @run-at`);
      server.setRoute('/live.user.js', scriptText(match, '1'));
      server.setRoute('/fork.user.js', elsewhere('1'));
      server.setRoute('/upstream.user.js', scriptText(match, '3'));
      const live = (await sm.addCollection(`${server.baseUrl}/live.user.js`))!;
      const fork = (await sm.addCollection(`${server.baseUrl}/fork.user.js`))!;
      const ids = [...new Set([live.id, fork.id])];
      for (const id of ids) await setAutomatic(where, false, { page, extensionId, sm, id });
      server.setRoute('/live.user.js', scriptText(match, '2'));

      const url = `${EXTENSION_SCHEME}//${extensionId}/collections.html`;
      await page.goto(`${url}?auto_update`);
      await expect(page).toHaveURL(url);
      const rows = (await Promise.all(ids.map((id) => sm.getCollectionWithScripts(id)))).flatMap((c) => c!.scripts) as {
        relativePath: string; bodyText: string; pendingUpdate?: { version?: string }; versionProbes?: { version?: string }[];
      }[];
      const row = (name: string) => rows.find((r) => r.relativePath.endsWith(name))!;
      expect(row('live.user.js').pendingUpdate?.version).toBe('2');
      expect(row('live.user.js').bodyText).toContain('v1');
      expect(row('fork.user.js').versionProbes?.[0].version).toBe('3');
      expect(row('fork.user.js').pendingUpdate).toBeUndefined();
      await expect(page.locator('tr[data-script-id] .file-change-chip-pending')).toHaveCount(1);
      await expect(page.locator('tr[data-script-id] .file-change-chip-outdated')).toHaveCount(1);
      // Nothing changed, so the history has no entry for it.
      const actions = await page.evaluate(async () => Object.entries(await chrome.storage.local.get(null))
        .filter(([key]) => key.startsWith('history:')).flatMap(([, entries]) => entries as { action?: string }[])
        .map((e) => e.action));
      expect(actions).not.toContain('background-refresh');
    } finally {
      await page.close();
      await server.stop();
    }
  });

  test('changing the local-file settings, or moving a script, loads no edit', async ({
    extensionContext, extensionId, sm,
  }) => {
    const dir = ScriptsDir.create();
    const page = await extensionContext.newPage();
    try {
      dir.write({ relativePath: 'live.user.js', meta: { name: 'Live', match: ['https://example.com/*'] }, body: 'v1();' });
      const mine = (await sm.createCollection({ kind: 'scripts', name: 'Mine' }))!;
      const other = (await sm.createCollection({ kind: 'scripts', name: 'Other', localFiles: false }))!;
      await sm.installScript(`${dir.path}/live.user.js`, { collectionId: mine.id });
      const script = async () => ((await sm.getAllScriptMetas()) as unknown as { id: string; contentHash?: string }[])[0];
      const loaded = async () => (await script()).contentHash;
      const before = await loaded();
      dir.rewriteBody('live.user.js', 'v2();');
      await page.goto(`chrome-extension://${extensionId}/options.html`);
      // What the collection dialog's local-overrides option and the
      // Options search paths run on save.
      await page.evaluate(async (collectionId) => {
        const client = await import('./extension/worker-client.js' as string);
        await client.resolveCollectionFiles(collectionId);
      }, mine.id);
      expect(await loaded()).toBe(before);
      expect((await sm.getScriptLog((await script()).id)).map((e) => e.message)).not.toContain(NO_CHANGE);
      // The two differ in local files, so the move resolves the
      // script's files again.
      await sm.moveScript((await script()).id, { collectionId: other.id });
      expect(await loaded()).toBe(before);
      // An Update loads the edit.
      await sm.updateScript((await script()).id, 'manual', 'force');
      expect(await loaded()).not.toBe(before);
    } finally {
      await page.close();
      dir.cleanup();
    }
  });

  test('a settings change that finds a missing @require loads the script', async ({ extensionContext, extensionId, sm }) => {
    const dir = ScriptsDir.create();
    const page = await extensionContext.newPage();
    try {
      dir.write({
        relativePath: 'live.user.js',
        meta: { name: 'Live', match: ['https://example.com/*'], extra: ['// @require     https://sm-test.invalid/lib.js'] },
        body: 'lib();',
      });
      dir.writeRaw('lib.js', 'function lib() {}');
      const mine = (await sm.createCollection({ kind: 'scripts', name: 'Mine', localFiles: false }))!;
      await sm.installScript(`${dir.path}/live.user.js`, { collectionId: mine.id });
      const script = async () => ((await sm.getAllScriptMetas()) as unknown as { id: string; status: string }[])[0];
      expect((await script()).status).toBe('invalid');
      await sm.setCollectionLocalFiles(mine.id, true);
      await page.goto(`chrome-extension://${extensionId}/options.html`);
      await page.evaluate(async (collectionId) => {
        const client = await import('./extension/worker-client.js' as string);
        await client.resolveCollectionFiles(collectionId);
      }, mine.id);
      expect((await script()).status).toBe('ok');
    } finally {
      await page.close();
      dir.cleanup();
    }
  });
});
