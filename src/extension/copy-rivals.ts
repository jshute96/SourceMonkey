// Which copies of a script compete with one another for being the copy
// that is enabled: the one place the rules of docs/script-enablement.md
// ("The invariant") are written down. Pure, and below both the store and
// script-identity.ts, so each can use it: script-identity.ts imports the
// store, so the store can't import from there.
//
// Every function here takes rows the caller has already found to be
// copies of one script (`sameScript`), each with its collection.
//
// Two rules, because two kinds of change ask two different questions:
//   - **Taking over** (`copiesToTurnOff`): a copy someone just turned on,
//     installed, copied or moved wins, and its rivals go off.
//   - **Yielding** (`copiesThatKeepOff`): a copy a refresh or an import
//     brings in loses to a copy already there, and lands off.
// An sm-dev run's collection is left out of both rules, as the copy
// turned on and as a rival: the run keeps its scripts off other tabs
// itself, and only the run changes them.

import { isSmDevCollection } from './location-kinds.js';

export interface CopyRow {
  id: string;
  collectionId: string;
  enabled?: boolean;
}

export interface CopyCollection {
  path: string;
  enabled?: boolean;
}

// A copy and its collection. No collection (a row whose collection is
// gone) counts as an enabled one.
export interface CopyWithCollection {
  script: CopyRow;
  collection?: CopyCollection | null;
}

// Treat any pre-`enabled`-era stored entry as enabled. The schema now
// requires `enabled: boolean`, but rows persisted before this field was
// introduced will read back as undefined; only an explicit `false`
// should count as disabled.
export function isCollectionEnabled(collection: { enabled?: boolean }): boolean {
  return collection.enabled !== false;
}
export function isScriptEnabled(script: { enabled?: boolean }): boolean {
  return script.enabled !== false;
}

// Whether a copy is in an sm-dev run's test collection.
export function inRunCollection(c: CopyWithCollection): boolean {
  return !!c.collection && isSmDevCollection(c.collection.path);
}

// Whether a copy is active: its own flag AND its collection's, so it
// fires on the pages it matches.
export function isActive(c: CopyWithCollection): boolean {
  return isScriptEnabled(c.script) && (c.collection ? isCollectionEnabled(c.collection) : true);
}

// Every OTHER copy in `rows` that is active, outside a run's collection.
// A copy under a disabled collection isn't competing with one that runs,
// and its flag is the person's intent for when that collection comes
// back, so only a copy in the same collection ever turns it off
// (`copiesToTurnOff`).
export function otherActiveCopies<T extends CopyWithCollection>(rows: readonly T[], keepId: string): T[] {
  return rows.filter((r) => r.script.id !== keepId && isActive(r) && !inRunCollection(r));
}

// Taking over: the copies that turning `own` on switches off.
//   - In an enabled collection: every other active copy, anywhere.
//   - In a disabled collection: only the other ticked copies in that
//     collection. Copies elsewhere keep running, since `own` doesn't
//     run; but the collection holds one ticked copy of the script, so
//     turning it on later doesn't start two.
//   - In a run's collection: none.
export function copiesToTurnOff<T extends CopyWithCollection>(own: CopyWithCollection, rows: readonly T[]): T[] {
  if (inRunCollection(own)) return [];
  if (own.collection && !isCollectionEnabled(own.collection)) {
    return rows.filter((r) =>
      r.script.id !== own.script.id && r.script.collectionId === own.script.collectionId && isScriptEnabled(r.script));
  }
  return otherActiveCopies(rows, own.script.id);
}

// Yielding: the copies that keep a newly arrived `own` off. An active
// copy elsewhere, or a ticked copy in `own`'s collection even while that
// collection is disabled (for the same reason as above). A run's copies
// don't count.
export function copiesThatKeepOff<T extends CopyWithCollection>(own: CopyWithCollection, rows: readonly T[]): T[] {
  return rows.filter((r) => {
    if (r.script.id === own.script.id || inRunCollection(r)) return false;
    if (r.script.collectionId === own.script.collectionId) return isScriptEnabled(r.script);
    return isActive(r);
  });
}
