// The rules that keep one copy of a script running, through the
// collections page's toggles (src/extension/script-enablement.ts,
// docs/script-enablement.md), and the toolbar popup's collection
// switch. The viewer's checkboxes are covered in other-versions.spec.ts;
// the popup's order in tests/unit/popup-view.
//
// Every test takes the `sm` fixture even when it never calls it: `sm`
// is what runs `resetAllState()` around each test.

import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';
import { activeTabId, allScripts, type SmApi, type StoredScriptLike } from '../fixtures/sw-api';

test.describe('script enablement', () => {
  let dirs: ScriptsDir[];
  test.beforeEach(() => { dirs = []; });
  test.afterEach(() => { for (const d of dirs) d.cleanup(); });

  // A folder holding `files`, each a script named `name` at `version`.
  function folder(files: { path: string; name?: string; version?: string }[]): ScriptsDir {
    const dir = ScriptsDir.create();
    dirs.push(dir);
    for (const f of files) {
      dir.write({
        relativePath: f.path,
        meta: {
          name: f.name ?? 'Shared Script',
          match: ['https://example.com/*'],
          extra: f.version ? [`// @version     ${f.version}`] : [],
        },
        body: 'console.log("hi");\n',
      });
    }
    return dir;
  }

  async function addFolder(sm: SmApi, dir: ScriptsDir): Promise<string> {
    const c = await sm.addCollection(dir.path);
    return c!.id;
  }

  async function row(sm: SmApi, collectionId: string, path = 'a.user.js'): Promise<StoredScriptLike> {
    return (await allScripts(sm)).find((s) => s.collectionId === collectionId && s.relativePath === path)!;
  }

  async function collectionsPage(extensionContext: { newPage(): Promise<Page> }, extensionId: string): Promise<Page> {
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    await page.waitForSelector('tbody .toggle input');
    return page;
  }

  const scriptBox = (page: Page, id: string) => page.locator(`tr[data-script-id="${id}"] .toggle input`);
  const collectionBox = (page: Page, id: string) =>
    page.locator(`.collection[data-collection-id="${id}"] .collection-toggle input`);

  test('a copy in a collection the index does not list keeps no other copy off', async ({
    extensionContext, extensionId, sm,
  }) => {
    const hidden = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    const one = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    const two = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    await sm.setScriptEnabled((await row(sm, hidden)).id, true);
    await sm.seedStorage({ collections: [one, two] });

    // Turning a collection off brings back the copy it displaced.
    const page = await collectionsPage(extensionContext, extensionId);
    expect((await row(sm, one)).enabled).toBe(false);
    await collectionBox(page, two).uncheck();
    await expect.poll(async () => (await row(sm, one)).enabled).toBe(true);
    await page.close();

    // A new file a refresh finds lands on.
    const dir = folder([{ path: 'b.user.js', name: 'Another' }]);
    const late = await addFolder(sm, dir);
    await sm.setScriptEnabled((await row(sm, one)).id, false);
    dir.write({
      relativePath: 'a.user.js', meta: { name: 'Shared Script', match: ['https://example.com/*'] }, body: 'void 0;',
    });
    await sm.updateCollection(late, 'manual');
    expect((await row(sm, late)).enabled).toBe(true);
  });

  test('turning a script on turns its other active copy off; ctrl-click leaves it on', async ({
    extensionContext, extensionId, sm,
  }) => {
    const one = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    const two = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    const a = await row(sm, one);
    const b = await row(sm, two);
    // Adding the second folder turned the first copy off; start from the
    // first one active instead.
    await sm.setScriptEnabled(a.id, true);
    await sm.setScriptEnabled(b.id, false);
    await sm.syncNow();

    const page = await collectionsPage(extensionContext, extensionId);
    await scriptBox(page, b.id).check();
    await expect.poll(async () => (await row(sm, one)).enabled).toBe(false);
    // The two sides of the handoff share one time.
    const times = await sm.getEnablementTimes();
    expect(times[a.id]?.inactiveSince).toBeDefined();
    expect(times[a.id]?.inactiveSince).toBe(times[b.id]?.activeSince);
    await expect(scriptBox(page, a.id)).not.toBeChecked();

    await scriptBox(page, a.id).click({ modifiers: ['ControlOrMeta'] });
    await expect.poll(async () => (await row(sm, one)).enabled).toBe(true);
    expect((await row(sm, two)).enabled).toBe(true);
    await page.close();
  });

  test('turning a collection on displaces copies elsewhere; turning it off brings them back', async ({
    extensionContext, extensionId, sm,
  }) => {
    const one = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    const two = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    // Only the first copy is active to start with.
    await sm.setCollectionEnabled(two, false);
    await sm.setScriptEnabled((await row(sm, one)).id, true);
    await sm.syncNow();

    const page = await collectionsPage(extensionContext, extensionId);
    await collectionBox(page, two).check();
    await expect.poll(async () => (await row(sm, one)).enabled).toBe(false);
    expect((await row(sm, two)).enabled).toBe(true);

    await collectionBox(page, two).uncheck();
    await expect.poll(async () => (await row(sm, one)).enabled).toBe(true);
    await page.close();
  });

  test('turning a collection off brings back nothing a later change touched', async ({
    extensionContext, extensionId, sm,
  }) => {
    const one = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    const two = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    await sm.setCollectionEnabled(two, false);
    await sm.setScriptEnabled((await row(sm, one)).id, true);
    await sm.syncNow();

    const page = await collectionsPage(extensionContext, extensionId);
    await collectionBox(page, two).check();
    await expect.poll(async () => (await row(sm, one)).enabled).toBe(false);
    // The displaced copy is active again for a while and is turned off by hand.
    const a = await row(sm, one);
    await scriptBox(page, a.id).click({ modifiers: ['ControlOrMeta'] });
    await expect.poll(async () => (await row(sm, one)).enabled).toBe(true);
    await scriptBox(page, a.id).uncheck();
    await expect.poll(async () => (await row(sm, one)).enabled).toBe(false);

    await collectionBox(page, two).uncheck();
    await expect.poll(async () => (await sm.getCollections()).find((c) => c.id === two)!.enabled).toBe(false);
    expect((await row(sm, one)).enabled).toBe(false);
    await page.close();
  });

  test('a collection whose copy landed invalid still turns the working copy off', async ({
    extensionContext, extensionId, sm,
  }) => {
    const one = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    // Same name, no @match: it parses but lands `invalid`.
    const bad = ScriptsDir.create();
    dirs.push(bad);
    bad.writeRaw('a.user.js', [
      '// ==UserScript==', '// @name        Shared Script', '// ==/UserScript==', '', 'console.log("hi");', '',
    ].join('\n'));
    const two = await addFolder(sm, bad);
    expect((await row(sm, two)).status).toBe('invalid');
    await sm.setCollectionEnabled(two, false);
    await sm.setScriptEnabled((await row(sm, one)).id, true);
    await sm.syncNow();

    const page = await collectionsPage(extensionContext, extensionId);
    await collectionBox(page, two).check();
    await expect.poll(async () => (await row(sm, one)).enabled).toBe(false);
    expect((await row(sm, two)).enabled).toBe(true);
    await page.close();
  });

  test('adding a collection turns off the active copy elsewhere; turning it off brings it back', async ({
    extensionContext, extensionId, sm,
  }) => {
    const one = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    const two = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    expect((await row(sm, one)).enabled).toBe(false);
    expect((await row(sm, two)).enabled).toBe(true);

    const page = await collectionsPage(extensionContext, extensionId);
    await collectionBox(page, two).uncheck();
    await expect.poll(async () => (await row(sm, one)).enabled).toBe(true);
    await page.close();
  });

  test('a refresh that finds a new copy leaves it off while another copy is active', async ({ sm }) => {
    const one = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    const later = folder([{ path: 'other.user.js', name: 'Other Script' }]);
    const two = await addFolder(sm, later);
    later.write({
      relativePath: 'a.user.js',
      meta: { name: 'Shared Script', match: ['https://example.com/*'] },
      body: 'console.log("hi");\n',
    });
    await sm.updateCollection(two, 'manual');
    await expect.poll(async () => (await row(sm, two))?.enabled).toBe(false);
    expect((await row(sm, one)).enabled).toBe(true);
    // A new file with no active copy elsewhere lands on, as before.
    expect((await row(sm, two, 'other.user.js')).enabled).toBe(true);
  });

  // A disabled collection keeps one ticked copy of a script too, so
  // turning it on later doesn't start two.
  test('a refresh of a disabled collection leaves a new copy off beside a ticked one there', async ({ sm }) => {
    const dir = folder([{ path: 'a.user.js' }]);
    const id = await addFolder(sm, dir);
    await sm.setCollectionEnabled(id, false);
    dir.write({
      relativePath: 'b.user.js',
      meta: { name: 'Shared Script', match: ['https://example.com/*'] },
      body: 'console.log("hi");\n',
    });
    await sm.updateCollection(id, 'manual');
    await expect.poll(async () => (await row(sm, id, 'b.user.js'))?.enabled).toBe(false);
    expect((await row(sm, id)).enabled).toBe(true);
  });

  test('a folder holding two copies of one script lands with only the highest version on', async ({ sm }) => {
    const id = await addFolder(sm, folder([
      { path: 'a.user.js', version: '1.2' },
      { path: 'b.user.js', version: '1.10' },
    ]));
    expect((await row(sm, id, 'b.user.js')).enabled).toBe(true);
    expect((await row(sm, id, 'a.user.js')).enabled).toBe(false);
  });

  test('Enable all turns on one copy per script: the most recently active, over a higher version', async ({
    extensionContext, extensionId, sm,
  }) => {
    const id = await addFolder(sm, folder([
      { path: 'a.user.js', version: '1.2' },
      { path: 'b.user.js', version: '1.10' },
      { path: 'other.user.js', name: 'Other Script' },
    ]));
    const a = await row(sm, id, 'a.user.js');
    const b = await row(sm, id, 'b.user.js');
    const other = await row(sm, id, 'other.user.js');
    // b off first, then a on and off: a is the one most recently active.
    await sm.setScriptEnabled(b.id, false);
    await sm.setScriptEnabled(a.id, true);
    await sm.setScriptEnabled(a.id, false);
    await sm.setScriptEnabled(other.id, false);
    await sm.syncNow();

    const page = await collectionsPage(extensionContext, extensionId);
    const bulk = page.locator(`.collection[data-collection-id="${id}"] .bulk-toggle`);
    await bulk.click();
    await expect.poll(async () => (await row(sm, id, 'a.user.js')).enabled).toBe(true);
    expect((await row(sm, id, 'b.user.js')).enabled).toBe(false);
    expect((await row(sm, id, 'other.user.js')).enabled).toBe(true);
    // Every script has a copy on, so the button now offers Disable all.
    await expect(bulk).toHaveText('−');
    await page.close();
  });

  test('two quick clicks on two copies leave only the second one on', async ({
    extensionContext, extensionId, sm,
  }) => {
    const one = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    const two = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    const a = await row(sm, one);
    const b = await row(sm, two);
    await sm.setScriptEnabled(a.id, false);
    await sm.setScriptEnabled(b.id, false);
    await sm.syncNow();

    const page = await collectionsPage(extensionContext, extensionId);
    // Both clicks in one task, so the second one starts before the first
    // one's write lands. Planned from what each read up front, neither
    // saw the other on, and both stayed on.
    await page.evaluate((ids) => {
      for (const id of ids) {
        const cb = document.querySelector<HTMLInputElement>(`tr[data-script-id="${id}"] .toggle input`)!;
        cb.checked = true;
        cb.dispatchEvent(new Event('change'));
      }
    }, [a.id, b.id]);
    await expect.poll(async () => (await row(sm, two)).enabled).toBe(true);
    await expect.poll(async () => (await row(sm, one)).enabled).toBe(false);
    await expect(scriptBox(page, a.id)).not.toBeChecked();
    await expect(scriptBox(page, b.id)).toBeChecked();
    await page.close();
  });

  test('the copy turned off unchecks as the clicked one settles, not after', async ({
    extensionContext, extensionId, sm,
  }) => {
    const one = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    const two = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    const a = await row(sm, one);
    const b = await row(sm, two);
    await sm.setScriptEnabled(a.id, true);
    await sm.setScriptEnabled(b.id, false);
    await sm.syncNow();

    const page = await collectionsPage(extensionContext, extensionId);
    // Watch both boxes from inside the page, so nothing is missed between
    // two of Playwright's own reads: the first moment the clicked box's
    // spinner is gone, the other box must already be unchecked.
    const seen = page.evaluate(([aId, bId]) => new Promise<boolean>((resolve) => {
      const label = document.querySelector(`tr[data-script-id="${bId}"] .toggle`)!;
      const other = document.querySelector<HTMLInputElement>(`tr[data-script-id="${aId}"] .toggle input`)!;
      let started = false;
      new MutationObserver(() => {
        const busy = !!label.querySelector('.busy-spinner');
        if (busy) started = true;
        else if (started) resolve(other.checked);
      }).observe(label, { childList: true });
    }), [a.id, b.id]);
    await scriptBox(page, b.id).check();
    expect(await seen).toBe(false);
    await page.close();
  });

  test('the popup\'s collection switch displaces copies elsewhere; Ctrl-click leaves them on', async ({
    extensionContext, extensionId, fixtureServer, getServiceWorker, sm,
  }) => {
    // Two folders with a copy of one script that matches the fixture's
    // pages. The popup shows copies as one row, so the second folder has
    // a script of its own too, which gives it a heading there.
    const copies = [0, 1].map(() => {
      const dir = ScriptsDir.create();
      dirs.push(dir);
      dir.write({ relativePath: 'a.user.js', meta: { name: 'Shared Script', match: [`${fixtureServer.baseUrl}/*`] }, body: '' });
      return dir;
    });
    copies[1].write({ relativePath: 'b.user.js', meta: { name: 'Own Script', match: [`${fixtureServer.baseUrl}/*`] }, body: '' });
    const one = await addFolder(sm, copies[0]);
    const two = await addFolder(sm, copies[1]);
    // Only the first copy is active to start with.
    await sm.setCollectionEnabled(two, false);
    await sm.setScriptEnabled((await row(sm, one)).id, true);
    await sm.syncNow();

    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const tabId = await activeTabId(getServiceWorker);
    const popup = await extensionContext.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html?tab=${tabId}`);
    await expect(popup.locator('body[data-ready="true"]')).toBeAttached();
    const popupSwitch = (id: string) => popup.locator(`.group-head[data-collection-id="${id}"]`).getByRole('switch');

    // Ctrl-click: the second collection goes on, and the first copy stays on.
    await popupSwitch(two).click({ modifiers: ['ControlOrMeta'] });
    await expect.poll(async () => (await row(sm, two)).enabled && (await sm.getCollections()).find((c) => c.id === two)!.enabled).toBe(true);
    expect((await row(sm, one)).enabled).toBe(true);

    // Off, then a plain click: the second goes on and turns the first copy off.
    await sm.setCollectionEnabled(two, false);
    await sm.syncNow();
    await popup.reload();
    await expect(popup.locator('body[data-ready="true"]')).toBeAttached();
    await popupSwitch(two).click();
    await expect.poll(async () => (await row(sm, one)).enabled).toBe(false);
    expect((await row(sm, two)).enabled).toBe(true);
    await popup.close();
    await page.close();
  });

  test('removing a script or a collection drops its active times', async ({ sm }) => {
    const one = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    const two = await addFolder(sm, folder([{ path: 'a.user.js' }]));
    const a = await row(sm, one);
    const b = await row(sm, two);
    let times = await sm.getEnablementTimes();
    expect(times[a.id]).toBeDefined();
    expect(times[b.id]).toBeDefined();
    await sm.removeScript(a.id);
    await sm.removeCollection(two);
    times = await sm.getEnablementTimes();
    expect(times[a.id]).toBeUndefined();
    expect(times[b.id]).toBeUndefined();
  });
});
