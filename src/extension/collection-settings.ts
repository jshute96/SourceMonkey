// A collection's on/off settings from the collection dialog. The same
// names are used in its stored row, in the change history (to add a
// removed collection again) and, spelled `BACKUP_SETTING_KEYS`, in a
// backup. Adding a setting here covers all of them.
//
// `localFiles` and `autoRefresh` are on unless an explicit `false`.
// `trustConnect` has a default that depends on the kind of collection
// (`trustsNewSites`), so it stays absent until it is set. Either way, a
// row, history entry or backup from before a setting existed reads as
// its default.

import { isContainerCollection } from '../file-locations.js';
import { isSmDevCollection } from './location-kinds.js';

export interface CollectionToggles {
  // Local stand-ins for `@require` / `@resource` files
  // (docs/local-file-overrides.md).
  localFiles?: boolean;
  // Whether it is updated automatically: by the daily background refresh,
  // and on page loads and tab switches (docs/updates.md).
  autoRefresh?: boolean;
  // Whether `@connect` sites that are new to the user start as allowed
  // rather than Ask: those an update adds, and those of a script a
  // refresh finds (docs/connect-permissions.md#trusted-collections).
  trustConnect?: boolean;
}

// The settings with their defaults filled in, `trustConnect` only when set.
export type FilledToggles = Required<Pick<CollectionToggles, OnByDefault>> & Pick<CollectionToggles, 'trustConnect'>;

export const BACKUP_SETTING_KEYS = {
  localFiles: 'local_files',
  autoRefresh: 'auto_refresh',
  trustConnect: 'trust_connect',
} as const satisfies Record<keyof CollectionToggles, string>;

export type BackupToggles = Record<(typeof BACKUP_SETTING_KEYS)[OnByDefault], boolean>
  & Partial<Record<(typeof BACKUP_SETTING_KEYS)['trustConnect'], boolean>>;

type OnByDefault = 'localFiles' | 'autoRefresh';
const TOGGLES = Object.keys(BACKUP_SETTING_KEYS) as (keyof CollectionToggles)[];
const ON_BY_DEFAULT: readonly OnByDefault[] = ['localFiles', 'autoRefresh'];

// Whether new `@connect` sites in this collection start as allowed. On
// by default for a directory, manifest or GitHub collection, which the
// user chose to take scripts from. Off for a scripts collection, whose
// scripts were each installed one by one. An sm-dev test collection
// holds the developer's own edits.
export function trustsNewSites(collection: { path: string } & CollectionToggles): boolean {
  if (isSmDevCollection(collection.path)) return true;
  return collection.trustConnect ?? !isContainerCollection(collection.path);
}

function trustIfSet(from: CollectionToggles): Pick<CollectionToggles, 'trustConnect'> {
  return from.trustConnect === undefined ? {} : { trustConnect: from.trustConnect };
}

// All the settings, with the default for any that isn't set.
export function readToggles(from: CollectionToggles): FilledToggles {
  return {
    ...Object.fromEntries(ON_BY_DEFAULT.map((k) => [k, from[k] !== false])) as Record<OnByDefault, boolean>,
    ...trustIfSet(from),
  };
}

// What a new collection's row stores: the ones turned off, and
// `trustConnect` when it was set.
export function togglesToStore(from: CollectionToggles): CollectionToggles {
  return { ...Object.fromEntries(ON_BY_DEFAULT.filter((k) => from[k] === false).map((k) => [k, false])), ...trustIfSet(from) };
}

// The ones given, for an edit that leaves the rest as they are.
export function togglesGiven(from: CollectionToggles): CollectionToggles {
  return Object.fromEntries(TOGGLES.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));
}

export function togglesToBackup(from: CollectionToggles): BackupToggles {
  return Object.fromEntries(Object.entries(readToggles(from)).map(([k, on]) => [BACKUP_SETTING_KEYS[k as keyof CollectionToggles], on])) as BackupToggles;
}

export function togglesFromBackup(entry: Record<string, unknown>): FilledToggles {
  return readToggles(Object.fromEntries(TOGGLES
    .map((k) => [k, entry[BACKUP_SETTING_KEYS[k]]])
    .filter(([, on]) => typeof on === 'boolean')) as CollectionToggles);
}

// ---------- The global setting ----------

// Whether scripts are updated automatically: once a day in the
// background, and on page loads and tab switches (Options, **Update
// scripts automatically**). Absent means on.
export const AUTO_REFRESH_KEY = 'smAutoRefresh';

export function readAutoRefresh(raw: unknown): boolean {
  return raw !== false;
}

// Whether checks SourceMonkey starts on its own (a page load, a tab
// switch, the daily refresh) may load new copies into this collection:
// Update scripts automatically is on, and the collection allows it. sm-dev's
// test collections are its own to change. See docs/updates.md.
export async function automaticUpdatesOn(collection: { path: string } & CollectionToggles): Promise<boolean> {
  if (isSmDevCollection(collection.path)) return true;
  if (collection.autoRefresh === false) return false;
  return await globalAutoRefresh();
}

// The global setting, kept in memory after the first read: page loads
// ask for it on every check, the reload fast path's included.
let autoRefreshCache: Promise<boolean> | undefined;
function globalAutoRefresh(): Promise<boolean> {
  if (!autoRefreshCache) {
    chrome.storage.local.onChanged.addListener((changes) => {
      if (AUTO_REFRESH_KEY in changes) autoRefreshCache = Promise.resolve(readAutoRefresh(changes[AUTO_REFRESH_KEY].newValue));
    });
    autoRefreshCache = chrome.storage.local.get(AUTO_REFRESH_KEY).then((got) => readAutoRefresh(got[AUTO_REFRESH_KEY]));
  }
  return autoRefreshCache;
}
