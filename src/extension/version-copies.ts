// What the versions menu (version-menu.ts) lists for a script: every
// installed copy of it, by the same two overlaps as the script page's
// Other versions panel (same location, or same `@namespace` + `@name`).
// Pure, so both the worker (for the toolbar popup) and the collections
// page build the same rows. See docs/script-identity.md.

import { identityKey, locationKey } from './script-keys.js';
import { scriptAbsolutePath } from './directories.js';
import { isSmDevCollection } from './location-kinds.js';
import { displayLocation } from '../script-display.js';
import { getValue, type ParsedHeader } from '../userscript-header.js';

// One copy, as the menu shows it.
export interface VersionCopy {
  id: string;
  collectionId: string;
  // `@version`, or null when the copy declares none.
  version: string | null;
  // The stored location as the menu shows it: the path under a
  // collection's root, or a scripts collection's full URL.
  location: string;
  // The full location, for the tooltip of a location that is cut off.
  locationTitle: string;
  // The copy's own checkbox, not its collection's.
  enabled: boolean;
  // Why it failed to load, when it did (`status: 'invalid'`).
  invalid?: string;
}

// A collection as the menu's group heading shows it.
export interface VersionMenuCollection {
  id: string;
  name: string;
  path: string;
  enabled: boolean;
}

// The fields of a stored row these helpers read.
export interface CopySource {
  id: string;
  collectionId: string;
  fileUrl: string;
  relativePath: string;
  header?: ParsedHeader | null;
  enabled?: boolean;
  status?: string;
  errorMessage?: string;
}

// The copies of each script among `scripts`, the script itself
// included, found from one pass over them: for a surface that needs
// the copies of many scripts at once (a badge per row). The same
// overlaps `findRelatedVersions` (script-identity.ts) finds, without a
// pass over every row for each script.
//
// Copies in an sm-dev run's test collection aren't listed, and a copy
// there lists only itself: the run switches them itself
// (docs/script-enablement.md).
export function copiesIndex<T extends CopySource>(
  scripts: readonly T[],
  collectionPath: (collectionId: string) => string | undefined,
): (script: T) => T[] {
  const byLocation = new Map<string, T[]>();
  const byIdentity = new Map<string, T[]>();
  const add = (map: Map<string, T[]>, key: string, s: T): void => {
    const list = map.get(key);
    if (list) list.push(s); else map.set(key, [s]);
  };
  // By id, so a caller may pass a newer row for the same script.
  const keys = new Map<string, { loc: string; identity: string | null }>();
  for (const s of scripts) {
    const path = collectionPath(s.collectionId);
    if (path !== undefined && isSmDevCollection(path)) continue;
    const k = { loc: locationKey(s.fileUrl), identity: identityKey(s.header ?? null) };
    keys.set(s.id, k);
    add(byLocation, k.loc, s);
    if (k.identity !== null) add(byIdentity, k.identity, s);
  }
  return (script) => {
    // A run's own copy isn't offered the menu: it lists only itself.
    const k = keys.get(script.id);
    if (!k) return [script];
    const found = new Set<T>(byLocation.get(k.loc) ?? []);
    if (k.identity !== null) for (const s of byIdentity.get(k.identity) ?? []) found.add(s);
    return [...found];
  };
}

// One stored copy as the menu shows it, given its collection's path
// (undefined when the collection row is gone).
export function versionCopy(script: CopySource, collectionPath: string | undefined): VersionCopy {
  const location = displayLocation(script.relativePath);
  const full = collectionPath !== undefined
    ? scriptAbsolutePath(collectionPath, script.relativePath)
    : script.relativePath;
  const version = script.header ? getValue(script.header, 'version')?.trim() : undefined;
  return {
    id: script.id,
    collectionId: script.collectionId,
    version: version || null,
    location,
    locationTitle: displayLocation(full),
    enabled: script.enabled !== false,
    ...(script.status === 'invalid' ? { invalid: script.errorMessage ?? '' } : {}),
  };
}
