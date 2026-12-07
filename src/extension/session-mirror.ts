// Keeps a worker module's in-memory table in `chrome.storage.session`,
// so it survives the worker being stopped while the pages that filled
// it are still open.
//
// Chrome stops an idle MV3 worker after about 30 seconds and starts a
// fresh one on the next event, with empty module state. Tables that
// pages fill once (menu commands, shown notifications) would then be
// empty with nothing to fill them again. See docs/worker-restart.md.
//
// The owning module:
//   - awaits `ready()` before every read or change, so nothing acts on
//     a table that hasn't been restored yet;
//   - calls `save()` after every change. Writes are coalesced, and each
//     one writes the whole table, so a skipped write loses nothing.
//
// Because every read and change waits for the restore, the restore
// usually finds the table empty. A table that a synchronous path
// changes without waiting (the skip-reload marker) has to merge.
//
// Session storage is dropped when Chrome shuts down, which is also when
// every tab in it closes, so nothing needs migrating between sessions.

export interface SessionMirror {
  // Resolves once the stored table has been merged into memory. Latched
  // per worker lifetime, and never rejects: a failed restore leaves
  // the table as it is in memory.
  ready(): Promise<void>;
  // Write the table out after the restore and any queued write.
  save(): void;
  // Resolves once no write is outstanding.
  settle(): Promise<void>;
}

export interface MirrorTable {
  // The table as JSON.
  snapshot(): unknown;
  // Merge a stored table into memory. Called once, before any read the
  // module makes. `liveTabIds` lists the tabs open now,
  // or is null when Chrome couldn't list them; entries for a tab that
  // closed while no worker was running belong dropped. Returns true
  // when it dropped or skipped any stored entry, so the table in memory
  // is written back over the stored one.
  restore(stored: unknown, liveTabIds: ReadonlySet<number> | null): boolean | Promise<boolean>;
}

// No session storage (the unit tests' fake `chrome`): the table is
// memory only, as it would be with a worker that never stops.
function sessionArea(): chrome.storage.StorageArea | undefined {
  return (globalThis as { chrome?: typeof chrome }).chrome?.storage?.session;
}

// The tabs open when this worker started restoring, shared by all
// mirrors. A stored entry can only be for a tab from before this
// worker, so a list taken at its start is current enough.
let liveTabs: Promise<Set<number> | null> | null = null;
function liveTabIds(): Promise<Set<number> | null> {
  liveTabs ??= chrome.tabs.query({}).then(
    (tabs) => new Set(tabs.flatMap((t) => (t.id === undefined ? [] : [t.id]))),
    () => null,
  );
  return liveTabs;
}

const allMirrors: SessionMirror[] = [];

// Resolves once no mirror has a write outstanding. For resetting state
// in tests, before clearing session storage.
export async function settleSessionMirrors(): Promise<void> {
  for (const mirror of allMirrors) await mirror.settle();
}

export function sessionMirror(key: string, table: MirrorTable): SessionMirror {
  let restoring: Promise<void> | null = null;
  let writing: Promise<void> | null = null;
  let dirty = false;

  async function write(): Promise<void> {
    try {
      await sessionArea()?.set({ [key]: table.snapshot() });
    } catch (err) {
      console.info(`[SourceMonkey] Could not save ${key} to session storage:`, err);
    }
  }

  async function restore(): Promise<void> {
    const area = sessionArea();
    if (!area) return;
    const got = await area.get(key);
    if (got[key] === undefined) return;
    if (await table.restore(got[key], await liveTabIds())) await write();
  }

  function ready(): Promise<void> {
    restoring ??= restore().catch((err) => {
      console.info(`[SourceMonkey] Could not restore ${key} from session storage:`, err);
    });
    return restoring;
  }

  function save(): void {
    if (!sessionArea()) return;
    dirty = true;
    if (writing) return;
    // After the restore: writing the memory table before the stored one
    // is merged in would drop the stored rows. Loops so a change made
    // while a write is in flight gets a write of its own.
    const p = ready()
      .then(async () => {
        while (dirty) {
          dirty = false;
          await write();
        }
      })
      .finally(() => {
        if (writing === p) writing = null;
        // A save in the moments between the loop's end and here.
        if (dirty) save();
      });
    writing = p;
  }

  async function settle(): Promise<void> {
    while (writing) await writing;
  }

  const mirror = { ready, save, settle };
  allMirrors.push(mirror);
  return mirror;
}
