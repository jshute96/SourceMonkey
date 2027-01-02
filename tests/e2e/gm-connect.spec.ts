// End-to-end tests for `@connect` gating on GM_xmlhttpRequest.
//
// A request goes when a `@connect` rule covers its host
// (`*.subdomain`, `self`, a bare host; `*` is ignored) or it goes to the
// page's own origin. Any other http(s) host gets SourceMonkey's prompt, whose
// answer is kept per script (connect-prompt.ts, connect-grants.ts).
// The tests answer it in its window, by closing the window, or through
// the worker as sm-dev does.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';
import { UserscriptServer } from '../fixtures/userscript-server';
import { allScripts } from '../fixtures/sw-api';

// A script that requests `url` once per page load, and records how it
// went on the body: `data-sm-text` on load, `data-sm-err` on error.
function requestBody(url: string): string {
  return `
    GM_xmlhttpRequest({
      method: 'GET',
      url: ${JSON.stringify(url)},
      onload: (res) => { document.body.dataset.smText = res.responseText; },
      onerror: (e) => { document.body.dataset.smErr = String(e && e.error || ''); },
    });
  `;
}

// Click a prompt button. The worker closes the window as it takes the
// answer, which can land before Playwright's click finishes; that is
// the click working, not failing.
async function choose(prompt: Page, id: string): Promise<void> {
  await prompt.locator(`#${id}`).click().catch((err: Error) => {
    if (!prompt.isClosed() && !/closed/.test(err.message)) throw err;
  });
}

function promptWindow(context: BrowserContext): Promise<Page> {
  return context.waitForEvent('page', { predicate: (p) => p.url().includes('connect-prompt.html') });
}

test.describe('GM_xmlhttpRequest @connect gating', () => {
  let scriptsDir: ScriptsDir;
  let dataServer: UserscriptServer;

  test.beforeEach(async () => {
    scriptsDir = ScriptsDir.create();
    dataServer = await UserscriptServer.start();
  });
  test.afterEach(async () => {
    scriptsDir.cleanup();
    await dataServer.stop();
  });

  async function install(
    sm: { addCollection(p: string): Promise<unknown>; syncNow(): Promise<unknown> },
    fixtureUrl: string,
    body: string,
    connect?: string[],
  ): Promise<void> {
    scriptsDir.write({
      relativePath: 'a.user.js',
      meta: {
        name: 'ConnectTest',
        match: [`${fixtureUrl}/*`],
        runAt: 'document-end',
        grant: ['GM_xmlhttpRequest'],
        ...(connect ? { connect } : {}),
      },
      body,
    });
    await sm.addCollection(scriptsDir.path);
    await sm.syncNow();
  }

  test('an undeclared host opens the prompt; Allow lets it go and is remembered', async ({
    extensionContext, fixtureServer, sm,
  }) => {
    dataServer.setRoute('/x', 'body', { contentType: 'text/plain' });
    await install(sm, fixtureServer.baseUrl, requestBody(`${dataServer.baseUrl}/x?token=secret`));

    const prompted = promptWindow(extensionContext);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const prompt = await prompted;
    await expect(prompt.locator('.page-body p').first()).toHaveText('Script ConnectTest is requesting access to 127.0.0.1.');
    await expect(prompt.locator('#site')).toHaveAttribute('href', `${dataServer.baseUrl}/`);
    // The query string is left out of the request in the tooltip.
    await expect(prompt.locator('#site')).toHaveAttribute('title', `GET ${dataServer.baseUrl}/x`);
    const closed = prompt.waitForEvent('close');
    await choose(prompt, 'allow');
    await closed;
    await expect(page.locator('body')).toHaveAttribute('data-sm-text', 'body');

    // Remembered: a reload asks nothing and goes straight through.
    const scriptId = (await allScripts(sm))[0].id;
    expect(await sm.pendingConnectPrompts()).toEqual([]);
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-sm-text', 'body');
    expect(await sm.pendingConnectPrompts()).toEqual([]);
    const stored = await extensionContext.serviceWorkers()[0].evaluate(
      (key) => chrome.storage.local.get(key), `connectGrants:${scriptId}`);
    expect(stored[`connectGrants:${scriptId}`]).toEqual({ hosts: ['127.0.0.1'] });
    await page.close();
  });

  test('Deny fails the request, and later requests fail without asking', async ({
    extensionContext, fixtureServer, sm,
  }) => {
    dataServer.setRoute('/x', 'leaked', { contentType: 'text/plain' });
    await install(sm, fixtureServer.baseUrl, requestBody(`${dataServer.baseUrl}/x`), ['example.com']);

    const prompted = promptWindow(extensionContext);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const prompt = await prompted;
    await choose(prompt, 'deny');
    await expect(page.locator('body')).toHaveAttribute('data-sm-err', /Connecting to 127\.0\.0\.1 was denied for this script/);
    expect(await page.locator('body').getAttribute('data-sm-text')).toBeNull();

    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-sm-err', /was denied/);
    expect(await sm.pendingConnectPrompts()).toEqual([]);
    expect(dataServer.requestLog.filter((r) => r.path === '/x')).toHaveLength(0);
    await page.close();
  });

  test('Allow once, Cancel, or closing the window settle only the requests waiting; the next one asks again', async ({
    extensionContext, fixtureServer, sm,
  }) => {
    dataServer.setRoute('/x', 'body', { contentType: 'text/plain' });
    await install(sm, fixtureServer.baseUrl, requestBody(`${dataServer.baseUrl}/x`));

    let prompted = promptWindow(extensionContext);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await choose(await prompted, 'cancel');
    await expect(page.locator('body')).toHaveAttribute('data-sm-err', /permission prompt for connecting to 127\.0\.0\.1 was canceled/);

    prompted = promptWindow(extensionContext);
    await page.reload();
    await (await prompted).close();
    await expect(page.locator('body')).toHaveAttribute('data-sm-err', /was canceled/);

    // Nothing was kept: the next load asks again. Allow once lets that
    // request go, and keeps nothing either.
    prompted = promptWindow(extensionContext);
    await page.reload();
    await choose(await prompted, 'once');
    await expect(page.locator('body')).toHaveAttribute('data-sm-text', 'body');
    prompted = promptWindow(extensionContext);
    await page.reload();
    await choose(await prompted, 'allow');
    await expect(page.locator('body')).toHaveAttribute('data-sm-text', 'body');
    const scriptId = (await allScripts(sm))[0].id;
    const messages = (await sm.getScriptLog(scriptId)).filter((e) => e.source === 'gm-xhr').map((e) => `${e.level}: ${e.message}`);
    expect(messages).toEqual([
      `info: Opened permission request window for connection to 127.0.0.1 (GET ${dataServer.baseUrl}/x)`,
      'warning: Canceled the permission prompt about connecting to 127.0.0.1. The requests waiting on it were blocked, and the next one asks again.',
      `info: Opened permission request window for connection to 127.0.0.1 (GET ${dataServer.baseUrl}/x)`,
      'warning: The permission prompt about connecting to 127.0.0.1 was closed, which cancels it. The requests waiting on it were blocked, and the next one asks again.',
      `info: Opened permission request window for connection to 127.0.0.1 (GET ${dataServer.baseUrl}/x)`,
      'info: Allowed this script to connect to 127.0.0.1 once. The requests waiting on the permission prompt were sent, and the next one asks again.',
      `info: Opened permission request window for connection to 127.0.0.1 (GET ${dataServer.baseUrl}/x)`,
      'info: Allowed this script to connect to 127.0.0.1',
    ]);
    await page.close();
  });

  test('a denied site logs one warning per page load, however often the script retries', async ({
    extensionContext, fixtureServer, sm,
  }) => {
    dataServer.setRoute('/x', 'x', { contentType: 'text/plain' });
    await install(sm, fixtureServer.baseUrl, `
      let n = 0;
      const go = () => GM_xmlhttpRequest({
        url: '${dataServer.baseUrl}/x',
        onerror: () => { if (++n < 3) go(); else document.body.dataset.smDone = String(n); },
      });
      go();
    `);
    const prompted = promptWindow(extensionContext);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await choose(await prompted, 'deny');
    // Three requests, each refused in turn: slower than the default wait
    // on a loaded machine, and the count below is what's under test.
    await expect(page.locator('body')).toHaveAttribute('data-sm-done', '3', { timeout: 15_000 });
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-sm-done', '3', { timeout: 15_000 });
    const scriptId = (await allScripts(sm))[0].id;
    const warnings = (await sm.getScriptLog(scriptId))
      .filter((e) => e.source === 'gm-xhr' && e.message.startsWith('Blocked a request'));
    // The first load's two retries log once; the second load's three
    // requests log once more.
    expect(warnings).toHaveLength(2);
    expect(warnings[0].level).toBe('warning');
    await page.close();
  });

  test('Allow all sites covers other hosts too', async ({ extensionContext, fixtureServer, sm }) => {
    const otherHost = dataServer.baseUrl.replace('127.0.0.1', 'localhost');
    dataServer.setRoute('/x', 'first', { contentType: 'text/plain' });
    dataServer.setRoute('/y', 'second', { contentType: 'text/plain' });
    await install(sm, fixtureServer.baseUrl, `
      GM_xmlhttpRequest({
        url: '${dataServer.baseUrl}/x',
        onload: () => GM_xmlhttpRequest({
          url: '${otherHost}/y',
          onload: (res) => { document.body.dataset.smText = res.responseText; },
          onerror: (e) => { document.body.dataset.smErr = String(e && e.error || ''); },
        }),
      });
    `);

    const prompted = promptWindow(extensionContext);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await choose(await prompted, 'allow-all');
    await expect(page.locator('body')).toHaveAttribute('data-sm-text', 'second');
    expect(await sm.pendingConnectPrompts()).toEqual([]);
    await page.close();
  });

  test('Allow all sites keeps the settings of single sites, and answers only the prompts it covers', async ({
    extensionContext, fixtureServer, sm,
  }) => {
    await install(sm, fixtureServer.baseUrl, ['a.example.net', 'b.example.net', 'free.example.org'].map((host) => `
      GM_xmlhttpRequest({ url: 'http://${host}/', onerror: () => {} });`).join(''), ['self', 'a.example.net', 'b.example.net', 'c.example.net']);
    // None of these are to reach the network, allowed or not.
    await extensionContext.route(/example\.(net|org)/, (route) => route.abort());
    const id = (await allScripts(sm))[0].id;
    const key = `connectGrants:${id}`;
    // `self` covers none of the hosts asked about.
    const declared = { self: 'ask', 'a.example.net': 'ask', 'b.example.net': 'ask', 'c.example.net': 'deny' };
    await extensionContext.serviceWorkers()[0].evaluate(
      ([k, row]) => chrome.storage.local.set({ [k as string]: row }), [key, { hosts: [], denied: ['d.example.org'], declared }] as const);

    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const hosts = async () => (await sm.pendingConnectPrompts()).map((p) => p.host).sort();
    await expect.poll(hosts).toEqual(['a.example.net', 'b.example.net', 'free.example.org']);
    const first = (await sm.pendingConnectPrompts()).find((p) => p.host === 'a.example.net')!;
    await sm.answerConnectPrompt(first.promptId, 'allow-all');
    await expect.poll(hosts).toEqual(['b.example.net']);
    expect(await extensionContext.serviceWorkers()[0].evaluate(async (k) => (await chrome.storage.local.get(k))[k], key))
      .toEqual({ hosts: ['a.example.net'], denied: ['d.example.org'], allHosts: true, declared });
    await page.close();
  });

  test('requests to one host wait on a single prompt', async ({ extensionContext, fixtureServer, sm }) => {
    dataServer.setRoute('/x', 'x', { contentType: 'text/plain' });
    await install(sm, fixtureServer.baseUrl, `
      let done = 0;
      for (let i = 0; i < 3; i++) {
        GM_xmlhttpRequest({
          url: '${dataServer.baseUrl}/x',
          onload: () => { document.body.dataset.smDone = String(++done); },
        });
      }
    `);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect.poll(async () => (await sm.pendingConnectPrompts()).length).toBe(1);
    const [waiting] = await sm.pendingConnectPrompts();
    expect(waiting.host).toBe('127.0.0.1');
    expect(await sm.answerConnectPrompt(waiting.promptId, 'allow')).toBe(true);
    await expect(page.locator('body')).toHaveAttribute('data-sm-done', '3');
    await page.close();
  });

  test('abort() while the prompt waits: the request never goes, and the prompt closes', async ({
    extensionContext, fixtureServer, sm,
  }) => {
    dataServer.setRoute('/x', 'x', { contentType: 'text/plain' });
    await install(sm, fixtureServer.baseUrl, `
      const req = GM_xmlhttpRequest({
        url: '${dataServer.baseUrl}/x',
        onabort: () => { document.body.dataset.smAborted = 'yes'; },
        onload: () => { document.body.dataset.smText = 'loaded'; },
      });
      window.addEventListener('sm-abort', () => req.abort());
    `);
    const prompted = promptWindow(extensionContext);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const prompt = await prompted;
    const closed = prompt.waitForEvent('close');
    await page.evaluate(() => window.dispatchEvent(new Event('sm-abort')));
    await expect(page.locator('body')).toHaveAttribute('data-sm-aborted', 'yes');
    // Nobody is waiting on it any more.
    await closed;
    await expect.poll(async () => (await sm.pendingConnectPrompts()).length).toBe(0);
    expect(dataServer.requestLog.filter((r) => r.path === '/x')).toHaveLength(0);
    expect(await page.locator('body').getAttribute('data-sm-text')).toBeNull();
    await page.close();
  });

  test('a script gets at most three prompts at once', async ({ extensionContext, fixtureServer, sm }) => {
    // Never fetched: each waits on its prompt, or fails before asking.
    await install(sm, fixtureServer.baseUrl, `
      for (const host of ['a', 'b', 'c', 'd']) {
        GM_xmlhttpRequest({
          url: 'http://' + host + '.invalid/x',
          onerror: (e) => { document.body.dataset['smErr' + host] = String(e && e.error || ''); },
        });
      }
    `);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page.locator('body')).toHaveAttribute(
      'data-sm-errd', /already asking about 3 other sites for this script, so this request to d\.invalid was blocked/);
    const waiting = await sm.pendingConnectPrompts();
    expect(waiting.map((p) => p.host).sort()).toEqual(['a.invalid', 'b.invalid', 'c.invalid']);
    for (const p of waiting) await sm.answerConnectPrompt(p.promptId, 'cancel');
    await page.close();
  });

  // Buttons that each send two requests to a host when clicked. With
  // `poll`, requests to the first host also go out on a timer, until a
  // click: ones no user action caused.
  const buttonsBody = (hosts: string[], poll = false): string => `
    let timer;
    const send = (host) => GM_xmlhttpRequest({
      url: 'http://' + host + '.invalid/x',
      onerror: (e) => {
        document.body.dataset.smErrors = (document.body.dataset.smErrors || '') + host + ': ' + String(e && e.error || '') + '|';
      },
    });
    if (${poll}) timer = setInterval(() => send(${JSON.stringify(hosts[0])}), 100);
    for (const host of ${JSON.stringify(hosts)}) {
      const button = document.createElement('button');
      button.id = 'send-' + host;
      button.textContent = host;
      button.addEventListener('click', () => { clearInterval(timer); send(host); send(host); });
      document.body.append(button);
    }
  `;
  // Headless Chrome reports all windows as focused, so say which are.
  const setWindowsFocused = (context: BrowserContext, focused: boolean): Promise<void> =>
    context.serviceWorkers()[0].evaluate((value) => {
      const scope = globalThis as unknown as { realWindowsGet?: (id: number) => Promise<chrome.windows.Window> };
      scope.realWindowsGet ??= chrome.windows.get.bind(chrome.windows) as (id: number) => Promise<chrome.windows.Window>;
      const real = scope.realWindowsGet;
      (chrome.windows as { get: unknown }).get = async (id: number) => ({ ...await real(id), focused: value });
    }, focused);
  // Count the windows raised since the last call. The first call starts
  // the count.
  const windowsRaised = (context: BrowserContext): Promise<number> =>
    context.serviceWorkers()[0].evaluate(() => {
      const scope = globalThis as unknown as { realWindowsUpdate?: typeof chrome.windows.update; raised?: number };
      if (!scope.realWindowsUpdate) {
        const real = scope.realWindowsUpdate = chrome.windows.update.bind(chrome.windows) as typeof chrome.windows.update;
        (chrome.windows as { update: unknown }).update = (id: number, info: chrome.windows.UpdateInfo) => {
          if (info.focused) scope.raised = (scope.raised ?? 0) + 1;
          return real(id, info);
        };
      }
      const raised = scope.raised ?? 0;
      scope.raised = 0;
      return raised;
    });
  const prompts = (context: BrowserContext): Page[] =>
    context.pages().filter((p) => p.url().includes('connect-prompt.html'));

  // The browser is shared with later tests, so put back what
  // `setWindowsFocused`, `windowsRaised` and `setPromptsOpenable`
  // replaced.
  test.afterEach(async ({ extensionContext }) => {
    await extensionContext.serviceWorkers()[0].evaluate(() => {
      const scope = globalThis as unknown as {
        realWindowsGet?: unknown; realWindowsCreate?: unknown; realWindowsUpdate?: unknown;
      };
      if (scope.realWindowsGet) (chrome.windows as { get: unknown }).get = scope.realWindowsGet;
      if (scope.realWindowsUpdate) (chrome.windows as { update: unknown }).update = scope.realWindowsUpdate;
      delete scope.realWindowsUpdate;
      if (scope.realWindowsCreate) (chrome.windows as { create: unknown }).create = scope.realWindowsCreate;
    });
  });
  const setPromptsOpenable = (context: BrowserContext, openable: boolean): Promise<void> =>
    context.serviceWorkers()[0].evaluate((value) => {
      const scope = globalThis as unknown as { realWindowsCreate?: unknown };
      scope.realWindowsCreate ??= chrome.windows.create.bind(chrome.windows);
      (chrome.windows as { create: unknown }).create = value
        ? scope.realWindowsCreate
        : async () => { throw new Error('no window today'); };
    }, openable);

  test('a prompt window that cannot open fails the request', async ({ extensionContext, fixtureServer, sm }) => {
    await install(sm, fixtureServer.baseUrl, requestBody('http://a.invalid/x'));
    await setPromptsOpenable(extensionContext, false);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page.locator('body')).toHaveAttribute('data-sm-err', /could not open its permission prompt .*: No window today/);
    expect(await sm.pendingConnectPrompts()).toEqual([]);
    await page.close();
  });

  test('a click reopens a prompt left waiting, and a request no click caused does not', async ({
    extensionContext, fixtureServer, sm,
  }) => {
    await install(sm, fixtureServer.baseUrl, buttonsBody(['a'], true));
    await setWindowsFocused(extensionContext, false);
    let prompted = promptWindow(extensionContext);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const first = await prompted;
    await first.waitForLoadState();
    const [waiting] = await sm.pendingConnectPrompts();
    await windowsRaised(extensionContext);
    // The timer's requests leave a prompt this old alone, even while
    // the user types.
    await sm.ageConnectPromptsForTests(60_000);
    await page.bringToFront();
    await page.keyboard.type('two words');
    await page.waitForTimeout(500);
    expect(prompts(extensionContext)).toEqual([first]);
    expect(await windowsRaised(extensionContext)).toBe(0);
    // Enter or a click while the prompt is new raises it. A click while
    // it has focus does nothing.
    // More than its age, so a slow run doesn't make it old again.
    await sm.ageConnectPromptsForTests(-120_000);
    await page.keyboard.press('Enter');
    await expect.poll(() => windowsRaised(extensionContext)).toBeGreaterThan(0);
    await page.locator('#send-a').click();
    await page.waitForTimeout(300);
    await windowsRaised(extensionContext);
    await page.locator('#send-a').click();
    await expect.poll(() => windowsRaised(extensionContext)).toBeGreaterThan(0);
    await page.waitForTimeout(300);
    await windowsRaised(extensionContext);
    await sm.ageConnectPromptsForTests(120_000);
    await setWindowsFocused(extensionContext, true);
    await page.locator('#send-a').click();
    await page.waitForTimeout(300);
    expect(prompts(extensionContext)).toEqual([first]);
    expect(await windowsRaised(extensionContext)).toBe(0);

    await setWindowsFocused(extensionContext, false);
    // When a new window can't open, the old one stays, and is raised.
    await setPromptsOpenable(extensionContext, false);
    await page.locator('#send-a').click();
    await page.waitForTimeout(300);
    expect(prompts(extensionContext)).toEqual([first]);
    expect(await windowsRaised(extensionContext)).toBeGreaterThan(0);
    expect(await page.locator('body').getAttribute('data-sm-errors')).toBeNull();
    await setPromptsOpenable(extensionContext, true);
    await sm.ageConnectPromptsForTests(60_000);

    prompted = promptWindow(extensionContext);
    const closed = first.waitForEvent('close');
    await page.locator('#send-a').click();
    const second = await prompted;
    await closed;
    // One new window for the click's two requests, for the same prompt,
    // and closing the old one canceled nothing.
    expect(prompts(extensionContext)).toEqual([second]);
    // The second request didn't raise the old window meanwhile.
    expect(await windowsRaised(extensionContext)).toBe(0);
    expect((await sm.pendingConnectPrompts()).map((p) => p.promptId)).toEqual([waiting.promptId]);
    expect(await page.locator('body').getAttribute('data-sm-errors')).toBeNull();
    // Closing the new one does cancel, and settles the requests from
    // before it opened too.
    await second.close();
    await expect.poll(async () => (await page.locator('body').getAttribute('data-sm-errors'))?.match(/was canceled/g)?.length ?? 0)
      .toBeGreaterThan(8);
    await page.close();
  });

  test('a menu command brings a waiting prompt back', async ({ extensionContext, fixtureServer, sm }) => {
    scriptsDir.write({
      relativePath: 'menu.user.js',
      meta: {
        name: 'MenuConnect',
        match: [`${fixtureServer.baseUrl}/*`],
        runAt: 'document-end',
        grant: ['GM_xmlhttpRequest', 'GM_registerMenuCommand'],
      },
      body: `
        const send = () => GM_xmlhttpRequest({ url: 'http://a.invalid/x' });
        GM_registerMenuCommand('Send', send);
        send();
      `,
    });
    await sm.addCollection(scriptsDir.path);
    await sm.syncNow();
    await setWindowsFocused(extensionContext, false);
    let prompted = promptWindow(extensionContext);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    const first = await prompted;
    await first.waitForLoadState();
    const [{ tabId }] = await sm.pendingConnectPrompts();
    await expect.poll(async () => (await sm.getActionContextMenu(tabId)).length).toBe(1);
    const [group] = await sm.getActionContextMenu(tabId);
    await sm.ageConnectPromptsForTests(60_000);

    prompted = promptWindow(extensionContext);
    const closed = first.waitForEvent('close');
    await sm.fireActionContextMenuItem(tabId, group.scriptId, group.commands[0].commandId);
    await prompted;
    await closed;
    await page.close();
  });

  test('with three prompts waiting, a click for a fourth site reopens the newest', async ({
    extensionContext, fixtureServer, sm,
  }) => {
    await install(sm, fixtureServer.baseUrl, buttonsBody(['a', 'b', 'c', 'd']));
    await setWindowsFocused(extensionContext, false);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    let newest!: Page;
    for (const host of ['a', 'b', 'c']) {
      const prompted = promptWindow(extensionContext);
      await page.locator(`#send-${host}`).click();
      newest = await prompted;
      await newest.waitForLoadState();
      await page.bringToFront();
    }
    await sm.ageConnectPromptsForTests(60_000);
    const prompted = promptWindow(extensionContext);
    const closed = newest.waitForEvent('close');
    await page.locator('#send-d').click();
    const reopened = await prompted;
    await closed;
    await expect(reopened.locator('#site')).toHaveText('c.invalid');
    await expect(page.locator('body')).toHaveAttribute('data-sm-errors', /d: .*already asking about 3 other sites/);
    expect(prompts(extensionContext)).toHaveLength(3);
    await page.close();
  });

  test('the page\'s own origin needs no @connect, and a relative URL resolves against the page', async ({
    extensionContext, fixtureServer, sm,
  }) => {
    await install(sm, fixtureServer.baseUrl, `
      GM_xmlhttpRequest({
        url: 'target.html',
        onload: (res) => { document.body.dataset.smFinal = res.finalUrl; document.body.dataset.smStatus = String(res.status); },
        onerror: (e) => { document.body.dataset.smErr = String(e && e.error || ''); },
      });
    `, ['example.com']);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page.locator('body')).toHaveAttribute('data-sm-status', '200');
    await expect(page.locator('body')).toHaveAttribute('data-sm-final', `${fixtureServer.baseUrl}/target.html`);
    expect(await sm.pendingConnectPrompts()).toEqual([]);
    await page.close();
  });

  test('matching @connect allows the request', async ({ extensionContext, fixtureServer, sm }) => {
    dataServer.setRoute('/ok', 'allowed', { contentType: 'text/plain' });
    await install(sm, fixtureServer.baseUrl, requestBody(`${dataServer.baseUrl}/ok`), ['127.0.0.1']);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page.locator('body')).toHaveAttribute('data-sm-text', 'allowed');
    await page.close();
  });

  test('@connect *.subdomain matches the host itself', async ({ extensionContext, fixtureServer, sm }) => {
    // Every test server is 127.0.0.1, so this checks the pattern
    // surface: 127.0.0.1 ends with `.0.0.1`, which `*.0.0.1` covers.
    dataServer.setRoute('/ok', 'allowed', { contentType: 'text/plain' });
    await install(sm, fixtureServer.baseUrl, requestBody(`${dataServer.baseUrl}/ok`), ['*.0.0.1']);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page.locator('body')).toHaveAttribute('data-sm-text', 'allowed');
    await page.close();
  });

  test('@connect * is ignored, so the host still asks', async ({ extensionContext, fixtureServer, sm }) => {
    dataServer.setRoute('/anywhere', 'wild', { contentType: 'text/plain' });
    await install(sm, fixtureServer.baseUrl, requestBody(`${dataServer.baseUrl}/anywhere`), ['*']);
    const prompted = promptWindow(extensionContext);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await choose(await prompted, 'once');
    await expect(page.locator('body')).toHaveAttribute('data-sm-text', 'wild');
    await page.close();
  });

  test('a redirect to an undeclared host asks too, and Deny leaks nothing', async ({
    extensionContext, fixtureServer, sm,
  }) => {
    // 127.0.0.1 is declared but 302s to `localhost` (also loopback, so
    // reachable), which isn't. Without the post-redirect check, fetch
    // would follow the redirect and hand the script the body.
    const otherHost = dataServer.baseUrl.replace('127.0.0.1', 'localhost');
    dataServer.setRoute('/secret', 'leaked-via-redirect', { contentType: 'text/plain' });
    dataServer.setRedirect('/redirect', `${otherHost}/secret`);
    await install(sm, fixtureServer.baseUrl, requestBody(`${dataServer.baseUrl}/redirect`), ['127.0.0.1']);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect.poll(async () => (await sm.pendingConnectPrompts()).map((p) => p.host)).toEqual(['localhost']);
    const [waiting] = await sm.pendingConnectPrompts();
    await sm.answerConnectPrompt(waiting.promptId, 'deny');
    await expect(page.locator('body')).toHaveAttribute('data-sm-err', /Connecting to localhost was denied/);
    expect(await page.locator('body').getAttribute('data-sm-text')).toBeNull();
    await page.close();
  });

  test('a prompt for a redirect does not count against the request\'s timeout', async ({
    extensionContext, fixtureServer, sm,
  }) => {
    const otherHost = dataServer.baseUrl.replace('127.0.0.1', 'localhost');
    dataServer.setRoute('/moved', 'moved-body', { contentType: 'text/plain' });
    dataServer.setRedirect('/redirect', `${otherHost}/moved`);
    await install(sm, fixtureServer.baseUrl, `
      GM_xmlhttpRequest({
        url: ${JSON.stringify(`${dataServer.baseUrl}/redirect`)},
        timeout: 1500,
        onload: (r) => { document.body.dataset.smText = r.responseText; },
        ontimeout: () => { document.body.dataset.smTimeout = '1'; },
      });
    `, ['127.0.0.1']);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect.poll(async () => (await sm.pendingConnectPrompts()).map((p) => p.host)).toEqual(['localhost']);
    // Longer than the timeout: the prompt stays, and so does the request.
    await page.waitForTimeout(2000);
    const [waiting] = await sm.pendingConnectPrompts();
    expect(waiting?.host).toBe('localhost');
    await sm.answerConnectPrompt(waiting.promptId, 'allow');
    await expect(page.locator('body')).toHaveAttribute('data-sm-text', 'moved-body');
    expect(await page.locator('body').getAttribute('data-sm-timeout')).toBeNull();
    await page.close();
  });

  test('the timeout runs again once a redirect\'s prompt is answered', async ({
    extensionContext, fixtureServer, sm,
  }) => {
    // Answers with headers and part of a body, and never finishes.
    const stuck = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.write('part');
    });
    await new Promise<void>((resolve) => { stuck.listen(0, '127.0.0.1', resolve); });
    try {
      dataServer.setRedirect('/redirect', `http://localhost:${(stuck.address() as AddressInfo).port}/stuck`);
      await install(sm, fixtureServer.baseUrl, `
        GM_xmlhttpRequest({
          url: ${JSON.stringify(`${dataServer.baseUrl}/redirect`)},
          timeout: 1500,
          onload: () => { document.body.dataset.smText = 'loaded'; },
          ontimeout: () => { document.body.dataset.smTimeout = '1'; },
        });
      `, ['127.0.0.1']);
      const page = await extensionContext.newPage();
      await page.goto(`${fixtureServer.baseUrl}/target.html`);
      await expect.poll(async () => (await sm.pendingConnectPrompts()).map((p) => p.host)).toEqual(['localhost']);
      const [waiting] = await sm.pendingConnectPrompts();
      await sm.answerConnectPrompt(waiting.promptId, 'allow');
      await expect(page.locator('body')).toHaveAttribute('data-sm-timeout', '1');
      expect(await page.locator('body').getAttribute('data-sm-text')).toBeNull();
      await page.close();
    } finally {
      stuck.closeAllConnections();
      stuck.close();
    }
  });

  test('a data: URL loads with no @connect and no prompt', async ({ extensionContext, fixtureServer, sm }) => {
    await install(sm, fixtureServer.baseUrl, requestBody('data:text/plain,hi'));
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page.locator('body')).toHaveAttribute('data-sm-text', 'hi');
    await page.close();
  });

  test('another kind of URL is refused, even with @connect *', async ({ extensionContext, fixtureServer, sm }) => {
    await install(sm, fixtureServer.baseUrl, requestBody('ftp://example.com/x'), ['*']);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page.locator('body')).toHaveAttribute('data-sm-err', /Requests to ftp: URLs are not supported/);
    await page.close();
  });

  test('a local file is refused, even with @connect *', async ({ extensionContext, fixtureServer, sm }) => {
    // The script's own file: one the extension can read, since it loaded
    // the script from it.
    const url = `${pathToFileURL(scriptsDir.path).href.replace(/\/$/, '')}/a.user.js`;
    await install(sm, fixtureServer.baseUrl, requestBody(url), ['*']);
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page.locator('body')).toHaveAttribute('data-sm-err', /Scripts are not allowed to read local files/);
    expect(await page.locator('body').getAttribute('data-sm-text')).toBeNull();
    await page.close();
  });

  const buttonState = (row: Locator, site: string) => row.locator('.connect-permission', { hasText: site })
    .locator('button[aria-pressed="true"]');
  const press = (row: Locator, site: string, name: string) => row.locator('.connect-permission', { hasText: site })
    .getByRole('button', { name, exact: true }).click();
  const networkRow = (page: Page) => page.locator('#header-summary dt:text-is("Network access") + dd');

  function storedGrants(context: BrowserContext, id: string): Promise<unknown> {
    return context.serviceWorkers()[0].evaluate(
      async (key) => (await chrome.storage.local.get(key))[key] ?? null, `connectGrants:${id}`);
  }

  test('the script page sets each site to Ask, Allow or Deny', async ({
    extensionContext, extensionId, fixtureServer, sm,
  }) => {
    dataServer.setRoute('/x', 'body', { contentType: 'text/plain' });
    await install(sm, fixtureServer.baseUrl, requestBody(`${dataServer.baseUrl}/x`), ['127.0.0.1', '*']);
    const id = (await allScripts(sm))[0].id;
    const viewer = await extensionContext.newPage();
    await viewer.goto(`chrome-extension://${extensionId}/userscript.html?script=${id}`);
    const row = networkRow(viewer);
    await expect(row.locator('.list-heading')).toHaveText(['Declared in @connect:']);
    await expect(buttonState(row, '127.0.0.1')).toHaveText('Allow');
    await expect(buttonState(row, 'All other sites')).toHaveText('Ask');
    await expect(row.getByTitle('Block connecting to this site')).toHaveCount(1);
    await expect(row.getByTitle('Block connecting to all other sites')).toHaveCount(1);

    // Deny: refused without asking. The button keeps the focus.
    await press(row, '127.0.0.1', 'Deny');
    await expect(buttonState(row, '127.0.0.1')).toHaveText('Deny');
    await expect(buttonState(row, '127.0.0.1')).toBeFocused();
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page.locator('body')).toHaveAttribute('data-sm-err', /Connecting to 127\.0\.0\.1 was denied/);
    expect(await sm.pendingConnectPrompts()).toEqual([]);

    // Ask: prompts though it's declared, and allowing it on the script's
    // page answers the prompt.
    await press(row, '127.0.0.1', 'Ask');
    await expect(buttonState(row, '127.0.0.1')).toHaveText('Ask');
    await page.reload();
    await expect.poll(async () => (await sm.pendingConnectPrompts()).length).toBe(1);
    await press(row, '127.0.0.1', 'Allow');
    await expect(page.locator('body')).toHaveAttribute('data-sm-text', 'body');
    expect(await sm.pendingConnectPrompts()).toEqual([]);
    // Back to the defaults, so nothing is stored.
    expect(await storedGrants(extensionContext, id)).toBeNull();
    await page.close();
    await viewer.close();
  });

  test('changing a permission leaves the heading and its icon alone', async ({
    extensionContext, extensionId, sm,
  }) => {
    scriptsDir.writeRaw('icon.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16"/></svg>');
    scriptsDir.write({
      relativePath: 'icon.user.js',
      meta: { name: 'Has icon', match: ['https://example.com/*'], connect: ['api.example.com'], extra: ['// @icon icon.svg'] },
      body: '',
    });
    await sm.addCollection(scriptsDir.path);
    await sm.syncNow();
    const id = (await allScripts(sm))[0].id;
    await extensionContext.route(/^https:/, (route) => route.abort());
    const viewer = await extensionContext.newPage();
    await viewer.goto(`chrome-extension://${extensionId}/userscript.html?script=${id}`);
    await expect(viewer.locator('#filename .site-icon img')).toHaveCount(1);
    await viewer.evaluate(() => {
      new MutationObserver(() => { document.body.dataset.headingChanged = 'true'; })
        .observe(document.getElementById('filename')!, { childList: true, subtree: true, attributes: true });
    });
    await press(networkRow(viewer), 'api.example.com', 'Deny');
    await expect(buttonState(networkRow(viewer), 'api.example.com')).toHaveText('Deny');
    await expect(viewer.locator('body')).not.toHaveAttribute('data-heading-changed');
    await viewer.close();
  });

  test('Deny for all other sites refuses an undeclared one without asking', async ({
    extensionContext, extensionId, fixtureServer, sm,
  }) => {
    await install(sm, fixtureServer.baseUrl, requestBody(`${dataServer.baseUrl}/x`), ['*']);
    const id = (await allScripts(sm))[0].id;
    const viewer = await extensionContext.newPage();
    await viewer.goto(`chrome-extension://${extensionId}/userscript.html?script=${id}`);
    // With no other site listed, it isn't "other".
    await expect(networkRow(viewer).locator('li')).toHaveText(['AskAllowDenyAll sites']);
    await expect(networkRow(viewer).getByTitle('Allow connecting to all sites without asking')).toHaveText('Allow');
    await press(networkRow(viewer), 'All sites', 'Deny');
    await expect(buttonState(networkRow(viewer), 'All sites')).toHaveText('Deny');
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect(page.locator('body')).toHaveAttribute('data-sm-err', /was denied/);
    expect(await sm.pendingConnectPrompts()).toEqual([]);
    await page.close();
    await viewer.close();
  });

  test('the script page lists undeclared sites the user answered about, and can change or remove them', async ({
    extensionContext, extensionId, sm,
  }) => {
    await install(sm, 'https://example.com', '', ['api.example.com']);
    const id = (await allScripts(sm))[0].id;
    // Favicon lookups: one for the allowed host, as a control that the
    // route sees them, and none for the denied one. The regex covers a
    // lookup that only names the host in its query, too, but not one
    // in Chrome's own favicon store.
    const contacted: string[] = [];
    await extensionContext.route(/^https?:.*((cdn|zoo)\.example\.net|tracker\.example\.org)/, (route) => {
      contacted.push(route.request().url());
      return route.abort();
    });
    expect(await sm.answerConnectPrompt('none', 'allow')).toBe(false);
    await extensionContext.serviceWorkers()[0].evaluate(async (key) => {
      await chrome.storage.local.set({ [key]: { hosts: ['zoo.example.net', 'cdn.example.net'], allHosts: true, denied: ['tracker.example.org'] } });
    }, `connectGrants:${id}`);

    const viewer = await extensionContext.newPage();
    await viewer.goto(`chrome-extension://${extensionId}/userscript.html?script=${id}`);
    const row = networkRow(viewer);
    await expect(row.locator('.list-heading')).toHaveText(['Declared in @connect:', 'Undeclared in @connect:']);
    await expect(row.locator('li')).toHaveText([
      'AskAllowDenyapi.example.com', 'AllowDenycdn.example.net', 'AllowDenytracker.example.org',
      'AllowDenyzoo.example.net', 'AllowDenyAll other sites',
    ]);
    await expect(row.locator('button[aria-pressed="true"]')).toHaveText(['Allow', 'Allow', 'Deny', 'Allow', 'Allow']);
    // The denied host is still linked, but keeps the globe.
    await expect(row.locator('.connect-permission', { hasText: 'tracker' }).locator('a.site-icon-inner'))
      .toHaveAttribute('href', 'https://tracker.example.org/');
    await expect.poll(() => contacted.some((u) => u.includes('cdn.example.net'))).toBe(true);
    expect(contacted.filter((u) => u.includes('tracker.example.org'))).toEqual([]);

    // Denying a site keeps an icon that's already cached, after a reload
    // too. The cached row is expired, so looking it up would fetch again.
    await extensionContext.serviceWorkers()[0].evaluate(async () => {
      const dataUrl = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
      await chrome.storage.local.set({ 'siteIcon:https://cdn.example.net': { dataUrl, fetchedAt: 1, v: 2 } });
    });
    await press(row, 'cdn.example.net', 'Deny');
    await expect(buttonState(row, 'cdn.example.net')).toHaveText('Deny');
    // The sites stay in order.
    await expect(row.locator('button[aria-pressed="true"]')).toHaveText(['Allow', 'Deny', 'Deny', 'Allow', 'Allow']);
    await expect(row.locator('li')).toContainText(['api.', 'cdn.', 'tracker.', 'zoo.', 'All other sites']);
    contacted.length = 0;
    await viewer.reload();
    await expect(row.locator('.connect-permission', { hasText: 'cdn.example.net' }).locator('.site-icon img')).toHaveCount(1);
    await expect(row.locator('.connect-permission', { hasText: 'tracker' }).locator('.site-icon img')).toHaveCount(0);
    expect(contacted.filter((u) => !u.includes('zoo.example.net'))).toEqual([]);
    for (const host of ['cdn.example.net', 'tracker.example.org', 'zoo.example.net']) {
      await press(row, host, `Remove the permission for ${host}`);
      await expect(row).not.toContainText(host);
    }
    await press(row, 'All other sites', 'Remove the permission for All other sites');
    await expect(row.locator('li')).toHaveText(['AskAllowDenyapi.example.com']);
    expect(await storedGrants(extensionContext, id)).toBeNull();
    await viewer.close();
  });

  test('a collection that is not trusted starts new sites as Ask, and a trusted one allows them', async ({
    extensionContext, extensionId, sm,
  }) => {
    const write = (name: string, connect: string[]) => scriptsDir.write({
      relativePath: `${name}.user.js`,
      meta: { name, match: ['https://example.com/*'], grant: ['GM_xmlhttpRequest'], connect },
      body: '',
    });
    const grantsOf = async (name: string) => storedGrants(extensionContext, (await allScripts(sm))
      .find((s) => s.relativePath === `${name}.user.js`)!.id);
    write('one', ['a.example.net']);
    const added = (await sm.addCollection(scriptsDir.path))!;
    write('one', ['a.example.net', 'b.example.net']);
    await sm.updateCollection(added.id, 'manual');
    expect(await grantsOf('one')).toBeNull();

    // The setting is on for a directory, and is turned off in its dialog.
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    const dialog = page.locator('dialog.collection-dialog');
    await page.locator(`section.collection[data-collection-id="${added.id}"] button.edit-collection`).click();
    const trust = dialog.getByLabel('Trust script updates in this collection');
    await expect(trust).toBeChecked();
    // Saving without changing it stores nothing, so the default still applies.
    const stored = () => page.evaluate(async (key) => (
      (await chrome.storage.local.get(key))[key] as { trustConnect?: boolean }).trustConnect ?? null, `collection:${added.id}`);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
    expect(await stored()).toBe(null);
    await page.locator(`section.collection[data-collection-id="${added.id}"] button.edit-collection`).click();
    await trust.uncheck();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
    expect(await stored()).toBe(false);

    write('one', ['a.example.net', 'b.example.net', 'c.example.net']);
    write('two', ['d.example.net']);
    await sm.updateCollection(added.id, 'manual');
    expect(await grantsOf('one')).toEqual({
      hosts: [], declared: { 'a.example.net': 'allow', 'b.example.net': 'allow', 'c.example.net': 'ask' },
    });
    expect(await grantsOf('two')).toEqual({ hosts: [], declared: { 'd.example.net': 'ask' } });
    await page.close();
  });

  test('a site an update adds starts as Ask, and is allowed for a new script', async ({
    extensionContext, extensionId, fixtureServer, sm,
  }) => {
    dataServer.setRoute('/x', 'body', { contentType: 'text/plain' });
    const body = requestBody(`${dataServer.baseUrl}/x`);
    await install(sm, fixtureServer.baseUrl, body, ['api.example.com']);
    const { id, collectionId } = (await allScripts(sm))[0];
    await sm.setCollectionOptions(collectionId, { trustConnect: false });
    scriptsDir.write({
      relativePath: 'a.user.js',
      meta: {
        name: 'ConnectTest', match: [`${fixtureServer.baseUrl}/*`], runAt: 'document-end',
        grant: ['GM_xmlhttpRequest'], connect: ['api.example.com', '127.0.0.1'],
      },
      body: `${body}\n// changed`,
    });
    await sm.updateCollection(collectionId, 'manual');
    await sm.syncNow();
    expect(await storedGrants(extensionContext, id)).toEqual({
      hosts: [], declared: { 'api.example.com': 'allow', '127.0.0.1': 'ask' },
    });
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/target.html`);
    await expect.poll(async () => (await sm.pendingConnectPrompts()).map((p) => p.host)).toEqual(['127.0.0.1']);
    const [waiting] = await sm.pendingConnectPrompts();
    await sm.answerConnectPrompt(waiting.promptId, 'allow');
    await expect(page.locator('body')).toHaveAttribute('data-sm-text', 'body');
    // The answer shows on the declared site, not as a second entry.
    const viewer = await extensionContext.newPage();
    await viewer.goto(`chrome-extension://${extensionId}/userscript.html?script=${id}#log`);
    await expect(networkRow(viewer).locator('li')).toHaveText([
      'AskAllowDenyapi.example.com', 'AskAllowDeny127.0.0.1']);
    await expect(buttonState(networkRow(viewer), '127.0.0.1')).toHaveText('Allow');
    await expect.poll(async () => JSON.stringify(await sm.getScriptLog(id)))
      .toContain('The new version adds @connect sites that need your permission: 127.0.0.1.');
    await page.close();
    await viewer.close();
  });

  test('the install page sets what a new script may connect to', async ({ extensionContext, extensionId, sm }) => {
    const source = (connect: string[], version: string) => [
      '// ==UserScript==', '// @name Installed', `// @version ${version}`, '// @match https://example.com/*',
      '// @grant GM_xmlhttpRequest', ...connect.map((c) => `// @connect ${c}`), '// ==/UserScript==', ''].join('\n');
    // The sites contacted for their favicons.
    const contacted = new Set<string>();
    await extensionContext.route(/^https:\/\/[a-d]\.example\.net\//, (route) => {
      contacted.add(new URL(route.request().url()).hostname);
      return route.abort();
    });
    dataServer.setRoute('/s.user.js', source(['a.example.net', 'b.example.net'], '1'), { contentType: 'text/javascript' });
    const url = `${dataServer.baseUrl}/s.user.js`;
    const preview = await extensionContext.newPage();
    const open = () => preview.goto(`chrome-extension://${extensionId}/userscript.html?preview=${encodeURIComponent(url)}`);
    await open();
    const row = networkRow(preview);
    await expect(row.locator('button[aria-pressed="true"]')).toHaveText(['Allow', 'Allow']);
    await press(row, 'b.example.net', 'Deny');
    await expect(buttonState(row, 'b.example.net')).toHaveText('Deny');
    // All are highlighted, whatever their state.
    await expect(row.locator('.connect-highlight')).toHaveText(['a.example.net', 'b.example.net']);
    await preview.locator('#install-btn').click();
    await preview.waitForURL(/script=/);
    const id = (await allScripts(sm))[0].id;
    expect(await storedGrants(extensionContext, id)).toEqual({
      hosts: [], declared: { 'a.example.net': 'allow', 'b.example.net': 'deny' },
    });

    // A newer version there: the known sites keep their Allow and Deny, and
    // the new ones are Ask. Updating takes the Allow chosen here, and
    // leaves the other new site as Ask.
    dataServer.setRoute('/s.user.js',
      source(['a.example.net', 'b.example.net', 'c.example.net', 'd.example.net'], '2'), { contentType: 'text/javascript' });
    await open();
    await expect(row.locator('button[aria-pressed="true"]')).toHaveText(['Allow', 'Deny', 'Ask', 'Ask']);
    // Allowing a site looks up its favicon. One left as Ask, drawn since
    // the page opened, isn't contacted.
    expect([...contacted]).not.toContain('c.example.net');
    await press(row, 'c.example.net', 'Allow');
    await expect.poll(() => [...contacted]).toContain('c.example.net');
    expect([...contacted]).not.toContain('d.example.net');
    await preview.locator('#other-versions').getByRole('button', { name: 'Update' }).first().click();
    await expect.poll(() => storedGrants(extensionContext, id)).toEqual({
      hosts: [],
      declared: { 'a.example.net': 'allow', 'b.example.net': 'deny', 'c.example.net': 'allow', 'd.example.net': 'ask' },
    });
    await preview.close();
  });
});
