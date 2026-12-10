// The global switch that turns script injection off, from the toolbar popup
// and the collections page (src/extension/scripts-switch.ts). While it
// is off nothing runs on a page load, the badge is grey with the count
// of scripts that would run, and each collection and script keeps its
// own switch's value.

import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../fixtures/extension';
import { ScriptsDir, renderUserscript } from '../fixtures/scripts-dir';
import { activeTabId, allScripts, hasBadgeColor, waitForTabState } from '../fixtures/sw-api';

const GREEN = '#2e7d32';
const GREY = '#757575';

async function openPopup(context: BrowserContext, extensionId: string, tabId: number): Promise<Page> {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tab=${tabId}`);
  await expect(popup.locator('body[data-ready="true"]')).toBeAttached();
  return popup;
}

test.describe('the global switch', () => {
  let scriptsDir: ScriptsDir;
  test.beforeEach(() => { scriptsDir = ScriptsDir.create(); });
  test.afterEach(() => { scriptsDir.cleanup(); });

  function writeScript(base: string): void {
    scriptsDir.write({
      relativePath: 'late.user.js',
      meta: { name: 'Late', match: [`${base}/*`] },
      body: `document.title = 'late ran';`,
    });
  }

  test('the popup turns script injection off and back on', async ({
    extensionContext, fixtureServer, sm, getServiceWorker, extensionId,
  }) => {
    writeScript(fixtureServer.baseUrl);
    await sm.addCollection(scriptsDir.path);
    await sm.syncNow();
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page).toHaveTitle('late ran');
    const tabId = await activeTabId(getServiceWorker);
    await waitForTabState(sm, tabId, (s) => s.badgeText === '1' && hasBadgeColor(s, GREEN), 'green');

    const popup = await openPopup(extensionContext, extensionId, tabId);
    const allSwitch = popup.locator('#scripts-switch');
    await expect(allSwitch).toBeChecked();
    await allSwitch.uncheck();
    await expect(popup.locator('.banner-row.scripts-off')).toContainText('Script injection is off.');
    // Still running in the page until a reload.
    await expect(popup.locator('.row', { hasText: 'Late' }).locator('.pill')).toHaveText('Still running');
    await sm.syncNow();

    await page.reload();
    await expect(page).toHaveTitle('target');
    await waitForTabState(sm, tabId, (s) => s.badgeText === '1' && hasBadgeColor(s, GREY), 'grey with the count');
    await popup.reload();
    await expect(allSwitch).not.toBeChecked();
    // Still in Enabled, where its own switches put it.
    const row = popup.locator('section[data-section="enabled"] .row', { hasText: 'Late' });
    await expect(row.locator('.pill')).toHaveText('Not loaded');
    // The script's own box is still ticked, greyed.
    await expect(row.locator('input[type="checkbox"]')).toBeChecked();
    await expect(row).toHaveClass(/muted/);
    // So is its collection's switch.
    await expect(popup.locator('.group-head').getByRole('switch')).toBeChecked();

    // The banner's Turn on turns them back on; a reload runs the script.
    await popup.locator('.banner-row.scripts-off button').click();
    await expect(popup.locator('.banner-row.scripts-off')).toHaveCount(0);
    await expect(allSwitch).toBeChecked();
    await sm.syncNow();
    await page.reload();
    await expect(page).toHaveTitle('late ran');
    await waitForTabState(sm, tabId, (s) => s.badgeText === '1' && hasBadgeColor(s, GREEN), 'green again');
    await popup.close();
    await page.close();
  });

  test('the collections page turns script injection off, with a banner, and back on', async ({
    extensionContext, fixtureServer, sm, getServiceWorker, extensionId,
  }) => {
    writeScript(fixtureServer.baseUrl);
    await sm.addCollection(scriptsDir.path);
    await sm.syncNow();
    const collections = await extensionContext.newPage();
    await collections.goto(`chrome-extension://${extensionId}/collections.html`);
    const allSwitch = collections.locator('#scripts-switch');
    await expect(allSwitch).toBeChecked();
    await expect(collections.locator('#scripts-off-banner')).toBeHidden();

    await allSwitch.uncheck();
    await expect(collections.locator('#scripts-off-banner')).toBeVisible();
    await expect(collections.locator('body')).toHaveClass(/scripts-off/);
    // The collection keeps its own switch on.
    await expect(collections.locator('.collection-toggle').getByRole('switch')).toBeChecked();
    await sm.syncNow();

    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page).toHaveTitle('target');
    const tabId = await activeTabId(getServiceWorker);
    expect((await sm.getPopupView(tabId)).scriptsOff).toBe(true);

    await collections.bringToFront();
    await collections.locator('#scripts-on-button').click();
    await expect(collections.locator('#scripts-off-banner')).toBeHidden();
    await expect(allSwitch).toBeChecked();
    await sm.syncNow();
    await page.reload();
    await expect(page).toHaveTitle('late ran');
    await page.close();
    await collections.close();
  });

  test('sm-dev\'s scripts stop too, and manual runs still run, while script injection is off', async ({
    extensionContext, fixtureServer, sm, getServiceWorker, extensionId,
  }) => {
    writeScript(fixtureServer.baseUrl);
    scriptsDir.write({
      relativePath: 'manual.user.js',
      meta: { name: 'Manual', match: [`${fixtureServer.baseUrl}/*`], runAt: 'context-menu' },
      body: `document.body.dataset.manual = 'ran';`,
    });
    await sm.addCollection(scriptsDir.path);
    const run = 'R1-switch';
    const pushed = await sm.writeRunScript({
      run,
      text: renderUserscript({
        relativePath: 'scratch.user.js',
        meta: { name: 'Scratch', match: [`${fixtureServer.baseUrl}/*`] },
        body: `document.body.dataset.scratch = 'ran';`,
      }),
    });
    expect(pushed.status).toBe('ok');

    // Turned off from the collections page.
    const collections = await extensionContext.newPage();
    await collections.goto(`chrome-extension://${extensionId}/collections.html`);
    await collections.locator('#scripts-switch').uncheck();
    await expect(collections.locator('#scripts-off-banner')).toBeVisible();
    await sm.syncNow();

    // A scratch script runs only in a tab its run has claimed. Off, it
    // doesn't run there either.
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/blank.html`);
    await sm.claimTab(await activeTabId(getServiceWorker), run, 60_000);
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await page.waitForLoadState('load');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.body.dataset.scratch)).toBeUndefined();

    // A manual run, in a tab no run has claimed, where the collection's
    // own script stays off.
    const other = await extensionContext.newPage();
    await other.goto(`${fixtureServer.baseUrl}/target.html`);
    await other.waitForLoadState('load');
    await expect(other).toHaveTitle('target');
    const otherTab = await activeTabId(getServiceWorker);
    const manual = (await allScripts(sm)).find((s) => s.relativePath === 'manual.user.js');
    expect(await sm.runManualScript(otherTab, manual!.id)).toEqual({ ok: true });
    await expect.poll(() => other.evaluate(() => document.body.dataset.manual)).toBe('ran');
    await other.close();

    // Back on: the scratch script runs on the next load.
    await collections.locator('#scripts-switch').check();
    await expect(collections.locator('#scripts-off-banner')).toBeHidden();
    await sm.syncNow();
    await page.reload();
    await expect.poll(() => page.evaluate(() => document.body.dataset.scratch)).toBe('ran');
    await page.close();
    await collections.close();
  });
});
