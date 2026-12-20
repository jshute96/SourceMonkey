// Records an add, remove, install, move, import or local copy in the
// change history: reads the collections before and after it, and writes
// what changed. The worker ops and sm-dev's commands use it; refreshes
// are recorded by script-updater.ts. See docs/change-history.md.

import {
  entriesFromSnapshots, recordHistory, withinTouched,
  type CollectionSnapshot, type HistoryOperation, type HistoryTrigger, type Touched,
} from './change-history.js';
import { isSmDevCollection } from './directories.js';
import { getAllScriptMetas, getCollections, type AddCollectionResult, type ScriptMeta } from './script-store.js';

// Every collection with its scripts, for the change history's diff of
// an add, remove, install, move, import or local copy. Read from the
// row cache, with each collection's scripts in its own order. sm-dev's test
// collections aren't recorded.
async function snapshotCollections(): Promise<Map<string, CollectionSnapshot>> {
  const [collections, scripts] = await Promise.all([getCollections(), getAllScriptMetas('change history')]);
  const byCollection = new Map<string, ScriptMeta[]>();
  for (const s of scripts) {
    const list = byCollection.get(s.collectionId);
    if (list) list.push(s);
    else byCollection.set(s.collectionId, [s]);
  }
  return new Map(collections
    .filter((c) => !isSmDevCollection(c.path))
    .map((c) => {
      const order = new Map(c.scriptIds.map((id, i) => [id, i]));
      const inOrder = (byCollection.get(c.id) ?? [])
        .sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) || 0);
      return [c.id, { collection: c, scripts: inOrder }];
    }));
}

// What an operation reports for the change history as it runs. It can
// change `operation` too, when that depends on the result.
export interface Recording extends Touched {
  operation: HistoryOperation;
}

// Wrap a change so that running it also records what it did. `trigger`
// is `ui` for one a page asked for: URL launches only refresh.
//
// `fn` notes the collections and scripts it touches before it can throw
// after changing them, so one that fails partway is recorded too.
export function recorded<A extends unknown[], R>(
  operation: HistoryOperation,
  fn: (recording: Recording, ...args: A) => Promise<R>,
  trigger: HistoryTrigger = 'ui',
): (...args: A) => Promise<R> {
  return async (...args: A) => {
    const recording: Recording = { operation, collections: new Set(), scripts: new Set() };
    let before: Map<string, CollectionSnapshot> | null = null;
    try {
      before = await snapshotCollections();
    } catch (err) {
      console.info('[SourceMonkey] could not read the collections for the change history:', err);
    }
    try {
      return await fn(recording, ...args);
    } finally {
      const was = before;
      if (was) {
        await recordHistory(async () => {
          const [from, to] = withinTouched(recording, was, await snapshotCollections());
          return entriesFromSnapshots({ operation: recording.operation, trigger }, from, to);
        });
      }
    }
  };
}

// Note the collection an add or install went into.
export function touchAdded(recording: Recording, result: AddCollectionResult): void {
  if (result) recording.collections.add(result.collection.id);
}
