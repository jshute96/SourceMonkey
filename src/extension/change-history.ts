// The change history: a persistent record of what changed in the
// collections. See docs/change-history.md.
//
// - Entries live in chunked `history:<n>` rows of HISTORY_CHUNK_SIZE
//   entries each, so an append rewrites one small row, plus a
//   `historyMeta` row with the next id and what has been seen.
// - Only the worker writes (`recordHistory`, `markHistorySeen`,
//   `deleteHistory`, `expireHistory`), on a queue of its own so two
//   appends can't take the same id. Pages read the rows directly
//   (`readHistory`).
// - A change soon after another in the same collection joins its entry
//   (`canMerge`, `mergeEntries`).
// - Recording never throws into the change it describes: a history
//   write that fails is reported to the worker's console and dropped.

import { readToggles, type CollectionToggles } from './collection-settings.js';
import { assertWorkerContext } from '../run-context.js';
import { getValue } from '../userscript-header.js';
import { scriptDisplayName, scriptVersion } from '../script-display.js';
import type { ScriptMeta } from '../script-build.js';
import { isCollectionEnabled, isScriptEnabled } from './copy-rivals.js';
import { isContainerCollection } from './directories.js';
import { effectiveDisplayName } from './collection-display.js';
import { identityKey, locationKey, sameScript } from './script-keys.js';
import { iconCacheKeys } from './site-icon.js';
import type { StoredCollection } from './script-store.js';

// What changed a script: the operation that ran.
export type HistoryOperation =
  | 'refresh' | 'add-collection' | 'remove-collection'
  | 'install-script' | 'import' | 'remove-script' | 'move-script'
  | 'local-copy' | 'delete-local';

// What an entry is called when it is more than changes to some scripts.
// Any other entry has no action.
export type HistoryAction = 'background-refresh' | 'add-collection' | 'remove-collection' | 'import';

// What started a change. `null` where a caller passes one means "don't
// record". `sm-dev` is a change its commands made to a collection that
// isn't a run's test collection.
export type HistoryTrigger = 'ui' | 'background' | 'tab-focus' | 'page-load' | 'url' | 'sm-dev';

// `moved-to` is in the entry of the collection the script left, and
// `moved-from` in the entry of the one it went into.
export type ScriptChangeKind = 'added' | 'removed' | 'updated' | 'moved-to' | 'moved-from' | 'failed';

// What made a change. Kept on each script change, since an entry can
// hold changes made in different ways.
export interface ChangeOrigin {
  operation: HistoryOperation;
  trigger: HistoryTrigger;
  // The URL parameter that ran, for `url`.
  triggerDetail?: string;
}

export interface ScriptChange extends ChangeOrigin {
  change: ScriptChangeKind;
  // When it happened, or the latest time for repeated updates.
  time: number;
  // How many updates this row stands for, when more than one.
  count?: number;
  // When the first of those was, in epoch ms.
  since?: number;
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
  // For a moved script, the collection at the other end.
  otherCollection?: CollectionRef;
  error?: string;
}

export interface CollectionRef {
  id: string;
  name: string;
  location: string;
}

export interface CollectionSettings extends CollectionToggles {
  enabled?: boolean;
}

export interface HistoryEntry {
  id: number;
  // The latest change in it.
  time: number;
  // The first change in it, when later ones were merged in.
  since?: number;
  action?: HistoryAction;
  collection: CollectionRef & {
    // The collection's settings when it was removed, which adding it
    // again puts back. One that isn't recorded gets its default then.
    settings?: CollectionSettings;
  };
  // Newest first; those found together are in the collection's order,
  // with removed scripts last. Empty only for a collection added or
  // removed with no scripts in it.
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
// Whole chunks kept: up to about 2000 entries. Fewer when merging has
// moved entries to new ids. The Options page states this limit and the
// next one.
export const HISTORY_MAX_CHUNKS = 20;
// The history shares the extension's 10 MB with everything else, and
// one entry can list hundreds of scripts.
export const HISTORY_MAX_BYTES = 1024 * 1024;

// The setting for how many days of history to keep.
export const HISTORY_RETENTION_KEY = 'smHistoryRetentionDays';
export const HISTORY_RETENTION_DEFAULT_DAYS = 180;

export function readRetentionDays(raw: unknown): number {
  return Number.isSafeInteger(raw) && (raw as number) >= 1 ? raw as number : HISTORY_RETENTION_DEFAULT_DAYS;
}

// Entries whose latest change was before this are older than `days`.
export function retentionCutoff(days: number, now: number): number {
  return now - days * 24 * 60 * 60 * 1000;
}

// How soon after an entry's latest change another can join it.
export const HISTORY_MERGE_MS = 60 * 60 * 1000;

const EMPTY_META: HistoryMeta = { nextId: 1, firstChunk: 0, seenId: 0 };

// When one update ran, in epoch ms, to show only its changes.
export interface UpdateWindow { from: number; to: number }

// Whether a script change was made in an update. Later updates that
// joined the row moved its time on, so such a row matches if it began by
// the end of this one.
export function inUpdate(change: ScriptChange, { from, to }: UpdateWindow): boolean {
  return change.time >= from && (change.since ?? change.time) <= to;
}

// `?update=<from>-<to>`.
export function parseUpdateWindow(param: string | null): UpdateWindow | null {
  const m = /^(\d{1,15})-(\d{1,15})$/.exec(param ?? '');
  return m ? { from: Number(m[1]), to: Number(m[2]) } : null;
}

export function formatUpdateWindow({ from, to }: UpdateWindow): string {
  return `${from}-${to}`;
}

// The history page, filtered to a collection, a script or one update.
export const HISTORY_PAGE = 'history.html';
export function historyUrl({ update, ...filter }: { collection?: string; script?: string; update?: UpdateWindow } = {}): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filter)) if (v) params.set(k, v);
  if (update) params.set('update', formatUpdateWindow(update));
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

export function collectionRef(collection: StoredCollection): CollectionRef {
  return { id: collection.id, name: effectiveDisplayName(collection), location: collection.path };
}

function collectionSettings(collection: StoredCollection): CollectionSettings {
  return { enabled: isCollectionEnabled(collection), ...readToggles(collection) };
}

function headerValue(script: ScriptMeta, tag: string): string | undefined {
  return (script.header && getValue(script.header, tag)?.trim()) || undefined;
}

// The location a script is listed under, as described on `ScriptChange`.
function scriptLocation(script: ScriptMeta, collectionPath: string): string {
  return isContainerCollection(collectionPath) ? script.relativePath : script.fileUrl;
}

function describeScript(script: ScriptMeta, collectionPath: string): Omit<NewScriptChange, 'change' | keyof ChangeOrigin> {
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

export type NewScriptChange = Omit<ScriptChange, 'time'>;
export type NewHistoryEntry = Omit<HistoryEntry, 'id' | 'time' | 'since' | 'scripts'> & { scripts: NewScriptChange[] };

// The action an entry for this operation has, if any.
export function entryAction({ operation, trigger }: ChangeOrigin): HistoryAction | undefined {
  if (operation === 'add-collection' || operation === 'remove-collection' || operation === 'import') return operation;
  return operation === 'refresh' && trigger === 'background' ? 'background-refresh' : undefined;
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
  origin: ChangeOrigin,
): NewScriptChange[] {
  const { trigger } = origin;
  const before = new Map(prior.map((s) => [s.id, s]));
  const now = new Set(after.map((s) => s.id));
  const out: NewScriptChange[] = [];
  for (const script of after) {
    const old = before.get(script.id);
    const base = { ...describeScript(script, collectionPath), ...origin };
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
      change: 'removed', ...describeScript(old, collectionPath), ...origin,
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

// One entry per collection that changed between two snapshots. A
// collection in only one of them is one that was added or removed, and
// gets an entry even with no scripts.
export function entriesFromSnapshots(
  origin: ChangeOrigin,
  before: ReadonlyMap<string, CollectionSnapshot>,
  after: ReadonlyMap<string, CollectionSnapshot>,
): NewHistoryEntry[] {
  const action = entryAction(origin);
  const ids = new Set([...before.keys(), ...after.keys()]);
  const out: NewHistoryEntry[] = [];
  for (const id of ids) {
    const was = before.get(id);
    const now = after.get(id);
    const collection = (now ?? was)!.collection;
    const scripts = diffScripts(was?.scripts ?? [], now?.scripts ?? [], collection.path, origin);
    if (scripts.length === 0 && was && now) continue;
    out.push({
      ...(action ? { action } : {}),
      collection: {
        ...collectionRef(collection),
        ...(now ? {} : { settings: collectionSettings(collection) }),
      },
      scripts,
    });
  }
  if (origin.operation === 'move-script') markMoves(out);
  return out;
}

// Turn a move's removed and added pair into `moved-to` and `moved-from`,
// each naming the other collection.
function markMoves(entries: readonly NewHistoryEntry[]): void {
  const find = (change: ScriptChangeKind, id: string): [NewHistoryEntry, NewScriptChange] | null => {
    for (const e of entries) {
      const s = e.scripts.find((x) => x.change === change && x.scriptId === id);
      if (s) return [e, s];
    }
    return null;
  };
  const ref = ({ id, name, location }: CollectionRef): CollectionRef => ({ id, name, location });
  for (const from of entries) {
    for (const left of from.scripts) {
      const arrived = left.change === 'removed' ? find('added', left.scriptId) : null;
      if (!arrived) continue;
      const [to, came] = arrived;
      left.change = 'moved-to';
      left.otherCollection = ref(to.collection);
      came.change = 'moved-from';
      came.otherCollection = ref(from.collection);
    }
  }
}

// ---------- Merging ----------

// Whether a change joins `prev`, its collection's latest entry. Changes
// with no action always can. Background refreshes join only one not yet
// seen, so that what they change is always marked new.
export function canMerge(prev: HistoryEntry, next: Pick<HistoryEntry, 'action'>, time: number, seenId: number): boolean {
  if (prev.action !== next.action || time - prev.time > HISTORY_MERGE_MS) return false;
  return !next.action || (next.action === 'background-refresh' && prev.id > seenId);
}

// `prev` with a later entry's changes added, newest first. A repeated
// update or failure extends that script's latest row; any other change
// gets a row of its own.
export function mergeEntries(prev: HistoryEntry, next: NewHistoryEntry, time: number): HistoryEntry {
  const rest = [...prev.scripts];
  const added = next.scripts.map((s): ScriptChange => {
    const at = rest.findIndex((r) => r.scriptId === s.scriptId);
    const old = rest[at];
    if (!old || old.change !== s.change || (s.change !== 'updated' && s.change !== 'failed')) return { ...s, time };
    rest.splice(at, 1);
    if (s.change === 'failed') return { ...s, time };
    const { oldVersion: _version, oldHash: _hash, ...latest } = s;
    return {
      ...latest, time, count: (old.count ?? 1) + 1, since: old.since ?? old.time,
      ...(old.oldVersion ? { oldVersion: old.oldVersion } : {}),
      ...(old.oldHash ? { oldHash: old.oldHash } : {}),
    };
  });
  return { ...next, id: prev.id, time, since: prev.since ?? prev.time, scripts: [...added, ...rest] };
}

// ---------- What's new: the bell and the history page ----------

// Whether an entry is news: a background refresh since the history page
// was last seen.
export function isUnseenNews(entry: HistoryEntry, seenId: number): boolean {
  return entry.id > seenId && entry.action === 'background-refresh';
}

// How many unseen script changes the bell counts, and whether any script
// is still failing: its latest one is a failure. `entries` are oldest
// first, as stored.
export function unseenChanges(
  entries: readonly HistoryEntry[],
  seenId: number,
): { count: number; failed: boolean } {
  let count = 0;
  let failed = false;
  // Newest first, so the first change found to a script is its latest.
  const scripts = new Set<string>();
  for (const e of [...entries].reverse()) {
    if (!isUnseenNews(e, seenId)) continue;
    count += e.scripts.length;
    for (const s of e.scripts) {
      if (!scripts.has(s.scriptId) && s.change === 'failed') failed = true;
      scripts.add(s.scriptId);
    }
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
// Returns the entries without the changes already recorded.
export async function recordHistory(
  entries: readonly NewHistoryEntry[] | (() => readonly NewHistoryEntry[] | Promise<readonly NewHistoryEntry[]>),
): Promise<readonly NewHistoryEntry[]> {
  assertWorkerContext('write the change history');
  let list: readonly NewHistoryEntry[] = [];
  try {
    list = typeof entries === 'function' ? await entries() : entries;
    if (list.length > 0) {
      await serialized(() => {
        list = withoutRepeats(list);
        return appendLocked(list);
      });
    }
  } catch (err) {
    console.info('[SourceMonkey] could not write the change history:', err);
  }
  return list;
}

// The last change recorded for each script, by collection and script id.
// Two checks of one script that overlap (a page load during an Update
// All) each see the same update; the second is left out. Kept in memory,
// since overlapping checks share a worker.
const lastRecorded = new Map<string, string>();

// What identifies a change as the same one, or null for one that isn't
// compared: a failure can start again after a success that isn't
// recorded, and a script can move back and forth.
function changeIdentity(s: NewScriptChange): string | null {
  if (s.change === 'removed') return 'removed';
  if ((s.change !== 'added' && s.change !== 'updated') || !s.newHash) return null;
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

async function appendLocked(entries: readonly NewHistoryEntry[]): Promise<void> {
  if (entries.length === 0) return;
  const meta = await readHistoryMeta();
  const time = Date.now();
  const chunks = new Map<number, HistoryEntry[]>();
  const changed = new Set<number>();
  const entriesIn = async (chunk: number): Promise<HistoryEntry[]> => {
    let list = chunks.get(chunk);
    if (!list) {
      const key = historyChunkKey(chunk);
      const got = await chrome.storage.local.get(key);
      list = Array.isArray(got[key]) ? (got[key] as HistoryEntry[]) : [];
      chunks.set(chunk, list);
    }
    return list;
  };
  // A collection's latest entry, looking back as far as one can be merged.
  const latestFor = async (collectionId: string): Promise<HistoryEntry | null> => {
    for (let c = chunkOf(meta.nextId - 1); c >= meta.firstChunk; c--) {
      const list = await entriesIn(c);
      for (let i = list.length - 1; i >= 0; i--) if (list[i].collection.id === collectionId) return list[i];
      if (list.length > 0 && time - list[0].time > HISTORY_MERGE_MS) break;
    }
    return null;
  };
  for (const e of entries) {
    const prev = await latestFor(e.collection.id);
    let entry: HistoryEntry;
    if (prev && canMerge(prev, e, time, meta.seenId)) {
      entry = mergeEntries(prev, e, time);
      const list = await entriesIn(chunkOf(prev.id));
      list.splice(list.indexOf(prev), 1);
      changed.add(chunkOf(prev.id));
      // It moves to the end, under a new id. Already there, it keeps its
      // id: chunks go by id, so using one per edit would drop old
      // history early.
      if (prev.id !== meta.nextId - 1) entry.id = meta.nextId++;
    } else {
      entry = { ...e, id: meta.nextId++, time, scripts: e.scripts.map((s) => ({ ...s, time })) };
    }
    (await entriesIn(chunkOf(entry.id))).push(entry);
    changed.add(chunkOf(entry.id));
  }
  const writes: Record<string, unknown> = {};
  for (const chunk of changed) writes[historyChunkKey(chunk)] = chunks.get(chunk);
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
  await deleteExpired(meta, time);
  await trimToSize(meta);
}

// Delete the entries past the retention setting.
async function deleteExpired(meta: HistoryMeta, now: number): Promise<void> {
  const days = readRetentionDays((await chrome.storage.local.get(HISTORY_RETENTION_KEY))[HISTORY_RETENTION_KEY]);
  await deleteBefore(meta, retentionCutoff(days, now));
}

// Delete the entries last changed before `cutoff`. They are in time
// order, so it stops at the first chunk with an entry to keep.
async function deleteBefore(meta: HistoryMeta, cutoff: number): Promise<void> {
  const writes: Record<string, unknown> = {};
  const drop: string[] = [];
  const last = chunkOf(meta.nextId - 1);
  for (let c = meta.firstChunk; c <= last; c++) {
    const key = historyChunkKey(c);
    const row = (await chrome.storage.local.get(key))[key];
    const list = Array.isArray(row) ? (row as HistoryEntry[]) : [];
    const kept = list.filter((e) => e.time >= cutoff);
    if (kept.length > 0) {
      if (kept.length < list.length) writes[key] = kept;
      break;
    }
    drop.push(key);
    // Never past the chunk the next entry goes in.
    meta.firstChunk = Math.min(c + 1, chunkOf(meta.nextId));
  }
  if (drop.length > 0) writes[HISTORY_META_KEY] = meta;
  if (Object.keys(writes).length > 0) await chrome.storage.local.set(writes);
  if (drop.length > 0) await chrome.storage.local.remove(drop);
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

// Delete the entries last changed before a time, or all of them.
export async function deleteHistory(before: number | null): Promise<void> {
  assertWorkerContext('delete change history');
  await serialized(async () => deleteBefore(await readHistoryMeta(), before ?? Infinity));
}

// Delete what is past the retention setting. Each append does this too;
// this covers a browser where nothing has changed for a while.
export async function expireHistory(): Promise<void> {
  assertWorkerContext('delete change history');
  await serialized(async () => deleteExpired(await readHistoryMeta(), Date.now()));
}
