// A removal takes two storage calls: a `set` that drops the script or
// collection from its list, then a `remove` of the rows. These stop it
// between the two and check that it still finishes
// (docs/storage.md#removals).

import type { Worker } from '@playwright/test';
import { test, expect } from '../fixtures/extension';
import type { SmApi } from '../fixtures/sw-api';
import { UserscriptServer, userscriptText } from '../fixtures/userscript-server';
import { stopServiceWorker, wakeServiceWorker } from '../fixtures/worker-stop';

test.describe('interrupted removals', () => {
  let server: UserscriptServer;
  test.beforeEach(async () => { server = await UserscriptServer.start(); });
  test.afterEach(async () => { await server.stop(); });

  // A collection of two scripts, with a stored value each.
  async function setUp(sm: SmApi): Promise<{ id: string; scriptIds: string[] }> {
    const { id } = (await sm.createCollection({ kind: 'scripts', name: 'Mine' }))!;
    for (const name of ['One', 'Two']) {
      server.setRoute(`/${name}.user.js`, userscriptText(name));
      await sm.installScript(`${server.baseUrl}/${name}.user.js`, { collectionId: id });
    }
    const { scriptIds } = (await sm.getCollectionWithScripts(id))!.collection;
    await sm.seedStorage(Object.fromEntries(scriptIds.map((sid) => [`gmval:${sid}:k`, 1])));
    return { id, scriptIds };
  }

  // Makes the next `remove` of a script row fail, once.
  const failNextRemove = (sw: Worker) => sw.evaluate(() => {
    const area = chrome.storage.local;
    const real = area.remove;
    area.remove = (async (keys: string | string[]) => {
      if (![keys].flat().some((k) => k.startsWith('script:'))) return await real(keys);
      area.remove = real;
      throw new Error('stopped');
    }) as typeof area.remove;
  });

  const storedKeys = (sw: Worker) => sw.evaluate(() => chrome.storage.local.getKeys());

  test('the membership repair finishes a script\'s removal rather than listing it again', async ({ sm, getServiceWorker }) => {
    const { id, scriptIds: [kept, gone] } = await setUp(sm);
    const sw = await getServiceWorker();
    await failNextRemove(sw);
    await expect(sm.removeScript(gone)).rejects.toThrow('stopped');
    expect(await storedKeys(sw)).toEqual(expect.arrayContaining([`script:${gone}`, 'pendingRemovals']));

    expect(await sm.reconcileScriptMembership()).toBe(0);
    expect((await sm.getCollectionWithScripts(id))!.collection.scriptIds).toEqual([kept]);
    await expect.poll(async () => (await storedKeys(sw)).filter((k) => k.includes(gone))).toEqual([]);
    expect(await storedKeys(sw)).not.toContain('pendingRemovals');
    expect(await storedKeys(sw)).toEqual(expect.arrayContaining([`script:${kept}`, `gmval:${kept}:k`]));
  });

  test('the next removal finishes an earlier one', async ({ sm, getServiceWorker }) => {
    const { id, scriptIds: [first, second] } = await setUp(sm);
    const sw = await getServiceWorker();
    await failNextRemove(sw);
    await expect(sm.removeScript(first)).rejects.toThrow('stopped');
    await sm.removeScript(second);
    const keys = await storedKeys(sw);
    expect(keys.filter((k) => k.startsWith('script:') || k === 'pendingRemovals')).toEqual([]);
    // Its values too, not only its rows.
    await expect.poll(async () => (await storedKeys(sw)).filter((k) => k.startsWith('gmval:'))).toEqual([]);
    expect((await sm.getCollectionWithScripts(id))!.collection.scriptIds).toEqual([]);
  });

  test('a new worker finishes a collection\'s removal', async ({
    extensionContext, extensionId, fixtureServer, sm, getServiceWorker,
  }) => {
    const { id, scriptIds } = await setUp(sm);
    await sm.syncNow();
    const registered = async () => (await getServiceWorker()).evaluate(async (ids) => (
      (await chrome.userScripts.getScripts()).filter((s) => ids.some((x) => s.id.includes(x))).length), scriptIds);
    expect(await registered()).toBeGreaterThan(0);
    await failNextRemove(await getServiceWorker());
    await expect(sm.removeCollection(id)).rejects.toThrow('stopped');
    expect(await storedKeys(await getServiceWorker())).toContain(`collection:${id}`);

    await stopServiceWorker(extensionContext, extensionId);
    await wakeServiceWorker(extensionContext, `${fixtureServer.baseUrl}/other.html`);
    await expect.poll(async () => (await storedKeys(await getServiceWorker()))
      .filter((k) => k === 'pendingRemovals' || [id, ...scriptIds].some((x) => k.includes(x)))).toEqual([]);
    await expect.poll(registered).toBe(0);
  });

  test('a script dropped by a refresh is removed later', async ({ sm, getServiceWorker }) => {
    const list = (...paths: string[]) => server.setRoute('/script_manifest.json',
      JSON.stringify({ scripts: paths.map((path) => ({ path })) }));
    for (const name of ['one', 'two']) server.setRoute(`/${name}.user.js`, userscriptText(name));
    list('one.user.js', 'two.user.js');
    const { id } = (await sm.addCollection(`${server.baseUrl}/script_manifest.json`))!;
    const { scripts } = (await sm.getCollectionWithScripts(id))!;
    const gone = scripts.find((s) => s.relativePath === 'two.user.js')!.id;
    list('one.user.js');
    const sw = await getServiceWorker();
    await failNextRemove(sw);
    await expect(sm.updateCollection(id, 'manual')).rejects.toThrow('stopped');
    expect(await storedKeys(sw)).toContain(`script:${gone}`);
    expect(await sm.reconcileScriptMembership()).toBe(0);
    expect(await storedKeys(sw)).not.toContain(`script:${gone}`);
    expect((await sm.getCollectionWithScripts(id))!.collection.scriptIds).not.toContain(gone);
  });

  test('an sm-dev script written again keeps its new text', async ({ sm, getServiceWorker }) => {
    const push = () => sm.writeRunScript({ run: 'D9-test', name: 'again', text: userscriptText('Again') });
    const { scriptId } = await push();
    const sw = await getServiceWorker();
    await failNextRemove(sw);
    await expect(sm.removeScript(scriptId)).rejects.toThrow('stopped');
    await push();
    await sm.reconcileScriptMembership();
    expect((await storedKeys(sw)).filter((k) => k.startsWith('scratch:'))).toHaveLength(1);
  });

  test('a removal goes ahead when storage has no room to record it', async ({ sm, getServiceWorker }) => {
    const { id, scriptIds: [kept, gone] } = await setUp(sm);
    const sw = await getServiceWorker();
    await sw.evaluate(() => {
      const area = chrome.storage.local;
      const real = area.set;
      area.set = (async (items: Record<string, unknown>) => {
        if (!('pendingRemovals' in items)) return await real(items);
        area.set = real;
        throw new Error('Resource::kQuotaBytes quota exceeded');
      }) as typeof area.set;
    });
    await sm.removeScript(gone);
    expect((await sm.getCollectionWithScripts(id))!.collection.scriptIds).toEqual([kept]);
    expect(await storedKeys(sw)).not.toContain(`script:${gone}`);
  });

  test('a failed scan does not bring back a collection removed meanwhile', async ({ sm, getServiceWorker }) => {
    const manifest = { scripts: [{ path: 'one.user.js' }] };
    server.setRoute('/script_manifest.json', JSON.stringify(manifest));
    server.setRoute('/one.user.js', userscriptText('One'));
    const { id } = (await sm.addCollection(`${server.baseUrl}/script_manifest.json`))!;
    server.setRoute('/script_manifest.json', 'not json', { delayMs: 1000 });
    const refreshing = sm.updateCollection(id, 'manual');
    await server.waitForRequest('/script_manifest.json');
    await sm.removeCollection(id);
    await refreshing;
    expect(await storedKeys(await getServiceWorker())).not.toContain(`collection:${id}`);
  });
});
