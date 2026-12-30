// Which rows the viewer's details panel shows, and when.
//
// The panel is deliberately NOT a mirror of the metadata block — that
// block is already on screen in the first code tab, so a row exists
// only when it adds something. Several rows are therefore conditional
// in ways a reader can't infer from the header alone, and those
// conditions are what this file pins down. Row CONTENT (link
// rendering, version-probe values) is covered by the specs named for
// those features.

import path from 'node:path';

import { test, expect } from '../fixtures/extension';
import { ScriptsDir } from '../fixtures/scripts-dir';

test.describe('userscript viewer details panel', () => {
  let scriptsDir: ScriptsDir;
  test.beforeEach(() => { scriptsDir = ScriptsDir.create(); });
  test.afterEach(() => { scriptsDir.cleanup(); });

  // The tags a userscript can declare that the panel deliberately does
  // NOT surface. Each is either pure identity plumbing (`@namespace`),
  // a credit line (`@author`), or a runtime knob whose effect shows up
  // elsewhere (`@run-at`, `@icon`) — all of them a verbatim re-read of
  // a header line the code view already shows.
  test('does not re-list header tags the code view already shows', async ({
    extensionContext, extensionId, sm,
  }) => {
    scriptsDir.write({
      relativePath: 'a.user.js',
      meta: {
        name: 'Shown',
        match: ['https://example.com/*'],
        grant: ['GM_setValue'],
        runAt: 'document-idle',
        extra: [
          '// @version     1.0',
          '// @description Also shown',
          '// @author      Ada Lovelace',
          '// @namespace   https://example.com/ns',
        ],
      },
      body: '',
    });
    const collection = await sm.addCollection(scriptsDir.path);
    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${script.id}`);

    const labels = page.locator('#header-summary dt');
    await expect(labels.filter({ hasText: 'Name' })).toHaveCount(1);
    await expect(labels.filter({ hasText: 'Description' })).toHaveCount(1);
    for (const dropped of ['Author', 'Namespace', 'Permissions']) {
      await expect(labels.filter({ hasText: dropped })).toHaveCount(0);
    }
    // The values are gone too, not merely unlabeled.
    await expect(page.locator('#header-summary')).not.toContainText('Ada Lovelace');
    await expect(page.locator('#header-summary')).not.toContainText('GM_setValue');
    await page.close();
  });

  // `@connect` earns a row where `@grant` doesn't: it is the header
  // that says where the script may send what it read, and
  // `GM_xmlhttpRequest` can't reach another origin without it.
  test('shows @connect under the match targets, and no @grant row', async ({
    extensionContext, extensionId, sm,
  }) => {
    scriptsDir.write({
      relativePath: 'a.user.js',
      meta: {
        name: 'Talker',
        match: ['https://example.com/*'],
        grant: ['GM_xmlhttpRequest'],
        connect: ['api.example.org', '*.cdn.example.net', 'self', '*', 'foo*.com'],
      },
      body: '',
    });
    const collection = await sm.addCollection(scriptsDir.path);
    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${script.id}`);

    const row = page.locator('#header-summary dt', { hasText: 'Network access' })
      .locator('+ dd');
    await expect(row.locator('li')).toHaveText([
      'api.example.org', '*.cdn.example.net', 'self', 'All sites:Ignored', 'foo*.com',
    ]);
    await expect(row.locator('li b')).toHaveText('All sites');
    await expect(row.locator('.connect-answer')).toHaveAttribute('title',
      'SourceMonkey ignores `@connect *` and asks before each new site instead. You can allow all sites from that prompt.');
    // No prompt answers yet, so only the declared list has a heading.
    await expect(row.locator('.list-heading')).toHaveText(['Declared in @connect:']);
    // Each host links to its site, like a Match pattern, with an icon
    // beside it. `*` reads "All sites: Ignored", with no icon. The rest name no
    // single site, so they stay plain text, and the globe's tooltip says
    // what `self` covers.
    await expect(row.locator('.pattern-icon')).toHaveCount(4);
    await expect(row.locator('a.site-icon-inner')).toHaveCount(2);
    await expect(row.locator('li a:not(.site-icon-inner)')).toHaveText([
      'api.example.org', '*.cdn.example.net',
    ]);
    await expect(row.getByRole('link', { name: '*.cdn.example.net' }))
      .toHaveAttribute('href', 'https://cdn.example.net/');
    const globeTitles = await row.locator('span.site-icon-inner').evaluateAll(
      (els) => els.map((el) => el.getAttribute('title')));
    expect(globeTitles).toEqual([
      'The sites in this script\'s @match and @include rules, and the page it is running on',
      'Unable to extract link to target site',
    ]);

    // It sits after the match targets, not before them. Both rows are
    // asserted present first — `indexOf` returns -1 for a row that
    // regressed away, which would satisfy the comparison vacuously.
    const labels = await page.locator('#header-summary dt').allInnerTexts();
    expect(labels).toContain('Match');
    expect(labels).toContain('Network access');
    expect(labels.indexOf('Network access')).toBeGreaterThan(labels.indexOf('Match'));
    // And the grant that makes it meaningful still gets no row of its own.
    await expect(page.locator('#header-summary')).not.toContainText('GM_xmlhttpRequest');
    await page.close();
  });

  // Each row label carries a tooltip explaining what the row is. Two
  // of them vary — `Version` by mode, and the hosting-site row by site
  // name — which is the part worth pinning.
  test('row labels carry tooltips, with Version differing by mode', async ({
    extensionContext, extensionId, sm,
  }) => {
    scriptsDir.write({
      relativePath: 'a.user.js',
      meta: {
        name: 'Tipped',
        match: ['https://example.com/*'],
        extra: ['// @version     1.0'],
      },
      body: '',
    });
    const collection = await sm.addCollection(scriptsDir.path);
    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];
    const file = path.posix.join(scriptsDir.path, 'a.user.js');

    const page = await extensionContext.newPage();

    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${script.id}`);
    // Anchored AND scoped: a bare `hasText: 'Version'` also catches
    // `Version at URL`, and a page-wide `getByText` also catches
    // the versions panel's `Version` column header.
    await expect(page.locator('#header-summary dt').filter({ hasText: /^Version$/ }))
      .toHaveAttribute('title', 'The @version of the script that is installed and running');
    // A two-sentence tooltip breaks across lines and ends both.
    await expect(page.locator('#header-summary dt', { hasText: 'Status' }))
      .toHaveAttribute(
        'title',
        'Status from loading and executing this script.\nClick to open the Log.',
      );

    // Nothing is installed in a preview, so Version describes the file.
    await page.goto(
      `chrome-extension://${extensionId}/userscript.html?preview=${encodeURIComponent(file)}`,
    );
    await expect(page.locator('#header-summary dt').filter({ hasText: /^Version$/ }))
      .toHaveAttribute('title', "The script's @version");
    await page.close();
  });

  // The log ID's `#E<n>` is written nowhere in the file; it's what a
  // stack trace and sm-dev (`E<n>`) name the script by.
  test('shows the Log ID row, with the script number, for every script', async ({
    extensionContext, extensionId, sm,
  }) => {
    const meta = { name: 'Dupe', match: ['https://example.com/*'] };
    scriptsDir.write({ relativePath: 'solo.user.js', meta, body: '' });
    scriptsDir.write({ relativePath: 'sub/dupe.user.js', meta, body: '' });
    scriptsDir.write({ relativePath: 'other/dupe.user.js', meta, body: '' });
    const collection = await sm.addCollection(scriptsDir.path);
    const scripts = (await sm.getCollectionWithScripts(collection!.id))!.scripts;
    const solo = scripts.find((s) => s.relativePath.endsWith('solo.user.js'))!;
    const dupe = scripts.find((s) => s.relativePath.endsWith('sub/dupe.user.js'))!;

    const page = await extensionContext.newPage();

    const numbers = await sm.scriptNumbers();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${solo.id}`);
    await expect(page.locator('.log-id-cell')).toHaveText(`solo.user.js#E${numbers[solo.id]}`);
    // The tooltip's last line names the number sm-dev uses.
    await expect(page.locator('#header-summary dt', { hasText: 'Log ID' }))
      .toHaveAttribute('title', new RegExp(`\\nE${numbers[solo.id]} is the script's ID in sm-dev\\.$`));

    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${dupe.id}`);
    await expect(page.locator('.log-id-cell')).toHaveText(`dupe.user.js#E${numbers[dupe.id]}`);
    await page.close();
  });

  // The script's own byte count understates what a page pays to run it
  // when the script pulls in libraries, so the Size row carries them.
  test('the Size row totals loaded @require and @resource bytes', async ({
    extensionContext, extensionId, sm,
  }) => {
    scriptsDir.writeRaw('lib/one.js', 'a'.repeat(100));
    scriptsDir.writeRaw('lib/two.js', 'b'.repeat(200));
    scriptsDir.writeRaw('lib/style.css', 'c'.repeat(50));
    scriptsDir.write({
      relativePath: 'a.user.js',
      meta: {
        name: 'Heavy',
        match: ['https://example.com/*'],
        // Relative refs, resolved against the script's own folder —
        // an absolute `file://` `@require` is rejected by design.
        extra: [
          '// @require     lib/one.js',
          '// @require     lib/two.js',
          '// @resource    css lib/style.css',
        ],
      },
      body: '',
    });
    const collection = await sm.addCollection(scriptsDir.path);
    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts
      .find((s) => s.relativePath === 'a.user.js')!;

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${script.id}`);
    // Plural for the two requires, singular for the one resource.
    await expect(page.locator('#header-summary dt', { hasText: 'Size' }).locator('+ dd'))
      .toContainText('(plus 2 @require files: 300 B, 1 @resource file: 50 B)');
    await page.close();
  });

  test('a script with no dependencies gets no Size suffix', async ({
    extensionContext, extensionId, sm,
  }) => {
    scriptsDir.write({
      relativePath: 'a.user.js',
      meta: { name: 'Light', match: ['https://example.com/*'] },
      body: '',
    });
    const collection = await sm.addCollection(scriptsDir.path);
    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${script.id}`);
    // Asserted positively: a bare `.not.toContainText` would also pass
    // if the Size row disappeared entirely.
    await expect(page.locator('#header-summary dt', { hasText: 'Size' }).locator('+ dd'))
      .toHaveText(/^\d+ B$/);
    await page.close();
  });
});
