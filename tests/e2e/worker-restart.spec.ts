// What a page set up has to survive Chrome stopping the idle worker
// (docs/worker-restart.md). Each test stops the real worker on
// chrome://serviceworker-internals, so the new one starts with empty
// memory, as it does after 30 idle seconds.

import { test, expect } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';
import { activeTabId, waitFor } from '../fixtures/sw-api';
import { stopServiceWorker, wakeServiceWorker } from '../fixtures/worker-stop';

test.describe('after the worker is stopped', () => {
  let scriptsDir: ScriptsDir;
  test.beforeEach(() => { scriptsDir = ScriptsDir.create(); });
  test.afterEach(() => { scriptsDir.cleanup(); });

  test('menu commands are still listed and still run', async ({
    extensionContext, fixtureServer, sm, getServiceWorker, extensionId,
  }) => {
    scriptsDir.write({
      relativePath: 'menu.user.js',
      meta: {
        name: 'MenuScript',
        match: [`${fixtureServer.baseUrl}/target.html`],
        runAt: 'document-end',
        grant: ['GM_registerMenuCommand'],
      },
      body: `GM_registerMenuCommand('Open settings', () => { document.body.dataset.fired = 'yes'; });`,
    });
    await sm.addCollection(scriptsDir.path);
    await sm.syncNow();

    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const tabId = await activeTabId(getServiceWorker);
    await waitFor(() => sm.getActionContextMenu(tabId), (g) => g.length === 1, { label: 'command registered' });

    await stopServiceWorker(extensionContext, extensionId);
    await wakeServiceWorker(extensionContext, `${fixtureServer.baseUrl}/other.html`);

    const groups = await sm.getActionContextMenu(tabId);
    expect(groups.map((g) => g.commands.map((c) => c.name))).toEqual([['Open settings']]);
    expect(await sm.fireActionContextMenuItem(tabId, groups[0]!.scriptId, groups[0]!.commands[0]!.commandId))
      .toEqual({ ok: true });
    await expect(page.locator('body')).toHaveAttribute('data-fired', 'yes');
    await page.close();
  });

  test('a page that navigates while the worker is stopped loses the old page\'s commands', async ({
    extensionContext, fixtureServer, sm, getServiceWorker, extensionId,
  }) => {
    // Matches only the first page, so the second registers nothing that
    // would replace the old commands: only the navigation's clear can.
    scriptsDir.write({
      relativePath: 'menu.user.js',
      meta: {
        name: 'MenuScript',
        match: [`${fixtureServer.baseUrl}/target.html`],
        runAt: 'document-end',
        grant: ['GM_registerMenuCommand'],
      },
      body: `GM_registerMenuCommand('Open settings', () => {});`,
    });
    await sm.addCollection(scriptsDir.path);
    await sm.syncNow();

    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const tabId = await activeTabId(getServiceWorker);
    await waitFor(() => sm.getActionContextMenu(tabId), (g) => g.length === 1, { label: 'command registered' });

    // The navigation is what starts the next worker, and its handler
    // clears the tab once the stored commands are back.
    await stopServiceWorker(extensionContext, extensionId);
    await page.goto(`${fixtureServer.baseUrl}/other.html`);
    await waitFor(() => sm.getActionContextMenu(tabId), (g) => g.length === 0, { label: 'old commands cleared' });
    await page.close();
  });

  test('a notification click reaches the page', async ({
    extensionContext, fixtureServer, sm, extensionId,
  }) => {
    scriptsDir.write({
      relativePath: 'notify.user.js',
      meta: {
        name: 'Notify',
        match: [`${fixtureServer.baseUrl}/target.html`],
        runAt: 'document-end',
        grant: ['GM_notification'],
      },
      body: `
        Promise.resolve(GM_notification({ text: 'hi', onclick: () => { document.body.dataset.clicked = 'yes'; } }))
          .then((id) => { document.body.dataset.notification = id; });
      `,
    });
    await sm.addCollection(scriptsDir.path);
    await sm.syncNow();

    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page.locator('body')).toHaveAttribute('data-notification', /.+/);
    const id = (await page.locator('body').getAttribute('data-notification'))!;

    await stopServiceWorker(extensionContext, extensionId);
    await wakeServiceWorker(extensionContext, `${fixtureServer.baseUrl}/other.html`);

    expect(await sm.clickNotification(id)).toBe(true);
    await expect(page.locator('body')).toHaveAttribute('data-clicked', 'yes');
    await page.close();
  });

  test('a notification timeout still closes it', async ({
    extensionContext, fixtureServer, sm, getServiceWorker, extensionId,
  }) => {
    scriptsDir.write({
      relativePath: 'notify.user.js',
      meta: {
        name: 'NotifyTimeout',
        match: [`${fixtureServer.baseUrl}/target.html`],
        runAt: 'document-end',
        grant: ['GM_notification'],
      },
      body: `
        Promise.resolve(GM_notification({ text: 'hi', timeout: 2000 }))
          .then((id) => { document.body.dataset.notification = id; });
      `,
    });
    await sm.addCollection(scriptsDir.path);
    await sm.syncNow();

    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page.locator('body')).toHaveAttribute('data-notification', /.+/);
    const id = (await page.locator('body').getAttribute('data-notification'))!;

    // Nothing but the timeout's alarm starts the next worker. Headless
    // Chrome doesn't report the close to the page (no onClosed), so the
    // test asks Chrome whether the notification is still showing.
    const showing = async () => (await getServiceWorker()).evaluate(
      () => new Promise<string[]>((r) => chrome.notifications.getAll((all) => r(Object.keys(all)))),
    );
    expect(await showing()).toContain(id);
    await stopServiceWorker(extensionContext, extensionId);
    await expect.poll(showing, { timeout: 15_000 }).not.toContain(id);
    await page.close();
  });

  test('a GM_openInTab handle still closes its tab and hears the close', async ({
    extensionContext, fixtureServer, sm, extensionId,
  }) => {
    scriptsDir.write({
      relativePath: 'open.user.js',
      meta: {
        name: 'OpenTab',
        match: [`${fixtureServer.baseUrl}/target.html`],
        runAt: 'document-end',
        grant: ['GM_openInTab'],
      },
      body: `
        const tab = GM_openInTab(${JSON.stringify(`${fixtureServer.baseUrl}/blank.html`)}, true);
        tab.onclose = () => { document.body.dataset.closed = 'yes'; };
        const btn = document.createElement('button');
        btn.id = 'close-it';
        btn.addEventListener('click', () => tab.close());
        document.body.appendChild(btn);
      `,
    });
    await sm.addCollection(scriptsDir.path);
    await sm.syncNow();

    const page = await extensionContext.newPage();
    const opened = extensionContext.waitForEvent('page', (p) => p.url().endsWith('/blank.html'));
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const openedPage = await opened;
    await openedPage.waitForLoadState('domcontentloaded');

    await stopServiceWorker(extensionContext, extensionId);
    await wakeServiceWorker(extensionContext, `${fixtureServer.baseUrl}/other.html`);

    const closed = openedPage.waitForEvent('close');
    await page.locator('#close-it').click();
    await closed;
    await expect(page.locator('body')).toHaveAttribute('data-closed', 'yes');
    await page.close();
  });

  test('a skip reload still skips a frame added afterwards', async ({
    extensionContext, fixtureServer, sm, getServiceWorker, extensionId,
  }) => {
    scriptsDir.write({
      relativePath: 'mark.user.js',
      meta: { name: 'Mark', match: [`${fixtureServer.baseUrl}/*`], runAt: 'document-end' },
      body: `document.documentElement.dataset.ran = 'yes';`,
    });
    await sm.addCollection(scriptsDir.path);
    await sm.syncNow();

    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const tabId = await activeTabId(getServiceWorker);
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.ran ?? null)).toBe('yes');
    await sm.reloadWithoutScripts(tabId);
    await expect.poll(() => page.evaluate(() => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type).catch(() => null))
      .toBe('reload');
    await page.waitForLoadState('load');
    expect(await page.evaluate(() => document.documentElement.dataset.ran ?? null)).toBeNull();

    await stopServiceWorker(extensionContext, extensionId);
    await wakeServiceWorker(extensionContext, `${fixtureServer.baseUrl}/other.html`);

    // The wake page ran the script, so it runs where it isn't skipped.
    await page.evaluate((src) => {
      const f = document.createElement('iframe');
      f.src = src;
      document.body.appendChild(f);
    }, `${fixtureServer.baseUrl}/blank.html`);
    const frame = await waitFor(
      async () => page.frames().find((f) => f.url().endsWith('/blank.html')) ?? null,
      (f) => f != null,
      { label: 'frame added' },
    );
    await frame!.waitForLoadState('load');
    // A skipped wrapper still asks the worker first; give it the time a
    // run would take.
    await page.waitForTimeout(1000);
    expect(await frame!.evaluate(() => document.documentElement.dataset.ran ?? null)).toBeNull();
    await page.close();
  });

  test('a skip reload ends with the next page, across two stops', async ({
    extensionContext, fixtureServer, sm, getServiceWorker, extensionId,
  }) => {
    scriptsDir.write({
      relativePath: 'mark.user.js',
      meta: { name: 'Mark', match: [`${fixtureServer.baseUrl}/*`], runAt: 'document-end' },
      body: `document.documentElement.dataset.ran = 'yes';`,
    });
    await sm.addCollection(scriptsDir.path);
    await sm.syncNow();

    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const tabId = await activeTabId(getServiceWorker);
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.ran ?? null)).toBe('yes');
    await sm.reloadWithoutScripts(tabId);
    await expect.poll(() => page.evaluate(() => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type).catch(() => null))
      .toBe('reload');

    // The navigation away is what starts the next worker: its commit
    // ends the skip before that worker has read the stored marker.
    await stopServiceWorker(extensionContext, extensionId);
    await page.goto(`${fixtureServer.baseUrl}/other.html`);
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.ran ?? null)).toBe('yes');

    await stopServiceWorker(extensionContext, extensionId);
    await wakeServiceWorker(extensionContext, `${fixtureServer.baseUrl}/blank.html`);
    await page.evaluate((src) => {
      const f = document.createElement('iframe');
      f.src = src;
      document.body.appendChild(f);
    }, `${fixtureServer.baseUrl}/blank.html`);
    const frame = await waitFor(
      async () => page.frames().find((f) => f.url().endsWith('/blank.html')) ?? null,
      (f) => f != null,
      { label: 'frame added' },
    );
    await expect.poll(() => frame!.evaluate(() => document.documentElement.dataset.ran ?? null)).toBe('yes');
    await page.close();
  });
});
