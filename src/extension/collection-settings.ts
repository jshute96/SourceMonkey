// A collection's on/off settings from the collection dialog. The same
// names are used in its stored row, in the change history (to add a
// removed collection again) and, spelled `BACKUP_SETTING_KEYS`, in a
// backup. Adding a setting here covers all of them.
//
// Each one is on unless it is an explicit `false`, so a row, history
// entry or backup from before a setting existed reads as its default.

export interface CollectionToggles {
  // Local stand-ins for `@require` / `@resource` files
  // (docs/local-file-overrides.md).
  localFiles?: boolean;
  // Whether the daily background refresh includes it (docs/updates.md).
  autoRefresh?: boolean;
}

export const BACKUP_SETTING_KEYS = {
  localFiles: 'local_files',
  autoRefresh: 'auto_refresh',
} as const satisfies Record<keyof CollectionToggles, string>;

export type BackupToggles = Record<(typeof BACKUP_SETTING_KEYS)[keyof CollectionToggles], boolean>;

const TOGGLES = Object.keys(BACKUP_SETTING_KEYS) as (keyof CollectionToggles)[];

// All the settings, with the default for any that isn't set.
export function readToggles(from: CollectionToggles): Required<CollectionToggles> {
  return Object.fromEntries(TOGGLES.map((k) => [k, from[k] !== false])) as Required<CollectionToggles>;
}

// What a new collection's row stores: only the ones turned off.
export function togglesOff(from: CollectionToggles): CollectionToggles {
  return Object.fromEntries(TOGGLES.filter((k) => from[k] === false).map((k) => [k, false]));
}

// The ones given, for an edit that leaves the rest as they are.
export function togglesGiven(from: CollectionToggles): CollectionToggles {
  return Object.fromEntries(TOGGLES.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));
}

export function togglesToBackup(from: CollectionToggles): BackupToggles {
  return Object.fromEntries(TOGGLES.map((k) => [BACKUP_SETTING_KEYS[k], from[k] !== false])) as BackupToggles;
}

export function togglesFromBackup(entry: Record<string, unknown>): Required<CollectionToggles> {
  return Object.fromEntries(TOGGLES.map((k) => [k, entry[BACKUP_SETTING_KEYS[k]] !== false])) as Required<CollectionToggles>;
}

// ---------- The global setting ----------

// Whether collections are refreshed in the background once a day
// (Options, **Refresh automatically**). Absent means on.
export const AUTO_REFRESH_KEY = 'smAutoRefresh';

export function readAutoRefresh(raw: unknown): boolean {
  return raw !== false;
}
