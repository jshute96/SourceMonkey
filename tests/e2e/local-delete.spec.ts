// Deleting a local copy from disk (src/extension/delete-dialog.ts,
// src/extension/local-delete.ts): the trash can beside Make local copy… removes the
// file the copy was written to, takes the dependency files only that
// copy uses with it if asked, and leaves the ones another script in the
// collection is loading.
//
// `testWithBrowserDownloads` for the same reason as the copy spec: the
// files have to land in a real Downloads folder, since a file the
// browser didn't download is one `chrome.downloads.removeFile` cannot
// delete.

import { testWithBrowserDownloads as test, expect, BROWSER, EXTENSION_SCHEME } from '../fixtures/extension';
import type { Page } from '@playwright/test';
import { UserscriptServer } from '../fixtures/userscript-server';
import { ScriptsDir, appPath } from '../fixtures/scripts-dir';
import fs from 'node:fs';
import path from 'node:path';

const COPY_BTN = '#local-copy-btn';
const COPY_DIALOG = 'dialog.copy-dialog';
const COPY_CONFIRM = `${COPY_DIALOG} #copy-confirm-btn`;

const DELETE_BTN = '#delete-copy-btn';
const DIALOG = 'dialog.delete-dialog';
// The headed lists, in the order the dialog draws them: going, kept
// because another script loads them, kept because Chrome has no record
// of them, already gone from disk. A group with nothing in it is
// hidden, not removed, so the indices are stable.
const GROUP = (n: number) => `${DIALOG} .dlg-dep-group >> nth=${n}`;
const ERROR = `${DIALOG} .dlg-error`;
const CONFIRM = `${DIALOG} #delete-confirm-btn`;

function viewerUrl(extensionId: string, scriptId: string): string {
  return `${EXTENSION_SCHEME}//${extensionId}/userscript.html?script=${scriptId}`;
}

// Which of the two trash cans a button is wearing (src/extension/delete-icon.ts).
// The pair is the only thing telling a record removal apart from a file
// deletion before the user hovers, and five call sites paint it, so it
// is asserted rather than left to the tooltip.
async function expectGlyph(
  btn: ReturnType<Page['locator']>,
  kind: 'record' | 'file',
): Promise<void> {
  await expect(btn.locator('svg.delete-icon use')).toHaveAttribute(
    'href', kind === 'file' ? '#sm-trash-file' : '#sm-trash',
  );
  if (kind === 'file') await expect(btn).toHaveClass(/\bdeletes-file\b/);
  else await expect(btn).not.toHaveClass(/\bdeletes-file\b/);
}

// The page left behind when the script on screen is removed.
async function expectRemovedPage(
  page: Page,
  want: { note: string; name: string; location: string },
): Promise<void> {
  await expect(page.locator('#removed-note')).toHaveText(want.note);
  await expect(page.locator('h1#filename')).toContainText(want.name);
  const panel = page.locator('#header-summary');
  await expect(panel.locator('dt', { hasText: 'Name' }).locator('+ dd')).toHaveText(want.name);
  await expect(panel.locator('dt', { hasText: 'Location' }).locator('+ dd a')).toHaveAttribute('href', want.location);
}

// After deleting the copy on screen with other copies left: the page
// shows one of them rather than a not-found state.
async function expectMovedOff(page: Page, copyId: string): Promise<void> {
  await expect.poll(() => new URL(page.url()).searchParams.get('script')).not.toBe(copyId);
  await expect(page.locator('#meta-row')).toBeVisible();
  await expect(page.locator('#removed-row')).toBeHidden();
}

function scriptWith(opts: { name: string; extra?: string[] }): string {
  return [
    '// ==UserScript==',
    `// @name        ${opts.name}`,
    '// @version     1.0',
    '// @match       https://example.com/*',
    ...(opts.extra ?? []),
    '// ==/UserScript==',
    `console.log('${opts.name}');`,
    '',
  ].join('\n');
}

// Copy the script the viewer is showing, with its dependencies, and
// resolve with the copy's id.
async function copyWithDeps(page: Page, fromId: string, fileName?: string): Promise<string> {
  await page.locator(COPY_BTN).click();
  await expect(page.locator(COPY_DIALOG)).toBeVisible();
  if (fileName) await page.locator(`${COPY_DIALOG} #copy-file-name`).fill(fileName);
  await page.locator(`${COPY_DIALOG} #copy-deps`).check();
  await page.locator(COPY_CONFIRM).click();
  await page.waitForFunction(
    (id) => new URL(location.href).searchParams.get('script') !== id,
    fromId,
  );
  return new URL(page.url()).searchParams.get('script')!;
}

test.describe('deleting a local copy', () => {
  let server: UserscriptServer;
  // The Downloads folder outlives `resetAllState`, which wipes only
  // storage — so each test starts with the copies directory empty.
  test.beforeEach(async ({ downloadsDir }) => {
    fs.rmSync(path.posix.join(appPath(downloadsDir!), 'SourceMonkey'), { recursive: true, force: true });
    server = await UserscriptServer.start();
  });
  test.afterEach(async () => {
    await server.stop();
  });

  test('the copy and its own dependency go, and the row is unregistered', async ({
    extensionContext, extensionId, sm, downloadsDir,
  }) => {
    const libUrl = `${server.baseUrl}/lib/util.js`;
    server.setRoute('/lib/util.js', 'window.__util = 1;\n');
    server.setRoute('/hello.user.js', scriptWith({ name: 'Hello', extra: [`// @require ${libUrl}`] }));
    const def = await sm.addCollection(`${server.baseUrl}/hello.user.js`);
    const originalId = (await sm.getCollectionWithScripts(def!.id))!.scripts[0].id;

    const page = await extensionContext.newPage();
    await page.goto(viewerUrl(extensionId, originalId));
    const copyId = await copyWithDeps(page, originalId);
    // The copy's button is visible, which is what proves the setting
    // read has landed on this page — the button starts hidden, so
    // asserting on the web original before that would pass for the
    // wrong reason. Checked after going back to it.
    await expect(page.locator(DELETE_BTN)).toBeVisible();
    await expectGlyph(page.locator(DELETE_BTN), 'file');
    await page.goto(viewerUrl(extensionId, originalId));
    await expect(page.locator('#local-copy-btn')).toBeVisible();
    // The web original's file is not ours: its trash can removes only
    // the record.
    await expect(page.locator(DELETE_BTN)).toBeVisible();
    await expectGlyph(page.locator(DELETE_BTN), 'record');
    // The copy stays, so this is one version of several.
    await expect(page.locator(DELETE_BTN)).toHaveAttribute('title', 'Uninstall this version of this script');
    await page.goto(viewerUrl(extensionId, copyId));
    const copiesDir = path.posix.join(appPath(downloadsDir!), 'SourceMonkey');
    const file = path.posix.join(copiesDir, 'hello.user.js');
    const lib = path.posix.join(copiesDir, 'lib', 'util.js');
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.existsSync(lib)).toBe(true);

    await expect(page.locator(DELETE_BTN)).toBeVisible();
    await page.locator(DELETE_BTN).click();
    await expect(page.locator(DIALOG)).toBeVisible();
    await expect(page.locator(`${DIALOG} .dlg-title`)).toHaveText('Delete local script file');
    await expect(page.locator(`${DIALOG} #delete-collection`)).toContainText('Scripts copied in Downloads');
    await expect(page.locator(`${DIALOG} #delete-file`)).toHaveText('hello.user.js');
    await expect(page.locator(`${DIALOG} #delete-file-path`)).toHaveText(file);
    // The dependency is only this script's, so it goes too — no control,
    // and the warning counts both files.
    await expect(page.locator(GROUP(0))).toContainText('Files used by this script only');
    await expect(page.locator(GROUP(0)).locator('li')).toHaveText('lib/util.js');
    await expect(page.locator(GROUP(1))).toBeHidden();
    await expect(page.locator(GROUP(2))).toBeHidden();
    await expect(page.locator(ERROR))
      .toHaveText('Delete will remove 2 files from disk.\nThis cannot be undone.');
    await page.locator(CONFIRM).click();

    // Both files gone, and the page moves on to the copy that is left.
    await expect(page).toHaveURL(viewerUrl(extensionId, originalId));
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(lib)).toBe(false);

    // The record went with the file — by `removeScript`, not a refresh
    // (see docs/local-delete.md#why-not-a-refresh).
    const copies = (await sm.getCollections()).find((c) => c.path === copiesDir)!;
    expect((await sm.getCollectionWithScripts(copies.id))!.scripts.map((s) => s.id)).not.toContain(copyId);

    // The change history has both, newest first, and doesn't offer to
    // install the deleted file again.
    await page.goto(`chrome-extension://${extensionId}/history.html`);
    const entries = page.locator('.entry');
    await expect(entries.locator('.entry-summary')).toHaveText(['1 script added, 1 removed']);
    const badges = entries.locator('.change-badge');
    await expect(badges).toHaveText(['Removed', 'Added']);
    await expect(badges.first()).toHaveAttribute('title', /^Removed by deleting the local copy\n/);
    await expect(badges.last()).toHaveAttribute('title', /^Added by making a local copy\n/);
    await expect(page.getByRole('button', { name: 'Install…' })).toHaveCount(0);
    await page.close();
  });

  test('a dependency given as a relative path goes with the copy', async ({
    extensionContext, extensionId, sm, downloadsDir,
  }) => {
    const dir = ScriptsDir.create();
    try {
      dir.writeRaw('lib/helper.js', 'window.__helper = 1;\n');
      dir.writeRaw('hello.user.js', scriptWith({ name: 'Hello', extra: ['// @require lib/helper.js'] }));
      const def = await sm.addCollection(dir.path);
      const originalId = (await sm.getCollectionWithScripts(def!.id))!.scripts[0].id;

      const page = await extensionContext.newPage();
      await page.goto(viewerUrl(extensionId, originalId));
      const copyId = await copyWithDeps(page, originalId);
      const lib = path.posix.join(appPath(downloadsDir!), 'SourceMonkey', 'lib', 'helper.js');
      expect(fs.existsSync(lib)).toBe(true);

      await page.locator(DELETE_BTN).click();
      await expect(page.locator(GROUP(0)).locator('li')).toHaveText('lib/helper.js');
      await page.locator(CONFIRM).click();
      await expectMovedOff(page, copyId);
      expect(fs.existsSync(lib)).toBe(false);
      // The original's own file is untouched.
      expect(fs.existsSync(path.join(dir.path, 'lib', 'helper.js'))).toBe(true);
      await page.close();
    } finally {
      dir.cleanup();
    }
  });

  // Both controls act on the script the page is showing, so they sit in
  // its own controls row rather than on the Collection row, which is
  // about where the script is filed. The height is asserted against
  // Update because the whole row is supposed to come off one shared
  // button size (styles.css) — a mismatch means something re-broke it.
  test('the two controls sit between the Enabled box and Update', async ({
    extensionContext, extensionId, sm,
  }) => {
    const libUrl = `${server.baseUrl}/lib/util.js`;
    server.setRoute('/lib/util.js', 'window.__util = 1;\n');
    server.setRoute('/hello.user.js', scriptWith({ name: 'Hello', extra: [`// @require ${libUrl}`] }));
    const def = await sm.addCollection(`${server.baseUrl}/hello.user.js`);
    const originalId = (await sm.getCollectionWithScripts(def!.id))!.scripts[0].id;

    const page = await extensionContext.newPage();
    await page.goto(viewerUrl(extensionId, originalId));
    const copyId = await copyWithDeps(page, originalId);
    await page.goto(viewerUrl(extensionId, copyId));
    await expect(page.locator(DELETE_BTN)).toBeVisible();

    await expect(page.locator(`#meta-row ${COPY_BTN}`)).toBeVisible();
    await expect(page.locator(`#meta-row ${DELETE_BTN}`)).toBeVisible();
    const box = async (sel: string) => (await page.locator(sel).boundingBox())!;
    const [enabled, copy, del, refresh] = await Promise.all(
      ['#enable-label', COPY_BTN, DELETE_BTN, '#refresh-btn'].map(box),
    );
    expect(enabled.x).toBeLessThan(copy.x);
    expect(copy.x).toBeLessThan(del.x);
    expect(del.x).toBeLessThan(refresh.x);
    expect(Math.abs(del.height - refresh.height)).toBeLessThan(1.5);
    expect(Math.abs(copy.height - refresh.height)).toBeLessThan(1.5);
    await page.close();
  });

  test('a dependency another copy loads is listed as kept, and stays on disk', async ({
    extensionContext, extensionId, sm, downloadsDir,
  }) => {
    const libUrl = `${server.baseUrl}/lib/util.js`;
    server.setRoute('/lib/util.js', 'window.__util = 1;\n');
    server.setRoute('/hello.user.js', scriptWith({ name: 'Hello', extra: [`// @require ${libUrl}`] }));
    server.setRoute('/other.user.js', scriptWith({ name: 'Other', extra: [`// @require ${libUrl}`] }));
    // Both land in the same "Scripts from web" container, so each row is
    // found by its own URL rather than by position.
    const one = await sm.addCollection(`${server.baseUrl}/hello.user.js`);
    await sm.addCollection(`${server.baseUrl}/other.user.js`);
    const web = (await sm.getCollectionWithScripts(one!.id))!.scripts;
    const firstId = web.find((s) => s.relativePath.endsWith('/hello.user.js'))!.id;
    const secondId = web.find((s) => s.relativePath.endsWith('/other.user.js'))!.id;

    const page = await extensionContext.newPage();
    // Two copies in the copies collection, both loading the one library
    // file the first of them wrote.
    await page.goto(viewerUrl(extensionId, firstId));
    const copyId = await copyWithDeps(page, firstId);
    await page.goto(viewerUrl(extensionId, secondId));
    await copyWithDeps(page, secondId, 'other.user.js');

    const copiesDir = path.posix.join(appPath(downloadsDir!), 'SourceMonkey');
    const lib = path.posix.join(copiesDir, 'lib', 'util.js');
    await page.goto(viewerUrl(extensionId, copyId));
    await page.locator(DELETE_BTN).click();
    await expect(page.locator(DIALOG)).toBeVisible();
    await expect(page.locator(`${DIALOG} #delete-file`)).toHaveText('hello.user.js');
    // Nothing goes but the script: the only dependency is one the other
    // copy needs, so it is listed under the heading that says so — and
    // the other script is deliberately not named.
    await expect(page.locator(GROUP(0))).toBeHidden();
    await expect(page.locator(GROUP(1)))
      .toContainText('Not deleting files also used by other scripts');
    await expect(page.locator(GROUP(1)).locator('li')).toHaveText('lib/util.js');
    await expect(page.locator(GROUP(1))).not.toContainText('Other');
    // Counted, not "this file": the dialog is showing files it is not
    // taking.
    await expect(page.locator(ERROR))
      .toHaveText('Delete will remove 1 file from disk.\nThis cannot be undone.');
    await page.locator(CONFIRM).click();

    await expectMovedOff(page, copyId);
    expect(fs.existsSync(path.posix.join(copiesDir, 'hello.user.js'))).toBe(false);
    // The library the other copy loads is still there, and so is it.
    expect(fs.existsSync(lib)).toBe(true);
    const copies = (await sm.getCollections()).find((c) => c.path === copiesDir)!;
    const rows = (await sm.getCollectionWithScripts(copies.id))!.scripts;
    expect(rows.map((s) => s.relativePath)).toEqual(['other.user.js']);
    expect(rows[0].status).toBe('ok');
    await page.close();
  });

  test('a dependency Chrome has forgotten is left on disk, and the script still goes', async ({
    extensionContext, extensionId, sm, downloadsDir, getServiceWorker,
  }) => {
    const libUrl = `${server.baseUrl}/lib/util.js`;
    server.setRoute('/lib/util.js', 'window.__util = 1;\n');
    server.setRoute('/hello.user.js', scriptWith({ name: 'Hello', extra: [`// @require ${libUrl}`] }));
    const def = await sm.addCollection(`${server.baseUrl}/hello.user.js`);
    const originalId = (await sm.getCollectionWithScripts(def!.id))!.scripts[0].id;

    const page = await extensionContext.newPage();
    await page.goto(viewerUrl(extensionId, originalId));
    const copyId = await copyWithDeps(page, originalId);
    const copiesDir = path.posix.join(appPath(downloadsDir!), 'SourceMonkey');
    const lib = path.posix.join(copiesDir, 'lib', 'util.js');

    // What clearing the downloads list does to one of the two files.
    const sw = await getServiceWorker();
    await sw.evaluate((filename) => chrome.downloads.erase({ filename }), path.normalize(lib));

    await page.goto(viewerUrl(extensionId, copyId));
    await page.locator(DELETE_BTN).click();
    await expect(page.locator(DIALOG)).toBeVisible();
    await expect(page.locator(GROUP(0))).toBeHidden();
    await expect(page.locator(GROUP(2)))
      .toContainText(`Not deleting files no longer in ${BROWSER} download history`);
    await expect(page.locator(GROUP(2)).locator('li')).toHaveText('lib/util.js');
    // Only the script is going, and Delete is still offered: an
    // unreachable library is no reason to refuse it.
    await expect(page.locator(ERROR))
      .toHaveText('Delete will remove 1 file from disk.\nThis cannot be undone.');
    await expect(page.locator(CONFIRM)).toBeEnabled();
    await page.locator(CONFIRM).click();

    await expectMovedOff(page, copyId);
    expect(fs.existsSync(path.posix.join(copiesDir, 'hello.user.js'))).toBe(false);
    expect(fs.existsSync(lib)).toBe(true);
    await page.close();
  });

  test('a script Chrome has forgotten cannot be deleted, and says so', async ({
    extensionContext, extensionId, sm, downloadsDir, getServiceWorker,
  }) => {
    const libUrl = `${server.baseUrl}/lib/util.js`;
    server.setRoute('/lib/util.js', 'window.__util = 1;\n');
    server.setRoute('/hello.user.js', scriptWith({ name: 'Hello', extra: [`// @require ${libUrl}`] }));
    const def = await sm.addCollection(`${server.baseUrl}/hello.user.js`);
    const originalId = (await sm.getCollectionWithScripts(def!.id))!.scripts[0].id;

    const page = await extensionContext.newPage();
    await page.goto(viewerUrl(extensionId, originalId));
    const copyId = await copyWithDeps(page, originalId);
    const copiesDir = path.posix.join(appPath(downloadsDir!), 'SourceMonkey');
    const file = path.posix.join(copiesDir, 'hello.user.js');

    const sw = await getServiceWorker();
    await sw.evaluate((filename) => chrome.downloads.erase({ filename }), path.normalize(file));

    await page.goto(viewerUrl(extensionId, copyId));
    await page.locator(DELETE_BTN).click();
    await expect(page.locator(DIALOG)).toBeVisible();
    // Blocked: the message takes the slot the warning would use, and it
    // says "files" because the dependency was going with it.
    await expect(page.locator(ERROR)).toHaveText(
      `Script file is no longer in ${BROWSER} download history, so SourceMonkey cannot delete it.\n`
      + 'Delete the files by hand, and Delete will then remove this script.',
    );
    await expect(page.locator(ERROR)).not.toHaveClass(/warn/);
    await expect(page.locator(CONFIRM)).toBeDisabled();
    // Nothing was touched, and the row is still registered.
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.existsSync(path.posix.join(copiesDir, 'lib', 'util.js'))).toBe(true);
    const copies = (await sm.getCollections()).find((c) => c.path === copiesDir)!;
    expect((await sm.getCollectionWithScripts(copies.id))!.scripts.map((x) => x.id)).toContain(copyId);

    // The user does what the message said, with the dialog still up.
    // Its watch notices, the line changes, and Delete now clears the
    // entry — taking the own dependency that Chrome can still delete
    // with it.
    fs.rmSync(file);
    await expect(page.locator(ERROR)).toHaveText(
      'Script file has already been deleted.\n'
      + 'Delete will remove this script from SourceMonkey and 1 dependency file from disk.',
    );
    await expect(page.locator(ERROR)).toHaveClass(/warn/);
    await expect(page.locator(CONFIRM)).toBeEnabled();
    // A dependency deleted by hand — with a record, even — moves to the
    // last list rather than being attempted and failing.
    fs.rmSync(path.posix.join(copiesDir, 'lib', 'util.js'));
    await expect(page.locator(GROUP(3))).toContainText('Files already deleted');
    await expect(page.locator(GROUP(3)).locator('li')).toHaveText('lib/util.js');
    await expect(page.locator(GROUP(0))).toBeHidden();
    await expect(page.locator(ERROR)).toHaveText(
      'Script file has already been deleted.\nDelete will remove this script from SourceMonkey.',
    );
    await page.locator(CONFIRM).click();
    await expect(page.locator(DIALOG)).toBeHidden();
    await expectMovedOff(page, copyId);
    expect((await sm.getCollectionWithScripts(copies.id))!.scripts.map((x) => x.id)).not.toContain(copyId);
    await page.close();
  });

  test('a dependency Chrome has forgotten is listed for the user, and moves once they delete it', async ({
    extensionContext, extensionId, sm, downloadsDir, getServiceWorker,
  }) => {
    const libUrl = `${server.baseUrl}/lib/util.js`;
    server.setRoute('/lib/util.js', 'window.__util = 1;\n');
    server.setRoute('/hello.user.js', scriptWith({ name: 'Hello', extra: [`// @require ${libUrl}`] }));
    const def = await sm.addCollection(`${server.baseUrl}/hello.user.js`);
    const originalId = (await sm.getCollectionWithScripts(def!.id))!.scripts[0].id;

    const page = await extensionContext.newPage();
    await page.goto(viewerUrl(extensionId, originalId));
    const copyId = await copyWithDeps(page, originalId);
    const copiesDir = path.posix.join(appPath(downloadsDir!), 'SourceMonkey');
    const lib = path.posix.join(copiesDir, 'lib', 'util.js');

    const sw = await getServiceWorker();
    await sw.evaluate((filename) => chrome.downloads.erase({ filename }), path.normalize(lib));

    await page.goto(viewerUrl(extensionId, copyId));
    await page.locator(DELETE_BTN).click();
    await expect(page.locator(DIALOG)).toBeVisible();
    // The script itself is fine to delete; only the dependency is left
    // for the user, under the heading that says why.
    await expect(page.locator(GROUP(2))).toContainText(`Not deleting files no longer in ${BROWSER} download history`);
    await expect(page.locator(GROUP(2)).locator('li')).toHaveText('lib/util.js');
    await expect(page.locator(GROUP(0))).toBeHidden();
    await expect(page.locator(ERROR)).toHaveText('Delete will remove 1 file from disk.\nThis cannot be undone.');
    await expect(page.locator(CONFIRM)).toBeEnabled();
    // Deleted by hand while the dialog is up: it moves to the last list.
    fs.rmSync(lib);
    await expect(page.locator(GROUP(3)).locator('li')).toHaveText('lib/util.js');
    await expect(page.locator(GROUP(2))).toBeHidden();
    // And back again when the file is put back (an undo).
    fs.writeFileSync(lib, 'window.__util = 1;\n');
    await expect(page.locator(GROUP(2)).locator('li')).toHaveText('lib/util.js');
    await expect(page.locator(GROUP(3))).toBeHidden();
    await page.locator(CONFIRM).click();
    await expect(page.locator(DIALOG)).toBeHidden();
    await expectMovedOff(page, copyId);
    expect(fs.existsSync(path.posix.join(copiesDir, 'hello.user.js'))).toBe(false);
    await page.close();
  });

  test('the Other versions panel deletes the file too, and the row leaves the table', async ({
    extensionContext, extensionId, sm, downloadsDir,
  }) => {
    server.setRoute('/hello.user.js', scriptWith({ name: 'Hello' }));
    const def = await sm.addCollection(`${server.baseUrl}/hello.user.js`);
    const originalId = (await sm.getCollectionWithScripts(def!.id))!.scripts[0].id;

    const page = await extensionContext.newPage();
    await page.goto(viewerUrl(extensionId, originalId));
    await page.locator(COPY_BTN).click();
    await page.locator(COPY_CONFIRM).click();
    await page.waitForFunction(
      (id) => new URL(location.href).searchParams.get('script') !== id,
      originalId,
    );
    const copiesDir = path.posix.join(appPath(downloadsDir!), 'SourceMonkey');
    const file = path.posix.join(copiesDir, 'hello.user.js');

    // The panel lists the copy and the web original. Waited for: the
    // copy's landing repaints it, and a row located mid-repaint is a
    // node about to be replaced under the click.
    await expect(page.locator('#other-versions tr[data-script-id]')).toHaveCount(2);
    // The copy's trash can is live even though it came in with a
    // directory collection — deleting the file is what stops the next
    // scan bringing the row back.
    const copyRow = page.locator(`#other-versions tr[data-script-id="${
      new URL(page.url()).searchParams.get('script')}"]`);
    const trash = copyRow.locator('button.versions-remove');
    await expect(trash).toBeEnabled();
    await expect(trash).toHaveAttribute('title', 'Delete local script file');
    await expectGlyph(trash, 'file');
    // The web original two rows up only drops a record, and says so.
    await expectGlyph(
      page.locator(`#other-versions tr[data-script-id="${originalId}"] button.versions-remove`),
      'record',
    );
    await trash.click();
    await expect(page.locator(DIALOG)).toBeVisible();
    await expect(page.locator(`${DIALOG} #delete-file`)).toHaveText('hello.user.js');
    await page.locator(CONFIRM).click();

    // The click returns before the deletion has run.
    await expect.poll(() => fs.existsSync(file)).toBe(false);
    // The page was standing on the copy, so it moves to the surviving
    // version rather than to the not-found line — which leaves that
    // version with no others, and the panel with nothing to show.
    await expect(page).toHaveURL(viewerUrl(extensionId, originalId));
    await expect(page.locator('#other-versions tr[data-script-id]')).toHaveCount(0);
    await page.close();
  });

  test('a copy whose file has gone leaves on the next refresh', async ({
    extensionContext, extensionId, sm, downloadsDir,
  }) => {
    server.setRoute('/hello.user.js', scriptWith({ name: 'Hello' }));
    const def = await sm.addCollection(`${server.baseUrl}/hello.user.js`);
    const originalId = (await sm.getCollectionWithScripts(def!.id))!.scripts[0].id;

    const page = await extensionContext.newPage();
    await page.goto(viewerUrl(extensionId, originalId));
    await page.locator(COPY_BTN).click();
    await page.locator(COPY_CONFIRM).click();
    await page.waitForFunction(
      (id) => new URL(location.href).searchParams.get('script') !== id,
      originalId,
    );
    const copiesDir = path.posix.join(appPath(downloadsDir!), 'SourceMonkey');
    const copies = (await sm.getCollections()).find((c) => c.path === copiesDir)!;

    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    const section = page.locator(`.collection[data-collection-id="${copies.id}"]`);
    await expect(section.locator('td.action-cell button.remove-script')).toHaveCount(1);

    // Deleting the file by hand, the way a user would when Chrome can no
    // longer be asked to. The directory mirrors the disk, so the next
    // refresh drops the row — even though it was the only one.
    fs.rmSync(path.posix.join(copiesDir, 'hello.user.js'));
    await sm.updateCollection(copies.id, 'manual');
    await expect(section.locator('tbody tr')).toHaveCount(0);
    await page.close();
  });

  test('the collections page offers the same deletion on a copy row', async ({
    extensionContext, extensionId, sm, downloadsDir,
  }) => {
    server.setRoute('/hello.user.js', scriptWith({ name: 'Hello' }));
    const def = await sm.addCollection(`${server.baseUrl}/hello.user.js`);
    const originalId = (await sm.getCollectionWithScripts(def!.id))!.scripts[0].id;

    const page = await extensionContext.newPage();
    await page.goto(viewerUrl(extensionId, originalId));
    await page.locator(COPY_BTN).click();
    await page.locator(COPY_CONFIRM).click();
    await page.waitForFunction(
      (id) => new URL(location.href).searchParams.get('script') !== id,
      originalId,
    );
    const copiesDir = path.posix.join(appPath(downloadsDir!), 'SourceMonkey');
    const copies = (await sm.getCollections()).find((c) => c.path === copiesDir)!;

    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    const section = page.locator(`.collection[data-collection-id="${copies.id}"]`);
    const trash = section.locator('td.action-cell button.remove-script');
    await expect(trash).toHaveCount(1);
    // The original's own row has a trash can too — it is in a scripts
    // collection, where every row does — but it is the plain one that
    // removes the record.
    const original = page.locator(`.collection[data-collection-id="${def!.id}"] td.action-cell button`);
    await expect(original).toHaveAttribute('title', 'Uninstall this script');
    await expectGlyph(original, 'record');
    await expect(trash).toHaveAttribute(
      'title', 'Delete local script file',
    );
    await expectGlyph(trash, 'file');
    await trash.click();
    await expect(page.locator(DIALOG)).toBeVisible();
    await page.locator(CONFIRM).click();

    await expect(section.locator('tr[data-script-id]')).toHaveCount(0);
    expect(fs.existsSync(path.posix.join(copiesDir, 'hello.user.js'))).toBe(false);
    await page.goto(`chrome-extension://${extensionId}/history.html`);
    await expect(page.locator('.entry .change-badge').first()).toHaveAttribute('title', /^Removed by deleting the local copy\n/);
    await page.close();
  });
});

// The same trash can on a script that isn't a local copy: it removes
// the record, as the versions table's does, so even a script's only
// copy can be removed from its page.
test.describe('removing a script from its page', () => {
  let server: UserscriptServer;
  test.beforeEach(async () => { server = await UserscriptServer.start(); });
  test.afterEach(async () => { await server.stop(); });

  test('the only copy of a web script can be removed', async ({
    extensionContext, extensionId, sm,
  }) => {
    server.setRoute('/hello.user.js', scriptWith({ name: 'Hello' }));
    const def = await sm.addCollection(`${server.baseUrl}/hello.user.js`);
    const id = (await sm.getCollectionWithScripts(def!.id))!.scripts[0].id;

    const page = await extensionContext.newPage();
    await page.goto(viewerUrl(extensionId, id));
    const btn = page.locator(DELETE_BTN);
    await expect(btn).toBeEnabled();
    await expectGlyph(btn, 'record');
    // The collections page's wording for the same button.
    await expect(btn).toHaveAttribute('title', 'Uninstall this script');

    // Asked first, and Cancel keeps it.
    await btn.click();
    const dialog = page.locator('dialog.confirm-dialog');
    await expect(dialog.locator('.dlg-title')).toHaveText('Uninstall this script?');
    await expect(dialog.locator('.dlg-body')).toHaveText(/Script\s*Hello\s*Collection\s*Scripts from web/);
    await expect(dialog.locator('#confirm-ok-btn')).toHaveText('Uninstall');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(btn).toBeEnabled();
    expect((await sm.getCollectionWithScripts(def!.id))!.scripts).toHaveLength(1);

    await btn.click();
    await dialog.locator('#confirm-ok-btn').click();

    // The page keeps what was here: the name, where it came from, and
    // a way back.
    await expectRemovedPage(page, {
      note: 'This script has been uninstalled',
      name: 'Hello',
      location: `${server.baseUrl}/hello.user.js`,
    });
    // Checked after the page shows it, since the click doesn't wait for it.
    expect((await sm.getCollectionWithScripts(def!.id))!.scripts).toHaveLength(0);
    await expect(page.locator('#meta-row')).toBeHidden();
    await expect(page.locator('#tabs')).toBeHidden();

    // A reload still shows it, from the tab's history entry.
    await page.reload();
    await expectRemovedPage(page, {
      note: 'This script has been uninstalled',
      name: 'Hello',
      location: `${server.baseUrl}/hello.user.js`,
    });

    // Reinstall… opens the install page for the old location.
    await page.locator('#reinstall-btn').click();
    await page.waitForURL(/userscript\.html\?preview=/);
    expect(new URL(page.url()).searchParams.get('preview')).toBe(`${server.baseUrl}/hello.user.js`);
    await expect(page.locator('#install-btn')).toBeVisible();
    await page.close();
  });

  test('a script removed from another tab leaves the same page', async ({
    extensionContext, extensionId, sm,
  }) => {
    server.setRoute('/hello.user.js', scriptWith({ name: 'Hello' }));
    const def = await sm.addCollection(`${server.baseUrl}/hello.user.js`);
    const id = (await sm.getCollectionWithScripts(def!.id))!.scripts[0].id;
    const page = await extensionContext.newPage();
    await page.goto(viewerUrl(extensionId, id));
    await expect(page.locator(DELETE_BTN)).toBeEnabled();

    await sm.removeScript(id);
    await expectRemovedPage(page, {
      note: 'This script has been uninstalled',
      name: 'Hello',
      location: `${server.baseUrl}/hello.user.js`,
    });

    // Back and Forward: the removed entry keeps its page, and a live
    // script after it gets its controls and code back.
    server.setRoute('/other.user.js', scriptWith({ name: 'Other' }));
    const other = await sm.addCollection(`${server.baseUrl}/other.user.js`);
    const otherId = (await sm.getCollectionWithScripts(other!.id))!.scripts
      .find((s) => s.relativePath.endsWith('/other.user.js'))!.id;
    await page.goto(viewerUrl(extensionId, otherId));
    await expect(page.locator('#meta-row')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#removed-note')).toHaveText('This script has been uninstalled');
    await expect(page.locator('#code-pane')).toBeHidden();
    await page.goForward();
    await expect(page.locator('#meta-row')).toBeVisible();
    await expect(page.locator('#removed-row')).toBeHidden();
    await expect(page.locator('#code-pane')).toBeVisible();

    // A tab opened on the ID afterwards has nothing to go on.
    const fresh = await extensionContext.newPage();
    await fresh.goto(viewerUrl(extensionId, id));
    await expect(fresh.locator('#message')).toHaveText('This script is not installed');
    await expect(fresh.locator('#removed-row')).toBeHidden();
    await fresh.close();
    await page.close();
  });

  test('a script from a directory collection cannot be removed on its own', async ({
    extensionContext, extensionId, sm,
  }) => {
    const dir = ScriptsDir.create();
    try {
      dir.write({ relativePath: 'a.user.js', meta: { name: 'A', match: ['https://example.com/*'] }, body: '' });
      const collection = await sm.addCollection(dir.path);
      const id = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;

      const page = await extensionContext.newPage();
      await page.goto(viewerUrl(extensionId, id));
      const btn = page.locator(DELETE_BTN);
      await expect(btn).toBeVisible();
      await expect(btn).toBeDisabled();
      await expectGlyph(btn, 'record');
      await expect(btn).toHaveAttribute(
        'title', 'A script from a directory collection can only be uninstalled by removing the collection',
      );
      await page.close();
    } finally {
      dir.cleanup();
    }
  });
});
