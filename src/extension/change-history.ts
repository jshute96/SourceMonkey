// The change history: a persistent record of what changed in the
// collections. See docs/change-history.md.
//
// - Entries live in chunked `history:<n>` rows of HISTORY_CHUNK_SIZE
//   entries each, so an append rewrites one small row, plus a
//   `historyMeta` row with the next id and what has been seen.
// - Only the worker writes (`recordHistory`, `markHistorySeen`), on a
//   queue of its own so two appends can't take the same id. Pages read
//   the rows directly (`readHistory`).
// - Recording never throws into the change it describes: a history
//   write that fails is reported to the worker's console and dropped.

import { assertWorkerContext } from '../run-context.js';
import { getValue } from '../userscript-header.js';
import { scriptDisplayName } from '../script-display.js';
import type { ScriptMeta } from '../script-build.js';
import { isCollectionEnabled, isScriptEnabled } from './copy-rivals.js';
import { isContainerCollection } from './directories.js';
import { effectiveDisplayName } from './collection-display.js';
import { identityKey, locationKey, sameScript } from './script-keys.js';
import { iconCacheKeys } from './site-icon.js';
import type { StoredCollection } from './script-store.js';

export type HistoryAction =
  | 'refresh' | 'add-collection' | 'remove-collection'
  | 'install-script' | 'import' | 'remove-script' | 'move-script'
  | 'local-copy' | 'delete-local';

// What started a change. `null` where a caller passes one means "don't
// record". `sm-dev` is a change its commands made to a collection that
// isn't a run's test collection.
export type HistoryTrigger = 'ui' | 'background' | 'tab-focus' | 'page-load' | 'url' | 'sm-dev';

export type ScriptChangeKind = 'added' | 'removed' | 'updated' | 'failed';

export interface ScriptChange {
  change: ScriptChangeKind;
  scriptId: string;
  name: string;
  namespace?: string;
  // Where the script is read from: the location installed for a script
  // in a scripts collection, the file's URL for one in a directory or
  // manifest.
  location: string;
  // The icon cache rows to look for its icon in, once the script is
  // gone (`iconCacheKeys`).
  iconKeys?: string[];
  // After the change, or before it for a removed script.
  enabled: boolean;
  oldVersion?: string;
  newVersion?: string;
  oldHash?: string;
  newHash?: string;
  error?: string;
}

export interface CollectionSettings {
  enabled?: boolean;
  localFiles?: boolean;
}

export interface HistoryEntry {
  id: number;
  time: number;
  batch?: string;
  action: HistoryAction;
  trigger: HistoryTrigger;
  triggerDetail?: string;
  collection: {
    id: string;
    name: string;
    location: string;
    // The collection's settings when it was removed, which adding it
    // again puts back. One that isn't recorded gets its default then.
    settings?: CollectionSettings;
  };
  // Empty only for a collection added or removed with no scripts in it.
  scripts: ScriptChange[];
}

export interface HistoryMeta {
  nextId: number;
  firstChunk: number;
  // The newest entry id the history page has shown. Drives the bell.
  seenId: number;
}

export const HISTORY_META_KEY = 'historyMeta';
export const HISTORY_CHUNK_PREFIX = 'history:';
export const HISTORY_CHUNK_SIZE = 100;
// Whole chunks kept: about 2000 entries.
export const HISTORY_MAX_CHUNKS = 20;
// The history shares the extension's 10 MB with everything else, and
// one entry can list hundreds of scripts.
export const HISTORY_MAX_BYTES = 1024 * 1024;

const EMPTY_META: HistoryMeta = { nextId: 1, firstChunk: 0, seenId: 0 };

// The history page, filtered to a collection, a script or one batch.
export const HISTORY_PAGE = 'history.html';
export function historyUrl(filter: { collection?: string; script?: string; batch?: string } = {}): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filter)) if (v) params.set(k, v);
  const q = params.toString();
  return q ? `${HISTORY_PAGE}?${q}` : HISTORY_PAGE;
}

export function historyChunkKey(chunk: number): string {
  return `${HISTORY_CHUNK_PREFIX}${chunk}`;
}

export function isHistoryKey(key: string): boolean {
  return key === HISTORY_META_KEY || key.startsWith(HISTORY_CHUNK_PREFIX);
}

export function chunkOf(id: number): number {
  return Math.floor(id / HISTORY_CHUNK_SIZE);
}

function readMeta(raw: unknown): HistoryMeta {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_META };
  const m = raw as Partial<HistoryMeta>;
  return {
    nextId: typeof m.nextId === 'number' ? m.nextId : 1,
    firstChunk: typeof m.firstChunk === 'number' ? m.firstChunk : 0,
    seenId: typeof m.seenId === 'number' ? m.seenId : 0,
  };
}

// ---------- Building entries ----------

export function collectionRef(collection: StoredCollection): HistoryEntry['collection'] {
  return { id: collection.id, name: effectiveDisplayName(collection), location: collection.path };
}

function collectionSettings(collection: StoredCollection): CollectionSettings {
  return { enabled: isCollectionEnabled(collection), localFiles: collection.localFiles !== false };
}

function headerValue(script: ScriptMeta, tag: string): string | undefined {
  return (script.header && getValue(script.header, tag)?.trim()) || undefined;
}

export function scriptVersion(script: ScriptMeta): string | undefined {
  return headerValue(script, 'version');
}

// The location a script is listed under, as described on `ScriptChange`.
function scriptLocation(script: ScriptMeta, collectionPath: string): string {
  return isContainerCollection(collectionPath) ? script.relativePath : script.fileUrl;
}

function describeScript(script: ScriptMeta, collectionPath: string): Omit<ScriptChange, 'change'> {
  const namespace = headerValue(script, 'namespace');
  const iconKeys = iconCacheKeys(script);
  return {
    scriptId: script.id,
    name: scriptDisplayName(script),
    ...(namespace ? { namespace } : {}),
    location: scriptLocation(script, collectionPath),
    ...(iconKeys.length > 0 ? { iconKeys } : {}),
    enabled: isScriptEnabled(script),
  };
}

// The script changes between two reads of one collection's rows.
//
// - Updated means the content hash moved. A row that only had its
//   probe or parse check rewritten is not a change.
// - Failed means a refresh error appeared that wasn't there before, so
//   a script that keeps failing is listed once. A `ui` or `sm-dev`
//   refresh records no failures: whoever ran it is already shown them.
export function diffScripts(
  prior: readonly ScriptMeta[],
  after: readonly ScriptMeta[],
  collectionPath: string,
  trigger: HistoryTrigger,
): ScriptChange[] {
  const before = new Map(prior.map((s) => [s.id, s]));
  const now = new Set(after.map((s) => s.id));
  const out: ScriptChange[] = [];
  for (const script of after) {
    const old = before.get(script.id);
    const base = describeScript(script, collectionPath);
    const newVersion = scriptVersion(script);
    if (!old) {
      out.push({
        change: 'added', ...base,
        ...(newVersion ? { newVersion } : {}),
        ...(script.contentHash ? { newHash: script.contentHash } : {}),
      });
      continue;
    }
    if (script.contentHash && script.contentHash !== old.contentHash) {
      const oldVersion = scriptVersion(old);
      out.push({
        change: 'updated', ...base,
        ...(oldVersion ? { oldVersion } : {}),
        ...(newVersion ? { newVersion } : {}),
        ...(old.contentHash ? { oldHash: old.contentHash } : {}),
        newHash: script.contentHash,
      });
      continue;
    }
    if (trigger !== 'ui' && trigger !== 'sm-dev' && script.refreshError && !old.refreshError) {
      out.push({ change: 'failed', ...base, error: script.refreshError });
    }
  }
  for (const old of prior) {
    if (now.has(old.id)) continue;
    const oldVersion = scriptVersion(old);
    out.push({
      change: 'removed', ...describeScript(old, collectionPath),
      ...(oldVersion ? { oldVersion } : {}),
      ...(old.contentHash ? { oldHash: old.contentHash } : {}),
    });
  }
  return out;
}

export interface CollectionSnapshot {
  collection: StoredCollection;
  scripts: readonly ScriptMeta[];
}

// What one operation changed, as it reports it: whole collections, and
// single scripts in others. Anything else that changed while it ran
// belongs to another operation, which records it itself.
export interface Touched {
  collections: Set<string>;
  scripts: Set<string>;
}

// The parts of two snapshots that an operation touched.
export function withinTouched(
  touched: Touched,
  ...snapshots: ReadonlyMap<string, CollectionSnapshot>[]
): Map<string, CollectionSnapshot>[] {
  const ids = new Set(touched.collections);
  for (const snapshot of snapshots) {
    for (const [id, { scripts }] of snapshot) if (scripts.some((s) => touched.scripts.has(s.id))) ids.add(id);
  }
  return snapshots.map((snapshot) => new Map([...snapshot]
    .filter(([id]) => ids.has(id))
    .map(([id, { collection, scripts }]) => [id, {
      collection,
      scripts: touched.collections.has(id) ? scripts : scripts.filter((s) => touched.scripts.has(s.id)),
    }])));
}

export type NewHistoryEntry = Omit<HistoryEntry, 'id' | 'time'>;

// One entry per collection that changed between two snapshots. A
// collection in only one of them is one that was added or removed, and
// gets an entry even with no scripts. Entries from one call share a
// batch id when there is more than one.
export function entriesFromSnapshots(
  action: HistoryAction,
  trigger: HistoryTrigger,
  before: ReadonlyMap<string, CollectionSnapshot>,
  after: ReadonlyMap<string, CollectionSnapshot>,
  triggerDetail?: string,
): NewHistoryEntry[] {
  const ids = new Set([...before.keys(), ...after.keys()]);
  const out: NewHistoryEntry[] = [];
  for (const id of ids) {
    const was = before.get(id);
    const now = after.get(id);
    const collection = (now ?? was)!.collection;
    const scripts = diffScripts(was?.scripts ?? [], now?.scripts ?? [], collection.path, trigger);
    if (scripts.length === 0 && was && now) continue;
    out.push({
      action, trigger, ...(triggerDetail ? { triggerDetail } : {}),
      collection: {
        ...collectionRef(collection),
        ...(now ? {} : { settings: collectionSettings(collection) }),
      },
      scripts,
    });
  }
  if (out.length > 1) {
    const batch = newBatchId();
    for (const e of out) e.batch = batch;
  }
  return out;
}

export function newBatchId(): string {
  return crypto.randomUUID().slice(0, 8);
}

// ---------- What's new: the bell and the history page ----------

// Whether an entry is news: added since the history page was last seen,
// and not something the person did themselves (`ui`).
export function isUnseenNews(entry: HistoryEntry, seenId: number): boolean {
  return entry.id > seenId && entry.trigger !== 'ui';
}

// How many unseen changes the bell counts, and whether any is a
// failure. A collection added or removed is one change; any other entry
// counts each script it lists.
export function unseenChanges(
  entries: readonly HistoryEntry[],
  seenId: number,
): { count: number; failed: boolean } {
  let count = 0;
  let failed = false;
  for (const e of entries) {
    if (!isUnseenNews(e, seenId)) continue;
    if (e.action === 'add-collection' || e.action === 'remove-collection') count += 1;
    else count += e.scripts.length;
    if (e.scripts.some((s) => s.change === 'failed')) failed = true;
  }
  return { count, failed };
}

// ---------- One script's history ----------

// Whether a recorded change is to `script` or a copy of it, by the rule
// the versions menu uses (`sameScript`): the same location, or the same
// `@namespace` + `@name`. `installed` is every script there is now. Its
// copies are matched by id and location too, so a copy's changes from
// before a rename are found.
//
// Without `withCopies`, only the script itself: by id, or by location for
// an earlier install of it, but not another installed script there.
export function scriptChangeMatcher(
  script: ScriptMeta, installed: readonly ScriptMeta[], withCopies = true,
): (change: ScriptChange) => boolean {
  if (!withCopies) {
    const own = locationKey(script.fileUrl);
    const others = new Set(installed.filter((s) => s.id !== script.id).map((s) => s.id));
    return (c) => c.scriptId === script.id || (!others.has(c.scriptId) && locationKey(c.location) === own);
  }
  const copies = [script, ...installed.filter((s) => s.id !== script.id && sameScript(s, script))];
  const ids = new Set(copies.map((s) => s.id));
  const locations = new Set(copies.map((s) => locationKey(s.fileUrl)));
  // `name` is the location for a script with no `@name`, which those
  // two already match.
  const named = identityKey(script.header) !== null;
  const name = scriptDisplayName(script);
  const namespace = headerValue(script, 'namespace') ?? '';
  return (c) => ids.has(c.scriptId) || locations.has(locationKey(c.location))
    || (named && c.name === name && (c.namespace ?? '') === namespace);
}

// ---------- Reads (pages and the worker) ----------

export async function readHistoryMeta(): Promise<HistoryMeta> {
  const got = await chrome.storage.local.get(HISTORY_META_KEY);
  return readMeta(got[HISTORY_META_KEY]);
}

// The stored entries, oldest first. With `after`, only the rows that can
// hold entries newer than that id.
export async function readHistory(after = 0): Promise<{ meta: HistoryMeta; entries: HistoryEntry[] }> {
  const meta = await readHistoryMeta();
  const last = chunkOf(meta.nextId - 1);
  const keys: string[] = [];
  for (let c = Math.max(meta.firstChunk, chunkOf(after + 1)); c <= last; c++) keys.push(historyChunkKey(c));
  const rows = keys.length > 0 ? await chrome.storage.local.get(keys) : {};
  const entries: HistoryEntry[] = [];
  for (const key of keys) {
    const row = rows[key];
    if (Array.isArray(row)) entries.push(...(row as HistoryEntry[]));
  }
  return { meta, entries };
}

// ---------- Writes (the worker only) ----------

let queue: Promise<unknown> = Promise.resolve();

function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

// Append entries, or the ones a function works out. Never throws, even
// if that function does: the change they describe already landed.
export async function recordHistory(
  entries: readonly NewHistoryEntry[] | (() => readonly NewHistoryEntry[] | Promise<readonly NewHistoryEntry[]>),
): Promise<void> {
  assertWorkerContext('write the change history');
  try {
    const list = typeof entries === 'function' ? await entries() : entries;
    if (list.length > 0) await serialized(() => appendLocked(list));
  } catch (err) {
    console.info('[SourceMonkey] could not write the change history:', err);
  }
}

// The last change recorded for each script, by collection and script id.
// Two checks of one script that overlap (a page load during a Refresh
// All) each see the same update; the second is left out. Kept in memory,
// since overlapping checks share a worker.
const lastRecorded = new Map<string, string>();

// What identifies a change as the same one, or null for one that isn't
// compared: a failure can start again after a success that isn't
// recorded.
function changeIdentity(s: ScriptChange): string | null {
  if (s.change === 'removed') return 'removed';
  if (s.change === 'failed' || !s.newHash) return null;
  return `${s.oldHash ?? ''}>${s.newHash}`;
}

function withoutRepeats(entries: readonly NewHistoryEntry[]): NewHistoryEntry[] {
  const out: NewHistoryEntry[] = [];
  for (const e of entries) {
    const scripts = e.scripts.filter((s) => {
      const identity = changeIdentity(s);
      return identity === null || lastRecorded.get(`${e.collection.id}/${s.scriptId}`) !== identity;
    });
    const wholeCollection = e.action === 'add-collection' || e.action === 'remove-collection';
    if (scripts.length === 0 && e.scripts.length > 0 && !wholeCollection) continue;
    out.push({ ...e, scripts });
  }
  return out;
}

async function appendLocked(given: readonly NewHistoryEntry[]): Promise<void> {
  const entries = withoutRepeats(given);
  if (entries.length === 0) return;
  const meta = await readHistoryMeta();
  const time = Date.now();
  const byChunk = new Map<number, HistoryEntry[]>();
  for (const e of entries) {
    const id = meta.nextId++;
    const chunk = chunkOf(id);
    let list = byChunk.get(chunk);
    if (!list) {
      const key = historyChunkKey(chunk);
      const got = await chrome.storage.local.get(key);
      list = Array.isArray(got[key]) ? [...(got[key] as HistoryEntry[])] : [];
      byChunk.set(chunk, list);
    }
    list.push({ id, time, ...e });
  }
  const writes: Record<string, unknown> = {};
  for (const [chunk, list] of byChunk) writes[historyChunkKey(chunk)] = list;
  // Drop whole chunks past the cap, oldest first.
  const last = chunkOf(meta.nextId - 1);
  const drop: string[] = [];
  while (last - meta.firstChunk >= HISTORY_MAX_CHUNKS) drop.push(historyChunkKey(meta.firstChunk++));
  writes[HISTORY_META_KEY] = meta;
  await chrome.storage.local.set(writes);
  if (drop.length > 0) await chrome.storage.local.remove(drop);
  for (const e of entries) {
    for (const s of e.scripts) {
      const identity = changeIdentity(s);
      if (identity !== null) lastRecorded.set(`${e.collection.id}/${s.scriptId}`, identity);
    }
  }
  await trimToSize(meta);
}

// Bring the history under HISTORY_MAX_BYTES: whole chunks first, then
// the oldest entries of the newest chunk. The newest entry always stays.
async function trimToSize(meta: HistoryMeta): Promise<void> {
  const last = chunkOf(meta.nextId - 1);
  const size = (from: number): Promise<number> => chrome.storage.local.getBytesInUse(
    Array.from({ length: last - from + 1 }, (_, i) => historyChunkKey(from + i)),
  );
  let total = await size(meta.firstChunk);
  if (total <= HISTORY_MAX_BYTES) return;
  const drop: string[] = [];
  while (total > HISTORY_MAX_BYTES && meta.firstChunk < last) {
    drop.push(historyChunkKey(meta.firstChunk++));
    total = await size(meta.firstChunk);
  }
  const writes: Record<string, unknown> = { [HISTORY_META_KEY]: meta };
  if (total > HISTORY_MAX_BYTES) {
    const key = historyChunkKey(last);
    const list = [...((await chrome.storage.local.get(key))[key] as HistoryEntry[])];
    const encoder = new TextEncoder();
    while (total > HISTORY_MAX_BYTES && list.length > 1) {
      total -= encoder.encode(JSON.stringify(list.shift())).length;
    }
    writes[key] = list;
  }
  await chrome.storage.local.set(writes);
  if (drop.length > 0) await chrome.storage.local.remove(drop);
}

// The history page showed everything up to `id`.
export async function markHistorySeen(id: number): Promise<void> {
  assertWorkerContext('mark the change history seen');
  await serialized(async () => {
    const meta = await readHistoryMeta();
    if (id <= meta.seenId) return;
    meta.seenId = Math.min(id, meta.nextId - 1);
    await chrome.storage.local.set({ [HISTORY_META_KEY]: meta });
  });
}
