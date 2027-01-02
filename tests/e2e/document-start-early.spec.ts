// A `document-start` script runs ahead of the page's first inline
// <script>, by skipping the check-pending round trip where its answer
// can only be `run` (`canSkipDecision` in userscript-prelude.js). In a
// browser sm-dev marks, that takes a claimed tab vouching for the
// script's run (the skips there are sm-dev-claims.spec.ts's).

import { test, expect, IN_FIREFOX } from '../fixtures/extension';
import { ScriptsDir, renderUserscript } from '../fixtures/scripts-dir';
import { activeTabId } from '../fixtures/sw-api';
import { SM_DEV_MARKERS } from '../../lib/sm-dev-protocol.js';

test.describe('document-start runs before the page', () => {
  let scriptsDir: ScriptsDir;
  test.beforeEach(() => { scriptsDir = ScriptsDir.create(); });
  test.afterEach(() => { scriptsDir.cleanup(); });

  for (const grant of [['none'], ['GM_info']]) {
    test(`ahead of an inline head script (@grant ${grant[0]})`, async ({ extensionContext, fixtureServer, sm }) => {
      scriptsDir.write({
        relativePath: 'early.user.js',
        meta: { name: 'Early', match: [`${fixtureServer.baseUrl}/*`], runAt: 'document-start', grant },
        body: `document.documentElement.dataset.early = 'script';`,
      });
      await sm.addCollection(scriptsDir.path);
      await sm.syncNow();
      const page = await extensionContext.newPage();
      // Several loads: the race this guards against is timing-dependent.
      for (let i = 0; i < 3; i++) {
        await page.goto(`${fixtureServer.baseUrl}/early-inline.html?n=${i}`);
        expect(await page.evaluate(() => document.documentElement.dataset.pageSaw)).toBe('script');
      }
    });
  }

  // Before the parser reaches <head>, `document.head` is null. Scripts
  // see <html> in its place until then, so `document.head.appendChild`
  // works, and the real <head> lands after what they added.
  for (const [grant, injectInto] of [['none', undefined], ['GM_info', undefined], ['GM_info', 'content']] as const) {
    test(`document.head stands in as <html> until the real one exists (@grant ${grant}${injectInto ? `, @inject-into ${injectInto}` : ''})`, async ({ extensionContext, fixtureServer, sm }) => {
      scriptsDir.write({
        relativePath: 'head.user.js',
        meta: { name: 'Head', match: [`${fixtureServer.baseUrl}/*`], runAt: 'document-start', grant: [grant], injectInto },
        body: [
          `document.documentElement.dataset.headWas = document.head.tagName;`,
          `const s = document.createElement('style');`,
          `s.id = 'sm-early-style';`,
          `s.textContent = 'body { --sm-early: yes; }';`,
          `document.head.appendChild(s);`,
          // Checked from the script's own world, which for
          // @inject-into content isn't the one page.evaluate sees.
          `document.addEventListener('DOMContentLoaded', () => {`,
          `  document.documentElement.dataset.ownHead = String(!!Object.getOwnPropertyDescriptor(document, 'head'));`,
          `});`,
        ].join('\n'),
      });
      await sm.addCollection(scriptsDir.path);
      await sm.syncNow();
      const page = await extensionContext.newPage();
      await page.goto(`${fixtureServer.baseUrl}/early-inline.html`);
      const seen = await page.evaluate(() => ({
        headWas: document.documentElement.dataset.headWas,
        head: document.head?.tagName,
        ownHead: document.documentElement.dataset.ownHead,
        styleParent: document.getElementById('sm-early-style')?.parentElement?.tagName,
        applied: getComputedStyle(document.body).getPropertyValue('--sm-early').trim(),
        pageTitle: document.title,
      }));
      expect(seen).toEqual({
        headWas: 'HTML', head: 'HEAD', ownHead: 'false', styleParent: 'HTML', applied: 'yes', pageTitle: 'early inline',
      });
    });
  }

  test('an SVG document, which never has a <head>, gets no stand-in', async ({ extensionContext, fixtureServer, sm }) => {
    scriptsDir.write({
      relativePath: 'svg-head.user.js',
      meta: { name: 'SVG head', match: [`${fixtureServer.baseUrl}/*`], runAt: 'document-start', grant: ['none'] },
      body: `document.documentElement.setAttribute('data-head', String(document.head));`,
    });
    await sm.addCollection(scriptsDir.path);
    await sm.syncNow();
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/wide-icon.svg`);
    await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-head'))).toBe('null');
    expect(await page.evaluate(() => Object.getOwnPropertyDescriptor(document, 'head'))).toBeUndefined();
  });

});

test.describe('document-start runs before the page, in an sm-dev browser', () => {
  test.beforeEach(({ smDevMarked }) => smDevMarked);

  test('a run\'s own script, in a tab vouching for its run', async ({ extensionContext, fixtureServer, sm, getServiceWorker }) => {
    test.skip(IN_FIREFOX, 'sm-dev drives Chromium only');
    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.baseUrl}/blank.html`);
    await sm.claimTab(await activeTabId(getServiceWorker), 'R1', 60_000);
    // The marker a run puts in its claimed tab (`setVouch` in
    // src/harness/extension-link.ts).
    const cdp = await extensionContext.newCDPSession(page);
    await cdp.send('Page.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.addEventListener(${JSON.stringify(`${SM_DEV_MARKERS.vouchPrefix}R1`)}, (e) => e.preventDefault());`,
      worldName: 'sourcemonkey-sm-dev',
    });
    const pushed = await sm.writeRunScript({
      run: 'R1',
      text: renderUserscript({
        relativePath: 'early.user.js',
        meta: { name: 'Early', match: [`${fixtureServer.baseUrl}/*`], runAt: 'document-start', grant: ['none'] },
        body: `document.documentElement.dataset.early = 'script';`,
      }),
    });
    expect(pushed.status).toBe('ok');
    for (let i = 0; i < 3; i++) {
      await page.goto(`${fixtureServer.baseUrl}/early-inline.html?n=${i}`);
      expect(await page.evaluate(() => document.documentElement.dataset.pageSaw)).toBe('script');
    }
    await cdp.detach();
    await sm.releaseRun('R1');
  });
});
