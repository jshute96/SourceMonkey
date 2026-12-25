// The script page's Status row: its color, and the reason shown after
// any status but OK.

import { test, expect } from '../fixtures/extension';
import { UserscriptServer, userscriptText } from '../fixtures/userscript-server';

test.describe('status row message', () => {
  let server: UserscriptServer;
  test.beforeEach(async () => { server = await UserscriptServer.start(); });
  test.afterEach(async () => { await server.stop(); });

  test('follows the log, in the color of the status', async ({ sm, extensionContext, extensionId }) => {
    server.setRoute('/app.user.js', userscriptText('App'));
    const collection = await sm.addCollection(`${server.baseUrl}/app.user.js`);
    const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${scriptId}`);
    const status = page.locator('.meta-status');
    await expect(status).toHaveText('OK');
    await expect(status).toHaveCSS('color', 'rgb(22, 101, 52)');

    const log = (level: 'info' | 'warning' | 'error', message: string) =>
      sm.appendScriptLog(scriptId, { level, source: 'script-wrapper', tabId: 1, message });
    await log('warning', 'first warning');
    await expect(status).toHaveText('WARNING: first warning');
    await expect(status.locator('a')).toHaveAttribute('title', 'Click to open the log');
    await expect(status).toHaveCSS('color', 'rgb(182, 114, 0)');

    // The level stays the same, so only the Log's own change can
    // bring the newer message in.
    await log('warning', 'second warning');
    await expect(status).toHaveText('WARNING: second warning');

    // An entry that changes nothing in the row leaves it in place, with
    // its focus.
    await status.locator('a').focus();
    await log('info', 'just talking');
    await page.evaluate((id) => new Promise<void>((resolve) => {
      const check = async () => {
        const got = await chrome.storage.session.get(`log:${id}`);
        const entries = got[`log:${id}`] as { message: string }[];
        if (entries.some((e) => e.message === 'just talking')) setTimeout(resolve, 100);
        else setTimeout(() => void check(), 20);
      };
      void check();
    }), scriptId);
    await expect(status.locator('a')).toBeFocused();

    await log('error', 'TypeError: boom\n    at app.user.js:3:1');
    await expect(status).toHaveText('ERROR: TypeError: boom');
    await expect(status).toHaveCSS('color', 'rgb(187, 0, 0)');

    // A later warning doesn't replace the error, and a reload reads the
    // same message from storage.
    await log('warning', 'third warning');
    await page.reload();
    await expect(status).toHaveText('ERROR: TypeError: boom');
    await page.close();
  });

  test('INVALID shows why the script cannot run', async ({ sm, extensionContext, extensionId }) => {
    server.setRoute('/bad.user.js', userscriptText('Bad', ' function ( {'));
    const collection = await sm.addCollection(`${server.baseUrl}/bad.user.js`);
    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];
    expect(script.status).toBe('invalid');
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${script.id}`);
    const status = page.locator('.meta-status');
    await expect(status).toContainText(`INVALID: ${script.errorMessage}`);
    await expect(status).toHaveCSS('color', 'rgb(187, 0, 0)');
    await expect(page.locator('#message')).toBeEmpty();
    // The location goes to the code, and the rest of the row to the Log.
    await status.locator('a.diagnostic-link').click();
    await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/^#bad\.user\.js:\d+/);
    await status.locator('a[href="#Log"]').click();
    await expect(page.locator('#tabs .tab.active')).toHaveText('Log');
    await page.close();
  });
});
