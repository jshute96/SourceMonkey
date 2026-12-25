// The storage key layout of the structural rows (the collection index,
// collection rows, script rows), and the active-times key the worker's
// row cache keeps beside them. Split from script-store.ts, which owns
// those rows, so a page that only watches for changes to them (the
// toolbar popup) doesn't load the store and everything it imports.

import type { StoredCollection } from './script-store.js';

export const COLLECTIONS_INDEX_KEY = 'collections';
export const COLLECTION_PREFIX = 'collection:';
export const SCRIPT_PREFIX = 'script:';
export const collectionKey = (id: string) => `${COLLECTION_PREFIX}${id}`;
export const scriptKey = (id: string) => `${SCRIPT_PREFIX}${id}`;

// The ids in the stored collection index. Scripts run on page loads only
// from these collections, since the collections page shows no others.
export function listedCollectionIds(index: unknown): Set<string> {
  return new Set(Array.isArray(index) ? index as string[] : []);
}

// The listed collections among stored `rows`, by id. `rows` must include
// the index, so both are from one read (`isStructuralKey` keeps it). The
// id is the key's, as in `getCollections`: a row's own `id` could name
// another collection. tests/unit/structural-keys.test.mjs checks that
// other modules use this rather than scanning for collection rows.
export function listedCollectionRows(rows: Record<string, unknown>): Map<string, StoredCollection> {
  const out = new Map<string, StoredCollection>();
  for (const id of listedCollectionIds(rows[COLLECTIONS_INDEX_KEY])) {
    const row = rows[collectionKey(id)] as StoredCollection | undefined;
    if (row) out.set(id, row);
  }
  return out;
}

// The storage keys a removal has yet to delete (`removeRows` in
// script-store.ts).
export const PENDING_REMOVALS_KEY = 'pendingRemovals';

// Every script's active times (`writeEnablement` in script-store.ts). Not
// a structural row, so `isStructuralKey` leaves it out; here so the
// worker's row cache can keep it without importing the store.
export const ENABLEMENT_TIMES_KEY = 'enablementTimes';

// Does a `chrome.storage.local` change touch the structural rows — the
// collection index, a collection, or a script? Pages watching for
// "something I display moved" ask the module that owns the key layout
// instead of re-deriving the prefixes, where a rename here would leave
// them silently watching keys that no longer exist.
export function touchesStructuralRows(keys: Iterable<string>): boolean {
  for (const key of keys) {
    if (isStructuralKey(key)) return true;
  }
  return false;
}

export function isStructuralKey(key: string): boolean {
  return key === COLLECTIONS_INDEX_KEY || key.startsWith(collectionKey('')) || key.startsWith(scriptKey(''));
}
