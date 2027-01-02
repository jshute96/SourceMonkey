// End-to-end coverage of the `.user.js` capture for LOCAL files.
//
// The http(s) half lives in `install-capture.spec.ts`; this file covers
// only what `file://` adds:
//   - `webNavigation` fires for `file://` at all, so the capture works
//   - the preview can read a local file from an extension page
//   - Install lands in the file container under the same bare path the
//     collections page's path field produces, and Update works afterwards
//   - the bypass lets the user reach the file they meant to read
//
// Environment note: Chrome grants "Allow access to file URLs"
// unconditionally to extensions loaded with `--load-extension`, so the
// fixture always runs with it ON — writing `allow_file_access: false`
// into Preferences does not override it (verified). The
// file-access-OFF behavior is therefore a manual-test item, not
// something these tests can reach.
//
// Every test takes the `sm` fixture even when it never calls it: `sm`
// is what runs `resetAllState()` around each test.

import fs from 'node:fs';
import { test, expect, IN_FIREFOX } from '../fixtures/extension';
import { ScriptsDir, fileUrl } from '../fixtures/scripts-dir';
import { expectNoNewPreview, openCaptured, startCapturedNavigation, trackNewPreviews } from '../fixtures/capture-nav';
import { LOCATION_ROW } from '../fixtures/viewer-selectors';

const CAPTURE_KEY = 'smCaptureUserJsLinks';

const INSTALLED_VIEWER_URL = /userscript\.html\?script=/;

test.describe('.user.js capture for local files', () => {
  let dir: ScriptsDir;
  test.beforeEach(() => { dir = ScriptsDir.create(); });
  test.afterEach(() => { dir.cleanup(); });

  // Write a script and return both spellings of its location: the bare
  // filesystem path (what the collections page's field takes, and what the
  // store holds) and the `file://` URL (what a browser navigates to).
  function writeScript(name: string, scriptName: string, body = 'console.log("local");\n'): {
    path: string;
    url: string;
  } {
    const path = dir.write({
      relativePath: name,
      meta: { name: scriptName, match: ['https://example.com/*'] },
      body,
    });
    return { path, url: fileUrl(path) };
  }

  test('opening a local .user.js lands on the preview', async ({ extensionContext, sm }) => {
    const { url } = writeScript('hello.user.js', 'Hello From Disk');

    const source = await extensionContext.newPage();
    const page = await openCaptured(source, url);
    await source.close();

    // The clicked URL travels verbatim in `?preview=` — a bypass has to
    // be keyed on the URL the browser would actually navigate to.
    expect(new URL(page.url()).searchParams.get('preview')).toBe(url);
    // …but everything user-facing shows the bare path.
    await expect(page.locator(LOCATION_ROW)).toContainText('/hello.user.js');
    await expect(page.locator(LOCATION_ROW)).not.toContainText('file://');
    await expect(page.locator('#header-summary')).toContainText('Hello From Disk');
    await expect(page.locator('#content')).toContainText('==UserScript==');
    await expect(page.locator('#install-callout')).toBeVisible();
    await expect(page.locator('#install-target option:checked')).toHaveText('Scripts from local disk (new)');
    await expect(page.locator('#install-btn')).toBeEnabled();
    await page.close();
  });

  test('Install stores the bare path, and Update picks up an edit', async ({
    extensionContext, sm,
  }) => {
    const { path, url } = writeScript('hello.user.js', 'Hello From Disk');

    const source = await extensionContext.newPage();
    const page = await openCaptured(source, url);
    await source.close();
    await page.locator('#install-btn').click();
    await page.waitForURL(INSTALLED_VIEWER_URL);

    // Registered exactly as the collections page's path field would have:
    // into the local-file container, keyed by the absolute path.
    const collections = await sm.getCollections();
    expect(collections).toHaveLength(1);
    expect(collections[0].path).toBe('container:file');
    const withScripts = await sm.getCollectionWithScripts(collections[0].id);
    expect(withScripts!.scripts).toHaveLength(1);
    const script = withScripts!.scripts[0];
    expect(script.status).toBe('ok');
    expect(script.relativePath).toBe(path);
    expect(script.bodyText).toContain('console.log("local")');

    // A source that can never refresh would be worse than no install at
    // all, so prove the round trip: edit on disk, click Update, see it.
    dir.rewriteBody('hello.user.js', 'console.log("edited on disk");\n');
    await page.locator('#refresh-btn').click();
    await expect(page.locator('#content')).toContainText('edited on disk');
    const after = await sm.getCollectionWithScripts(collections[0].id);
    expect(after!.scripts[0].bodyText).toContain('edited on disk');
    await page.close();
  });

  test('a file already added by path is recognized as installed', async ({
    extensionContext, sm,
  }) => {
    // The collections page stores a bare path; the capture hands over a
    // `file://` URL. If the preview didn't collapse one to the other the
    // user would be offered Install and end up with two rows for one
    // file.
    const { path, url } = writeScript('hello.user.js', 'Hello From Disk');
    await sm.addCollection(path);
    await sm.syncNow();

    const source = await extensionContext.newPage();
    const page = await openCaptured(source, url);
    await source.close();

    await expect(page.locator('#banner-slot')).toContainText('already installed');
    // The table carries the copy's Update and its viewer link; the
    // offer row keeps the (now installed) default selected with Install
    // off, so no second row can come from a stray click.
    await expect(page.locator('#install-callout')).toBeHidden();
    await expect(page.locator('#other-versions td.col-actions button', { hasText: 'Update' })).toHaveCount(1);
    await expect(page.locator('#other-versions tr.is-offer button')).toBeDisabled();
    await page.close();
  });

  test('View raw source opens the local file itself, as http does', async ({
    extensionContext, sm,
  }) => {
    test.skip(IN_FIREFOX, 'Firefox lets no extension open a local file in a tab');
    const { url } = writeScript('hello.user.js', 'Hello From Disk');

    const source = await extensionContext.newPage();
    const page = await openCaptured(source, url);
    await source.close();

    const newPreviews = trackNewPreviews(extensionContext);
    const [rawPage] = await Promise.all([
      extensionContext.waitForEvent('page'),
      page.locator('#view-source-btn').click(),
    ]);

    // A real navigation to the `file://` URL, same as the http half of
    // this feature. Chrome renders it line-for-line as source text. The
    // bypass held: no second preview, and the tab stays on the file.
    await rawPage.waitForURL(url);
    await expectNoNewPreview(newPreviews, rawPage, url);
    const text = await rawPage.locator('body').innerText();
    expect(text).toContain('==UserScript==');
    expect(text.split('\n').length).toBeGreaterThan(3);
    // The preview stays open behind it.
    expect(page.url()).toContain('userscript.html?preview=');
    await rawPage.close();
    await page.close();
  });

  test('Continue to file bypasses the capture for a local non-userscript', async ({
    extensionContext, sm,
  }) => {
    test.skip(IN_FIREFOX, 'Firefox lets no extension open a local file in a tab');
    // The cost of capturing `file://`: a local file that merely ends in
    // `.user.js` gets hijacked. The way out has to actually work, or the
    // only escape would be turning the option off.
    const path = `${dir.path}/notes.user.js`;
    fs.writeFileSync(path, 'not a userscript at all\n');
    const url = fileUrl(path);

    const source = await extensionContext.newPage();
    const page = await openCaptured(source, url);
    await source.close();
    await expect(page.locator('#banner-slot')).toContainText('No // ==UserScript== metadata block');
    await expect(page.locator('#install-btn')).toBeHidden();
    await expect(page.locator('#continue-btn')).toHaveText('Continue to file');
    const newPreviews = trackNewPreviews(extensionContext);
    await page.locator('#continue-btn').click();

    // The browser renders the file as text, and the capture stood down:
    // no second preview, and the tab stays on the file.
    await page.waitForURL(url);
    await expectNoNewPreview(newPreviews, page, url);
    expect(await page.locator('body').innerText()).toContain('not a userscript');
    await page.close();
  });

  test('Firefox: no button offers to open the local file, and its tab stays open', async ({
    extensionContext, sm,
  }) => {
    test.skip(!IN_FIREFOX, 'Chrome can open it');
    const path = `${dir.path}/notes.user.js`;
    fs.writeFileSync(path, 'not a userscript at all\n');
    const source = await extensionContext.newPage();
    const page = await openCaptured(source, fileUrl(path));
    await expect(page.locator('#banner-slot')).toContainText('No // ==UserScript== metadata block');
    await expect(page.locator('#view-source-btn')).toBeHidden();
    await expect(page.locator('#continue-btn')).toBeHidden();
    // Longer than it takes to leave a captured script. The file's tab may
    // be the only one that can read local files.
    await page.waitForTimeout(1500);
    expect(source.isClosed()).toBe(false);
    await source.close();
    await page.close();
  });

  test('a row stored under the file:// spelling is still recognized', async ({
    extensionContext, getServiceWorker, sm,
  }) => {
    // Rows added before `addCollection` canonicalized `file://` inputs (and
    // any added by pasting a `file://` URL into the Add field) carry the
    // URL spelling. The already-installed check has to canonicalize the
    // STORED value too, or those users get offered a duplicate install.
    const { path, url } = writeScript('hello.user.js', 'Hello From Disk');
    await sm.addCollection(path);
    await sm.syncNow();
    const collections = await sm.getCollections();
    const before = await sm.getCollectionWithScripts(collections[0].id);
    // Rewrite the stored row to the old spelling. No test-surface call
    // for this on purpose — it's a shape production code no longer
    // writes, only reads.
    const sw = await getServiceWorker();
    await sw.evaluate(async ([id, oldSpelling]) => {
      const key = `script:${id}`;
      const got = await chrome.storage.local.get(key);
      got[key].relativePath = oldSpelling;
      await (self as unknown as { SourceMonkey: { seedStorage(items: Record<string, unknown>): Promise<void> } }).SourceMonkey.seedStorage({ [key]: got[key] });
    }, [before!.scripts[0].id, url]);

    const source = await extensionContext.newPage();
    const page = await openCaptured(source, url);
    await source.close();

    await expect(page.locator('#banner-slot')).toContainText('already installed');
    await expect(page.locator('#install-btn')).toBeHidden();
    await page.close();
  });

  test('View raw source falls back to the file itself when the fetch failed', async ({
    extensionContext, extensionId, sm,
  }) => {
    test.skip(IN_FIREFOX, 'Firefox lets no extension open a local file in a tab');
    // View raw source navigates whether or not the fetch landed. This
    // is the case where there is nothing to land on either, so it
    // proves the button doesn't quietly depend on a successful fetch —
    // and that the navigation still carries a bypass, or the new tab
    // is captured straight back into another preview.
    const missing = fileUrl(`${dir.path}/gone.user.js`);
    const page = await extensionContext.newPage();
    await page.goto(
      `chrome-extension://${extensionId}/userscript.html?preview=${encodeURIComponent(missing)}`,
    );
    await expect(page.locator('#message')).toContainText('Could not fetch this script');
    // A local read that failed asks whether the file-access toggle is
    // to blame, and here it isn't — the grant is on, the file is just
    // missing. The banner must stay away, or every typo'd path starts
    // telling the user to go change a setting that is already right.
    // (The toggle-OFF half of this is the manual check in
    // docs/testing.md — Chrome won't let a `--load-extension` build
    // turn the grant off.)
    await expect(page.locator('#banner-slot')).not.toContainText('File access is disabled');

    const newPreviews = trackNewPreviews(extensionContext);
    const [rawPage] = await Promise.all([
      extensionContext.waitForEvent('page'),
      page.locator('#view-source-btn').click(),
    ]);
    // Chrome can't render the missing file either, but the navigation
    // must carry a bypass: no second preview opens. The tab is left
    // wherever the browser lands on a missing file
    // (`chrome-error://chromewebdata/` today).
    await expectNoNewPreview(newPreviews, rawPage);
    await rawPage.close();
    await page.close();
  });

  test('the installed viewer\'s Location link opens the file, not a preview', async ({
    extensionContext, extensionId, sm,
  }) => {
    test.skip(IN_FIREFOX, 'Firefox lets no extension open a local file in a tab');
    // The installed row's Location href IS a `.user.js` URL, so a plain
    // navigation would be captured and land the user on a preview of
    // the script they are already looking at.
    const { path, url } = writeScript('hello.user.js', 'Hello From Disk');
    await sm.addCollection(path);
    await sm.syncNow();
    const collections = await sm.getCollections();
    const withScripts = await sm.getCollectionWithScripts(collections[0].id);

    const page = await extensionContext.newPage();
    await page.goto(
      `chrome-extension://${extensionId}/userscript.html?script=${withScripts!.scripts[0].id}`,
    );
    const newPreviews = trackNewPreviews(extensionContext);
    const [opened] = await Promise.all([
      extensionContext.waitForEvent('page'),
      page.locator(LOCATION_ROW).click(),
    ]);
    await opened.waitForURL(url);
    await expectNoNewPreview(newPreviews, opened, url);
    await opened.close();
    await page.close();
  });

  test('capture off leaves local files to the browser', async ({
    extensionContext, getServiceWorker, sm,
  }) => {
    const { url } = writeScript('hello.user.js', 'Hello From Disk');
    const sw = await getServiceWorker();
    await sw.evaluate(async (key) => {
      await chrome.storage.local.set({ [key]: false });
    }, CAPTURE_KEY);

    const page = await extensionContext.newPage();
    // The SW mirrors the flag through a storage.onChanged listener, so
    // the write resolving isn't the same as the mirror being updated.
    // Poll the mirror itself before navigating.
    await expect.poll(() => sm.isCaptureEnabled()).toBe(false);

    const newPreviews = trackNewPreviews(extensionContext);
    await startCapturedNavigation(page, url);
    await expectNoNewPreview(newPreviews, page, url);
    await page.close();
  });
});
