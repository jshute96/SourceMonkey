// Worker side of worker-client.ts: the operations extension pages ask
// the service worker to run, since only it writes storage
// (docs/worker-writes.md).
//
// Each entry is the function a page would have called itself, or an
// adapter where that function's own arguments or result can't cross as
// JSON (a timer, a Map) or carry more than the page uses (script
// bodies).

import {
  addCollection, clearScriptValues, createCollection, describeError, getScriptMeta, importScripts, installScript, withoutBodies,
  type AddCollectionResult, type ImportRequest, type InstallTarget, type NewCollectionSpec, type ScriptMeta, type StoredScript,
  moveCollection, moveScript, reconcileScriptMembership, removeCollection, removeScript, setCollectionOptions,
  setScriptsEnabled,
} from './script-store.js';
import {
  enableWithin, setAllScriptsEnabled, setCollectionEnabledExclusive, setScriptEnabledExclusive,
} from './script-enablement.js';
import { isContainerCollection } from './directories.js';
import { turnOffOtherCopies } from './script-identity.js';
import { syncRegistrations } from './injector.js';
import { writeScriptsOn } from './match-index.js';
import {
  addedScriptIds, checkForNewVersions, checkNewScripts, resolveCollectionFiles, updateAllCollections, updateCollection,
  updateScript, type UpdateMode,
} from './script-updater.js';
import type { ProbePolicy } from '../version-probe.js';
import type { ParsedHeader } from '../userscript-header.js';
import { applyConnectChoices, setConnectSite } from './connect-grants.js';
import type { ConnectChoices, ConnectState } from './connect-permissions.js';
import { settleConnectPrompts } from './connect-prompt.js';
import { clearScriptLog } from './script-log.js';
import { peekValues } from './value-store.js';
import { DEBUG_LOGGING_KEY } from '../debug-log.js';
import { GITHUB_AUTH_TOKEN_KEY, setGithubAuthToken } from '../github-auth.js';
import { LOCAL_ROOTS_KEY, readRootsSetting, setConfiguredLocalRoots } from '../local-file-overrides.js';
import { INSTALL_CAPTURE_KEY } from './install-capture.js';
import { DOWNLOADS_COPIES_KEY, registerLocalCopy } from './local-copy.js';
import { SHOW_SUGGESTIONS_KEY } from '../suggestions.js';
import { deleteAllCachedIcons, deleteCachedIcon, ensureCachedIcon, refreshCachedIcon } from './site-icon.js';
import { startPhaseTimer } from '../phase-timing.js';
import { WORKER_OP_PORT, type WorkerOpReply, type WorkerOpRequest } from './worker-client.js';
import { deleteHistory, HISTORY_RETENTION_KEY, markHistorySeen, type HistoryTrigger } from './change-history.js';
import { keepingAlive, runAutoRefresh } from './auto-refresh.js';
import { AUTO_REFRESH_KEY } from './collection-settings.js';
import { recorded, touchAdded } from './history-recorder.js';
import { allowRemoteControl, changeRemoteControl, saveRemoteConnection, turnOffRemoteControl, wakeRemoteControl } from './remote-control.js';

// The settings a page may change: Options, the local copy's Downloads
// folder, and whether the collections page shows its suggestion box.
// Each a whole value, not a read-modify-write, so writing it is all
// the worker does.
const SETTING_KEYS: readonly string[] = [
  INSTALL_CAPTURE_KEY, DEBUG_LOGGING_KEY, LOCAL_ROOTS_KEY, GITHUB_AUTH_TOKEN_KEY, DOWNLOADS_COPIES_KEY,
  SHOW_SUGGESTIONS_KEY, HISTORY_RETENTION_KEY, AUTO_REFRESH_KEY,
];

// Version checks an operation starts and doesn't wait for: they are
// annotations, so a failure changes nothing about its result.
function inBackground(check: () => Promise<void>): void {
  keepingAlive(check).catch((err: unknown) => (
    console.info(`[SourceMonkey] could not check for newer versions: ${describeError(err)}`)));
}

const WORKER_OPS = {
  // ---------- Enable toggles ----------
  setScriptEnabledExclusive,
  setCollectionEnabledExclusive,
  setAllScriptsEnabled,
  setScriptsOn: writeScriptsOn,
  // The viewer's versions table: `scope` is the copies it shows. A list
  // of every copy, so its picks follow the versions rule.
  async enableWithin(id: string, scope: string[]): Promise<void> {
    const timer = startPhaseTimer('enable script');
    await enableWithin(id, scope, timer, 'versions');
    timer.done();
  },
  async setScriptsEnabled(updates: { id: string; enabled: boolean }[]): Promise<void> {
    await setScriptsEnabled(updates);
  },
  async turnOffOtherCopies(scriptId: string): Promise<void> {
    await turnOffOtherCopies(scriptId);
  },

  // ---------- Small writes ----------
  removeScript: recorded('remove-script', (rec, id: string) => {
    rec.scripts.add(id);
    return removeScript(id);
  }),
  // The same removal, once the page has deleted the local copy's file.
  removeDeletedCopy: recorded('delete-local', (rec, id: string) => {
    rec.scripts.add(id);
    return removeScript(id);
  }),
  removeCollection: recorded('remove-collection', (rec, id: string) => {
    rec.collections.add(id);
    return removeCollection(id);
  }),
  moveCollection,
  // The moved row, without the bodies a refresh of it would carry.
  moveScript: recorded('move-script', async (
    rec, scriptId: string, target: InstallTarget,
  ): Promise<ScriptMeta | null> => {
    rec.scripts.add(scriptId);
    const moved = await moveScript(scriptId, target);
    return moved && 'bodyText' in moved ? withoutBodies(moved as StoredScript) : moved;
  }),
  createCollection: recorded('add-collection', async (rec, spec: NewCollectionSpec): Promise<AddCollectionResult> => {
    const result = await createCollection(spec, (id) => rec.collections.add(id));
    touchAdded(rec, result);
    inBackground(() => checkNewScripts(addedScriptIds(result)));
    return result;
  }),
  setCollectionOptions,
  // The script's page: one site's state, or with `site` null, that of
  // all other sites.
  async setConnectSite(scriptId: string, site: string | null, state: ConnectState): Promise<void> {
    await setConnectSite(scriptId, async () => (await getScriptMeta(scriptId))?.header, site, state);
    const script = await getScriptMeta(scriptId);
    if (script) await settleConnectPrompts(script);
  },
  // The install page, once it has updated an installed version. One
  // whose update failed still has its old sites, so it is left alone.
  async applyConnectChoices(scriptId: string, choices: ConnectChoices, had?: string[]): Promise<void> {
    const script = await getScriptMeta(scriptId);
    if (!script || script.status !== 'ok' || script.refreshError) return;
    await applyConnectChoices(scriptId, async () => (await getScriptMeta(scriptId))?.header, choices, had);
    await settleConnectPrompts((await getScriptMeta(scriptId)) ?? script);
  },
  clearScriptLog,
  clearScriptValues,
  // `null` removes the setting.
  async writeSetting(key: string, value: unknown): Promise<void> {
    if (!SETTING_KEYS.includes(key)) throw new Error(`Internal error: ${key} is not a setting a page may change`);
    if (value === null) await chrome.storage.local.remove(key);
    else await chrome.storage.local.set({ [key]: value });
    // Settings the worker keeps in memory take the new value now, not
    // when the change event arrives: a page saving the roots refreshes
    // straight after.
    if (key === LOCAL_ROOTS_KEY) setConfiguredLocalRoots(readRootsSetting(value));
    if (key === GITHUB_AUTH_TOKEN_KEY) setGithubAuthToken(typeof value === 'string' ? value : '');
  },

  // ---------- Repairs the collections page asks for ----------
  // From the worker's own read of the rows, not the page's.
  async reconcileScriptMembership(): Promise<number> {
    return await reconcileScriptMembership();
  },
  // The collections page saw "Allow User Scripts" turned on. Chrome
  // tells the worker nothing when that happens, and the syncs that ran
  // while it was off registered nothing, so this places the whole set.
  async syncAfterUserScriptsAllowed(): Promise<void> {
    await syncRegistrations();
  },

  // ---------- Update, add, install ----------
  // The page reads storage for what changed, so these answer with no
  // rows: a refresh's carry every body it loaded.
  //
  // Whether the script is still there afterwards: a refresh drops a
  // row whose file is gone.
  //
  // `trigger` is `url` when the collections page is acting on its query
  // parameters, with the parameter as `triggerDetail`.
  async updateScript(
    scriptId: string, mode: UpdateMode, probe?: ProbePolicy, trigger: HistoryTrigger = 'ui',
  ): Promise<boolean> {
    return (await updateScript(scriptId, mode, probe, undefined, undefined, trigger)) !== null;
  },
  async updateCollection(
    collectionId: string, mode: UpdateMode, probe?: ProbePolicy, trigger: HistoryTrigger = 'ui', triggerDetail?: string,
  ): Promise<void> {
    await updateCollection(collectionId, mode, probe, trigger, triggerDetail);
  },
  // After a change to the local-file settings: resolve the collection's
  // `@require` / `@resource` files again, without updating its scripts.
  async resolveCollectionFiles(collectionId: string): Promise<void> {
    await resolveCollectionFiles(collectionId);
  },
  async updateAllCollections(
    mode: UpdateMode, probe?: ProbePolicy, trigger: HistoryTrigger = 'ui', triggerDetail?: string,
  ): Promise<void> {
    await updateAllCollections(mode, probe, trigger, triggerDetail);
  },
  // What the daily refresh does, now, for `collections.html?auto_update`.
  // Answers with what it did, to log.
  autoRefresh: runAutoRefresh,
  // Added scripts are checked for newer versions at once, without the
  // page waiting for it.
  addCollection: recorded('add-collection', async (rec, rawPath: string): Promise<AddCollectionResult> => {
    const result = await addCollection(rawPath, (id) => rec.collections.add(id));
    touchAdded(rec, result);
    // A `.user.js` goes into a scripts collection, made for it if needed.
    if (result && isContainerCollection(result.collection.path)) rec.operation = 'install-script';
    inBackground(() => checkNewScripts(addedScriptIds(result)));
    return result;
  }),
  installScript: recorded('install-script', async (
    rec, rawLocation: string, target: InstallTarget, connect?: { header: ParsedHeader | null; choices: ConnectChoices },
  ): Promise<AddCollectionResult> => {
    const result = await installScript(rawLocation, target, connect);
    touchAdded(rec, result);
    inBackground(() => checkNewScripts(addedScriptIds(result)));
    return result;
  }),
  // A backup file the page read and planned (docs/import.md).
  // Its scripts can be older than what their locations have now.
  importScripts: recorded('import', async (rec, request: ImportRequest) => {
    try {
      return await importScripts(request, rec);
    } finally {
      // The ones written before a failure too.
      inBackground(() => checkForNewVersions([...rec.scripts], 'force'));
    }
  }),

  // ---------- Remote control ----------
  allowRemoteControl,
  wakeRemoteControl,
  saveRemoteConnection,
  changeRemoteControl,
  turnOffRemoteControl,

  // ---------- Change history ----------
  // The history page showed every entry up to this id.
  markHistorySeen,
  // `null` deletes all of it.
  deleteHistory,

  // ---------- Reads ----------
  // GM values come from the worker's value store, which can hold writes
  // not yet saved to storage, so a page reads them here rather than
  // from storage (the backup export).
  async readScriptValues(scriptIds: string[]): Promise<Record<string, Record<string, unknown>>> {
    const read = await Promise.all(scriptIds.map((id) => peekValues(id)));
    return Object.fromEntries(scriptIds.map((id, i) => [id, read[i]]));
  },

  // ---------- Local copy and site icons ----------
  // After the page has written the files: it alone can download.
  registerLocalCopy: recorded('local-copy', async (rec, downloadsDir: string, fileName: string, copyOf: string) => {
    const registered = await registerLocalCopy(downloadsDir, fileName, copyOf, (id) => rec.collections.add(id));
    inBackground(() => checkNewScripts([registered.script.id]));
    return registered;
  }),
  // One icon row's data URL: cached if still usable, else fetched and
  // cached. `refreshCachedIcon` always fetches (the debug icons page).
  ensureCachedIcon,
  refreshCachedIcon,
  deleteCachedIcon,
  deleteAllCachedIcons,
};

export type WorkerOps = typeof WORKER_OPS;
export type WorkerOpName = keyof WorkerOps;

function isWorkerOp(name: string): name is WorkerOpName {
  return Object.hasOwn(WORKER_OPS, name);
}

async function run(request: { op: string; args: unknown[] }): Promise<unknown> {
  if (!isWorkerOp(request.op) || !Array.isArray(request.args)) {
    throw new Error(`Internal error: There is no worker operation named ${request.op}`);
  }
  const fn = WORKER_OPS[request.op] as (...args: unknown[]) => Promise<unknown>;
  return await fn(...request.args);
}

// Answer pages' calls. `fromPage` is background.ts's sender check: only
// our own pages may ask, as for every page relay.
export function installWorkerOps(fromPage: (sender: chrome.runtime.MessageSender) => boolean): void {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== WORKER_OP_PORT || !port.sender || !fromPage(port.sender)) return;
    let started = false;
    port.onMessage.addListener((message: WorkerOpRequest) => {
      // Later messages are the page's heartbeat: receiving them is what
      // keeps this worker alive.
      if (started || 'beat' in message) return;
      started = true;
      const reply = (answer: WorkerOpReply): void => {
        try { port.postMessage(answer); } catch { /* the page closed */ }
      };
      run(message).then(
        (result) => reply({ ok: true, result: result ?? null }),
        (err: unknown) => reply({ ok: false, error: describeError(err) }),
      );
    });
  });
}
