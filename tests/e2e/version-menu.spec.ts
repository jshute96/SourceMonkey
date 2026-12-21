// The versions button and menu (src/extension/version-menu.ts), in the
// toolbar popup and on the collections page, and the enable checkboxes
// of copies in a disabled collection. Design: docs/script-identity.md
// ("The versions menu").

import type { BrowserContext, Page } from '@playwright/test';

import { test, expect } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';
import { activeTabId, allScripts, waitForTabState, type SmApi } from '../fixtures/sw-api';

const MENU = '.version-menu';

async function openPopup(context: BrowserContext, extensionId: string, tabId: number): Promise<Page> {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tab=${tabId}`);
  await expect(popup.locator('body[data-ready="true"]')).toBeAttached();
  return popup;
}

// Each pill in the open menu shows its whole label inside its slot,
// and the slots are all one width, so the locations line up. The
// label's own width is measured against the room inside the pill's
// padding: `scrollWidth` doesn't count text that overflows a flex item.
// A pill too wide for its slot keeps its label but spills out over the
// open icon, so the pill is measured against its slot too.
async function expectPillsFit(page: Page): Promise<void> {
  const pills = await page.locator(`${MENU} .vm-pill`).evaluateAll((els) => els.map((p) => {
    const range = document.createRange();
    range.selectNodeContents(p);
    const cs = getComputedStyle(p);
    return {
      label: p.textContent,
      text: range.getBoundingClientRect().width,
      room: p.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
      pill: p.getBoundingClientRect().width,
      slot: p.parentElement!.getBoundingClientRect().width,
    };
  }));
  expect(pills.length).toBeGreaterThan(0);
  for (const p of pills) {
    expect(p.text, p.label ?? '').toBeLessThanOrEqual(p.room);
    expect(p.pill, p.label ?? '').toBeLessThanOrEqual(p.slot);
  }
  const widths = await page.locator(`${MENU} .vm-pill-slot`).evaluateAll(
    (slots) => slots.map((el) => el.getBoundingClientRect().width),
  );
  expect(new Set(widths).size).toBe(1);
}

async function collectionsPage(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/collections.html`);
  await page.waitForSelector('tbody .toggle input');
  return page;
}

test.describe('versions menu', () => {
  let dirs: ScriptsDir[];
  test.beforeEach(() => { dirs = []; });
  test.afterEach(() => { for (const d of dirs) d.cleanup(); });

  function dir(): ScriptsDir {
    const d = ScriptsDir.create();
    dirs.push(d);
    return d;
  }

  // Two collections, each with a copy of Shared (A's 1.0 on, B's 2.0
  // off), and a script with one copy.
  async function setup(sm: SmApi, base: string): Promise<{ a: string; b: string; one: string; two: string }> {
    const match = [`${base}/*`];
    const a = dir();
    a.write({ relativePath: 'alpha.user.js', meta: { name: 'Alpha', match }, body: `` });
    a.write({ relativePath: 'shared.user.js', meta: { name: 'Shared', match, extra: ['// @namespace   ns', '// @version     1.0'] }, body: `` });
    const b = dir();
    b.write({ relativePath: 'shared.user.js', meta: { name: 'Shared', match, extra: ['// @namespace   ns', '// @version     2.0'] }, body: `` });
    const ca = (await sm.addCollection(a.path))!;
    const cb = (await sm.addCollection(b.path))!;
    const scripts = await allScripts(sm);
    const id = (coll: string) => scripts.find((s) => s.collectionId === coll && s.relativePath === 'shared.user.js')!.id;
    await sm.setScriptEnabled(id(ca.id), true);
    await sm.setScriptEnabled(id(cb.id), false);
    await sm.syncNow();
    return { a: ca.id, b: cb.id, one: id(ca.id), two: id(cb.id) };
  }

  const enabledOf = async (sm: SmApi, id: string) => (await allScripts(sm)).find((s) => s.id === id)!.enabled !== false;

  test('the popup menu picks another copy, and a reload runs only that one', async ({
    extensionContext, fixtureServer, sm, getServiceWorker, extensionId,
  }) => {
    const { one, two } = await setup(sm, fixtureServer.baseUrl);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const tabId = await activeTabId(getServiceWorker);
    await waitForTabState(sm, tabId, (s) => s.rows.includes('Shared | OK'), 'Shared ran');

    const popup = await openPopup(extensionContext, extensionId, tabId);
    // Only the script with two copies gets the button.
    await expect(popup.locator('.row', { hasText: 'Alpha' }).locator('button.versions-btn')).toHaveCount(0);
    const btn = popup.locator(`.row[data-script-id="${one}"] button.versions-btn`);
    await expect(btn).toHaveText('2');
    await expect(btn).toHaveAttribute('title', 'Choose which version to enable');

    await btn.click();
    const menu = popup.locator(MENU);
    await expect(menu.locator('.vm-title')).toHaveText('Enable another version');
    await expect(menu.locator('.vm-group')).toHaveCount(2);
    await expect(menu.locator('.vm-collection-name').first()).toHaveAttribute('title', 'Open collection');
    const rowOne = menu.locator(`.vm-row[data-script-id="${one}"]`);
    const rowTwo = menu.locator(`.vm-row[data-script-id="${two}"]`);
    await expect(rowOne).toHaveAttribute('aria-checked', 'true');
    await expect(rowOne.locator('.vm-version')).toHaveText('1.0');
    await expect(rowOne.locator('.vm-pill')).toHaveText('Running');
    await expect(rowOne.locator('.vm-pill')).toHaveAttribute('title', /\nClick to open the script log\.$/);
    await expect(rowTwo).toHaveAttribute('aria-checked', 'false');
    await expect(rowTwo.locator('.vm-pill')).toHaveCount(0);
    // Opened by mouse, no row shows its open icon until hovered.
    await expect(rowOne.locator('.vm-open')).toBeHidden();
    await rowOne.hover();
    await expect(rowOne.locator('.vm-open')).toBeVisible();

    await rowTwo.locator('.vm-location').click();
    await expect(menu).toHaveCount(0);
    await expect.poll(() => enabledOf(sm, two)).toBe(true);
    expect(await enabledOf(sm, one)).toBe(false);
    await expect(popup.locator('.banner-row.reload')).toHaveCount(1);
    await popup.close();

    // Reopened before the reload: both copies, the old still running.
    const again = await openPopup(extensionContext, extensionId, tabId);
    await expect(again.locator(`.row[data-script-id="${one}"] .pill`)).toHaveText('Still running');
    await expect(again.locator(`.row[data-script-id="${two}"] .pill`)).toHaveText('Reload to run');
    // The menu shows the same pills, the popup's longest labels, whole
    // and one width.
    await again.locator(`.row[data-script-id="${one}"] button.versions-btn`).click();
    await expect(again.locator(`${MENU} .vm-pill`)).toHaveText(['Still running', 'Reload to run']);
    await expectPillsFit(again);
    await again.keyboard.press('Escape');
    await expect(again.locator(MENU)).toHaveCount(0);

    // The banner's Reload places the rows afresh: the old copy, no
    // longer running, drops out without reopening the popup.
    await again.locator('.banner-row.reload button').click();
    await waitForTabState(sm, tabId, (s) => s.rows.includes('Shared | OK'), 'Shared ran again');
    await expect(again.locator(`.row[data-script-id="${two}"] .pill`)).toHaveText('Running');
    await expect(again.locator(`.row[data-script-id="${one}"]`)).toHaveCount(0);
    await again.close();
    await page.close();
  });

  test('the popup\'s versions buttons line up, with or without a pill', async ({
    extensionContext, fixtureServer, sm, getServiceWorker, extensionId,
  }) => {
    const match = [`${fixtureServer.baseUrl}/*`];
    const ids: string[] = [];
    for (const v of ['1.0', '2.0']) {
      const d = dir();
      d.write({ relativePath: 'on.user.js', meta: { name: 'On', match, extra: [`// @version     ${v}`] }, body: `` });
      d.write({ relativePath: 'off.user.js', meta: { name: 'Off', match, extra: [`// @version     ${v}`] }, body: `` });
      ids.push((await sm.addCollection(d.path))!.id);
    }
    for (const s of await allScripts(sm)) {
      await sm.setScriptEnabled(s.id, s.collectionId === ids[0] && s.relativePath === 'on.user.js');
    }
    await sm.syncNow();
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const tabId = await activeTabId(getServiceWorker);
    await waitForTabState(sm, tabId, (s) => s.rows.includes('On | OK'), 'On ran');

    const popup = await openPopup(extensionContext, extensionId, tabId);
    const x = (name: string) => popup.locator('.row', { hasText: name }).locator('button.versions-btn')
      .evaluate((b) => Math.round(b.getBoundingClientRect().right));
    await expect(popup.locator('.row', { hasText: 'Off' }).locator('.pill')).toHaveCount(0);
    expect(await x('Off')).toBe(await x('On'));
    await popup.close();
    await page.close();
  });

  test('ctrl-click toggles one copy and keeps the menu open; Escape and outside clicks close it', async ({
    extensionContext, fixtureServer, sm, getServiceWorker, extensionId,
  }) => {
    const { one, two } = await setup(sm, fixtureServer.baseUrl);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const tabId = await activeTabId(getServiceWorker);
    await waitForTabState(sm, tabId, (s) => s.rows.includes('Shared | OK'), 'Shared ran');

    const popup = await openPopup(extensionContext, extensionId, tabId);
    const btn = popup.locator(`.row[data-script-id="${one}"] button.versions-btn`);
    await btn.click();
    const menu = popup.locator(MENU);
    await menu.locator(`.vm-row[data-script-id="${two}"]`).click({ modifiers: ['ControlOrMeta'] });
    await expect.poll(() => enabledOf(sm, two)).toBe(true);
    expect(await enabledOf(sm, one)).toBe(true);
    await expect(menu).toBeVisible();
    await expect(menu.locator('.vm-note')).toHaveText('2 versions are enabled. Choosing one turns the others off.');

    // Escape closes it and puts focus back on the button.
    await popup.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(popup.locator(`.row[data-script-id="${one}"] button.versions-btn`)).toBeFocused();

    // The keyboard picks too: Enter on the focused row.
    await popup.locator(`.row[data-script-id="${one}"] button.versions-btn`).click();
    await expect(menu).toBeVisible();
    await popup.keyboard.press('ArrowDown');
    await expect(menu.locator(`.vm-row[data-script-id="${two}"]`)).toBeFocused();

    // A click outside closes it.
    await popup.locator('.page-header').click({ position: { x: 5, y: 5 } });
    await expect(menu).toHaveCount(0);
    await popup.close();
    await page.close();
  });

  test('picking a copy in a disabled collection turns the running copy off', async ({
    extensionContext, fixtureServer, sm, getServiceWorker, extensionId,
  }) => {
    const { b, one, two } = await setup(sm, fixtureServer.baseUrl);
    await sm.setCollectionEnabled(b, false);
    await sm.syncNow();
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const tabId = await activeTabId(getServiceWorker);
    await waitForTabState(sm, tabId, (s) => s.rows.includes('Shared | OK'), 'Shared ran');

    const popup = await openPopup(extensionContext, extensionId, tabId);
    await popup.locator(`.row[data-script-id="${one}"] button.versions-btn`).click();
    const group = popup.locator(`${MENU} .vm-group.off`);
    await expect(group.locator('.vm-off-note')).toHaveText('Collection is disabled');
    await group.locator(`.vm-row[data-script-id="${two}"]`).click();
    await expect.poll(() => enabledOf(sm, two)).toBe(true);
    expect(await enabledOf(sm, one)).toBe(false);
    await popup.close();
    await page.close();
  });

  test('a long version is cut short, with the whole version in its tooltip', async ({
    extensionContext, fixtureServer, sm, extensionId,
  }) => {
    const match = [`${fixtureServer.baseUrl}/*`];
    const LONG = '2026.12.12-beta.4+build.817';
    const a = dir();
    a.write({ relativePath: 'shared.user.js', meta: { name: 'Shared', match, extra: ['// @namespace   ns', '// @version     1.0'] }, body: `` });
    const b = dir();
    b.write({ relativePath: 'shared.user.js', meta: { name: 'Shared', match, extra: ['// @namespace   ns', `// @version     ${LONG}`] }, body: `` });
    await sm.addCollection(a.path);
    await sm.addCollection(b.path);
    await sm.syncNow();
    const page = await collectionsPage(extensionContext, extensionId);
    await page.locator('button.versions-btn').first().click();
    const versions = page.locator(`${MENU} .vm-version`);
    await expect(versions).toHaveText(['1.0', LONG]);
    await versions.nth(1).hover();
    await expect(versions.nth(1)).toHaveAttribute('title', LONG);
    // A version that fits has no tooltip.
    await versions.nth(0).hover();
    await expect(versions.nth(0)).toHaveAttribute('title', '');
    await page.close();
  });

  test('a copy with no @version shows No version, whole, even in bold', async ({
    extensionContext, fixtureServer, sm, extensionId,
  }) => {
    const match = [`${fixtureServer.baseUrl}/*`];
    const a = dir();
    a.write({ relativePath: 'shared.user.js', meta: { name: 'Shared', match, extra: ['// @namespace   ns', '// @version     1.0'] }, body: `` });
    const b = dir();
    b.write({ relativePath: 'shared.user.js', meta: { name: 'Shared', match, extra: ['// @namespace   ns'] }, body: `` });
    await sm.addCollection(a.path);
    // Added last, so the copy with no version is the one enabled: bold.
    await sm.addCollection(b.path);
    await sm.syncNow();
    const page = await collectionsPage(extensionContext, extensionId);
    await page.locator('button.versions-btn').first().click();
    const none = page.locator(`${MENU} .vm-row.on .vm-version`);
    await expect(none).toHaveText('No version');
    await expect(none).toHaveAttribute('title', 'This copy declares no @version');
    expect(await none.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    await page.close();
  });

  test('the collections page lists the copies in a versions column', async ({
    extensionContext, fixtureServer, sm, extensionId,
  }) => {
    const { b, one, two } = await setup(sm, fixtureServer.baseUrl);
    // A collection where no script has another copy.
    const c = dir();
    c.write({ relativePath: 'lonely.user.js', meta: { name: 'Lonely', match: [`${fixtureServer.baseUrl}/*`] }, body: `` });
    const lonely = (await sm.addCollection(c.path))!;
    await sm.syncNow();
    const page = await collectionsPage(extensionContext, extensionId);
    await expect(page.locator('th.versions-cell').first()).toHaveAttribute('aria-label', 'Versions');
    // No column there, heading included.
    await expect(page.locator(`section.collection[data-collection-id="${lonely.id}"] th.versions-cell`)).toBeHidden();
    await expect(page.locator('tr', { hasText: 'Alpha' }).locator('button.versions-btn')).toHaveCount(0);
    await expect(page.locator(`tr[data-script-id="${two}"] button.versions-btn`)).toHaveText('2');

    await page.locator(`tr[data-script-id="${two}"] button.versions-btn`).click();
    const menu = page.locator(MENU);
    await expect(menu.locator('.vm-row')).toHaveCount(2);
    // The collection name scrolls this page to that collection.
    await expect(menu.locator('.vm-collection-name').nth(1)).toHaveAttribute('href', `#collection-${b}`);
    await menu.locator(`.vm-row[data-script-id="${two}"]`).click();
    await expect(menu).toHaveCount(0);
    await expect(page.locator(`tr[data-script-id="${two}"] .toggle input`)).toBeChecked();
    await expect(page.locator(`tr[data-script-id="${one}"] .toggle input`)).not.toBeChecked();
    await page.close();
  });

  test('the collections page\'s menu leaves out the pill column with no pills, and fits a wide one', async ({
    extensionContext, fixtureServer, sm, getServiceWorker, extensionId,
  }) => {
    const { one, two } = await setup(sm, fixtureServer.baseUrl);
    const page = await collectionsPage(extensionContext, extensionId);
    const menu = page.locator(MENU);
    // Both copies are OK, so neither gets a pill or a slot for one.
    await page.locator(`tr[data-script-id="${one}"] button.versions-btn`).click();
    await expect(menu.locator('.vm-row')).toHaveCount(2);
    await expect(menu.locator('.vm-pill-slot')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    // A failed refresh on one copy: its pill shows the whole label, and
    // the other row keeps an empty slot of the same width.
    const sw = await getServiceWorker();
    await sw.evaluate(async (id: string) => {
      const key = `script:${id}`;
      const row = (await chrome.storage.local.get(key))[key] as Record<string, unknown>;
      await (self as unknown as { SourceMonkey: { seedStorage(items: Record<string, unknown>): Promise<void> } })
        .SourceMonkey.seedStorage({ [key]: { ...row, refreshError: 'The file could not be read' } });
    }, two);
    await expect(page.locator(`tr[data-script-id="${two}"]`)).toContainText('REFRESH FAILED');
    await page.locator(`tr[data-script-id="${one}"] button.versions-btn`).click();
    const pill = menu.locator(`.vm-row[data-script-id="${two}"] .vm-pill`);
    await expect(pill).toHaveText('REFRESH FAILED');
    await expect(menu.locator('.vm-pill-slot')).toHaveCount(2);
    await expectPillsFit(page);
    await page.close();
  });

  test('a disabled collection\'s checkboxes still work, and only the versions list reaches past it', async ({
    extensionContext, fixtureServer, sm, extensionId,
  }) => {
    const { b, one, two } = await setup(sm, fixtureServer.baseUrl);
    await sm.setCollectionEnabled(b, false);
    await sm.syncNow();

    // The collections page's box.
    const page = await collectionsPage(extensionContext, extensionId);
    const box = page.locator(`tr[data-script-id="${two}"] .toggle input`);
    await expect(box).toBeEnabled();
    await expect(page.locator(`tr[data-script-id="${two}"] .toggle`))
      .toHaveAttribute('title', 'Enable this script\nScript will not run because its collection is disabled');
    // A collection view's box changes only that collection: the running
    // copy stays on.
    await box.check();
    await expect.poll(() => enabledOf(sm, two)).toBe(true);
    expect(await enabledOf(sm, one)).toBe(true);

    // "Enable all" there works too, by the same rule.
    await sm.setScriptEnabled(two, false);
    await sm.syncNow();
    await page.reload();
    const bulk = page.locator(`section.collection[data-collection-id="${b}"] .bulk-toggle`);
    await expect(bulk).toBeEnabled();
    await bulk.click();
    await expect.poll(() => enabledOf(sm, two)).toBe(true);
    expect(await enabledOf(sm, one)).toBe(true);

    // The versions menu lists every copy, so a pick from a disabled
    // collection turns the others off.
    await sm.setScriptEnabled(two, false);
    await sm.syncNow();
    await page.reload();
    await page.locator(`tr[data-script-id="${one}"] button.versions-btn`).click();
    await page.locator(`${MENU} .vm-row[data-script-id="${two}"]`).click();
    await expect.poll(() => enabledOf(sm, one)).toBe(false);
    expect(await enabledOf(sm, two)).toBe(true);
    await page.close();

    // The script page's Other versions panel lists every copy too.
    await sm.setScriptEnabled(one, true);
    await sm.setScriptEnabled(two, false);
    await sm.syncNow();
    const viewer = await extensionContext.newPage();
    await viewer.goto(`chrome-extension://${extensionId}/userscript.html?script=${encodeURIComponent(one)}`);
    const panelBox = viewer.locator(`#other-versions tr[data-script-id="${two}"] input[type=checkbox]`);
    await expect(panelBox).toBeEnabled();
    await panelBox.check();
    await expect.poll(() => enabledOf(sm, one)).toBe(false);
    expect(await enabledOf(sm, two)).toBe(true);
    await viewer.close();
  });
});
