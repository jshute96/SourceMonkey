// E2E coverage for the gm-menu userscript example.
//
// Manager-agnostic. Most tests assert the page-side mirror (the
// `#registered` <ul>) the userscript maintains for the page itself.
// The test of unregistering by name reads the manager's own popup,
// since the page can't see whether the command is gone. The
// SourceMonkey-side fire path is covered separately in
// `tests/e2e/gm-menu.spec.ts`.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, IN_FIREFOX } from '../../../tests/fixtures/manager';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test.describe('examples / gm-menu', () => {
  test('register by name, unregister by returned ID: each Register gets a new id; Unregister peels them off LIFO', async ({
    extensionContext, fixtureServer, setup,
  }) => {
    // VM keys menu commands by `opts.id || caption`, so registering
    // the same caption three times replaces one entry instead of
    // stacking three. This test is entirely about that stacking, so
    // there's nothing left to assert once it's gone. See
    // docs/cross-manager-test-results.md.
    test.skip(setup.manager === 'violentmonkey', 'VM keys menu commands by caption, so same-name registrations collapse');

    await setup.installScriptsFrom(__dirname);

    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/gm-menu/gm-menu.html`);
    await expect(page.locator('#runStatus')).toHaveText(/Userscript ran/);

    // Nothing registered on load.
    await expect(page.locator('#registered li.empty')).toHaveCount(1);

    // Three register clicks → three registrations with the same
    // caption, each with a unique generated id from
    // GM_registerMenuCommand. (The script's own list shows all three;
    // the manager's menu shows the caption once.)
    await page.locator('#btn-register-by-returned-id').click();
    await page.locator('#btn-register-by-returned-id').click();
    await page.locator('#btn-register-by-returned-id').click();
    await expect(page.locator('#registered li')).toHaveCount(3);
    const ids = await page.locator('#registered li').evaluateAll(
      (els) => els.map((li) => (li as HTMLLIElement).dataset.id),
    );
    expect(new Set(ids).size).toBe(3); // all distinct
    await expect(page.locator('#registered')).toContainText('Toggle Foo');

    // Unregister picks the most recent entry (LIFO). The first
    // unregister should remove the third id; the second should remove
    // the second id; etc.
    const beforeFirstRemove = ids.slice();
    await page.locator('#btn-unregister-by-returned-id').click();
    await expect(page.locator('#registered li')).toHaveCount(2);
    const afterFirst = await page.locator('#registered li').evaluateAll(
      (els) => els.map((li) => (li as HTMLLIElement).dataset.id),
    );
    expect(afterFirst).toEqual(beforeFirstRemove.slice(0, 2));

    // Second unregister: peels off the next-newest.
    await page.locator('#btn-unregister-by-returned-id').click();
    await expect(page.locator('#registered li')).toHaveCount(1);
    const afterSecond = await page.locator('#registered li').evaluateAll(
      (els) => els.map((li) => (li as HTMLLIElement).dataset.id),
    );
    expect(afterSecond).toEqual(beforeFirstRemove.slice(0, 1));

    // Third unregister empties the list.
    await page.locator('#btn-unregister-by-returned-id').click();
    await expect(page.locator('#registered li.empty')).toHaveCount(1);

    // Fourth unregister with nothing to remove: the userscript logs
    // that there's no id and stays silent on the GM side.
    await page.locator('#btn-unregister-by-returned-id').click();
    await expect(page.locator('#log')).toContainText('No "Toggle Foo" in the list');
    await expect(page.locator('#registered li.empty')).toHaveCount(1);

    await page.close();
  });

  test('register and unregister by fixed ID: re-register updates in place; double-unregister is a silent no-op', async ({
    extensionContext, fixtureServer, setup,
  }) => {
    await setup.installScriptsFrom(__dirname);

    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/gm-menu/gm-menu.html`);
    await expect(page.locator('#runStatus')).toHaveText(/Userscript ran/);

    // First register: one entry with the fixed id.
    await page.locator('#btn-register-by-fixed-id').click();
    await expect(page.locator('#registered li')).toHaveCount(1);
    await expect(page.locator('#registered li').first()).toContainText('id: bar-settings');

    // Second register with the same options.id → still one entry
    // (TM/VM update-in-place semantics).
    await page.locator('#btn-register-by-fixed-id').click();
    await page.locator('#btn-register-by-fixed-id').click();
    await expect(page.locator('#registered li')).toHaveCount(1);
    await expect(page.locator('#registered li').first()).toContainText('id: bar-settings');

    // Unregister removes the entry.
    await page.locator('#btn-unregister-by-fixed-id').click();
    await expect(page.locator('#registered li.empty')).toHaveCount(1);

    // Second unregister with nothing registered: silent no-op. The
    // userscript exercises this by calling GM_unregisterMenuCommand
    // anyway, and TM/VM/SM all accept the unknown id without throwing.
    await page.locator('#btn-unregister-by-fixed-id').click();
    await expect(page.locator('#log li', { hasText: 'GM_unregisterMenuCommand("bar-settings") returned' }))
      .toHaveCount(2);
    await expect(page.locator('#registered li.empty')).toHaveCount(1);

    await page.close();
  });

  test('register and unregister by name: the command leaves the menu (TM accepts only ids)', async ({
    extensionContext, fixtureServer, setup,
  }) => {
    test.skip(IN_FIREFOX, 'This needs CDP');
    await setup.installScriptsFrom(__dirname);

    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/gm-menu/gm-menu.html`);
    await expect(page.locator('#runStatus')).toHaveText(/Userscript ran/);

    // "Open Bar settings" stays registered. Seeing it shows the popup
    // has loaded its commands, so a missing one really is missing. It's
    // registered last, in case a popup adds them one at a time.
    //
    // "Pause Baz" is registered twice, since unregistering by name
    // should leave none.
    await page.locator('#btn-register-baz').click();
    await page.locator('#btn-register-baz').click();
    await page.locator('#btn-register-by-fixed-id').click();
    const before = await setup.openPopup(page);
    await expect(before.getByText('Open Bar settings', { exact: true })).toBeVisible();
    await expect(before.getByText('Pause Baz', { exact: true })).toBeVisible();
    await before.close();

    await page.locator('#btn-unregister-baz-by-name').click();
    await expect(page.locator('#log')).toContainText('GM_unregisterMenuCommand("Pause Baz") returned undefined');
    await expect(page.locator('#registered')).not.toContainText('Pause Baz');
    const after = await setup.openPopup(page);
    await expect(after.getByText('Open Bar settings', { exact: true })).toBeVisible();
    // Only the last check is expected to fail under TM. If TM starts to
    // accept names, Playwright reports this test as failed.
    test.fail(setup.manager === 'tampermonkey', 'TM accepts only the id, so the command stays');
    await expect(after.getByText('Pause Baz', { exact: true })).toHaveCount(0);
  });
});
