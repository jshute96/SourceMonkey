// The change history (docs/change-history.md): what gets recorded, the
// collections page's bell, and the history page's rows, Install and
// Re-add collection.

import fs from 'node:fs';
import path from 'node:path';
import { test, expect, IN_FIREFOX } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';
import { UserscriptServer } from '../fixtures/userscript-server';

test.describe('change history', () => {
  let dir: ScriptsDir;

  test.beforeEach(() => {
    dir = ScriptsDir.create();
  });
  test.afterEach(() => {
    dir.cleanup();
  });

  // A new version has to change the file's size: a refresh skips a file
  // whose size and mtime look unchanged, and mtimes can match to the
  // second.
  function writeScript(relativePath: string, name: string, version: string): void {
    dir.write({
      relativePath,
      meta: { name, match: ['https://example.com/*'], extra: [`// @version     ${version}`] },
      body: `console.log(${JSON.stringify(version)});`,
    });
  }

  test('a background refresh lights the bell, and the history page shows it', async ({
    extensionContext, extensionId, sm,
  }) => {
    writeScript('a.user.js', 'Alpha', '1.0');
    const added = (await sm.addCollection(dir.path))!;
    await sm.syncNow();

    writeScript('a.user.js', 'Alpha', '1.0.1');
    writeScript('b.user.js', 'Beta', '2.0');

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    await sm.updateCollection(added.id, 'manual', 'force', 'background');

    const badge = page.locator('#open-history .bell-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText('2');
    await expect(badge).not.toHaveClass(/failed/);

    let history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    const entry = history.locator('.entry');
    await expect(entry).toHaveCount(1);
    await expect(entry.locator('.entry-summary')).toHaveText('Background update: 1 script added, 1 updated');
    const updated = entry.locator('.script-row', { hasText: 'Alpha' });
    await expect(updated.locator('.change-badge')).toHaveText('Updated');
    await expect(updated.locator('.change-badge')).toHaveAttribute('title', /^Updated in the background\n\d{4}-/);
    await expect(updated.locator('.script-version')).toHaveText('1.0 \u2192 1.0.1');
    await expect(entry.locator('.script-row', { hasText: 'Beta' }).locator('.script-version')).toHaveText('2.0');

    await expect(history.locator('.history-head .entry-row')).toContainText('Collection');
    await expect(history.locator('.history-head .script-row')).toContainText('Version');
    await expect(history.locator('.section-heading')).toHaveText(['New changes']);
    await expect(entry).toHaveClass(/is-new/);

    // Opening the history page marked it seen.
    await expect(badge).toBeHidden();

    // On the next visit, only a later change is new. This one keeps its
    // version, with a longer body.
    dir.write({
      relativePath: 'a.user.js',
      meta: { name: 'Alpha', match: ['https://example.com/*'], extra: ['// @version     1.0.1'] },
      body: 'console.log("a longer body");',
    });
    await history.close();
    await sm.updateCollection(added.id, 'manual', 'force', 'background');
    await expect(badge).toHaveText('1');
    history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    await expect(history.locator('.section-heading')).toHaveText(['New changes', 'Earlier changes']);
    await expect(history.locator('.entry.is-new')).toHaveCount(1);
    await expect(history.locator('.entry.is-new .script-version')).toHaveText('1.0.1 \u2192 1.0.1');
    await expect(badge).toBeHidden();
    await history.reload();
    await expect(history.locator('.entry')).toHaveCount(2);
    await expect(history.locator('.section-heading')).toHaveCount(0);
    await page.close();
    await history.close();
  });

  test('a URL-launched refresh is recorded with no action, and does not light the bell', async ({
    extensionContext, extensionId, sm,
  }) => {
    writeScript('a.user.js', 'Alpha', '1.0');
    await sm.addCollection(dir.path);
    await sm.syncNow();
    writeScript('a.user.js', 'Alpha', '1.0.1');
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html?update_local`);
    await expect(page).toHaveURL(/collections\.html$/);
    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    await expect(history.locator('.entry .summary-main')).toHaveText(['1 script updated']);
    await expect(history.locator('.entry .change-badge')).toHaveAttribute(
      'title', /^Updated from a URL launch \(collections\.html\?update_local\)\n/,
    );
    await expect(history.locator('.section-heading')).toHaveCount(0);
    await expect(page.locator('#open-history .bell-badge')).toBeHidden();
    await page.close();
    await history.close();
  });

  test('changes to a collection soon after each other share one entry', async ({
    extensionContext, extensionId, sm,
  }) => {
    writeScript('a.user.js', 'Alpha', '1.0');
    const added = (await sm.addCollection(dir.path))!;
    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    const refresh = () => sm.updateCollection(added.id, 'manual', 'force', 'ui');
    const badges = history.locator('.entry .change-badge');

    writeScript('a.user.js', 'Alpha', '1.0.1');
    await refresh();
    await expect(badges).toHaveText(['Updated']);
    // The page is open and has shown it, which doesn't stop a merge.
    writeScript('b.user.js', 'Beta', '2.0');
    await refresh();
    writeScript('a.user.js', 'Alpha', '1.0.22');
    await refresh();
    await expect(history.locator('.entry')).toHaveCount(1);
    await expect(badges).toHaveText(['Updated', 'Added']);
    await expect(history.locator('.entry .script-version')).toHaveText(['1.0 \u2192 1.0.22 (2 updates)', '2.0']);
    await expect(history.locator('.entry .entry-summary')).toHaveText('1 script added, 1 updated');

    await expect(history.locator('.entry .script-time')).toHaveText([/^\d\d:\d\d$/, /^\d\d:\d\d$/]);

    // An hour later, the next change starts another entry.
    const age = (ms: number) => history.evaluate(async (by) => {
      const { 'history:0': list } = await chrome.storage.local.get('history:0') as { 'history:0': { time: number; since?: number }[] };
      for (const e of list) {
        e.time -= by;
        e.since = e.time - 120_000;
      }
      await chrome.storage.local.set({ 'history:0': list });
    }, ms);
    await age(61 * 60_000);
    await expect(history.locator('.entry .entry-time')).toHaveText(/^\d{4}-\d\d-\d\d \d\d:\d\d - \d\d:\d\d$/);
    writeScript('a.user.js', 'Alpha', '1.0.333');
    await refresh();
    await expect(history.locator('.entry')).toHaveCount(2);
    await expect(badges).toHaveText(['Updated', 'Updated', 'Added']);
    await history.close();
  });

  test('other changes are new only beside an unseen background refresh', async ({
    extensionContext, extensionId, sm,
  }) => {
    const entry = (id: number, trigger: string) => ({
      id, time: id, ...(trigger === 'background' ? { action: 'background-refresh' } : {}),
      collection: { id: 'c1', name: 'Mine', location: dir.path },
      scripts: [{ change: 'updated', operation: 'refresh', trigger, time: id, scriptId: `s${id}`, name: `S${id}`, location: 'https://example.com/x.user.js', enabled: true }],
    });
    const seed = (triggers: string[]) => sm.seedStorage({
      historyMeta: { nextId: triggers.length + 1, firstChunk: 0, seenId: 0 },
      'history:0': triggers.map((t, i) => entry(i + 1, t)),
    });
    const page = await extensionContext.newPage();
    const badge = page.locator('#open-history .bell-badge');
    const history = await extensionContext.newPage();

    await seed(['ui', 'ui']);
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    await expect(page.locator('#open-history')).toBeVisible();
    await expect(badge).toBeHidden();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    await expect(history.locator('.entry')).toHaveCount(2);
    await expect(history.locator('.section-heading')).toHaveCount(0);
    await expect(history.locator('.is-new')).toHaveCount(0);

    // Another change either side of a background one: only the later
    // one is in the new section, with the lighter bar.
    await history.goto('about:blank');
    await seed(['ui', 'background', 'ui']);
    await expect(badge).toHaveText('1');
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    await expect(history.locator('.section-heading')).toHaveText(['New changes', 'Earlier changes']);
    const entries = history.locator('.entry');
    await expect(entries).toHaveCount(3);
    await expect(entries.nth(0)).toHaveClass('entry is-new is-other');
    await expect(entries.nth(1)).toHaveClass('entry is-new');
    await expect(entries.nth(2)).toHaveClass('entry');
    await expect(badge).toBeHidden();
    await page.close();
    await history.close();
  });

  test('a removed collection is listed struck through, and Re-add collection brings it back', async ({
    extensionContext, extensionId, sm,
  }) => {
    writeScript('a.user.js', 'Alpha', '1.0');
    const added = await sm.addCollection(dir.path);
    await sm.syncNow();

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    // The page's own worker op, as its trash can calls it.
    await page.evaluate(async (id) => {
      const client = await import('./extension/worker-client.js' as string);
      await client.removeCollection(id);
    }, added!.id);
    expect(await sm.getCollections()).toHaveLength(0);
    // A change made on a page doesn't light the bell.
    await expect(page.locator('#open-history .bell-badge')).toBeHidden();

    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    const entry = history.locator('.entry');
    await expect(entry).toHaveCount(1);
    await expect(entry.locator('.summary-main')).toHaveText('Collection removed');
    await expect(entry.locator('.script-name.gone')).toHaveText('Alpha');
    await expect(entry.locator('.script-version')).toHaveText('1.0');
    await expect(entry.locator('.script-version')).toHaveCSS('text-decoration-line', 'line-through');
    await expect(entry.locator('.collection-name')).toHaveCount(1);
    await expect(entry.locator('a.collection-name')).toHaveCount(0);

    await entry.getByRole('button', { name: 'Re-add collection' }).click();
    await expect.poll(async () => (await sm.getCollections()).map((c) => c.path)).toEqual([dir.path]);
    // The re-add is recorded too, and the old entry's script now exists
    // again under a new id, so the button is gone.
    await expect(history.locator('.entry')).toHaveCount(2);
    await expect(history.locator('.entry').first().locator('.summary-main')).toHaveText('Collection added');
    await expect(history.getByRole('button', { name: 'Re-add collection' })).toHaveCount(0);

    // Both entries' names now link to the collection that was added back,
    // in the collections page's open tab.
    const [readded] = await sm.getCollections();
    const links = history.locator('.entry a.collection-name');
    await expect(links).toHaveCount(2);
    for (const link of await links.all()) {
      await expect(link).toHaveAttribute('href', new RegExp(`collections\\.html#collection-${readded.id}$`));
    }
    // Underlined only on hover, as on the script page.
    await expect(links.last()).toHaveCSS('text-decoration-line', 'none');
    await links.last().hover();
    await expect(links.last()).toHaveCSS('text-decoration-line', 'underline');
    const tabs = extensionContext.pages().length;
    await links.last().click();
    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible');
    await expect(page.locator(`#collection-${readded.id}`)).toBeInViewport();
    expect(extensionContext.pages()).toHaveLength(tabs);
    await page.close();
    await history.close();
  });

  test('Install on a removed script opens its install page, which turns off other copies', async ({
    extensionContext, extensionId, sm,
  }) => {
    // Two files holding the same script, each installed on its own.
    writeScript('a.user.js', 'Alpha', '1.0');
    writeScript('copy.user.js', 'Alpha', '1.0.1');
    const mine = (await sm.createCollection({ kind: 'scripts', name: 'Mine' }))!;
    await sm.installScript(path.join(dir.path, 'a.user.js'), { collectionId: mine.id });
    const firstId = (await sm.getCollectionWithScripts(mine.id))!.scripts[0].id;
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/history.html`);
    await page.evaluate(async (id) => {
      const client = await import('./extension/worker-client.js' as string);
      await client.removeScript(id);
    }, firstId);
    await sm.installScript(path.join(dir.path, 'copy.user.js'), { schemeDefault: true });
    await sm.syncNow();

    const [install] = await Promise.all([
      extensionContext.waitForEvent('page'),
      page.getByRole('button', { name: 'Install…' }).click(),
    ]);
    await expect(install).toHaveURL(/userscript\.html\?preview=.*a\.user\.js/);
    // It starts on the collection the script was in.
    await expect(install.locator('#install-target-offer option:checked')).toHaveText('Mine');
    // With another copy installed, the offer is a row in the versions panel.
    await install.locator('tr.is-offer button').click();
    await expect(install).toHaveURL(/userscript\.html\?script=/);

    const scripts = (await Promise.all((await sm.getCollections()).map((c) => sm.getCollectionWithScripts(c.id))))
      .flatMap((c) => c!.scripts);
    expect(scripts.map((s) => [s.fileUrl.split('/').pop(), s.enabled]).sort()).toEqual([
      ['a.user.js', true], ['copy.user.js', false],
    ]);
    await expect(page.getByRole('button', { name: 'Install…' })).toHaveCount(0);
    await install.close();
    await page.close();
  });

  test('a removed script shows its cached icon, even expired, and fetches nothing', async ({
    extensionContext, extensionId, sm,
  }) => {
    const icon = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const gone = (scriptId: string, host: string) => ({
      change: 'removed', operation: 'remove-script', trigger: 'ui', time: 1, scriptId, name: host, location: `https://${host}/x.user.js`,
      iconKeys: [`siteIcon:https://${host}`], enabled: true,
    });
    await sm.seedStorage({
      'siteIcon:https://cached.invalid': { dataUrl: icon, fetchedAt: 1, v: 2 },
      historyMeta: { nextId: 2, firstChunk: 0, seenId: 1 },
      'history:0': [{
        id: 1, time: 1,
        collection: { id: 'c1', name: 'Mine', location: dir.path },
        scripts: [gone('s1', 'cached.invalid'), gone('s2', 'uncached.invalid')],
      }],
    });
    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    const row = (name: string) => history.locator('.entry .script-row', { hasText: name });
    await expect(row('/cached.invalid').locator('.site-icon img')).toHaveCount(1);
    await expect(row('uncached.invalid').locator('.site-icon img')).toHaveCount(0);

    // A fetch would store its answer, "no icon" included.
    await history.waitForTimeout(1000);
    const icons = await history.evaluate(async () => Object.entries(await chrome.storage.local.get(null))
      .filter(([k]) => /^(siteIcon|pathIcon|iconUrl):/.test(k))
      .map(([k, v]) => [k, (v as { fetchedAt: number }).fetchedAt]));
    expect(icons).toEqual([['siteIcon:https://cached.invalid', 1]]);
    await history.close();
  });

  test('Re-add collection puts back what was turned off', async ({ extensionContext, extensionId, sm }) => {
    writeScript('a.user.js', 'Alpha', '1.0');
    writeScript('b.user.js', 'Beta', '1.0');
    const added = (await sm.addCollection(dir.path))!;
    const beta = (await sm.getCollectionWithScripts(added.id))!.scripts.find((s) => s.relativePath === 'b.user.js')!;
    await sm.setScriptEnabled(beta.id, false);
    await sm.setCollectionEnabled(added.id, false);
    await sm.setCollectionOptions(added.id, { localFiles: false, autoRefresh: false });

    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    await history.evaluate(async (id) => {
      const client = await import('./extension/worker-client.js' as string);
      await client.removeCollection(id);
    }, added.id);
    await history.getByRole('button', { name: 'Re-add collection' }).click();
    await expect(history.locator('.entry')).toHaveCount(2);
    const [back] = await sm.getCollections();
    expect(back).toMatchObject({ path: dir.path, enabled: false, localFiles: false, autoRefresh: false });
    const scripts = (await sm.getCollectionWithScripts(back.id))!.scripts;
    expect(scripts.map((s) => [s.relativePath, s.enabled]).sort()).toEqual([['a.user.js', true], ['b.user.js', false]]);
    await history.close();
  });

  test('Re-add collection on a scripts collection installs its scripts again', async ({
    extensionContext, extensionId, sm,
  }) => {
    for (const [file, name] of [['a', 'Alpha'], ['b', 'Beta'], ['c', 'Gone']]) writeScript(`${file}.user.js`, name, '1.0');
    const mine = (await sm.createCollection({ kind: 'scripts', name: 'Mine' }))!;
    const empty = (await sm.createCollection({ kind: 'scripts', name: 'Empty' }))!;
    for (const file of ['a', 'b', 'c']) {
      await sm.installScript(path.join(dir.path, `${file}.user.js`), { collectionId: mine.id });
    }
    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    await history.evaluate(async (into) => {
      const client = await import('./extension/worker-client.js' as string);
      await client.importScripts({
        source: { manager: 'Test', file: 'backup.json' }, into: { collectionId: into },
        installs: [{ name: 'Stored', enabled: true, text: '// ==UserScript==\n// @name Stored\n// ==/UserScript==\n' }],
        updates: [],
      });
    }, mine.id);
    const before = (await sm.getCollectionWithScripts(mine.id))!;
    expect(before.scripts).toHaveLength(4);
    await sm.setScriptEnabled(before.scripts.find((s) => s.fileUrl.endsWith('b.user.js'))!.id, false);
    await history.evaluate(async (ids) => {
      const client = await import('./extension/worker-client.js' as string);
      for (const id of ids) await client.removeCollection(id);
    }, [mine.id, empty.id]);
    fs.rmSync(path.join(dir.path, 'c.user.js'));

    const button = history.getByRole('button', { name: 'Re-add collection' });
    await expect(button).toHaveCount(2);
    await button.first().click();
    await expect(button).toHaveCount(1);
    await button.click();
    await expect(button).toHaveCount(0);

    const back = await sm.getCollections();
    expect(back.map((c) => c.displayName)).toEqual(['Empty', 'Mine']);
    expect(back[1].path).toBe(before.collection.path);
    // The button goes once the collection is there, before its scripts are.
    await expect.poll(async () => (await sm.getCollectionWithScripts(back[1].id))!.scripts.length).toBe(3);
    const scripts = (await sm.getCollectionWithScripts(back[1].id))!.scripts;
    expect(scripts.map((s) => [s.fileUrl.split('/').pop(), s.enabled, s.status])).toEqual([
      ['a.user.js', true, 'ok'], ['b.user.js', false, 'ok'], ['c.user.js', true, 'invalid'],
    ]);
    expect(scripts[2].errorMessage).toBeTruthy();
    // Recorded as one entry.
    await expect(history.locator('.entry .entry-summary').first()).toHaveText('Collection added: 3 scripts added');
    await history.close();
  });

  test('a scripts collection that could not be re-added can be tried again, with any web location', async ({
    extensionContext, extensionId, sm,
  }) => {
    const server = await UserscriptServer.start();
    server.setRoute('/raw/abc', '// ==UserScript==\n// @name Linked\n// @match https://example.com/*\n// ==/UserScript==\n');
    await sm.seedStorage({
      historyMeta: { nextId: 2, firstChunk: 0, seenId: 1 },
      'history:0': [{
        // Recent, so adding to the history doesn't delete it as too old.
        id: 1, time: Date.now(), action: 'remove-collection',
        collection: { id: 'c1', name: 'Mine', location: 'container:mine', settings: { enabled: true, localFiles: true } },
        scripts: [{
          change: 'removed', operation: 'remove-collection', trigger: 'ui', time: 1, scriptId: 's1',
          name: 'Linked', location: `${server.baseUrl}/raw/abc`, enabled: true,
        }],
      }],
    });
    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    await expect(history.getByRole('button', { name: 'Install…' })).toHaveCount(0);
    const button = history.getByRole('button', { name: 'Re-add collection' });
    await sm.failCollectionWrites('QUOTA_BYTES quota exceeded');
    try {
      await button.click();
      await expect(history.locator('.readd-error')).not.toBeEmpty();
    } finally {
      await sm.failCollectionWrites(null);
    }
    expect(await sm.getCollections()).toHaveLength(0);
    await expect(history.locator('.entry')).toHaveCount(1);

    await button.click();
    await expect(button).toHaveCount(0);
    const [back] = await sm.getCollections();
    expect((await sm.getCollectionWithScripts(back.id))!.scripts.map((s) => [s.fileUrl, s.status])).toEqual([
      [`${server.baseUrl}/raw/abc`, 'ok'],
    ]);
    await history.close();
    await server.stop();
  });

  test('filtering down to no results does not shift the page', async ({ extensionContext, extensionId, sm }) => {
    await sm.seedStorage({
      historyMeta: { nextId: 61, firstChunk: 0, seenId: 60 },
      'history:0': Array.from({ length: 60 }, (_, i) => ({
        id: i + 1, time: Date.now(), action: 'add-collection',
        collection: { id: `c${i}`, name: `C${i}`, location: `container:c${i}` }, scripts: [],
      })),
    });
    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    await expect(history.locator('.entry').first()).toBeVisible();
    const left = async () => (await history.locator('#search').boundingBox())!.x;
    // Long enough to scroll.
    expect(await history.evaluate(() => document.documentElement.scrollHeight > innerHeight)).toBe(true);
    const before = await left();
    await history.locator('#search').fill('nothing matches this');
    await expect(history.locator('.history-empty')).toBeVisible();
    expect(await left()).toBe(before);
    // With no scrollbar, the page still reaches the window's edge.
    expect(await history.evaluate(() => document.documentElement.clientWidth === innerWidth)).toBe(true);

    // The header bar, filters and column headers stay put as it scrolls.
    await history.locator('#search').fill('');
    await expect(history.locator('.entry').first()).toBeVisible();
    const tops = () => history.evaluate(() => ['.page-header', '#search', '.history-head']
      .map((sel) => Math.round(document.querySelector(sel)!.getBoundingClientRect().top)));
    const atTop = await tops();
    await history.evaluate(() => scrollTo(0, 600));
    await expect(history.locator('#page-top')).toHaveClass(/scrolled/);
    expect(await tops()).toEqual(atTop);

    // A filter that changes nothing leaves it scrolled. One that changes
    // the results goes back to the top.
    const scrolled = () => history.evaluate(() => scrollY);
    await history.locator('.filter-menu-btn', { hasText: 'Script location' }).click();
    await history.locator('.filter-menu').getByRole('button', { name: 'All' }).click();
    await history.keyboard.press('Escape');
    expect(await scrolled()).toBe(600);
    await history.locator('#search').fill('C1');
    await expect.poll(scrolled).toBe(0);
    await history.close();
  });

  test('Re-add collection refuses a location it cannot read, and can be used again', async ({
    extensionContext, extensionId, sm,
  }) => {
    writeScript('a.user.js', 'Alpha', '1.0');
    const added = (await sm.addCollection(dir.path))!;
    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    await history.evaluate(async (id) => {
      const client = await import('./extension/worker-client.js' as string);
      await client.removeCollection(id);
    }, added.id);
    const away = `${dir.path}-away`;
    fs.renameSync(dir.path, away);
    try {
      const button = history.getByRole('button', { name: 'Re-add collection' });
      await button.click();
      await expect(history.locator('.readd-error')).not.toBeEmpty();
      expect(await sm.getCollections()).toHaveLength(0);
      fs.renameSync(away, dir.path);
      await button.click();
      await expect.poll(async () => (await sm.getCollections()).length).toBe(1);
      await expect(button).toHaveCount(0);
    } finally {
      if (fs.existsSync(away)) fs.renameSync(away, dir.path);
    }
    await history.close();
  });

  test('Install is not offered for a file installed another way', async ({ extensionContext, extensionId, sm }) => {
    writeScript('a.user.js', 'Alpha', '1.0');
    const added = (await sm.addCollection(dir.path))!;
    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    await history.evaluate(async (id) => {
      const client = await import('./extension/worker-client.js' as string);
      await client.removeCollection(id);
    }, added.id);
    const install = history.getByRole('button', { name: 'Install…' });
    await expect(install).toHaveCount(1);
    await history.evaluate(async (file) => {
      const client = await import('./extension/worker-client.js' as string);
      await client.installScript(file, { schemeDefault: true });
    }, path.join(dir.path, 'a.user.js'));
    await expect(history.locator('.entry')).toHaveCount(2);
    await expect(install).toHaveCount(0);
    await history.close();
  });

  test('changes are marked seen only when shown: not in a background tab or behind a filter', async ({
    extensionContext, extensionId, sm,
  }) => {
    writeScript('a.user.js', 'Alpha', '1.0');
    const added = (await sm.addCollection(dir.path))!;
    writeScript('a.user.js', 'Alpha', '1.0.1');
    await sm.updateCollection(added.id, 'manual', 'force', 'background');
    const seen = () => history.evaluate(async () => (
      (await chrome.storage.local.get('historyMeta')).historyMeta as { seenId: number }).seenId);

    const history = await extensionContext.newPage();
    await history.addInitScript(() => {
      let state = 'hidden';
      Object.defineProperty(document, 'visibilityState', { get: () => state });
      document.addEventListener('test-show', () => {
        state = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
      });
    });
    await history.goto(`chrome-extension://${extensionId}/history.html?collection=${added.id}`);
    await expect(history.locator('.entry')).toHaveCount(1);
    await history.waitForTimeout(300);
    expect(await seen()).toBe(0);
    // In view, but filtered.
    await history.evaluate(() => document.dispatchEvent(new Event('test-show')));
    await history.waitForTimeout(300);
    expect(await seen()).toBe(0);
    await history.locator('#clear-filters').click();
    await expect.poll(seen).toBe(1);
    await history.close();
  });

  test('a moved script keeps its history from the collection it was in', async ({
    extensionContext, extensionId, sm,
  }) => {
    writeScript('a.user.js', 'Alpha', '1.0');
    const target = (await sm.createCollection({ kind: 'scripts', name: 'Mine' }))!;
    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    const id = await history.evaluate(async ([location, collectionId]) => {
      const client = await import('./extension/worker-client.js' as string);
      const installed = await client.installScript(location, { schemeDefault: true });
      const scriptId = installed!.collection.scriptIds[0];
      await client.moveScript(scriptId, { collectionId });
      return scriptId;
    }, [path.join(dir.path, 'a.user.js'), target.id]);

    await history.goto(`chrome-extension://${extensionId}/history.html?script=${id}`);
    // The install and the move out share an entry.
    const entries = history.locator('.entry');
    const badges = history.locator('.entry .change-badge');
    await expect(entries).toHaveCount(2);
    await expect(badges).toHaveText(['Moved', 'Added', 'Moved']);
    const moves = history.locator('.entry .script-message', { hasText: 'Moved' });
    await expect(moves.first()).toHaveText('Moved to Mine');
    await expect(moves.last()).toHaveText(/^Moved from /);
    await expect(moves.first().locator('a.collection-name')).toHaveAttribute('href', new RegExp(`#collection-${target.id}$`));
    // A scripts collection's internal location isn't shown.
    await expect(moves.first().locator('.collection-name')).not.toHaveAttribute('title');
    await expect(history.locator('.entry .entry-summary').last()).toHaveText('1 script moved');

    // Moving it again while the page is filtered to it keeps the filter.
    const other = (await sm.createCollection({ kind: 'scripts', name: 'Other' }))!;
    await history.evaluate(async ([scriptId, collectionId]) => {
      const client = await import('./extension/worker-client.js' as string);
      await client.moveScript(scriptId, { collectionId });
    }, [id, other.id]);
    await expect(entries).toHaveCount(3);
    await expect(badges).toHaveText(['Moved', 'Moved', 'Moved', 'Moved', 'Added']);
    await expect(moves.first()).toHaveText('Moved from Mine');
    await expect(moves.nth(1)).toHaveText('Moved to Other');
    await expect(history.locator('#filter-script')).toHaveValue(id);
    await expect(history.locator('#filter-collection')).toHaveValue(other.id);
    await expect(history).toHaveURL(new RegExp(`collection=${other.id}`));
    await history.close();
  });

  test('operations that overlap are each recorded once, under their own action', async ({
    extensionContext, extensionId, sm,
  }) => {
    const text = (name: string) => `// ==UserScript==\n// @name ${name}\n// @match https://example.com/*\n// ==/UserScript==\n`;
    const server = await UserscriptServer.start();
    server.setManifest('/slow/script_manifest.json', ['g.user.js']);
    server.setRoute('/slow/g.user.js', text('Gamma'), { delayMs: 1500 });
    writeScript('a.user.js', 'Alpha', '1.0');
    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    await history.evaluate(async ([manifest, file]) => {
      const client = await import('./extension/worker-client.js' as string);
      const adding = client.createCollection({ kind: 'location', path: manifest });
      await new Promise((r) => setTimeout(r, 400));
      await client.installScript(file, { schemeDefault: true });
      await adding;
    }, [`${server.baseUrl}/slow/script_manifest.json`, path.join(dir.path, 'a.user.js')]);
    await expect(history.locator('.entry .entry-summary')).toHaveText(['Collection added: 1 script added', '1 script added']);
    await expect(history.locator('.entry .script-name')).toHaveText(['Gamma', 'Alpha']);
    expect(await sm.getCollections()).toHaveLength(2);
    await history.close();
    await server.stop();
  });

  test("a script's history includes its copies at other locations", async ({ extensionContext, extensionId }) => {
    writeScript('a.user.js', 'Alpha', '1.0');
    writeScript('copy.user.js', 'Alpha', '1.1');
    writeScript('b.user.js', 'Beta', '1.0');
    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    const id = await history.evaluate(async (files) => {
      const client = await import('./extension/worker-client.js' as string);
      const first = await client.installScript(files[0], { schemeDefault: true });
      for (const file of files.slice(1)) await client.installScript(file, { schemeDefault: true });
      return first.collection.scriptIds[0] as string;
    }, ['a.user.js', 'copy.user.js', 'b.user.js'].map((f) => path.join(dir.path, f)));

    await history.goto(`chrome-extension://${extensionId}/history.html?script=${id}`);
    await expect(history.locator('.entry .script-version')).toHaveText(['1.1', '1.0']);
    await expect(history.locator('.entry .script-name')).toHaveText(['Alpha', 'Alpha']);

    // Show other copies, unchecked, leaves only the script itself, and
    // a reload keeps it.
    const copies = history.getByLabel('Show other copies');
    await expect(copies).toBeChecked();
    await copies.uncheck();
    await expect(history.locator('.entry .script-version')).toHaveText(['1.0']);
    await history.reload();
    await expect(copies).not.toBeChecked();
    await expect(history.locator('.entry .script-version')).toHaveText(['1.0']);
    // With no script chosen it is checked again, and disabled.
    await history.locator('#clear-filters').click();
    await expect(copies).toBeChecked();
    await expect(copies).toBeDisabled();
    await expect(history.locator('.entry .script-row')).toHaveCount(3);
    await history.close();
  });

  test('locations are shown decoded, and open the file and copy as on the script page', async ({
    extensionContext, extensionId, sm,
  }) => {
    const server = await UserscriptServer.start();
    server.setRoute('/My%20Script.user.js', '// ==UserScript==\n// @name Spaced\n// ==/UserScript==\n');
    const web = `${server.baseUrl}/My%20Script.user.js`;
    const change = (n: number, location: string) => ({ change: 'added', operation: 'install-script', trigger: 'ui', time: 1, scriptId: `s${n}`, name: `S${n}`, location, enabled: true });
    await sm.seedStorage({
      historyMeta: { nextId: 2, firstChunk: 0, seenId: 1 },
      'history:0': [{
        id: 1, time: 1,
        collection: { id: 'c1', name: 'Mine', location: 'container:x' },
        scripts: [
          change(1, web),
          change(2, 'https://raw.githubusercontent.com/o/r/main/a%20b.user.js'),
          change(3, 'file:///tmp/c%20d.user.js'),
          change(4, 'imported:///e%20f.user.js'),
        ],
      }],
    });
    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    const cells = history.locator('.entry .filename-text');
    await expect(cells).toHaveText([
      `${server.baseUrl}/My Script.user.js`,
      'https://github.com/o/r/blob/main/a b.user.js',
      '/tmp/c d.user.js',
      'imported:///e f.user.js',
    ]);
    // Firefox can't open the local one from here, so it is plain text.
    await expect(history.locator('.entry a.filename-text')).toHaveCount(IN_FIREFOX ? 2 : 3);
    await expect(cells.first()).toHaveCSS('color', 'rgb(85, 85, 85)');
    await expect(cells.first()).toHaveCSS('text-decoration-line', 'none');
    if (!IN_FIREFOX) expect(await cells.nth(2).getAttribute('href')).toBe('file:///tmp/c%20d.user.js');

    await history.evaluate(() => {
      navigator.clipboard.writeText = async (text) => { document.body.dataset.copied = text; };
    });
    await history.getByRole('button', { name: 'Copy location to clipboard' }).first().click();
    await expect(history.locator('body')).toHaveAttribute('data-copied', web);

    // At any width, the copy button stays on the last line of its location.
    const apart = await history.evaluate(() => {
      const cell = document.querySelector<HTMLElement>('.entry .script-message')!;
      const button = cell.querySelector('.copy-btn')!;
      const widths: number[] = [];
      for (let w = 120; w <= 400; w += 2) {
        cell.style.width = `${w}px`;
        const line = [...cell.querySelector('.filename-text')!.getClientRects()].at(-1)!;
        if (button.getBoundingClientRect().top >= line.bottom) widths.push(w);
      }
      cell.style.width = '';
      return widths;
    });
    expect(apart).toEqual([]);

    // The file itself, not the install page.
    const [opened] = await Promise.all([extensionContext.waitForEvent('page'), cells.first().click()]);
    await expect(opened).toHaveURL(web);

    // Search finds a location as it is shown.
    await history.bringToFront();
    await history.locator('#search').fill('My Script');
    await expect(cells).toHaveCount(1);
    await history.locator('#search').fill('');
    await expect(cells).toHaveCount(4);
    await opened.close();
    await history.close();
    await server.stop();
  });

  test('Show all draws the entries past the first 200', async ({ extensionContext, extensionId, sm }) => {
    const entries = Array.from({ length: 250 }, (_, i) => ({
      id: i + 1, time: i + 1,
      collection: { id: 'c1', name: 'Mine', location: dir.path },
      scripts: [{ change: 'updated', operation: 'refresh', trigger: 'ui', time: i + 1, scriptId: `s${i}`, name: `S${i}`, location: 'https://example.com/x.user.js', enabled: true }],
    }));
    await sm.seedStorage({
      historyMeta: { nextId: 251, firstChunk: 0, seenId: 250 },
      'history:0': entries.slice(0, 99), 'history:1': entries.slice(99, 199), 'history:2': entries.slice(199),
    });
    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html`);
    await expect(history.locator('.entry')).toHaveCount(200);
    await history.getByRole('button', { name: 'Show all 250 entries' }).click();
    await expect(history.locator('.entry')).toHaveCount(250);
    await expect(history.locator('.show-all')).toHaveCount(0);
    await history.close();
  });

  test('the history page filters by the script in its URL', async ({
    extensionContext, extensionId, sm,
  }) => {
    writeScript('a.user.js', 'Alpha', '1.0');
    writeScript('b.user.js', 'Beta', '1.0');
    const added = await sm.addCollection(dir.path);
    await sm.syncNow();
    writeScript('a.user.js', 'Alpha', '1.0.1');
    writeScript('b.user.js', 'Beta', '1.0.1');
    await sm.updateCollection(added!.id, 'manual', 'force', 'background');

    const alpha = (await sm.getCollectionWithScripts(added!.id))!.scripts.find((s) => s.relativePath === 'a.user.js')!;
    const history = await extensionContext.newPage();
    await history.goto(`chrome-extension://${extensionId}/history.html?script=${alpha.id}`);
    await expect(history.locator('#filter-collection')).toHaveValue(added!.id);
    await expect(history.locator('#filter-script')).toHaveValue(alpha.id);
    await expect(history.locator('.entry .script-row')).toHaveCount(1);
    await expect(history.locator('.entry .script-row')).toContainText('Alpha');
    await expect(history.locator('#clear-filters')).toBeEnabled();

    await history.locator('#clear-filters').click();
    await expect(history.locator('.entry .script-row')).toHaveCount(2);
    await expect(history.locator('#clear-filters')).toBeDisabled();
    await history.close();
  });
});
