// Collections page UI: adding a directory through the form, toggling a
// script, removing a collection. The page talks to the same script-store
// the SW does, so these exercise the real add/remove pipeline without
// any SW-side shortcut.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { test, expect } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';
import type { BrowserContext } from '@playwright/test';

test.describe('collections page', () => {
  let scriptsDir: ScriptsDir;
  test.beforeEach(() => { scriptsDir = ScriptsDir.create(); });
  test.afterEach(() => { scriptsDir.cleanup(); });

  test('renders directories that already exist in storage', async ({
    extensionContext, extensionId, sm,
  }) => {
    scriptsDir.write({
      relativePath: 'a.user.js',
      meta: { name: 'A', match: ['https://example.com/*'] },
      body: '',
    });
    const collection = await sm.addCollection(scriptsDir.path);
    expect(collection).not.toBeNull();

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    await expect(page.locator(`section.collection[data-collection-id="${collection!.id}"] h2 .collection-display-name`))
      .toHaveText(scriptsDir.path);
    await expect(page.locator(`section.collection[data-collection-id="${collection!.id}"] tbody tr`))
      .toHaveCount(1);
    await page.close();
  });

  test('add-directory form registers a new collection', async ({
    extensionContext, extensionId, sm,
  }) => {
    scriptsDir.write({
      relativePath: 'hi.user.js',
      meta: { name: 'Hi', match: ['https://example.com/*'] },
      body: '',
    });

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    await expect(page.locator('.empty-placeholder')).toBeVisible();

    await page.locator('#add-path').fill(scriptsDir.path);
    await page.locator('#add-form button[type="submit"]').click();
    // The field hands a location to the create dialog, prefilled;
    // Create is what adds it.
    const dialog = page.locator('dialog.collection-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#collection-dialog-location')).toHaveValue(scriptsDir.path);
    await dialog.locator('button.primary').click();
    await expect(dialog).toBeHidden();

    // Section appears with the new script row.
    await expect(page.locator('section.collection')).toHaveCount(1);
    await expect(page.locator('section.collection h2 .collection-display-name')).toHaveText(scriptsDir.path);
    await expect(page.locator('section.collection tbody tr')).toHaveCount(1);

    // And the SW now sees the collection.
    const collections = await sm.getCollections();
    expect(collections).toHaveLength(1);
    expect(collections[0].path).toBe(scriptsDir.path);
    await page.close();
  });

  test('Remove button drops the section and the storage rows', async ({
    extensionContext, extensionId, sm,
  }) => {
    scriptsDir.write({
      relativePath: 'a.user.js',
      meta: { name: 'A', match: ['https://example.com/*'] },
      body: '',
    });
    const collection = await sm.addCollection(scriptsDir.path);

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    const section = page.locator(`section.collection[data-collection-id="${collection!.id}"]`);
    await expect(section).toBeVisible();

    // Collection has 1 script, so Remove now prompts a confirm.
    page.once('dialog', (dialog) => void dialog.accept());
    await section.locator('.collection-buttons .remove-script').click();
    await expect(section).toHaveCount(0);
    await expect(page.locator('.empty-placeholder')).toBeVisible();

    expect(await sm.getCollections()).toHaveLength(0);
    await page.close();
  });

  test('?add registers a new collection and jumps to its anchor', async ({
    extensionContext, extensionId, sm,
  }) => {
    scriptsDir.write({
      relativePath: 'a.user.js',
      meta: { name: 'A', match: ['https://example.com/*'] },
      body: '',
    });

    const page = await extensionContext.newPage();
    const url = new URL(`chrome-extension://${extensionId}/collections.html`);
    url.searchParams.set('add', scriptsDir.path);
    await page.goto(url.toString());

    // The param opens the dialog prefilled, exactly as typing would;
    // Create is what adds it.
    const dialog = page.locator('dialog.collection-dialog');
    await expect(dialog.locator('#collection-dialog-location')).toHaveValue(scriptsDir.path);
    await dialog.locator('button.primary').click();
    await expect(dialog).toBeHidden();

    // Section gets rendered, URL hash points to it, query param is scrubbed.
    const section = page.locator('section.collection').first();
    await expect(section).toBeVisible();
    await expect(section.locator('h2 .collection-display-name')).toHaveText(scriptsDir.path);

    const collections = await sm.getCollections();
    expect(collections).toHaveLength(1);
    const collectionId = collections[0].id;
    await expect(section).toHaveAttribute('id', `collection-${collectionId}`);

    await expect.poll(() => page.evaluate(() => location.hash))
      .toBe(`#collection-${collectionId}`);
    await expect.poll(() => page.evaluate(() => location.search))
      .toBe('');

    await page.close();
  });

  test('?add on an already-registered path jumps to existing without re-adding', async ({
    extensionContext, extensionId, sm,
  }) => {
    scriptsDir.write({
      relativePath: 'a.user.js',
      meta: { name: 'A', match: ['https://example.com/*'] },
      body: '',
    });
    const existing = await sm.addCollection(scriptsDir.path);

    const page = await extensionContext.newPage();
    const url = new URL(`chrome-extension://${extensionId}/collections.html`);
    url.searchParams.set('add', scriptsDir.path);
    await page.goto(url.toString());

    // The dialog opens prefilled and already says why Create is off.
    const dialog = page.locator('dialog.collection-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.dlg-error')).toContainText('already registered');
    await expect(dialog.locator('button.primary')).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // Still exactly one collection — no duplicate row.
    await expect(page.locator('section.collection')).toHaveCount(1);
    expect(await sm.getCollections()).toHaveLength(1);
    expect((await sm.getCollections())[0].id).toBe(existing!.id);

    await page.close();
  });

  test('?add on an already-registered path offers Open, which jumps to it', async ({
    extensionContext, extensionId, sm,
  }) => {
    scriptsDir.write({
      relativePath: 'a.user.js',
      meta: { name: 'A', match: ['https://example.com/*'] },
      body: '',
    });
    const existing = await sm.addCollection(scriptsDir.path);

    const page = await extensionContext.newPage();
    const url = new URL(`chrome-extension://${extensionId}/collections.html`);
    url.searchParams.set('add', scriptsDir.path);
    await page.goto(url.toString());

    const dialog = page.locator('dialog.collection-dialog');
    await expect(dialog.locator('.dlg-title')).toHaveText('Create collection (requested from link)');
    await expect(dialog.locator('.dlg-error')).toContainText('already registered');
    await dialog.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`#collection-${existing!.id}$`));
    expect(await sm.getCollections()).toHaveLength(1);
    await page.close();
  });

  // A tool setting up a new directory expects it to be empty, so the
  // "no scripts found" warning would only cost a second Create click.
  test('?add with allow_empty creates an empty directory on the first Create', async ({
    extensionContext, extensionId, sm,
  }) => {
    const page = await extensionContext.newPage();
    const url = new URL(`chrome-extension://${extensionId}/collections.html`);
    url.searchParams.set('add', scriptsDir.path);
    url.searchParams.set('allow_empty', '');
    await page.goto(url.toString());

    const dialog = page.locator('dialog.collection-dialog');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog).toBeHidden();
    const collections = await sm.getCollections();
    expect(collections).toHaveLength(1);
    expect(collections[0].path).toBe(scriptsDir.path);
    await expect(page).not.toHaveURL(/allow_empty/);
    await page.close();
  });

  test('allow_empty covers only the location the link gave', async ({
    extensionContext, extensionId, sm,
  }) => {
    const other = path.join(scriptsDir.path, 'other');
    fs.mkdirSync(other);
    const page = await extensionContext.newPage();
    const url = new URL(`chrome-extension://${extensionId}/collections.html`);
    url.searchParams.set('add', scriptsDir.path);
    url.searchParams.set('allow_empty', '');
    await page.goto(url.toString());

    const dialog = page.locator('dialog.collection-dialog');
    await dialog.locator('#collection-dialog-location').fill(other);
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog.locator('.dlg-error')).toContainText('No .user.js files found');
    expect(await sm.getCollections()).toHaveLength(0);
    await page.close();
  });

  // Text that is neither a URL nor a path is the NAME of a new scripts
  // collection; the dialog opens on it and nothing is added until
  // Create.
  test('?add with plain text opens the dialog as a scripts-collection name', async ({
    extensionContext, extensionId, sm,
  }) => {
    const page = await extensionContext.newPage();
    const url = new URL(`chrome-extension://${extensionId}/collections.html`);
    url.searchParams.set('add', 'not-a-valid-path-or-url');
    await page.goto(url.toString());

    const dialog = page.locator('dialog.collection-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.dlg-type .collection-type-bubble')).toHaveText('scripts');
    await expect(dialog.locator('#collection-dialog-name')).toHaveValue('not-a-valid-path-or-url');
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    expect(await sm.getCollections()).toHaveLength(0);
    await expect(page.locator('section.collection')).toHaveCount(0);

    // A canceled dialog leaves `add` in the URL so the user can
    // edit/retry/reload.
    await expect.poll(() => page.evaluate(() => location.search))
      .toContain('add');

    await page.close();
  });

  test('?add rejects a bare "/" path', async ({
    extensionContext, extensionId, sm,
  }) => {
    const page = await extensionContext.newPage();
    const url = new URL(`chrome-extension://${extensionId}/collections.html`);
    url.searchParams.set('add', '/');
    await page.goto(url.toString());

    // Shaped like a location, so it goes in as one — and fails the
    // shape check there, with Create off.
    const dialog = page.locator('dialog.collection-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#collection-dialog-location')).toHaveValue('/');
    await expect(dialog.locator('.dlg-error')).toContainText('Location must be a URL or absolute file path');
    await expect(dialog.locator('button.primary')).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(await sm.getCollections()).toHaveLength(0);

    await page.close();
  });

  test('Remove confirm: cancel keeps the collection', async ({
    extensionContext, extensionId, sm,
  }) => {
    scriptsDir.write({
      relativePath: 'a.user.js',
      meta: { name: 'A', match: ['https://example.com/*'] },
      body: '',
    });
    scriptsDir.write({
      relativePath: 'b.user.js',
      meta: { name: 'B', match: ['https://example.com/*'] },
      body: '',
    });
    const collection = await sm.addCollection(scriptsDir.path);

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    const section = page.locator(`section.collection[data-collection-id="${collection!.id}"]`);
    await expect(section).toBeVisible();

    // Dismiss the confirm — section must stay.
    page.once('dialog', async (dialog) => {
      expect(dialog.type()).toBe('confirm');
      expect(dialog.message()).toBe('Remove collection with 2 scripts?');
      await dialog.dismiss();
    });
    await section.locator('.collection-buttons .remove-script').click();

    await expect(section).toBeVisible();
    expect(await sm.getCollections()).toHaveLength(1);

    await page.close();
  });

  test('Remove confirm: accept removes the collection', async ({
    extensionContext, extensionId, sm,
  }) => {
    scriptsDir.write({
      relativePath: 'only.user.js',
      meta: { name: 'Only', match: ['https://example.com/*'] },
      body: '',
    });
    const collection = await sm.addCollection(scriptsDir.path);

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    const section = page.locator(`section.collection[data-collection-id="${collection!.id}"]`);
    await expect(section).toBeVisible();

    // Singular "script" since count is 1.
    page.once('dialog', async (dialog) => {
      expect(dialog.message()).toBe('Remove collection with 1 script?');
      await dialog.accept();
    });
    await section.locator('.collection-buttons .remove-script').click();

    await expect(section).toHaveCount(0);
    expect(await sm.getCollections()).toHaveLength(0);

    await page.close();
  });

  test('Remove on an empty collection does not prompt', async ({
    extensionContext, extensionId, sm,
  }) => {
    // Create a dir but write no userscripts — the collection loads with
    // zero scripts, so Remove should skip the confirm prompt.
    const collection = await sm.addCollection(scriptsDir.path);

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    const section = page.locator(`section.collection[data-collection-id="${collection!.id}"]`);
    await expect(section).toBeVisible();

    // If anything pops a dialog this test fails loudly.
    let dialogFired = false;
    page.on('dialog', async (dialog) => {
      dialogFired = true;
      await dialog.dismiss();
    });
    await section.locator('.collection-buttons .remove-script').click();

    await expect(section).toHaveCount(0);
    expect(dialogFired).toBe(false);
    expect(await sm.getCollections()).toHaveLength(0);

    await page.close();
  });

  test('Up/Down buttons reorder collections and disable at the ends', async ({
    extensionContext, extensionId, sm,
  }) => {
    // Two separate collection dirs so we get two sections to reorder.
    const dirA = ScriptsDir.create();
    const dirB = ScriptsDir.create();
    dirA.write({
      relativePath: 'a.user.js',
      meta: { name: 'A', match: ['https://example.com/*'] },
      body: '',
    });
    dirB.write({
      relativePath: 'b.user.js',
      meta: { name: 'B', match: ['https://example.com/*'] },
      body: '',
    });
    try {
      const sourceA = await sm.addCollection(dirA.path);
      const sourceB = await sm.addCollection(dirB.path);

      const page = await extensionContext.newPage();
      await page.goto(`chrome-extension://${extensionId}/collections.html`);

      const sections = page.locator('section.collection');
      await expect(sections).toHaveCount(2);
      // Initial order matches add order; first row's Up is disabled and
      // last row's Down is disabled.
      await expect(sections.nth(0)).toHaveAttribute('data-collection-id', sourceA!.id);
      await expect(sections.nth(1)).toHaveAttribute('data-collection-id', sourceB!.id);
      await expect(sections.nth(0).locator('.move-up')).toBeDisabled();
      await expect(sections.nth(0).locator('.move-down')).toBeEnabled();
      await expect(sections.nth(1).locator('.move-up')).toBeEnabled();
      await expect(sections.nth(1).locator('.move-down')).toBeDisabled();

      // Move A down — sections swap and the disabled bookends follow.
      await sections.nth(0).locator('.move-down').click();
      await expect(sections.nth(0)).toHaveAttribute('data-collection-id', sourceB!.id);
      await expect(sections.nth(1)).toHaveAttribute('data-collection-id', sourceA!.id);
      await expect(sections.nth(0).locator('.move-up')).toBeDisabled();
      await expect(sections.nth(1).locator('.move-down')).toBeDisabled();

      // Persisted in the store too.
      const stored = await sm.getCollections();
      expect(stored.map((s) => s.id)).toEqual([sourceB!.id, sourceA!.id]);

      // Move A back up — round-trip restores the original order.
      await sections.nth(1).locator('.move-up').click();
      await expect(sections.nth(0)).toHaveAttribute('data-collection-id', sourceA!.id);
      await expect(sections.nth(1)).toHaveAttribute('data-collection-id', sourceB!.id);
      const stored2 = await sm.getCollections();
      expect(stored2.map((s) => s.id)).toEqual([sourceA!.id, sourceB!.id]);

      await page.close();
    } finally {
      dirA.cleanup();
      dirB.cleanup();
    }
  });

  // Six collections in a short window, so the page scrolls, with the
  // fifth one centered on screen. Returns that fifth section.
  async function openScrolledCollections(
    extensionContext: BrowserContext,
    extensionId: string,
    sm: { addCollection: (path: string) => Promise<{ id: string } | null | undefined> },
    dirs: ScriptsDir[],
  ) {
    const ids: string[] = [];
    for (const [i, dir] of dirs.entries()) {
      dir.write({
        relativePath: `s${i}.user.js`,
        meta: { name: `S${i}`, match: ['https://example.com/*'] },
        body: '',
      });
      ids.push((await sm.addCollection(dir.path))!.id);
    }
    const page = await extensionContext.newPage();
    await page.setViewportSize({ width: 800, height: 300 });
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    const sections = page.locator('section.collection');
    await expect(sections).toHaveCount(6);
    // Chrome's scroll anchoring often holds the section still by
    // itself; turn it off so this checks the page's own scrolling.
    await page.addStyleTag({ content: 'html, body { overflow-anchor: none; }' });
    const moved = page.locator(`section.collection[data-collection-id="${ids[4]}"]`);
    await moved.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    return { page, ids, sections, moved };
  }

  test('typing in the Add field, which stays on screen, leaves the page where it is', async ({
    extensionContext, extensionId, sm,
  }) => {
    const dirs = Array.from({ length: 6 }, () => ScriptsDir.create());
    try {
      const { page } = await openScrolledCollections(extensionContext, extensionId, sm, dirs);
      const scrolled = await page.evaluate(() => scrollY);
      expect(scrolled).toBeGreaterThan(0);
      await page.locator('#add-path').focus();
      await page.keyboard.type('abc');
      expect(await page.evaluate(() => scrollY)).toBe(scrolled);
      await page.close();
    } finally {
      for (const dir of dirs) dir.cleanup();
    }
  });

  test('a link to a collection lands it just below the top part', async ({
    extensionContext, extensionId, sm,
  }) => {
    const dirs = Array.from({ length: 6 }, () => ScriptsDir.create());
    try {
      const { page, ids } = await openScrolledCollections(extensionContext, extensionId, sm, dirs);
      await page.goto(`chrome-extension://${extensionId}/collections.html#collection-${ids[3]}`);
      const section = page.locator(`#collection-${ids[3]}`);
      await expect(section).toBeVisible();
      // The page scrolls once the list is drawn.
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
      const { topPart, sectionTop } = await section.evaluate((el) => ({
        topPart: document.querySelector('.page-top')!.getBoundingClientRect().bottom,
        sectionTop: el.getBoundingClientRect().top,
      }));
      expect(Math.abs(sectionTop - topPart)).toBeLessThan(1);
      await page.close();
    } finally {
      for (const dir of dirs) dir.cleanup();
    }
  });

  test('Up/Down keeps the moved collection at the same spot on screen', async ({
    extensionContext, extensionId, sm,
  }) => {
    const dirs = Array.from({ length: 6 }, () => ScriptsDir.create());
    try {
      const { page, ids, sections, moved } =
        await openScrolledCollections(extensionContext, extensionId, sm, dirs);
      // Where it rests: an in-flight slide draws it at its old spot.
      const top = async (): Promise<number> => moved.evaluate((el) => {
        for (const a of el.getAnimations()) a.finish();
        return el.getBoundingClientRect().top;
      });
      const before = await top();

      for (const expectedIndex of [3, 2]) {
        await moved.locator('.move-up').click();
        await expect(sections.nth(expectedIndex)).toHaveAttribute('data-collection-id', ids[4]);
        expect(Math.abs((await top()) - before)).toBeLessThan(1);
      }
      await page.close();
    } finally {
      for (const dir of dirs) dir.cleanup();
    }
  });

  test('Up/Down slides everything it shifts, starting from where it was', async ({
    extensionContext, extensionId, sm,
  }) => {
    const dirs = Array.from({ length: 6 }, () => ScriptsDir.create());
    try {
      const { page, ids, sections, moved } =
        await openScrolledCollections(extensionContext, extensionId, sm, dirs);
      // Every collection plus the header and add form above the list.
      const drawnTops = (): Promise<number[]> => page.evaluate(() =>
        [...document.querySelectorAll('.page-header, #add-form, section.collection')]
          .map((el) => el.getBoundingClientRect().top));
      const before = await drawnTops();

      await moved.locator('.move-up').click();
      await expect(sections.nth(3)).toHaveAttribute('data-collection-id', ids[4]);
      // At its first frame, each slide draws its element where it was,
      // so nothing jumps.
      const atStart = await page.evaluate(() => {
        for (const a of document.getAnimations()) { a.pause(); a.currentTime = 0; }
        return [...document.querySelectorAll('.page-header, #add-form, section.collection')]
          .map((el) => el.getBoundingClientRect().top);
      });
      // The list reads header, form, then sections in page order, and
      // the swap traded sections 3 and 4 (entries 5 and 6).
      const expected = [...before];
      [expected[5], expected[6]] = [before[6], before[5]];
      // To half a pixel: the slide's own offset can round the other way.
      expect(atStart).toHaveLength(expected.length);
      for (const [i, top] of atStart.entries()) expect(top, `entry ${i}`).toBeCloseTo(expected[i], 0);

      // And the moved section is drawn in front while it happens.
      await expect(moved).toHaveClass(/\bmoving\b/);
      await page.close();
    } finally {
      for (const dir of dirs) dir.cleanup();
    }
  });

  test('Up/Down keeps keyboard focus on the arrow', async ({
    extensionContext, extensionId, sm,
  }) => {
    const dirs = Array.from({ length: 6 }, () => ScriptsDir.create());
    try {
      const { page, ids, sections, moved } =
        await openScrolledCollections(extensionContext, extensionId, sm, dirs);
      const up = moved.locator('.move-up');
      await up.focus();
      for (const expectedIndex of [3, 2, 1]) {
        await page.keyboard.press('Enter');
        await expect(sections.nth(expectedIndex)).toHaveAttribute('data-collection-id', ids[4]);
        await expect(up).toBeFocused();
      }
      // At the top, Up is disabled, so its Down arrow takes focus.
      await page.keyboard.press('Enter');
      await expect(sections.nth(0)).toHaveAttribute('data-collection-id', ids[4]);
      await expect(moved.locator('.move-down')).toBeFocused();
      await page.close();
    } finally {
      for (const dir of dirs) dir.cleanup();
    }
  });

  test('per-script toggle disables matching for that script', async ({
    extensionContext, extensionId, fixtureServer, sm,
  }) => {
    scriptsDir.write({
      relativePath: 'mark.user.js',
      meta: { name: 'Mark', match: [`${fixtureServer.baseUrl}/*`], runAt: 'document-end' },
      body: `document.title = 'marked';`,
    });
    const collection = await sm.addCollection(scriptsDir.path);
    await sm.syncNow();

    // Toggle the script OFF via the collections page.
    const optionsPage = await extensionContext.newPage();
    await optionsPage.goto(`chrome-extension://${extensionId}/collections.html`);
    const row = optionsPage.locator(`section.collection[data-collection-id="${collection!.id}"] tbody tr`).first();
    const checkbox = row.locator('.toggle input[type="checkbox"]');
    await expect(checkbox).toBeChecked();
    await checkbox.uncheck();

    // Wait for the storage write to settle, then force a sync so the
    // navigation that follows doesn't race the debounced re-register.
    await expect(async () => {
      const ws = await sm.getCollectionWithScripts(collection!.id);
      expect(ws!.scripts[0].enabled).toBe(false);
    }).toPass();
    await sm.syncNow();

    // Navigate to the fixture page; the script should NOT inject.
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveTitle('target');
    await page.close();
    await optionsPage.close();
  });
});
