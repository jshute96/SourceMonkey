// The collections page's targeted refresh triggers: `?update_local`
// (every local collection, nothing remote) and `?update_file=<path>`
// (the local collections and scripts covering one path). Both exist so
// a tool that just wrote files to disk can poke the extension without
// paying for a re-read of every http(s) collection.

import { test, expect } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';
import { UserscriptServer, userscriptText } from '../fixtures/userscript-server';

test.describe('targeted refresh triggers', () => {
  let dirA: ScriptsDir;
  let dirB: ScriptsDir;
  let server: UserscriptServer;

  test.beforeEach(async () => {
    dirA = ScriptsDir.create();
    dirB = ScriptsDir.create();
    server = await UserscriptServer.start();
  });
  test.afterEach(async () => {
    dirA.cleanup();
    dirB.cleanup();
    await server.stop();
  });

  test('?update_local reloads local collections and leaves http ones alone', async ({
    extensionContext, extensionId, sm,
  }) => {
    dirA.write({
      relativePath: 'a.user.js',
      meta: { name: 'A', match: ['https://example.com/*'] },
      body: 'console.log("v1");',
    });
    server.setRoute('/web.user.js', userscriptText('Web'));
    const local = await sm.addCollection(dirA.path);
    const web = await sm.addCollection(`${server.baseUrl}/web.user.js`);
    await sm.syncNow();
    const fetchesAfterAdd = server.requestLog.length;

    // Change the local file behind the extension's back, then poke it.
    // `rewriteBody` bumps the file's mtime, so the scan's size+mtime
    // skip doesn't hide the edit.
    dirA.rewriteBody('a.user.js', 'console.log("v2");');
    dirA.write({
      relativePath: 'added.user.js',
      meta: { name: 'Added', match: ['https://example.com/*'] },
      body: '',
    });

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html?update_local`);
    // The trigger scrubs itself once consumed, which is also our signal
    // that the refresh finished.
    await expect(page).toHaveURL(/collections\.html$/);

    const after = await sm.getCollectionWithScripts(local!.id);
    const names = after!.scripts.map((s) => s.relativePath).sort();
    expect(names).toEqual(['a.user.js', 'added.user.js']);
    expect(after!.scripts.find((s) => s.relativePath === 'a.user.js')!.bodyText)
      .toContain('v2');
    // The http collection was never re-read.
    expect(server.requestLog.length).toBe(fetchesAfterAdd);
    expect(web).not.toBeNull();
    await page.close();
  });

  // The triggers' names from before the UI called a refresh an update.
  test('the old ?refresh names still work', async ({ extensionContext, extensionId, sm }) => {
    dirA.write({
      relativePath: 'a.user.js',
      meta: { name: 'A', match: ['https://example.com/*'] },
      body: 'console.log("v0");',
    });
    const local = await sm.addCollection(dirA.path);
    const page = await extensionContext.newPage();
    const file = encodeURIComponent(`${dirA.path}/a.user.js`);
    let n = 0;
    for (const query of ['refresh', 'refresh_local', `refresh_file=${file}`, 'auto_refresh']) {
      n++;
      // A different length each time: edits within a second of each other
      // have the same time in Chrome's listing, so only the size differs.
      dirA.rewriteBody('a.user.js', `console.log("edit ${n}");${' '.repeat(n)}`);
      await page.goto(`chrome-extension://${extensionId}/collections.html?${query}`);
      await expect(page).toHaveURL(/collections\.html$/);
      const after = await sm.getCollectionWithScripts(local!.id);
      expect(after!.scripts[0].bodyText, query).toContain(`edit ${n}`);
    }
    await page.close();
  });

  test('?update_file reloads the collection covering the path and no other', async ({
    extensionContext, extensionId, sm,
  }) => {
    for (const dir of [dirA, dirB]) {
      dir.write({
        relativePath: 'a.user.js',
        meta: { name: 'A', match: ['https://example.com/*'] },
        body: 'console.log("v1");',
      });
    }
    const a = await sm.addCollection(dirA.path);
    const b = await sm.addCollection(dirB.path);
    await sm.syncNow();
    const priorB = (await sm.getCollectionWithScripts(b!.id))!.scripts[0].loadedAt;

    // Rewrite one file in A and add a sibling: naming the edited file
    // has to bring the whole scanned directory up to date, not just
    // that one row.
    dirA.rewriteBody('a.user.js', 'console.log("v2");');
    dirA.write({
      relativePath: 'sibling.user.js',
      meta: { name: 'Sibling', match: ['https://example.com/*'] },
      body: '',
    });
    // Change B too — it must NOT be picked up.
    dirB.rewriteBody('a.user.js', 'console.log("v2-b");');

    const target = encodeURIComponent(`${dirA.path}/a.user.js`);
    const page = await extensionContext.newPage();
    await page.goto(
      `chrome-extension://${extensionId}/collections.html?update_file=${target}`,
    );
    await expect(page).toHaveURL(/collections\.html$/);

    const afterA = await sm.getCollectionWithScripts(a!.id);
    expect(afterA!.scripts.map((s) => s.relativePath).sort())
      .toEqual(['a.user.js', 'sibling.user.js']);
    expect(afterA!.scripts.find((s) => s.relativePath === 'a.user.js')!.bodyText)
      .toContain('v2');

    const afterB = await sm.getCollectionWithScripts(b!.id);
    expect(afterB!.scripts).toHaveLength(1);
    expect(afterB!.scripts[0].loadedAt).toBe(priorB);
    expect(afterB!.scripts[0].bodyText).toContain('v1');
    await page.close();
  });

  test('?update_file scrolls to the row it added, below the fold', async ({
    extensionContext, extensionId, sm,
  }) => {
    // Collection B comes first on the page and is long enough to push A,
    // the one the link refreshes, below the fold.
    for (let i = 0; i < 40; i++) {
      dirB.write({
        relativePath: `b${i}.user.js`,
        meta: { name: `B ${i}`, match: ['https://example.com/*'] },
        body: '',
      });
    }
    await sm.addCollection(dirB.path);
    await sm.addCollection(dirA.path);
    await sm.syncNow();
    dirA.write({
      relativePath: 'sites/example.net/new.user.js',
      meta: { name: 'New one', match: ['https://example.net/*'] },
      body: '',
    });

    const page = await extensionContext.newPage();
    await page.setViewportSize({ width: 1000, height: 600 });
    const url = new URL(`chrome-extension://${extensionId}/collections.html`);
    url.searchParams.set('update_file', `${dirA.path}/sites/example.net`);
    await page.goto(url.toString());
    await expect(page).not.toHaveURL(/update_file/);

    const row = page.locator('.row-added', { hasText: 'New one' });
    await expect(row).toBeInViewport();
    await page.close();
  });

  test('?update_file scrolls to the row it removed', async ({
    extensionContext, extensionId, sm,
  }) => {
    for (let i = 0; i < 40; i++) {
      dirB.write({
        relativePath: `b${i}.user.js`,
        meta: { name: `B ${i}`, match: ['https://example.com/*'] },
        body: '',
      });
    }
    // A is long too, and the removed script sorts last, so jumping to
    // the top of A would leave its row out of view.
    for (let i = 0; i < 40; i++) {
      dirA.write({
        relativePath: `sites/example.net/a${i}.user.js`,
        meta: { name: `A ${i}`, match: ['https://example.net/*'] },
        body: '',
      });
    }
    dirA.write({
      relativePath: 'sites/example.net/gone.user.js',
      meta: { name: 'Zz gone one', match: ['https://example.net/*'] },
      body: '',
    });
    await sm.addCollection(dirB.path);
    await sm.addCollection(dirA.path);
    await sm.syncNow();
    dirA.remove('sites/example.net/gone.user.js');

    const page = await extensionContext.newPage();
    await page.setViewportSize({ width: 1000, height: 600 });
    const url = new URL(`chrome-extension://${extensionId}/collections.html`);
    url.searchParams.set('update_file', `${dirA.path}/sites/example.net`);
    await page.goto(url.toString());
    await expect(page).not.toHaveURL(/update_file/);

    await expect(page.locator('.row-removed', { hasText: 'Zz gone one' })).toBeInViewport();
    await page.close();
  });

  test('?update_file naming an individually added script refreshes just that row', async ({
    extensionContext, extensionId, sm,
  }) => {
    dirA.write({
      relativePath: 'loose.user.js',
      meta: { name: 'Loose', match: ['https://example.com/*'] },
      body: 'console.log("v1");',
    });
    const file = `${dirA.path}/loose.user.js`;
    // A single `.user.js` lands in the local-files container, which has
    // no directory to re-scan — its rows are selected one by one.
    await sm.addCollection(file);
    await sm.syncNow();
    dirA.rewriteBody('loose.user.js', 'console.log("v2");');

    const page = await extensionContext.newPage();
    await page.goto(
      `chrome-extension://${extensionId}/collections.html`
      + `?update_file=${encodeURIComponent(file)}`,
    );
    await expect(page).toHaveURL(/collections\.html$/);

    const container = (await sm.getCollections())[0];
    const scripts = (await sm.getCollectionWithScripts(container.id))!.scripts;
    expect(scripts).toHaveLength(1);
    expect(scripts[0].bodyText).toContain('v2');
    await page.close();
  });

  test('a path no local collection covers reports it and stays in the URL', async ({
    extensionContext, extensionId, sm,
  }) => {
    dirA.write({
      relativePath: 'a.user.js',
      meta: { name: 'A', match: ['https://example.com/*'] },
      body: '',
    });
    await sm.addCollection(dirA.path);
    await sm.syncNow();

    const page = await extensionContext.newPage();
    await page.goto(
      `chrome-extension://${extensionId}/collections.html`
      + `?update_file=${encodeURIComponent(`${dirB.path}/nope.user.js`)}`,
    );
    // A dialog naming what the link asked for, and how to add it.
    const dialog = page.locator('dialog.confirm-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.dlg-title')).toHaveText('Update file (requested from link): Nothing was updated');
    await expect(dialog.locator('.dlg-path-row')).toHaveText(`${dirB.path}/nope.user.js`);
    await expect(dialog.locator('.dlg-path-row .copy-btn')).toBeVisible();
    await expect(dialog).toContainText('No local collection or installed script covers this path.');
    await expect(dialog.locator('.dlg-choices li')).toHaveCount(2);
    await expect(page.locator('#add-error')).toBeHidden();
    await dialog.getByRole('button', { name: 'OK' }).click();
    await expect(dialog).toBeHidden();
    // Left in place so the caller can see (and fix) what it asked for.
    await expect(page).toHaveURL(/update_file=/);
    await page.close();
  });

  test('a relative refresh path is rejected on shape', async ({ extensionContext, extensionId }) => {
    const page = await extensionContext.newPage();
    await page.goto(
      `chrome-extension://${extensionId}/collections.html?update_file=scripts/a.user.js`,
    );
    const dialog = page.locator('dialog.confirm-dialog');
    await expect(dialog.locator('.dlg-path-row')).toHaveText('scripts/a.user.js');
    await expect(dialog).toContainText('The path to update must be a file:// URL');
    await expect(page).toHaveURL(/update_file=/);
    await page.close();
  });

  test('a root-resolving refresh path is refused rather than sweeping every collection', async ({
    extensionContext, extensionId, sm,
  }) => {
    dirA.write({
      relativePath: 'a.user.js',
      meta: { name: 'A', match: ['https://example.com/*'] },
      body: 'console.log("v1");',
    });
    const a = await sm.addCollection(dirA.path);
    await sm.syncNow();
    const prior = (await sm.getCollectionWithScripts(a!.id))!.scripts[0].loadedAt;
    dirA.rewriteBody('a.user.js', 'console.log("v2");');

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html?update_file=%2F`);
    await expect(page.locator('dialog.confirm-dialog')).toContainText(
      'The path to update must name something below the filesystem root',
    );
    await expect(page).toHaveURL(/update_file=/);

    const after = await sm.getCollectionWithScripts(a!.id);
    expect(after!.scripts[0].loadedAt).toBe(prior);
    await page.close();
  });
});
