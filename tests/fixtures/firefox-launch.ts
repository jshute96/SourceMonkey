// Runs the e2e suites in Firefox (`--project=firefox`), on the same
// Playwright API as in Chromium. See docs/firefox.md#testing.
//
// Playwright drives a release Firefox over WebDriver BiDi, but has no
// API to install an extension there or to run code in its background
// page. Both go through Playwright's own BiDi session here, which is an
// internal of the Playwright version in package.json.

import { firefox, type BrowserContext, type Page, type Worker } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { testFirefoxPath } from '../../scripts/firefox-test-browser.mjs';

const EXTENSION_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist-firefox');
// Firefox makes up the host of an extension's URLs for each profile.
// The tests fix it, so they can name pages before the install.
const FIREFOX_HOST = '5e7ec0de-0000-4000-8000-000000000001';

export function runsFirefox(): boolean {
  return process.env.SM_BROWSER === 'firefox';
}

interface BidiSession {
  send(method: string, params: unknown): Promise<any>;
}

function bidiSession(ctx: BrowserContext): BidiSession {
  const impl = (ctx as any)._connection.toImpl(ctx);
  return impl._browser._browserSession;
}

// The background page, as the specs use a service worker.
const backgrounds = new WeakMap<BrowserContext, Worker>();

// Each browser's console, newest last: errors in injected code show only there.
const consoles = new WeakMap<BrowserContext, () => Promise<string[]>>();
export function firefoxConsole(ctx: BrowserContext): Promise<string[]> {
  return consoles.get(ctx)?.() ?? Promise.resolve([]);
}

interface BrowserControls {
  stopBackground(): Promise<void>;
  allowUserScripts(on: boolean): Promise<void>;
}
const controls = new WeakMap<BrowserContext, BrowserControls>();
/** What Chrome's tests do on `chrome://` pages, done in the browser's own code. */
export function firefoxControls(ctx: BrowserContext): BrowserControls {
  return controls.get(ctx)!;
}

export function firefoxBackground(ctx: BrowserContext): Worker | undefined {
  return backgrounds.get(ctx);
}

export async function launchFirefoxContext(opts: { downloads?: { dir: string } } = {}): Promise<{ ctx: BrowserContext; close(): Promise<void> }> {
  const executablePath = await testFirefoxPath();
  if (!executablePath) throw new Error('The test Firefox is not downloaded yet. Run `node scripts/firefox-test-browser.mjs`');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sourcemonkey-firefox-'));
  const extensionId: string = JSON.parse(fs.readFileSync(path.join(EXTENSION_PATH, 'manifest.json'), 'utf8'))
    .browser_specific_settings.gecko.id;
  const ctx = await firefox.launchPersistentContext(profile, {
    channel: 'moz-firefox',
    executablePath,
    headless: true,
    args: ['--remote-allow-system-access'],
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' } as Record<string, string>,
    firefoxUserPrefs: {
      // Scrollbars that take up room, as headless Chromium's do.
      'widget.gtk.overlay-scrollbars.enabled': false,
      'layout.testing.overlay-scrollbars.always-visible': false,
      // Going back loads the page again. Playwright isn't told of a page
      // restored from this cache, and waits for it forever.
      'fission.bfcacheInParent': false,
      'browser.sessionhistory.max_total_viewers': 0,
      // Playwright's defaults differ from Firefox's own here, which hides
      // failures people would meet: a local page can read only its own
      // file, JSON has a viewer, and pop-ups are blocked.
      'security.fileuri.strict_origin_policy': true,
      'devtools.jsonview.enabled': true,
      'dom.disable_open_during_load': true,
      'extensions.webextensions.uuids': JSON.stringify({ [extensionId]: FIREFOX_HOST }),
      ...(opts.downloads ? { 'browser.download.folderList': 2, 'browser.download.dir': opts.downloads.dir } : {}),
    },
  });
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sourcemonkey-file-tab-'));
  const close = async (): Promise<void> => {
    await ctx.close();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    fs.rmSync(emptyDir, { recursive: true, force: true });
  };
  try {
    await setUp(ctx, extensionId, emptyDir);
  } catch (err) {
    await close();
    throw err;
  }
  return { ctx, close };
}

// An init script's source, run once the page has its `chrome`. Firefox
// runs init scripts in extension pages before that.
function onceChromeIsThere(script: Function, arg: unknown): string {
  return `(() => {
    const run = () => (${script})(${arg === undefined ? '' : JSON.stringify(arg)});
    if (location.protocol !== 'moz-extension:' || typeof chrome !== 'undefined') return void run();
    new MutationObserver((_records, observer) => {
      if (typeof chrome === 'undefined') return;
      observer.disconnect();
      run();
    }).observe(document, { childList: true, subtree: true });
  })()`;
}

// Waits for a new page's first navigation, or gives up in case it
// really is blank.
async function hasUrl(page: Page): Promise<void> {
  const deadline = Date.now() + 2000;
  while (page.url() === 'about:blank' && !page.isClosed() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
}

async function setUp(ctx: BrowserContext, extensionId: string, emptyDir: string): Promise<void> {
  const bidi = bidiSession(ctx);
  // Playwright gives each page its own window here. Chromium's are tabs
  // of one window, which the specs count on.
  const send = bidi.send.bind(bidi);
  bidi.send = (method, params) => send(method, method === 'browsingContext.create' ? { ...(params as object), type: 'tab' } : params);
  // The browser window's own page, where code runs with the browser's privileges.
  const tree = await bidi.send('browsingContext.getTree', { 'moz:scope': 'chrome' });
  const chromeContext: string = tree.contexts[0].context;
  const inBrowser = async (body: string): Promise<any> => {
    const r = await bidi.send('script.evaluate', {
      expression: `(async () => JSON.stringify(await (async () => { ${body} })()))()`,
      target: { context: chromeContext },
      awaitPromise: true,
    });
    if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
    return r.result.value === undefined ? undefined : JSON.parse(r.result.value);
  };

  consoles.set(ctx, () => inBrowser('return Services.console.getMessageArray().map((m) => String(m.message)).slice(-60);'));
  await bidi.send('webExtension.install', { extensionData: { type: 'path', path: EXTENSION_PATH } });
  const id = JSON.stringify(extensionId);
  // What a person grants on the extension's Permissions tab.
  await inBrowser(`
    const { ExtensionPermissions } = ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
    await ExtensionPermissions.add(${id}, { permissions: ['userScripts', 'internal:fileSchemeAllowed'], origins: [] },
      WebExtensionPolicy.getByID(${id}).extension);
  `);

  controls.set(ctx, {
    // As Firefox does after 30 idle seconds.
    stopBackground: async () => {
      await inBrowser(`
        const { extension } = WebExtensionPolicy.getByID(${id});
        await extension.terminateBackground({ disableResetIdleForTest: true });
      `);
    },
    allowUserScripts: async (on) => {
      await inBrowser(`
        const { ExtensionPermissions } = ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
        await ExtensionPermissions.${on ? 'add' : 'remove'}(${id}, { permissions: ['userScripts'], origins: [] },
          WebExtensionPolicy.getByID(${id}).extension);
      `);
    },
  });

  const evaluate = async (fn: unknown, arg?: unknown): Promise<unknown> => {
    const call = typeof fn === 'function' ? `(${fn})(${arg === undefined ? '' : JSON.stringify(arg)})` : String(fn);
    const code = `(async () => JSON.stringify({ v: await ${call} }))()`;
    const out = await inBrowser(`
      const { extension } = WebExtensionPolicy.getByID(${id});
      const deadline = Date.now() + 5000;
      let view;
      // The page is gone while Firefox has it suspended. Waking it loads a new one.
      while (!(view = [...extension.views].find((v) => v.viewType === 'background' && v.xulBrowser))) {
        if (Date.now() > deadline) throw new Error('The background page did not start');
        await extension.wakeupBackground?.();
        await new Promise((r) => setTimeout(r, 20));
      }
      const mm = view.xulBrowser.messageManager;
      if (!view.xulBrowser.smTestEval) {
        view.xulBrowser.smTestEval = true;
        // Runs in the background page's process. The sandbox shares the
        // page's globals, and isn't held to its content security policy.
        // One per page, so what a call leaves on \`globalThis\` is there
        // for the next.
        mm.loadFrameScript('data:,' + encodeURIComponent(\`
          let box, boxPage;
          addMessageListener('sm-test:eval', async ({ data: { id, code } }) => {
            let reply;
            try {
              if (boxPage !== content.document) {
                box = Cu.Sandbox(content, { sandboxPrototype: content, wantXrays: false });
                boxPage = content.document;
              }
              reply = { id, json: await Cu.evalInSandbox(code, box) };
            } catch (err) { reply = { id, error: String(err && err.message || err) }; }
            sendAsyncMessage('sm-test:reply', reply);
          });\`), false);
      }
      const call = Math.random();
      return await new Promise((resolve) => {
        const onReply = ({ data }) => {
          if (data.id !== call) return;
          mm.removeMessageListener('sm-test:reply', onReply);
          resolve(data);
        };
        mm.addMessageListener('sm-test:reply', onReply);
        mm.sendAsyncMessage('sm-test:eval', { id: call, code: ${JSON.stringify(code)} });
      });
    `);
    if (out.error !== undefined) throw new Error(out.error);
    return JSON.parse(out.json).v;
  };
  const background = {
    evaluate,
    url: () => `moz-extension://${FIREFOX_HOST}/extension/background.js`,
    on: () => background,
    off: () => background,
  };
  backgrounds.set(ctx, background as unknown as Worker);
  ctx.serviceWorkers = () => [background as unknown as Worker];

  // The module body has run once the test surface is there.
  const deadline = Date.now() + 10_000;
  while (!(await evaluate(() => typeof (self as any).SourceMonkey !== 'undefined'))) {
    if (Date.now() > deadline) throw new Error('The background page did not load');
    await new Promise((r) => setTimeout(r, 50));
  }

  // The install opens the collections page. The specs start without it.
  while (!(await evaluate(async () => {
    const tabs = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.TAB] });
    const opened = tabs.find((t) => t.documentUrl?.endsWith('/collections.html'));
    if (opened) await chrome.tabs.remove(opened.tabId);
    return !!opened;
  }))) {
    if (Date.now() > deadline) throw new Error('The collections page did not open after the install');
    await new Promise((r) => setTimeout(r, 50));
  }

  // The specs name extension pages by Chrome's scheme.
  const ours = (url: string): string => url.replace(/^chrome-extension:/, 'moz-extension:');
  const adapt = (page: Page): void => {
    const goto = page.goto.bind(page);
    page.goto = (url, options) => goto(ours(url), options);
    // A tab the extension opened can have loaded before Playwright
    // listens to it, so ask the page as well.
    const waitForLoadState = page.waitForLoadState.bind(page);
    page.waitForLoadState = async (state = 'load', options) => {
      if (state === 'networkidle') return waitForLoadState(state, options);
      const wanted = state === 'load' ? ['complete'] : ['interactive', 'complete'];
      let waiting = true;
      const asked = (async () => {
        while (waiting && !page.isClosed()) {
          if (page.url() !== 'about:blank'
            && wanted.includes(await page.evaluate(() => document.readyState).catch(() => ''))) return;
          await new Promise((r) => setTimeout(r, 50));
        }
      })();
      await Promise.race([waitForLoadState(state, options), asked]).finally(() => { waiting = false; });
    };
    const waitForURL = page.waitForURL.bind(page);
    page.waitForURL = (url, options) => waitForURL(typeof url === 'string' ? ours(url) : url, options);
    // Playwright centers an element before each click here. In Chromium
    // it scrolls only to one that isn't all on screen.
    const impl = (ctx as any)._connection.toImpl(page);
    const delegate = impl.delegate ?? impl._delegate;
    // A click can close its own page, which leaves this call unanswered.
    const up = delegate.rawMouse.up.bind(delegate.rawMouse);
    delegate.rawMouse.up = (...args: unknown[]) => up(...args).catch((err: unknown) => {
      if (!page.isClosed() && !impl.isClosed()) throw err;
    });
    const scrollTo = delegate.scrollRectIntoViewIfNeeded.bind(delegate);
    delegate.scrollRectIntoViewIfNeeded = async (handle: any, rect: unknown) => {
      const shown = await handle.evaluateInUtility(([, node]: [unknown, Element]) => new Promise((resolve) => {
        const observer = new IntersectionObserver(([entry]) => {
          observer.disconnect();
          resolve(entry.intersectionRatio >= 0.99);
        });
        observer.observe(node);
      }), null).catch(() => false);
      return shown === true ? 'done' : scrollTo(handle, rect);
    };
    const addInitScript = page.addInitScript.bind(page);
    page.addInitScript = ((script: unknown, arg?: unknown) =>
      addInitScript(typeof script === 'function' ? { content: onceChromeIsThere(script, arg) } : script as string)) as Page['addInitScript'];
  };
  // Firefox reports a tab again when it changes process.
  const browserImpl = (ctx as any)._connection.toImpl(ctx)._browser;
  const onCreated = browserImpl._onBrowsingContextCreated.bind(browserImpl);
  const session = browserImpl._browserSession;
  session.removeAllListeners('browsingContext.contextCreated');
  session.on('browsingContext.contextCreated', (event: any) => {
    // The background page's own frame, which comes without its parent.
    // Only a frame has a number for an id.
    if (!event.parent && /^\d+$/.test(event.context)) return;
    if (event.parent || !browserImpl._bidiPages.has(event.context)) onCreated(event);
  });
  // The predicate is asked once, when the page is reported. In Chromium
  // it has its URL by then.
  const waitForEvent = ctx.waitForEvent.bind(ctx) as (event: string, options?: unknown) => Promise<any>;
  ctx.waitForEvent = (async (event: string, options?: unknown) => {
    if (event !== 'page') return waitForEvent(event, options);
    const { predicate, timeout } = (typeof options === 'function' ? { predicate: options } : options ?? {}) as {
      predicate?: (p: Page) => boolean | Promise<boolean>; timeout?: number;
    };
    return waitForEvent('page', {
      ...(timeout !== undefined ? { timeout } : {}),
      predicate: async (page: Page) => {
        await hasUrl(page);
        return predicate ? predicate(page) : true;
      },
    });
  }) as BrowserContext['waitForEvent'];
  ctx.pages().forEach(adapt);
  ctx.on('page', adapt);
  // The specs' own listeners look at the URL too.
  const on = ctx.on.bind(ctx) as (event: string, listener: (...args: any[]) => unknown) => BrowserContext;
  ctx.on = ((event: string, listener: (...args: any[]) => unknown) => on(event, event !== 'page'
    ? listener
    : (page: Page) => void hasUrl(page).then(() => listener(page)))) as BrowserContext['on'];

  // SourceMonkey reads local files through a tab that shows one
  // (src/file-tab-reader.ts).
  const fileTab = await ctx.newPage();
  await fileTab.goto(pathToFileURL(emptyDir).href + '/');
}
