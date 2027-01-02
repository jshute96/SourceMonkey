// End-to-end coverage of update probes: reading `@version` from a
// script's `@updateURL` / `@downloadURL` and reporting when the copy we
// run is behind.
//
// The two rules worth proving here are the ones a unit test can't:
//   - a probe never becomes an update. We fetch the probe URL, read one
//     header line, and leave the body, the status, and the refreshError
//     exactly as the refresh left them.
//   - the URL we installed from stays the update channel, whatever
//     `@downloadURL` says.
//
// The pure target-selection / comparison logic lives in
// tests/unit/version-probe.test.mjs.

import { test, expect, EXTENSION_SCHEME } from '../fixtures/extension';
import { UserscriptServer } from '../fixtures/userscript-server';
import { ScriptsDir } from '../fixtures/scripts-dir';

// A userscript that declares a version and points its update/download
// headers wherever the test needs them.
function versionedScript(opts: {
  version: string;
  updateUrl?: string;
  downloadUrl?: string;
  body?: string;
}): string {
  return [
    '// ==UserScript==',
    '// @name        Versioned',
    `// @version     ${opts.version}`,
    '// @match       https://example.com/*',
    ...(opts.updateUrl ? [`// @updateURL   ${opts.updateUrl}`] : []),
    ...(opts.downloadUrl ? [`// @downloadURL ${opts.downloadUrl}`] : []),
    '// ==/UserScript==',
    opts.body ?? "console.log('versioned');",
    '',
  ].join('\n');
}

// Just a header, as a real `@updateURL` serves. All a check reads.
function metaBlock(version: string): string {
  return [
    '// ==UserScript==',
    '// @name        Versioned',
    `// @version     ${version}`,
    '// @match       https://example.com/*',
    '// ==/UserScript==',
    '',
  ].join('\n');
}

const NOT_USER_JS = 'Invalid script: This URL is not a userscript, since its path does not end in .user.js';

test.describe('update probes', () => {
  let server: UserscriptServer;
  test.beforeEach(async () => { server = await UserscriptServer.start(); });
  test.afterEach(async () => { await server.stop(); });

  test('a newer @version upstream is recorded without touching the script', async ({ sm }) => {
    server.setRoute('/latest.user.js', metaBlock('2.0'));
    server.setRoute('/thing.user.js', versionedScript({
      version: '1.0',
      updateUrl: `${server.baseUrl}/latest.user.js`,
    }));

    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');

    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];
    expect(script.versionProbes).toHaveLength(1);
    expect(script.versionProbes![0]).toMatchObject({
      kind: 'update',
      url: `${server.baseUrl}/latest.user.js`,
      version: '2.0',
    });
    // The probe annotates and nothing else: we still run 1.0, the row is
    // still OK, and nothing was mistaken for a refresh failure.
    expect(script.status).toBe('ok');
    expect(script.refreshError).toBeUndefined();
    expect(script.bodyText).toContain("console.log('versioned')");
    expect(script.headerText).toContain('@version     1.0');
  });

  test('an install from the preview checks for a newer version without an Update', async ({
    sm, extensionContext, extensionId,
  }) => {
    server.setRoute('/latest.user.js', metaBlock('2.0'));
    server.setRoute('/thing.user.js', versionedScript({
      version: '1.0',
      updateUrl: `${server.baseUrl}/latest.user.js`,
    }));
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?preview=${encodeURIComponent(`${server.baseUrl}/thing.user.js`)}`);
    await page.locator('#install-btn').click();
    await page.waitForURL(/[?&]script=/);

    const probes = async () => {
      const [collection] = await sm.getCollections();
      return (await sm.getCollectionWithScripts(collection.id))!.scripts[0]?.versionProbes ?? [];
    };
    await expect.poll(probes).toHaveLength(1);
    expect((await probes())[0]).toMatchObject({ kind: 'update', version: '2.0' });
    await page.close();
  });

  test('a whole collection added is checked for newer versions without an Update', async ({
    sm, extensionContext, extensionId,
  }) => {
    const dir = ScriptsDir.create();
    const page = await extensionContext.newPage();
    try {
      server.setRoute('/latest.user.js', metaBlock('2.0'));
      for (const name of ['One', 'Two']) {
        dir.write({
          relativePath: `${name}.user.js`,
          meta: {
            name, match: ['https://example.com/*'],
            extra: ['// @version 1.0', `// @downloadURL ${server.baseUrl}/latest.user.js`],
          },
          body: '',
        });
      }
      await page.goto(`chrome-extension://${extensionId}/collections.html`);
      await page.evaluate(async (path) => {
        const client = await import('./extension/worker-client.js' as string);
        await client.createCollection({ kind: 'location', path });
      }, dir.path);
      await expect(page.locator('tr[data-script-id] .file-change-chip-outdated')).toHaveCount(2);
      const [collection] = await sm.getCollections();
      const { scripts } = (await sm.getCollectionWithScripts(collection.id))!;
      expect(scripts.map((s) => s.versionProbes?.[0].version)).toEqual(['2.0', '2.0']);
    } finally {
      await page.close();
      dir.cleanup();
    }
  });

  test('the installed copy is never updated from the probed URL', async ({ sm }) => {
    // @downloadURL points at a *different* body. Honoring it would move
    // the update channel to an origin the user never approved, so the
    // only thing that may cross over is the version number.
    server.setRoute('/official.user.js', versionedScript({
      version: '3.0',
      body: "console.log('OFFICIAL BODY');",
    }));
    server.setRoute('/mirror.user.js', versionedScript({
      version: '1.0',
      downloadUrl: `${server.baseUrl}/official.user.js`,
      body: "console.log('MIRROR BODY');",
    }));

    const collection = await sm.addCollection(`${server.baseUrl}/mirror.user.js`);
    await sm.updateCollection(collection!.id, 'manual');

    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];
    expect(script.bodyText).toContain('MIRROR BODY');
    expect(script.bodyText).not.toContain('OFFICIAL BODY');
    expect(script.versionProbes![0]).toMatchObject({
      kind: 'download',
      version: '3.0',
    });
  });

  test('an unreachable probe URL is recorded as an error, not a refresh failure', async ({ sm }) => {
    server.setRoute('/thing.user.js', versionedScript({
      version: '1.0',
      updateUrl: `${server.baseUrl}/gone.user.js`,
    }));

    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');

    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];
    expect(script.status).toBe('ok');
    expect(script.refreshError).toBeUndefined();
    expect(script.versionProbes![0].version).toBeUndefined();
    expect(script.versionProbes![0].error).toBeTruthy();
  });

  test('a script loaded from its download URL is not probed, or outdated', async ({
    extensionContext, extensionId, sm,
  }) => {
    // The common Greasy Fork shape. The update URL can be ahead of the
    // script's own for a moment after a release. The next refresh loads
    // the new version, so nothing should say it can't.
    const own = `${server.baseUrl}/thing.user.js`;
    server.setRoute('/thing.meta.js', metaBlock('2.0'));
    server.setRoute('/thing.user.js', versionedScript({
      version: '1.0', downloadUrl: own, updateUrl: `${server.baseUrl}/thing.meta.js`,
    }));

    const collection = await sm.addCollection(own);
    const requests = (path: string) => server.requestLog.filter((e) => e.path === path).length;
    const before = requests('/thing.user.js');
    await sm.updateCollection(collection!.id, 'manual');

    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];
    expect(script.versionProbes).toBeUndefined();
    // One request for the refresh itself, none for a probe.
    expect(requests('/thing.user.js')).toBe(before + 1);
    expect(requests('/thing.meta.js')).toBe(0);

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${script.id}`);
    await expect(page.locator('#header-summary dt').filter({ hasText: /^Version$/ })).toHaveCount(1);
    await expect(page.locator('#header-summary dt', { hasText: 'Version at' })).toHaveCount(0);
    await expect(page.locator('.file-change-chip-outdated')).toHaveCount(0);
    await page.close();
  });

  test('the Log records OUTDATED, and No longer outdated once the copy catches up', async ({ sm }) => {
    server.setRoute('/latest.user.js', metaBlock('2.0'));
    server.setRoute('/thing.user.js', versionedScript({
      version: '1.0',
      updateUrl: `${server.baseUrl}/latest.user.js`,
    }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');
    const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;

    // A plain info entry, with no state: OUTDATED is a chip beside the
    // script, not a WARNING the user has to clear.
    const outdated = (await sm.getScriptLog(scriptId)).filter((e) => /Newer version 2\.0/.test(e.message));
    expect(outdated).toHaveLength(1);
    expect(outdated[0]).toMatchObject({ level: 'info' });
    expect(outdated[0].state).toBeUndefined();
    expect(await sm.getMaxLogLevel(scriptId)).toBe('info');

    // The collection catches up. The probe answer is unchanged (2.0);
    // it is OUR version that moved, so the refresh outcome — not the
    // probe — is what notices the chip going away.
    server.setRoute('/thing.user.js', versionedScript({
      version: '2.0',
      updateUrl: `${server.baseUrl}/latest.user.js`,
    }));
    await sm.syncNow();
    await sm.updateCollection(collection!.id, 'manual');
    const recovered = (await sm.getScriptLog(scriptId)).filter((e) => /No longer outdated/.test(e.message));
    expect(recovered).toHaveLength(1);
    expect(recovered[0]).toMatchObject({ message: 'No longer outdated: The script changed from version 1.0 to 2.0' });
  });

  test('a persisted OUTDATED is restated at startup, so the chip has a line', async ({ sm }) => {
    server.setRoute('/latest.user.js', metaBlock('2.0'));
    server.setRoute('/thing.user.js', versionedScript({
      version: '1.0',
      updateUrl: `${server.baseUrl}/latest.user.js`,
    }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');
    const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;

    // Chrome restart: the session log is gone, the probe on the row is
    // not. The probe only reports a transition, and re-probing finds
    // the same 2.0, so without the replay the chip would sit over an
    // empty Log for the whole session.
    await sm.clearScriptLog(scriptId);
    await sm.replayScriptLogsAtBoot();

    const restated = (await sm.getScriptLog(scriptId)).filter((e) => e.source === 'extension-startup');
    expect(restated).toHaveLength(1);
    expect(restated[0]).toMatchObject({
      level: 'info',
      message: `Newer version 2.0 (current is 1.0) available at update URL: ${server.baseUrl}/latest.user.js`,
    });
  });

  test('the startup restatement skips a row that is not running', async ({ sm }) => {
    // A local file rather than an http(s) route: over http a body that
    // stops parsing is treated as a login page standing in for the
    // script and keeps the good copy running (UPDATE FAILED), whereas a
    // local edit that breaks the header is flagged INVALID at once.
    const dir = ScriptsDir.create();
    try {
      server.setRoute('/latest.user.js', metaBlock('2.0'));
      dir.writeRaw('thing.user.js', versionedScript({
        version: '1.0',
        updateUrl: `${server.baseUrl}/latest.user.js`,
      }));
      const collection = await sm.addCollection(dir.path);
      await sm.updateCollection(collection!.id, 'manual');
      const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;
      expect((await sm.getCollectionWithScripts(collection!.id))!.scripts[0].versionProbes).toHaveLength(1);

      // The script goes bad in place. The stale probe stays on the row
      // (an invalid row shows no OUTDATED chip, so nothing is on screen
      // that shouldn't be), but the replay must not restate it: the row
      // isn't running 1.0, and the line would land after the INVALID one.
      dir.writeRaw('thing.user.js', 'not a userscript\n');
      await sm.updateCollection(collection!.id, 'manual');
      const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];
      expect(script.status).toBe('invalid');

      await sm.clearScriptLog(scriptId);
      await sm.replayScriptLogsAtBoot();
      const restated = (await sm.getScriptLog(scriptId)).filter((e) => e.source === 'extension-startup');
      expect(restated.map((e) => e.state)).toEqual(['invalid']);
    } finally {
      dir.cleanup();
    }
  });

  test('a local edit\'s UPDATE AVAILABLE chip hides the OUTDATED chip', async ({
    extensionContext, extensionId, sm,
  }) => {
    const dir = ScriptsDir.create();
    const page = await extensionContext.newPage();
    try {
      server.setRoute('/latest.user.js', metaBlock('2.0'));
      const text = versionedScript({ version: '1.0', updateUrl: `${server.baseUrl}/latest.user.js` });
      dir.writeRaw('thing.user.js', text);
      const collection = await sm.addCollection(dir.path);
      await sm.updateCollection(collection!.id, 'manual');
      await page.goto(`chrome-extension://${extensionId}/collections.html`);
      const outdated = page.locator('.script-table .file-change-chip-outdated');
      await expect(outdated).toBeVisible();
      // The edit may be the newer version.
      dir.writeRaw('thing.user.js', `${text}// edited\n`);
      await page.reload();
      const edited = page.locator('.script-table .file-change-chip-modified');
      await expect(edited).toHaveText('update available');
      await expect(outdated).toBeHidden();
      // It opens the script page, as the OUTDATED chip does.
      const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;
      await expect(edited).toHaveAttribute('href', `userscript.html?script=${scriptId}`);
      // An Update loads the edit, which is still behind the probe.
      await sm.updateCollection(collection!.id, 'manual');
      await page.reload();
      await expect(edited).toHaveCount(0);
      await expect(outdated).toBeVisible();
    } finally {
      await page.close();
      dir.cleanup();
    }
  });

  test('a script kept as text shows OUTDATED on its page and in the other versions table', async ({
    extensionContext, extensionId, sm,
  }) => {
    server.setRoute('/latest.user.js', metaBlock('2.0'));
    const text = versionedScript({ version: '1.0', updateUrl: `${server.baseUrl}/latest.user.js` });
    server.setRoute('/thing.user.js', text);
    // Two copies of one script: one from a URL, one pushed by sm-dev.
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');
    const pushed = await sm.writeRunScript({ run: 'probe-run', text });
    await sm.updateScript(pushed.scriptId, 'manual', 'force');
    await expect.poll(async () => (await sm.getAllScriptMetas() as { id: string; versionProbes?: unknown[] }[])
      .find((s) => s.id === pushed.scriptId)?.versionProbes?.length ?? 0).toBe(1);

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${pushed.scriptId}`);
    const own = page.locator('#header-summary .filename-cell .file-change-chip-outdated');
    await expect(own).toHaveText('outdated');
    await expect(own).toHaveAttribute('title', /\nThis script has no location to update from, so it doesn't update\./);
    await expect(own).toHaveAttribute('title', /\n\nInstalled version: 1\.0\n/);
    // Both copies, in the other versions table.
    await expect(page.locator('#other-versions td.col-location .file-change-chip-outdated')).toHaveCount(2);
    await page.close();
  });

  test('dropping @updateURL clears a stale probe annotation', async ({ sm }) => {
    server.setRoute('/latest.user.js', metaBlock('2.0'));
    server.setRoute('/thing.user.js', versionedScript({
      version: '1.0',
      updateUrl: `${server.baseUrl}/latest.user.js`,
    }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');
    expect((await sm.getCollectionWithScripts(collection!.id))!.scripts[0].versionProbes).toHaveLength(1);

    // The author removes the header. Without an explicit clear, the row
    // would keep showing OUTDATED against a URL it no longer names.
    server.setRoute('/thing.user.js', versionedScript({ version: '1.0' }));
    await sm.syncNow();
    await sm.updateCollection(collection!.id, 'manual');

    expect((await sm.getCollectionWithScripts(collection!.id))!.scripts[0].versionProbes)
      .toBeUndefined();
    // The OUTDATED chip went away, so the Log says so.
    const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;
    const recovered = (await sm.getScriptLog(scriptId)).filter((e) => /No longer outdated/.test(e.message));
    expect(recovered.map((e) => e.message)).toEqual([
      "No longer outdated: The script's header or location changed, so the update URL that had version 2.0 "
      + `(current is 1.0) is no longer checked: ${server.baseUrl}/latest.user.js`,
    ]);
  });

  test('the Log says when the upstream goes back to an older version', async ({ sm }) => {
    server.setRoute('/latest.user.js', metaBlock('2.0'));
    server.setRoute('/thing.user.js', versionedScript({
      version: '1.0',
      updateUrl: `${server.baseUrl}/latest.user.js`,
    }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');
    const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;
    server.setRoute('/latest.user.js', metaBlock('1.0'));
    await sm.updateScript(scriptId, 'manual', 'force');
    // Polled: `updateScript` doesn't wait for the version check.
    await expect.poll(async () => (await sm.getScriptLog(scriptId))
      .map((e) => e.message).filter((m) => /No longer outdated/.test(m))).toEqual([
      `No longer outdated: The update URL now has version 1.0 (current is 1.0) instead of 2.0: ${server.baseUrl}/latest.user.js`,
    ]);
  });

  test('the download URL is checked through its update URL, or directly when that fails', async ({ sm }) => {
    const updateUrl = `${server.baseUrl}/a.meta.js`;
    const downloadUrl = `${server.baseUrl}/b.user.js`;
    server.setRoute('/a.meta.js', metaBlock('2.0'));
    server.setRoute('/b.user.js', versionedScript({ version: '2.0' }));
    server.setRoute('/thing.user.js', versionedScript({ version: '1.0', updateUrl, downloadUrl }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    const probes = async () => {
      await sm.syncNow();
      await sm.updateCollection(collection!.id, 'manual');
      return (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].versionProbes;
    };
    const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;
    // The Log names both URLs, and which one the version came from.
    const lastLog = async () => (await sm.getScriptLog(scriptId))
      .filter((e) => e.source === 'version-probe').at(-1)?.message;
    const downloads = () => server.requestLog.filter((e) => e.path === '/b.user.js').length;
    expect(await probes()).toMatchObject([{ kind: 'download', url: downloadUrl, checkUrl: updateUrl, version: '2.0' }]);
    expect(downloads()).toBe(0);
    expect(await lastLog()).toBe(`Newer version 2.0 (current is 1.0) available at download URL: ${downloadUrl} `
      + `(version read from update URL: ${updateUrl})`);

    // The update URL falls behind.
    server.setRoute('/a.meta.js', metaBlock('1.0'));
    await probes();
    expect(await lastLog()).toBe('No longer outdated: The download URL now has version 1.0 (current is 1.0) '
      + `instead of 2.0: ${downloadUrl} (version read from update URL: ${updateUrl})`);

    server.removeRoute('/a.meta.js');
    server.setRoute('/b.user.js', versionedScript({ version: '3.0' }));
    const direct = await probes();
    expect(direct).toMatchObject([{ kind: 'download', url: downloadUrl, version: '3.0' }]);
    expect(direct![0].error).toBeUndefined();
    expect(downloads()).toBe(1);
    expect(await lastLog()).toBe(`Newer version 3.0 (current is 1.0) available at download URL: ${downloadUrl} `
      + `(version read from download URL, since update URL gave none: ${updateUrl})`);

    // With only an update URL left, it has to be the script itself. The
    // version found before is dropped with the rejection.
    server.setRoute('/a.meta.js', metaBlock('2.0'));
    server.setRoute('/thing.user.js', versionedScript({ version: '1.0', updateUrl }));
    const remaining = await probes();
    expect(remaining).toHaveLength(1);
    expect(remaining![0]).toMatchObject({ kind: 'update', url: updateUrl, error: NOT_USER_JS });
    expect(remaining![0].version).toBeUndefined();
  });

  test('a probe failure keeps the version it already found', async ({ sm }) => {
    // Retracting a verdict because the host 500'd this afternoon would
    // flap OUTDATED off and on, and re-log the transition each time.
    server.setRoute('/latest.user.js', metaBlock('2.0'));
    server.setRoute('/thing.user.js', versionedScript({
      version: '1.0',
      updateUrl: `${server.baseUrl}/latest.user.js`,
    }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');
    expect((await sm.getCollectionWithScripts(collection!.id))!.scripts[0].versionProbes![0].version)
      .toBe('2.0');

    server.removeRoute('/latest.user.js');
    await sm.syncNow();
    await sm.updateCollection(collection!.id, 'manual');

    const probe = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].versionProbes![0];
    expect(probe.version).toBe('2.0');
    expect(probe.error).toBeTruthy();
  });

  test('a background check does not re-probe a fresh answer', async ({ sm }) => {
    // The pacing that keeps probes off the per-navigation and
    // per-reload paths. `manual` mode is deliberately NOT enough to
    // force a probe — only an explicit Update click is.
    server.setRoute('/latest.user.js', metaBlock('2.0'));
    server.setRoute('/thing.user.js', versionedScript({
      version: '1.0',
      updateUrl: `${server.baseUrl}/latest.user.js`,
    }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;
    await sm.updateCollection(collection!.id, 'manual');
    const afterFirst = server.requestLog.filter((e) => e.path === '/latest.user.js').length;
    expect(afterFirst).toBe(1);

    // The reload fast-path's call shape: manual mode, default policy.
    await sm.updateScript(scriptId, 'manual');
    expect(server.requestLog.filter((e) => e.path === '/latest.user.js').length)
      .toBe(afterFirst);

    // An explicit Update still checks now.
    await sm.updateCollection(collection!.id, 'manual');
    expect(server.requestLog.filter((e) => e.path === '/latest.user.js').length)
      .toBe(afterFirst + 1);
  });

  test('the collections page shows an OUTDATED chip with the newer version on hover', async ({
    extensionContext, extensionId, sm,
  }) => {
    server.setRoute('/latest.user.js', metaBlock('2.5'));
    server.setRoute('/thing.user.js', versionedScript({
      version: '1.0',
      updateUrl: `${server.baseUrl}/latest.user.js`,
    }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');
    await sm.syncNow();

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    // The status shows how it runs; the chip after the name says a newer
    // version is elsewhere.
    await expect(page.locator('.script-table td.status-cell a')).toHaveText('OK');
    const chip = page.locator('.script-table .file-change-chip-outdated');
    await expect(chip).toHaveText('outdated');
    await expect(chip).toHaveAttribute('title', new RegExp(
      `^This script's @updateURL has a newer version\\.\\n.*\\n\\nInstalled version: 1\\.0 from ${server.baseUrl}/thing\\.user\\.js\\nUpdate URL version: 2\\.5 at `));

    // Clicking the chip opens the script page.
    const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;
    const [opened] = await Promise.all([extensionContext.waitForEvent('page'), chip.click()]);
    await expect(opened).toHaveURL(`${EXTENSION_SCHEME}//${extensionId}/userscript.html?script=${scriptId}`);
    await opened.close();

    // And the viewer's details panel carries the comparison.
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${scriptId}`);
    await expect(page.locator('#header-summary')).toContainText('Version at URL');
    await expect(page.locator('#header-summary .version-value.version-newer')).toHaveText('2.5 (Newer)');
    await expect(page.locator('#header-summary .filename-cell .file-change-chip-outdated')).toHaveCount(1);
    await page.close();
  });

  test('the viewer offers DIFF and Install for a newer copy at the download URL', async ({
    extensionContext, extensionId, sm,
  }) => {
    const updateUrl = `${server.baseUrl}/thing.meta.js`;
    const downloadUrl = `${server.baseUrl}/new.user.js`;
    server.setRoute('/thing.meta.js', metaBlock('2.0'));
    server.setRoute('/new.user.js', versionedScript({ version: '2.0', body: "console.log('new');" }));
    server.setRoute('/thing.user.js', versionedScript({ version: '1.0', updateUrl, downloadUrl }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');
    await sm.syncNow();
    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${script.id}`);
    const dt = (label: string) => page.locator('#header-summary dt').filter({ hasText: new RegExp(`^${label}$`) });
    const dd = (label: string) => dt(label).locator('+ dd');
    // The URL has a row of its own, with its version right under it. The
    // update URL is only how the version is read, so it has none.
    const version = (urlLabel: string) => dt(urlLabel).locator('+ dd + dt + dd');
    await expect(dt('Update URL')).toHaveCount(0);
    await expect(dt('Download URL').locator('+ dd + dt')).toHaveText('Version at URL');
    await expect(dd('Download URL')).toHaveText(downloadUrl);
    // A newer copy there is what OUTDATED means, so its URL is tinted
    // too. It has a copy button.
    await expect(dd('Download URL').locator('.filename-text')).toHaveClass(/version-newer/);
    await expect(dd('Download URL').locator('.copy-btn')).toHaveCount(1);

    const download = version('Download URL');
    await expect(download.locator('.version-value')).toHaveText('2.0 (Newer)');
    await expect(download.locator('button.version-diff')).toHaveAttribute(
      'data-href', `compare.html?preview=${encodeURIComponent(downloadUrl)}&other=${script.id}&as=download`);
    const [compare] = await Promise.all([
      extensionContext.waitForEvent('page'),
      download.locator('button.version-diff').click(),
    ]);
    await expect(compare.locator('.side-preview')).toHaveText('Version at download URL');
    await compare.close();
    // Install opens the install preview for the download URL.
    const [preview] = await Promise.all([
      extensionContext.waitForEvent('page'),
      download.getByRole('button', { name: 'Install…' }).click(),
    ]);
    await expect(preview).toHaveURL(
      `${EXTENSION_SCHEME}//${extensionId}/userscript.html?preview=${encodeURIComponent(downloadUrl)}`);
    await preview.close();

    // The OUTDATED chip names the download URL too.
    await expect(page.locator('#header-summary .filename-cell .file-change-chip-outdated'))
      .toHaveAttribute('title', new RegExp(`@downloadURL has a newer version[^]*Download URL version: 2\\.0 at ${downloadUrl}`));
    await page.close();
  });

  // The viewer drops probe rows the reader would learn nothing from,
  // so "no row" has to mean "nothing to act on" — which only holds if
  // the cases that DO need acting on always keep theirs.
  test('a probe that agrees with the running version gets no row', async ({
    extensionContext, extensionId, sm,
  }) => {
    server.setRoute('/latest.user.js', metaBlock('1.0'));
    server.setRoute('/thing.user.js', versionedScript({
      version: '1.0',
      updateUrl: `${server.baseUrl}/latest.user.js`,
    }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');
    await sm.syncNow();
    // The probe really did resolve — this is a dropped row, not a
    // missing probe, which is what makes the assertion below mean
    // something.
    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];
    expect(script.versionProbes![0].version).toBe('1.0');

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${script.id}`);
    // Anchored, since a bare `hasText` would also match the
    // `Version at URL` row this test is asserting is absent.
    await expect(page.locator('#header-summary dt').filter({ hasText: /^Version$/ }))
      .toHaveCount(1);
    await expect(page.locator('#header-summary dt', { hasText: 'Version at' })).toHaveCount(0);
    await page.close();
  });

  // The other half of the rule: a probe whose version AGREES is
  // dropped, but not when its latest check failed. A script whose
  // @updateURL dies after one good check would otherwise look
  // permanently up to date.
  test('an agreeing probe whose latest check failed still gets a row', async ({
    extensionContext, extensionId, sm,
  }) => {
    server.setRoute('/latest.user.js', metaBlock('1.0'));
    server.setRoute('/thing.user.js', versionedScript({
      version: '1.0',
      updateUrl: `${server.baseUrl}/latest.user.js`,
    }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');
    // First check agrees, so at this point there is deliberately no row.
    const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${scriptId}`);
    await expect(page.locator('#header-summary dt', { hasText: 'Version at' })).toHaveCount(0);

    // Now the upstream goes away.
    server.removeRoute('/latest.user.js');
    await sm.syncNow();
    await sm.updateCollection(collection!.id, 'manual');
    const probe = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].versionProbes![0];
    expect(probe.version).toBe('1.0');
    expect(probe.error).toBeTruthy();

    await page.reload();
    const row = page.locator('#header-summary dt', { hasText: 'Version at URL' })
      .locator('+ dd');
    // The version matches ours and is old news; the failed re-check is
    // what the row is here to say, so it's the value.
    await expect(row).toHaveText(probe.error!);
    // …and the version it displaced rides along in the tooltip.
    await expect(row).toHaveAttribute('title', /Last known version: 1\.0/);
    await page.close();
  });

  // One side declaring a version and the other not is a difference
  // worth seeing, even though it can't be ranked. The script's own row
  // says `<none>` so the comparison has both halves on screen.
  test('an upstream version with no local @version shows <none> against it', async ({
    extensionContext, extensionId, sm,
  }) => {
    server.setRoute('/latest.user.js', metaBlock('2.0'));
    // Deliberately no `@version` on the installed script.
    server.setRoute('/thing.user.js', [
      '// ==UserScript==',
      '// @name        Unversioned',
      '// @match       https://example.com/*',
      `// @updateURL   ${server.baseUrl}/latest.user.js`,
      '// ==/UserScript==',
      '',
    ].join('\n'));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');
    await sm.syncNow();
    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];
    expect(script.versionProbes![0].version).toBe('2.0');

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${script.id}`);
    await expect(page.locator('#header-summary dt').filter({ hasText: /^Version$/ })
      .locator('+ dd')).toHaveText('<none>');
    const row = page.locator('#header-summary dt', { hasText: 'Version at URL' })
      .locator('+ dd');
    // Bare number: we can't say which is ahead, so no (Newer)/(Older)…
    await expect(row.locator('.version-value')).toHaveText('2.0');
    // …and no highlight, which is reserved for a known-newer upstream.
    await expect(page.locator('#header-summary .version-newer')).toHaveCount(0);
    await page.close();
  });

  // A probe can't set a status, so outside the Log this row is the only
  // place a permanently broken @updateURL is reported. It
  // must survive the row-dropping rule above.
  test('a probe that never resolved a version keeps its row, showing the error', async ({
    extensionContext, extensionId, sm,
  }) => {
    server.setRoute('/thing.user.js', versionedScript({
      version: '1.0',
      updateUrl: `${server.baseUrl}/gone.user.js`,
    }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');
    await sm.syncNow();
    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];
    const probeError = script.versionProbes![0].error!;

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${script.id}`);
    const row = page.locator('#header-summary dt', { hasText: 'Version at URL' })
      .locator('+ dd');
    await expect(row).toHaveText(probeError);
    // Not highlighted — there's no newer version, there's no answer.
    await expect(page.locator('#header-summary .version-newer')).toHaveCount(0);
    // And the status is untouched: a probe failure is not a script failure.
    await expect(page.locator('#header-summary dt', { hasText: 'Status' }).locator('+ dd'))
      .toHaveText('OK');
    await page.close();
  });

  test('a failed check says why, in red when there was no script to read', async ({
    extensionContext, extensionId, sm,
  }) => {
    const own = `${server.baseUrl}/thing.user.js`;
    server.setRoute('/thing.user.js', versionedScript({ version: '1.0', downloadUrl: `${server.baseUrl}/new.user.js` }));
    const collection = await sm.addCollection(own);
    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];
    const page = await extensionContext.newPage();
    const row = page.locator('#header-summary dt', { hasText: 'Version at URL' }).locator('+ dd');
    for (const [content, error, red] of [
      [null, 'Unable to fetch: The server returned HTTP 404', true],
      ['<!doctype html><p>Sign in</p>',
        'Unable to fetch: The server returned an HTML page, not JavaScript; the link may be dead or behind a login', true],
      ['console.log(1);', 'Invalid script: No // ==UserScript== metadata block, so this is not a userscript', true],
      ['// ==UserScript==\n// @name Versioned\n// ==/UserScript==\n', 'Script at URL has no @version', false],
    ] as const) {
      if (content !== null) server.setRoute('/new.user.js', content);
      await sm.updateCollection(collection!.id, 'manual');
      await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${script.id}`);
      await expect(row).toHaveText(error);
      await expect(row).toHaveCSS('color', red ? 'rgb(187, 0, 0)' : /^(?!rgb\(187, 0, 0\))/);
    }
    await page.close();
  });

  test('the Log records a check that starts failing once, and again after a restart', async ({ sm }) => {
    const updateUrl = `${server.baseUrl}/new.meta.js`;
    const downloadUrl = `${server.baseUrl}/new.user.js`;
    server.setRoute('/new.meta.js', metaBlock('1.0'));
    server.setRoute('/new.user.js', versionedScript({ version: '1.0' }));
    server.setRoute('/thing.user.js', versionedScript({ version: '1.0', updateUrl, downloadUrl }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;
    const update = () => sm.updateCollection(collection!.id, 'manual');
    const failures = async () => (await sm.getScriptLog(scriptId))
      .filter((e) => /^Could not check the version/.test(e.message));
    await update();
    expect(await failures()).toEqual([]);

    // The download URL still answers, so nothing has failed yet.
    server.removeRoute('/new.meta.js');
    await update();
    expect(await failures()).toEqual([]);

    server.setRoute('/new.user.js', 'console.log(1);');
    await update();
    await update();
    const message = `Could not check the version at update URL: ${updateUrl} (Unable to fetch: The server returned HTTP 404), `
      + `or at download URL: ${downloadUrl} `
      + '(Invalid script: No // ==UserScript== metadata block, so this is not a userscript)';
    expect(await failures()).toMatchObject([{ level: 'info', source: 'version-probe', message }]);
    expect(await sm.getMaxLogLevel(scriptId)).toBe('info');

    await sm.clearScriptLog(scriptId);
    await sm.replayScriptLogsAtBoot();
    expect(await failures()).toMatchObject([{ source: 'extension-startup', message }]);
  });

  test('a download URL that is not a .user.js is rejected, unread', async ({
    extensionContext, extensionId, sm,
  }) => {
    server.setRoute('/new.js', versionedScript({ version: '2.0' }));
    server.setRoute('/thing.user.js', versionedScript({ version: '1.0', downloadUrl: `${server.baseUrl}/new.js` }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');
    const script = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0];
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${script.id}`);
    const row = page.locator('#header-summary dt', { hasText: 'Version at URL' }).locator('+ dd');
    await expect(row).toHaveText(NOT_USER_JS);
    await expect(row).toHaveCSS('color', 'rgb(187, 0, 0)');
    await expect(row.locator('button')).toHaveCount(0);
    await expect(page.locator('.file-change-chip-outdated')).toHaveCount(0);
    expect(server.requestLog.filter((e) => e.path === '/new.js')).toHaveLength(0);
    await page.close();
  });

  test('a copy ahead of its upstream reads Older, and stays OK', async ({
    extensionContext, extensionId, sm,
  }) => {
    // A local edit that outruns the published version is normal — it's
    // reported, but it isn't a problem.
    server.setRoute('/latest.user.js', metaBlock('1.0'));
    server.setRoute('/thing.user.js', versionedScript({
      version: '2.0',
      updateUrl: `${server.baseUrl}/latest.user.js`,
    }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.updateCollection(collection!.id, 'manual');
    await sm.syncNow();

    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    await expect(page.locator('.script-table td.status-cell a')).toHaveText('OK');

    const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;
    await page.goto(`chrome-extension://${extensionId}/userscript.html?script=${scriptId}`);
    await expect(page.locator('#header-summary')).toContainText('1.0 (Older)');
    await expect(page.locator('#header-summary .version-newer')).toHaveCount(0);
    await page.close();
  });
  // A probe result is a display annotation, but it is stored on the
  // script row — and every `script:*` write used to schedule a full
  // unregister-all + register-all across every registered script. An
  // Update All probes each script in turn and writes each result
  // separately, so the annotation pass alone produced a re-registration
  // per probed script: measured at 23 syncs averaging 356ms on a
  // 177-script profile, most of them after the refresh had finished.
  //
  // Both halves are asserted together on purpose. The suppression is
  // only correct if it is narrow, and "we stopped re-registering" is a
  // bug, not a fix, if a real edit stops re-registering too.
  test('a probe-only or verdict-only write does not re-register, but a body change still does', async ({ sm, getServiceWorker }) => {
    server.setRoute('/thing.user.js', versionedScript({ version: '1.0' }));
    const collection = await sm.addCollection(`${server.baseUrl}/thing.user.js`);
    await sm.syncNow();
    const scriptId = (await sm.getCollectionWithScripts(collection!.id))!.scripts[0].id;

    // Count what actually reaches Chrome, rather than trusting a log
    // line. Both calls that place a spec: an incremental sync UPDATES a
    // script Chrome already holds rather than registering it, so
    // counting `register` alone would read a real edit as no work.
    const sw = await getServiceWorker();
    await sw.evaluate(() => {
      const w = self as unknown as { __regCalls: number };
      w.__regCalls = 0;
      const origRegister = chrome.userScripts.register.bind(chrome.userScripts);
      chrome.userScripts.register = ((specs: unknown[]) => {
        w.__regCalls++;
        return origRegister(specs as Parameters<typeof origRegister>[0]);
      }) as typeof chrome.userScripts.register;
      const origUpdate = chrome.userScripts.update.bind(chrome.userScripts);
      chrome.userScripts.update = ((specs: unknown[]) => {
        w.__regCalls++;
        return origUpdate(specs as Parameters<typeof origUpdate>[0]);
      }) as typeof chrome.userScripts.update;
    });
    const regCalls = () => sw.evaluate(() => (self as unknown as { __regCalls: number }).__regCalls);
    // Longer than scheduleSync's 50ms debounce, so a sync that WAS
    // scheduled has landed by the time we read the counter.
    const settle = () => new Promise((r) => setTimeout(r, 400));

    // Write a probe onto the row, changing nothing else — the exact
    // shape `setVersionProbes` produces.
    await sw.evaluate(async (id: string) => {
      const key = `script:${id}`;
      const got = await chrome.storage.local.get(key);
      const row = got[key] as Record<string, unknown>;
      await (self as unknown as { SourceMonkey: { seedStorage(items: Record<string, unknown>): Promise<void> } }).SourceMonkey.seedStorage({
        [key]: {
          ...row,
          versionProbes: [{
            kind: 'update', url: 'https://example.com/x.meta.js',
            checkedAt: 123, version: '9.9',
          }],
        },
      });
    }, scriptId);
    await settle();
    expect(await regCalls()).toBe(0);

    // The parse check's passing verdict landing on its own, the write
    // that follows a deferred check: no sync either.
    await sw.evaluate(async (id: string) => {
      const key = `script:${id}`;
      const got = await chrome.storage.local.get(key);
      const row = got[key] as Record<string, unknown>;
      await (self as unknown as { SourceMonkey: { seedStorage(items: Record<string, unknown>): Promise<void> } }).SourceMonkey.seedStorage({
        [key]: { ...row, parseCheckedHash: 'verdict-key' },
      });
    }, scriptId);
    await settle();
    expect(await regCalls()).toBe(0);

    // Same row, real content change: this one has to reach Chrome, or
    // the page keeps running the old body.
    await sw.evaluate(async (id: string) => {
      const key = `script:${id}`;
      const got = await chrome.storage.local.get(key);
      const row = got[key] as Record<string, unknown>;
      await (self as unknown as { SourceMonkey: { seedStorage(items: Record<string, unknown>): Promise<void> } }).SourceMonkey.seedStorage({
        // An inline body, which reads as it is in place of the row's blob.
        [key]: { ...row, bodyBlobRef: undefined, bodyText: 'console.log("edited");', contentHash: 'changed' },
      });
    }, scriptId);
    await settle();
    expect(await regCalls()).toBeGreaterThan(0);
  });
});
