// Single entry point for every userscript refresh path.
//
// The trigger modes share the same underlying work (refreshScript /
// refreshCollection / refreshAllCollections in script-store.ts):
//
//   - 'manual'        — the user clicked an Update button. Always runs.
//                       Awaited by the caller so the UI can show a
//                       spinner and react to the result.
//   - 'scheduled'     — the daily background refresh (auto-refresh.ts).
//                       Always runs, and re-reads the same files as
//                       'manual', but logs like 'opportunistic'.
//   - 'opportunistic' — the SW noticed a page that uses some scripts
//                       and wants to check whether their source files
//                       changed on disk. Fire-and-forget. Rate-limited
//                       to no sooner than UPDATE_MIN_INTERVAL_MS after
//                       the previous completion, and never concurrent
//                       for the same resource.
//
// In any mode a check that's currently in flight for a resource is
// shared — a manual click that lands while an opportunistic check is
// already running awaits that existing promise instead of starting a
// second pass. This holds PER gate key: the script gate
// (`updateScript`), the collection gate (`updateCollection`), and the
// all-collections gate (`updateAllCollections`) are independent maps,
// so an opportunistic `updateScript(X)` can still run alongside a
// manual `updateCollection(S⊇X)` or `updateAllCollections` that also
// rebuilds X. They fetch the same bytes, and their storage writes are
// serialized and re-read user-owned state by `script-store.ts`'s
// `mutate()` lock (see docs/storage.md "Write serialization"), so the
// overlap is idempotent rather than corrupting — but it is NOT deduped
// to a single fetch.
//
// We deliberately don't try to mark tabs stale from here. The actual
// stale propagation happens via chrome.storage.onChanged in
// background.ts so that ANY write that changes a script's content
// (this module, external tools poking storage, future paths we haven't
// imagined) triggers the same propagation.

import {
  getAllScriptMetas,
  getScriptMeta,
  getCollections,
  getCollectionWithScriptMeta,
  loadStateLogEntry,
  localFileLogMessages,
  startupLogEntry,
  refreshAllCollections,
  refreshScript,
  refreshCollection,
  createRefreshBatch,
  setVersionProbes,
  type AddCollectionResult,
  type ParseCheckMode,
  type RefreshBatch,
  type ScriptMeta,
  type StoredScript,
  type RefreshedCollection,
  type RefreshOptions,
  type StoredCollection,
} from './script-store.js';
import {
  probeFailureText,
  probeIsFresh,
  probeLabel,
  probeSourceText,
  probeTarget,
  storedProbe,
  type ProbePolicy,
  type VersionProbe,
} from '../version-probe.js';
import { cannotReadLocalFiles, isHttpUrl } from '../file-locations.js';
import { versionRelation } from '../version-compare.js';
import { isSmDevCollection } from './directories.js';
import { runProbe } from './version-probe-fetch.js';
import { mapWithConcurrency, PROBE_SCRIPTS_CONCURRENCY } from './concurrency.js';
import { describeRefreshError, readRefreshErrors } from './refresh-error.js';
import { formatBytes, pendingGoneMessage, pendingUpdateHint, scriptOutdatedProbe, scriptProbe, scriptVersion } from '../script-display.js';
import { dlog } from '../debug-log.js';
import { startPhaseTimer, resetPhaseTotals, reportPhaseTotals } from '../phase-timing.js';
import { githubTokenLogSuffix } from '../github-auth.js';
import { getConnectGrants } from './connect-grants.js';
import { declaredSites, declaredState } from './connect-permissions.js';
import type { ParsedHeader } from '../userscript-header.js';
import { getScriptLogLabel } from './script-log-id.js';
import { appendScriptLog, logScriptEvent, type AppendLogInput } from './script-log.js';
import { describeDiagnostic } from '../diagnostic-location.js';
import { retryRejectedRegistrations } from './injector.js';
import {
  collectionRef, diffScripts, entryAction, recordHistory,
  type ChangeOrigin, type HistoryTrigger, type NewHistoryEntry,
} from './change-history.js';

export type UpdateMode = 'manual' | 'opportunistic' | 'scheduled';

// What a check records in the change history (docs/change-history.md).
// Left out, an opportunistic check is `background` and a manual one is
// not recorded: pages pass `ui` or `url` through their worker op, and
// sm-dev's commands pass `sm-dev`.
function historyTrigger(mode: UpdateMode, trigger: HistoryTrigger | null | undefined): HistoryTrigger | null {
  if (trigger !== undefined) return trigger;
  return mode === 'opportunistic' ? 'background' : null;
}

// Minimum gap between opportunistic checks for the same resource. The
// 10s figure is a balance: short enough that a user editing a script
// and switching tabs sees the update within a click or two, long
// enough that the background work doesn't measurably affect navigation.
export const UPDATE_MIN_INTERVAL_MS = 10_000;

type Resource = string; // arbitrary key — see resource* helpers below

export interface GateSlot<T> {
  inFlight?: { promise: Promise<T> };
  lastCompletedAt?: number;
}

// Allow tests to swap the clock. Production uses Date.now.
let nowMsImpl: () => number = () => Date.now();
export function _setNowForTests(fn: () => number): void {
  nowMsImpl = fn;
}

// Pure-ish core: run `task` if and only if there isn't one already in
// flight for this resource, and (for opportunistic mode) the cooldown
// has elapsed. Returns the active promise either way. The state Map is
// mutated in place; callers pass in a stable per-resource-type map so
// independent resources can run concurrently.
//
// Exported so tests can exercise the concurrency/rate-limit logic
// without touching chrome.storage.
export function gate<T>(
  state: Map<Resource, GateSlot<T>>,
  key: Resource,
  mode: UpdateMode,
  task: () => Promise<T>,
  skipResult: T,
  // How the rate-limit skip below names this resource. Only the caller
  // knows whether the key is a script, a collection, or the
  // all-collections sentinel, and only a script has a readable label —
  // so the naming is passed in rather than guessed from the key.
  label: string = String(key),
  // A caller that needs its own run's result (an Update click: forced
  // probe, awaited parse check) rather than a running check's. It waits
  // for that check, then runs, and later callers join it instead.
  own = false,
): Promise<T> {
  let slot = state.get(key);
  if (!slot) {
    slot = {};
    state.set(key, slot);
  }
  // Coalesce onto any in-flight work for this resource regardless of
  // mode, unless the caller needs its own run (`own`). A manual check
  // during a background one shouldn't start a second fetch; it should
  // wait for the running one.
  const running = slot.inFlight?.promise;
  if (running && !own) return running;
  if (mode === 'opportunistic') {
    const last = slot.lastCompletedAt ?? 0;
    const since = nowMsImpl() - last;
    if (since < UPDATE_MIN_INTERVAL_MS) {
      // Logged because a rate-limited check does nothing else: no
      // fetch, no storage write, no other log line. Without this it
      // looks identical to a check that never started.
      dlog(
        `[SourceMonkey] update check skipped for ${label}: ` +
        `checked ${Math.round(since / 1000)}s ago, interval is ${UPDATE_MIN_INTERVAL_MS / 1000}s`,
      );
      return Promise.resolve(skipResult);
    }
  }
  // The slot entry first: its cleanup compares the slot against it.
  const entry = {} as { promise: Promise<T> };
  entry.promise = (async () => {
    if (running) await running.catch(() => undefined);
    try {
      return await task();
    } finally {
      const s = state.get(key);
      if (s) {
        // Only its own entry: an `own` run may have taken the slot since.
        if (s.inFlight === entry) s.inFlight = undefined;
        s.lastCompletedAt = nowMsImpl();
      }
    }
  })();
  slot.inFlight = entry;
  return entry.promise;
}

// Separate maps per result type so type inference stays clean.
const scriptState = new Map<Resource, GateSlot<StoredScript | null>>();
const collectionState = new Map<Resource, GateSlot<RefreshedCollection | null>>();
const allCollectionsState = new Map<Resource, GateSlot<unknown>>();

// "all collections" is one global slot, but reuse the same shape so the
// concurrency/rate-limit logic stays uniform.
const ALL_COLLECTIONS_KEY = '*';

// Public API ---------------------------------------------------------

// `probe` is separate from `mode` on purpose. `manual` means "not
// rate-limited as a refresh", and the reload fast-path uses it for
// every matched script on every explicit tab reload — so treating
// `manual` as "the user asked, check upstream now" would fire a
// third-party request per script per reload. Only a genuine Update
// click passes `'force'`.
//
// `parseCheck` follows one rule, and it is deliberately not the same
// axis as `mode`: **a navigation-triggered check never waits for a
// parse verdict; a user-initiated one does.** Both of this module's
// navigation callers therefore pass 'defer' — the reload fast path,
// which has a wrapper in the page blocked on the answer, and the
// opportunistic sweep, which has nobody waiting at all.
//
// The rule has to be uniform because `gate()` coalesces regardless of
// mode, and both of those callers are queued off the same
// `onCommitted`. If one of them waited for the verdict, whichever
// reached the gate first would decide for both — so the fast path
// would silently pay the check on exactly the first reload after an
// idle gap, which is the ordinary edit-save-reload loop.
//
// The same coalescing would let a user-initiated check inherit a
// verdict-less row, and miss its forced probe. So a check that forces
// the probe (an Update click, from a page or from sm-dev) doesn't join a
// running one: it waits for it, then runs its own (`own` in `gate`).
// `batch` shares the reads a group of checks started together would
// otherwise each do (see `RefreshBatch`). Every navigation-triggered
// fan-out passes one — the reload fast path and the opportunistic
// sweep share the batch their common `onCommitted` created. The
// user-initiated single-script callers (the Update buttons) don't:
// they check one script, so there is nothing to share.
//
// **A coalesced call inherits the running check's batch, and that is
// safe.** `gate()` hands a second caller the FIRST call's promise, so it
// has always received that call's whole result — rows, verdicts and all.
// Which cache produced those rows changes nothing: the coalescing caller
// never had a refresh of its own to be given stale data from.
export function updateScript(
  scriptId: string,
  mode: UpdateMode,
  probe: ProbePolicy = 'if-stale',
  parseCheck: ParseCheckMode = 'await',
  batch?: RefreshBatch,
  trigger?: HistoryTrigger | null,
): Promise<StoredScript | null> {
  return gate(
    scriptState, scriptId, mode,
    async () => {
      if (mode === 'opportunistic' && await cannotReadLocalFiles()) {
        const script = await getScriptMeta(scriptId);
        if (script && !isHttpUrl(script.fileUrl)) return null;
      }
      return runScriptCheck(scriptId, mode, probe, parseCheck, batch, historyTrigger(mode, trigger));
    }, null,
    getScriptLogLabel(scriptId),
    probe === 'force',
  );
}

// Only ever reached from an Update button, so probes force by default.
export function updateCollection(
  collectionId: string,
  mode: UpdateMode,
  probe: ProbePolicy = 'force',
  trigger?: HistoryTrigger | null,
  triggerDetail?: string,
): Promise<RefreshedCollection | null> {
  return gate(
    collectionState, collectionId, mode,
    () => runCollectionCheck(collectionId, mode, probe, historyTrigger(mode, trigger), triggerDetail), null,
    `collection ${collectionId}`,
    // A files-only pass reads no script, so a refresh doesn't join it:
    // it waits for it, then runs its own.
    filesPasses.has(collectionId),
  );
}

// The collections with a `resolveCollectionFiles` pass running.
const filesPasses = new Set<string>();

// Resolve a collection's `@require` / `@resource` files again, after a
// change to the local-file settings, without reading its scripts: a
// settings change updates nothing else. Shares the collection's gate,
// so it waits for a refresh already running.
export function resolveCollectionFiles(collectionId: string): Promise<RefreshedCollection | null> {
  return gate(
    collectionState, collectionId, 'manual',
    async () => {
      filesPasses.add(collectionId);
      try {
        return await runCollectionCheck(collectionId, 'manual', 'if-stale', null, undefined, {
          readOnly: new Set(), recheckFiles: 'preserve',
        });
      } finally {
        filesPasses.delete(collectionId);
      }
    }, null,
    `collection ${collectionId} (files)`,
    true,
  );
}

// Only ever reached from Update All, so probes force by default.
export function updateAllCollections(
  mode: UpdateMode,
  probe: ProbePolicy = 'force',
  trigger?: HistoryTrigger | null,
  triggerDetail?: string,
): Promise<Map<string, RefreshedCollection>> {
  // We have to do the cast dance because gate is generic over a single
  // result type and the skip result for "no work done" is just an empty
  // map, not null.
  return gate<unknown>(
    allCollectionsState,
    ALL_COLLECTIONS_KEY,
    mode,
    () => runAllCollectionsCheck(mode, probe, historyTrigger(mode, trigger), triggerDetail) as Promise<unknown>,
    new Map(),
    'all collections',
  ) as Promise<Map<string, RefreshedCollection>>;
}

// The daily background refresh, of the collections `ids`. Its own gate
// entry, so an Update All clicked meanwhile still covers all of them.
export function refreshInBackground(ids: ReadonlySet<string>): Promise<BackgroundRefresh> {
  return gate<unknown>(
    allCollectionsState,
    'scheduled',
    'scheduled',
    async (): Promise<BackgroundRefresh> => {
      let changes: readonly NewHistoryEntry[] = [];
      const refreshed = await runAllCollectionsCheck(
        'scheduled', 'if-stale', 'background', undefined, ids, (entries) => { changes = entries; },
      );
      return { refreshed, changes };
    },
    { refreshed: new Map(), changes: [] } satisfies BackgroundRefresh,
    'the daily refresh',
  ) as Promise<BackgroundRefresh>;
}

export interface BackgroundRefresh {
  // The collections it refreshed, by id. One that couldn't be saved is
  // absent.
  refreshed: Map<string, RefreshedCollection>;
  // What it recorded in the change history.
  changes: readonly NewHistoryEntry[];
}

// ---------- Task wrappers that log lifecycle to the SW console -------
//
// Each user-visible check goes through these so the SW console tells
// the story: "checking X", then either "no change", "loaded new
// content", or "failed: <err>". Without this it's hard to tell
// whether the opportunistic refresh is even running.
//
// We do a getScript / getCollectionWithScripts read BEFORE the refresh
// so we have the prior loadedAt to compare against the post-refresh
// row. One extra storage read per check — cheap.

// `@require` + `@resource` policy by trigger mode. Manual clicks
// rebuild deps from scratch so users can pick up remote updates
// without touching the main script. Opportunistic background checks
// preserve the cached entries verbatim and only fetch newly-declared
// refs — keeping page-load cost bounded.
function fileRecheckMode(mode: UpdateMode): 'all' | 'preserve' {
  return mode === 'opportunistic' ? 'preserve' : 'all';
}

async function runScriptCheck(
  scriptId: string,
  mode: UpdateMode,
  probe: ProbePolicy,
  parseCheck: ParseCheckMode = 'await',
  batch: RefreshBatch | undefined,
  trigger: HistoryTrigger | null,
): Promise<StoredScript | null> {
  const prior = await getScriptMeta(scriptId);
  const label = getScriptLogLabel(scriptId);
  // Manual checks fire on a deliberate user click and are infrequent;
  // their start + "no change" outcome stays at console.log so the user
  // gets unconditional confirmation that the click did something.
  // Opportunistic checks fire on every navigation and are gated by the
  // debug flag.
  const checkLog = mode === 'manual' ? console.log : dlog;
  const tokenSuffix = prior?.fileUrl ? githubTokenLogSuffix(prior.fileUrl) : '';
  checkLog(`[SourceMonkey] update check (${mode}): ${label}${tokenSuffix}`);
  // No Log-tab row before the work: `emitScriptOutcomeLog` writes the
  // whole story afterwards, as one line when there is nothing to report
  // and a `Checking for updates` preamble when there is. The SW console
  // above still brackets the work for anyone watching it live.
  let next: StoredScript | null;
  let dropped = false;
  // Automatic updates are off for it, so nothing was read but a check
  // for a new copy at its URL.
  let skipped = false;
  try {
    next = await refreshScript(scriptId, {
      onDropped: () => { dropped = true; },
      onAutomaticOff: () => { skipped = true; },
      recheckFiles: fileRecheckMode(mode),
      parseCheck,
      // Started by SourceMonkey, not by an Update: the reload fast path
      // is `manual` (not rate-limited) but a page load all the same.
      automatic: mode === 'opportunistic' || trigger === 'page-load' || trigger === 'tab-focus',
      ...(batch ? { batch } : {}),
    });
  } catch (err) {
    const msg = describe(err);
    console.info(`[SourceMonkey] update check failed: ${label}: ${msg}`);
    // Stands alone — it names the check and its failure in one line,
    // so it needs no preamble.
    //
    // `state: 'refresh-failed'` even though the row carries no
    // `refreshError` (the throw came from before the row was written):
    // the meaning is the same — this check didn't complete and the
    // cached copy keeps running — and a bare `error` would bump the
    // `loglevel:` sentinel and leave the script badged ERROR for the
    // rest of the session over a failure the next check may not repeat.
    logScriptEvent(scriptId, {
      level: 'error',
      state: 'refresh-failed',
      source: refreshLogSource(mode),
      message: `Could not check for updates: ${msg}`,
    });
    throw err;
  }
  logScriptOutcome(label, prior, next, mode);
  emitScriptOutcomeLog(scriptId, prior, next, mode, skipped ? 'skipped' : 'check');
  // Not awaited: the reload fast path races this promise (see below).
  // With no row and nothing dropped, something else removed the script
  // during the check, and recorded that itself.
  if (trigger && prior && (next || dropped)) void recordScriptCheck(prior, next, trigger);
  // Deliberately NOT awaited. This promise is what the reload
  // fast-path races against a 500 ms window (see
  // docs/injection.md#reload-fast-path) — folding a third-party fetch
  // into it would blow that budget and drop the reload back to running
  // the old body. The probe's own storage write repaints any open
  // viewer via storage.onChanged when it lands.
  if (next) void runVersionProbes([next], probe);
  // Not awaited, same as the probe above: it must not sit in the
  // fast-path window. No-ops unless this script is currently rejected,
  // in which case a refresh that changed nothing would otherwise never
  // re-offer it to Chrome. See `retryRejectedRegistrations`.
  //
  // `probe === 'force'` is the only signal we have for "the user
  // clicked Update" — `mode: 'manual'` means "not rate-limited" and
  // the reload fast-path uses it for every matched script on every
  // reload. A click retries immediately; a navigation-driven check
  // takes the rate limit, so one page load can't produce a burst of
  // identical rows.
  void retryRejectedRegistrations([scriptId], { userInitiated: probe === 'force' });
  return next;
}

async function runCollectionCheck(
  collectionId: string,
  mode: UpdateMode,
  probe: ProbePolicy,
  trigger: HistoryTrigger | null,
  triggerDetail: string | undefined,
  // In place of the mode's own options (`resolveCollectionFiles`).
  options?: RefreshOptions,
): Promise<RefreshedCollection | null> {
  const priorData = await getCollectionWithScriptMeta(collectionId);
  const prior: SourceSnapshot | undefined = priorData
    ? { collection: priorData.collection, scripts: new Map(priorData.scripts.map((s) => [s.id, s])) }
    : undefined;
  const label = priorData?.collection.path ?? collectionId;
  // Suffix the start line with "(with GitHub token)" when the
  // collection URL would carry the GitHub auth header on fetch. Lets
  // the user confirm from the SW console that their Options-page token
  // is actually in play for this collection (otherwise a silent "still
  // hitting unauthenticated rate limits" is hard to diagnose).
  const tokenSuffix = prior?.collection.path ? githubTokenLogSuffix(prior.collection.path) : '';
  // A pass that reads no script and only resolves `@require` /
  // `@resource` files again: it checks nothing for updates.
  const filesOnly = options?.readOnly !== undefined;
  console.log(`[SourceMonkey] collection ${filesOnly ? 'files' : 'refresh'} (${mode}): ${label}${tokenSuffix}`);
  // Sits OUTSIDE refreshCollection's own timer rather than extending it:
  // the probes and the rejection retry are this layer's work, and the
  // question "is the refresh slow or is the annotation pass slow?" is
  // exactly what the split answers.
  const timer = startPhaseTimer(`collection check (${mode})`);
  resetPhaseTotals();
  let result: RefreshedCollection | null;
  try {
    result = await refreshCollection(collectionId, options ?? { recheckFiles: fileRecheckMode(mode) });
  } catch (err) {
    const msg = describe(err);
    console.info(`[SourceMonkey] collection refresh failed: ${label}: ${msg}`);
    // A throw out of refreshCollection leaves every script under this
    // collection unrefreshed. Say so in each one's Log rather than
    // letting the failure live only in the SW console.
    logCollectionEventToScripts(
      [...(prior?.scripts.values() ?? [])], mode,
      await collectionFailureMessage(collectionId, msg),
    );
    throw err;
  }
  timer.mark('refresh');
  if (result) {
    summarizeCollectionOutcome(label, prior, result, mode, filesOnly ? 'files' : 'check');
    if (trigger && priorData) {
      const done = result;
      await recordHistory(() => refreshEntries([[priorData.scripts, done]], trigger, triggerDetail));
    }
    if (!filesOnly) await runVersionProbes(result.scripts, probe);
    timer.mark('probes');
    timer.note(() => `${probedCount(result.scripts)} of ${result.scripts.length} scripts have a probe target`);
    // Retry any script under this collection that Chrome is refusing —
    // refreshing a collection is one of the places a user goes to say
    // "try again". See `retryRejectedRegistrations`.
    await retryRejectedRegistrations(
      result.scripts.map((s) => s.id), { userInitiated: probe === 'force' },
    );
    timer.mark('retry-rejected');
  }
  timer.done();
  reportPhaseTotals('collection check');
  return result;
}

// How many of these scripts a probe pass would actually fetch for.
// Reported alongside the probe phase because a `0ms` probe leg means
// two very different things — nothing to check, or everything already
// fresh — and only the count separates them.
function probedCount(scripts: readonly StoredScript[]): number {
  return scripts.filter(
    (s) => s.status === 'ok' && probeTarget(s.header, s.fileUrl) !== null,
  ).length;
}

// The one sentence a collection-level refresh failure gets in every
// affected script's Log, whichever entry point caught it. Both callers
// route through here so the same failure can't read two ways.
//
// Which sentence depends on WHERE it failed, and the recorded map is the
// evidence: `refreshCollection` records only when its write throws, so
// an entry means the collection was read fine and couldn't be stored.
// A throw with nothing recorded came from earlier in the pipeline — a
// storage read, a hash, a rebuild — and must not claim the read
// succeeded, so it gets the generic wording.
async function collectionFailureMessage(
  collectionId: string,
  fallbackReason: string,
): Promise<string> {
  const recorded = (await readRefreshErrors())[collectionId];
  return recorded
    ? describeRefreshError(recorded)
    : `Could not update this collection: ${fallbackReason}`;
}

async function runAllCollectionsCheck(
  mode: UpdateMode,
  probe: ProbePolicy,
  trigger: HistoryTrigger | null,
  triggerDetail: string | undefined,
  // The collections to refresh, for the daily refresh; all when left out.
  only?: ReadonlySet<string>,
  onChanges?: (entries: readonly NewHistoryEntry[]) => void,
): Promise<Map<string, RefreshedCollection>> {
  console.log(`[SourceMonkey] refreshing all collections (${mode})`);
  // Same split as runCollectionCheck: each collection times its own
  // refresh, so what this adds is the work Update All does AROUND
  // them — the prior snapshot, and the probe + retry pass that runs
  // once over every script in every collection rather than per
  // collection.
  const timer = startPhaseTimer(`all-collections check (${mode})`);
  resetPhaseTotals();
  // Snapshot priors BEFORE the refresh; reading after would just give
  // back the post-refresh state and the summary would always say 0
  // updated / 0 added.
  const priorByCollectionId = await snapshotAllCollectionScripts(only);
  timer.mark('snapshot');
  let result: Map<string, RefreshedCollection>;
  try {
    result = await refreshAllCollections({ recheckFiles: fileRecheckMode(mode), automatic: mode === 'scheduled', ...(only ? { only } : {}) });
  } catch (err) {
    const msg = describe(err);
    console.info(`[SourceMonkey] refresh all failed: ${msg}`);
    // Reached only when the PASS itself broke — a per-collection failure
    // is recorded and skipped inside `refreshAllCollections`, and handled
    // below. Nothing was summarized here, so every script hears the same
    // reason. Same fan-out as runCollectionCheck so the two paths can't
    // drift.
    for (const snapshot of priorByCollectionId.values()) {
      logCollectionEventToScripts(
        [...snapshot.scripts.values()], mode, `Could not update this collection: ${msg}`,
      );
    }
    throw err;
  }

  // Collections that were refreshed but couldn't be saved are absent
  // from `result` without the pass having failed. They still owe their
  // scripts a Log entry — an Update All that silently skipped this would
  // say less than refreshing the same collection on its own, which does
  // log (see runCollectionCheck).
  //
  // Keyed off the recorded map so each collection gets ITS reason, and so
  // a collection absent for the other reason — removed mid-refresh, which
  // clears its entry — stays quiet.
  timer.mark('refresh');
  const refreshErrors = await readRefreshErrors();
  for (const [id, snapshot] of priorByCollectionId) {
    if (result.has(id)) continue;
    const reason = refreshErrors[id];
    if (!reason) continue;
    logCollectionEventToScripts(
      [...snapshot.scripts.values()], mode, describeRefreshError(reason),
    );
  }
  for (const [, refreshed] of result) {
    summarizeCollectionOutcome(
      refreshed.collection.path,
      priorByCollectionId.get(refreshed.collection.id),
      refreshed,
      mode,
    );
  }
  if (trigger) {
    const pairs: RefreshPair[] = [];
    for (const [id, refreshed] of result) {
      const prior = priorByCollectionId.get(id);
      if (prior) pairs.push([[...prior.scripts.values()], refreshed]);
    }
    // On its own line: inside `onChanges?.(...)`, it would be skipped when
    // there is no `onChanges`.
    const recorded = await recordHistory(() => refreshEntries(pairs, trigger, triggerDetail));
    onChanges?.(recorded);
  }
  const allScripts = [...result.values()].flatMap((r) => r.scripts);
  timer.mark('summarize');
  await runVersionProbes(allScripts, probe);
  timer.mark('probes');
  // Counted, not just timed: each probe result is its own storage write,
  // and a write is what schedules a registration re-sync. The number of
  // probed scripts is therefore the number of re-syncs this pass can
  // provoke, which is not something the elapsed time shows.
  timer.note(() => `${probedCount(allScripts)} of ${allScripts.length} scripts have a probe target`);
  // Update All is the other "try again" button, so it retries every
  // refused registration it just re-read. See
  // `retryRejectedRegistrations`.
  await retryRejectedRegistrations(
    allScripts.map((s) => s.id), { userInitiated: probe === 'force' },
  );
  timer.mark('retry-rejected');
  timer.done();
  reportPhaseTotals('all-collections check');
  return result;
}

// ---------- Update probes ----------
//
// Runs after the refresh, against the rows it produced. Deliberately
// downstream of everything above: a probe can't change a status, can't
// set a refreshError, and a probe host that's down or slow must leave
// the refresh's own outcome exactly as it was. See src/version-probe.ts
// for what "probe" means here and [docs/updates.md] for why we don't
// simply update from the probed URL.
//
// Awaited by the collection-level entry points (an Update button click,
// where the user is watching a spinner and expects the row to be
// current when it stops) but not by the per-script one, which sits on
// the navigation hot path — see runScriptCheck.
async function runVersionProbes(
  scripts: readonly ScriptMeta[],
  probe: ProbePolicy,
): Promise<void> {
  // Bounded for the same reason the refresh fan-out is (see
  // src/extension/concurrency.ts): "Update All" hands this every script in every
  // collection, and each one expands into its own pool of probe fetches.
  // Unbounded here would put the product in flight at once.
  await mapWithConcurrency(scripts, PROBE_SCRIPTS_CONCURRENCY, (s) =>
    probeOneScript(s, probe).catch(() => {
      // A probe is an annotation. Nothing downstream depends on it, so a
      // failure that escaped runProbe's own handling dies here rather
      // than propagating into the refresh the user actually asked for.
    }));
}

// The scripts an add or install brought in, to check for newer versions.
export function addedScriptIds(result: AddCollectionResult): string[] {
  if (!result) return [];
  return result.kind === 'existingContainer' ? [result.scriptId] : result.collection.scriptIds;
}

// Check the download URLs of scripts just loaded, so one that is already
// outdated says so without waiting for an Update. The results land on
// the rows, and the pages repaint from them.
export async function checkNewScripts(ids: readonly string[]): Promise<void> {
  await mapWithConcurrency(ids, PROBE_SCRIPTS_CONCURRENCY, async (id) => {
    // Read when its turn comes: it may have been removed or updated since.
    const row = await getScriptMeta(id);
    if (row) await runVersionProbes([row], 'force');
  });
}

// Look for newer versions of scripts without loading any: at each
// script's own http(s) location (UPDATE AVAILABLE) and at its download
// URL (OUTDATED). For the daily run where automatic updates are off, and
// for imported scripts, whose text came from the backup.
//
// Not through `updateScript`'s gate: a page load's check would join this
// one, and get a row nothing was loaded into.
export async function checkForNewVersions(ids: readonly string[], probe: ProbePolicy): Promise<void> {
  await mapWithConcurrency(ids, PROBE_SCRIPTS_CONCURRENCY, async (id) => {
    try {
      let row: ScriptMeta | null | undefined = await getScriptMeta(id);
      if (row?.fileUrl && isHttpUrl(row.fileUrl)) {
        const next = await refreshScript(id, { checkOnly: true });
        if (next) emitScriptOutcomeLog(id, row, next, 'scheduled', 'skipped');
        row = next;
      }
      if (row) await runVersionProbes([row], probe);
    } catch (err) {
      // The script stands as it is, and the others are still checked.
      console.info(`[SourceMonkey] could not check ${getScriptLogLabel(id)} for a newer version: ${describe(err)}`);
    }
  });
}

async function probeOneScript(
  script: ScriptMeta,
  policy: ProbePolicy,
): Promise<void> {
  // Only rows that are actually running get probed. An `invalid` row's
  // header may not have parsed at all. Its stored probes are left alone
  // rather than cleared: an invalid row shows no OUTDATED chip, so
  // nothing stale is on screen, and a row that recovers gets its
  // annotation back without a refetch.
  if (script.status !== 'ok') return;
  const loadedVersion = scriptVersion(script);
  const target = probeTarget(script.header, script.fileUrl);
  // What the last check found, whether or not the script still names
  // that URL. A row with no `kind` predates checking one URL per script:
  // it may be for a URL that isn't checked any more, which is no news
  // about the script.
  const prior = script.versionProbes?.[0];
  const before = prior?.kind && versionRelation(loadedVersion, prior.version) === 'newer' ? prior : null;
  if (!target) {
    // The script no longer names an upstream we don't already fetch
    // from (or never did). Clear any annotation left from when it did,
    // so a removed `@downloadURL` doesn't strand a row.
    if (script.versionProbes) {
      await setVersionProbes(script.id, []);
      if (before) logNoLongerOutdated(script.id, probeGoneReason(before, undefined, loadedVersion));
    }
    return;
  }
  const now = nowMsImpl();
  // Everything but an Update click, and the check after an add or
  // import, respects the interval, including the reload fast-path, which runs in `manual` mode on
  // every tab reload.
  if (policy === 'if-stale' && probeIsFresh(script.versionProbes, target, now)) return;

  const probe = await runProbe(target, now, storedProbe(script.versionProbes, target));
  // Removed during the check: a Log entry would be left with no script.
  if (!(await setVersionProbes(script.id, [probe]))) return;
  // Once per failure, not per check. Plain `info`: the script itself is
  // fine, so this doesn't change its badge.
  if (probe.error && (prior?.url !== probe.url || prior.error !== probe.error || prior.checkError !== probe.checkError)) {
    logScriptEvent(script.id, { level: 'info', source: 'version-probe', message: probeFailureText(probe) });
  }

  // Report the transition, not the state: an upstream that has been
  // ahead of us for a month shouldn't add a Log entry every interval.
  // Plain `info` entries, without a `state`: OUTDATED is a chip beside
  // the script, not its status, and the script's own warnings decide
  // its WARNING badge.
  //
  // `before` is computed against the row this probe was handed, which
  // is the freshly refreshed one — so "our copy caught up" is already
  // not outdated here. That transition is reported by
  // `emitScriptOutcomeLog`, which has the prior row; this one only sees
  // the upstream side moving (a version rolled back).
  const after = versionRelation(loadedVersion, probe.version) === 'newer' ? probe : null;
  if (!after) {
    if (before) {
      logNoLongerOutdated(script.id,
        probeGoneReason(before, probe.url === before.url ? probe : undefined, loadedVersion));
    }
    return;
  }
  if (after.version === before?.version) return;
  const entry = outdatedLogEntry(after, loadedVersion);
  console.info(`[SourceMonkey] ${getScriptLogLabel(script.id)}: ${entry.message}`);
  // Not split by trigger mode like the refresh labels: this entry
  // reports a transition ("an upstream copy just moved ahead of us"),
  // and whether a click or a navigation noticed it tells the user
  // nothing they'd act on.
  logScriptEvent(script.id, { ...entry, source: 'version-probe' });
}

// The OUTDATED entry, minus its source: written by the probe when the
// upstream moves ahead, and restated at boot for a probe that persisted
// across a restart. One formatter so both read alike.
function outdatedLogEntry(
  probe: VersionProbe,
  loadedVersion: string | undefined,
): Omit<AppendLogInput, 'source'> {
  return {
    level: 'info',
    message:
      `Newer version ${probe.version} (current is ${loadedVersion}) ` +
      `available at ${probeLabel(probe.kind)}: ${probeSourceText(probe)}`,
  };
}

// The entry for an OUTDATED chip going away. `reason` says what changed:
// our copy's version (seen by the refresh outcome), or the upstream
// (seen by the probe, see `probeGoneReason`).
function logNoLongerOutdated(scriptId: string, reason: string): void {
  logScriptEvent(scriptId, {
    level: 'info', source: 'version-probe',
    message: `No longer outdated: ${reason}`,
  });
}

// Why `before` stopped being ahead of a copy whose own version didn't
// change: its URL has another version (`latest`, from the check just made),
// or the script no longer has that URL to check.
function probeGoneReason(
  before: VersionProbe,
  latest: VersionProbe | undefined,
  loadedVersion: string | undefined,
): string {
  const label = probeLabel(before.kind);
  const current = `(current is ${loadedVersion})`;
  return latest
    ? `The ${label} now has version ${latest.version} ${current} instead of ${before.version}: ${probeSourceText(latest)}`
    : `The script's header or location changed, so the ${label} that had version ${before.version} `
      + `${current} is no longer checked: ${probeSourceText(before)}`;
}

// ---------- Change history ----------

// A collection's scripts before a refresh, and what the refresh gave.
type RefreshPair = readonly [
  readonly ScriptMeta[],
  { collection: StoredCollection; scripts: readonly ScriptMeta[]; droppedIds?: readonly string[] },
];

// One `refresh` entry per collection the refresh changed, sharing a
// batch id when there's more than one (Update All). sm-dev's test
// collections aren't recorded.
function refreshEntries(
  pairs: readonly RefreshPair[],
  trigger: HistoryTrigger,
  triggerDetail: string | undefined,
): NewHistoryEntry[] {
  const origin: ChangeOrigin = { operation: 'refresh', trigger, ...(triggerDetail ? { triggerDetail } : {}) };
  const action = entryAction(origin);
  const out: NewHistoryEntry[] = [];
  for (const [prior, after] of pairs) {
    if (isSmDevCollection(after.collection.path)) continue;
    // A script gone from the result for another reason was removed or
    // moved by an operation that records it itself.
    const dropped = new Set(after.droppedIds);
    const scripts = diffScripts(prior, after.scripts, after.collection.path, origin)
      .filter((s) => s.change !== 'removed' || dropped.has(s.scriptId));
    if (scripts.length === 0) continue;
    out.push({
      ...(action ? { action } : {}),
      collection: collectionRef(after.collection), scripts,
    });
  }
  return out;
}

// A one-script check. `next` is null when the check dropped the script,
// its file being gone.
async function recordScriptCheck(
  prior: ScriptMeta,
  next: StoredScript | null,
  trigger: HistoryTrigger,
): Promise<void> {
  await recordHistory(async () => {
    const collection = (await getCollections()).find((c) => c.id === prior.collectionId);
    if (!collection) return [];
    const after = next ? { collection, scripts: [next] } : { collection, scripts: [], droppedIds: [prior.id] };
    return refreshEntries([[[prior], after]], trigger, undefined);
  });
}

interface SourceSnapshot {
  collection: StoredCollection;
  scripts: Map<string, ScriptMeta>;
}

// Pre-refresh state per collection: the collection row (for its
// `scanError`, so a still-down collection doesn't re-log) plus its
// scripts by ID.
async function snapshotAllCollectionScripts(only?: ReadonlySet<string>): Promise<Map<string, SourceSnapshot>> {
  const collections = (await getCollections()).filter((c) => !only || only.has(c.id));
  const entries = await Promise.all(collections.map(async (s) => {
    const data = await getCollectionWithScriptMeta(s.id);
    const scripts = new Map((data?.scripts ?? []).map((sc) => [sc.id, sc]));
    return [s.id, { collection: s, scripts }] as const;
  }));
  return new Map(entries);
}

// ---------- Logging helpers ----------

function logScriptOutcome(
  label: string,
  prior: ScriptMeta | undefined,
  next: StoredScript | null,
  mode: UpdateMode,
): void {
  if (!next) {
    console.info(`[SourceMonkey] update check: ${label}: row vanished`);
    return;
  }
  if (next.status === 'invalid') {
    console.info(
      `[SourceMonkey] update check: ${label}: invalid: ` +
      `${describeDiagnostic(next.errorMessage ?? 'unknown', next.errorLocation)}`,
    );
    return;
  }
  // Refresh failed but the cached good copy keeps running. Log once on
  // the transition (or when the reason changes) so a collection that
  // stays down doesn't spam the console on every opportunistic check.
  if (next.refreshError && prior?.refreshError !== next.refreshError) {
    console.info(`[SourceMonkey] refresh failed: ${label}: ${next.refreshError}`);
    return;
  }
  if (!prior || prior.loadedAt !== next.loadedAt) {
    // loadedAt bumps iff the load pipeline actually built from fresh
    // content. Same loadedAt means the size+mtime skip caught it.
    if (dependenciesOnlyChange(prior, next)) {
      console.log(`[SourceMonkey] loaded new content for its @require or @resource files: ${label}`);
      return;
    }
    const size = next.size != null ? ` (${formatBytes(next.size)})` : '';
    console.log(`[SourceMonkey] loaded new content: ${label}${size}`);
  } else {
    // "no change" pairs with the entry log: visible on manual, gated
    // on opportunistic. Otherwise an Update click could log "update
    // check" with nothing following.
    const outcomeLog = mode === 'manual' ? console.log : dlog;
    outcomeLog(`[SourceMonkey] no change: ${label}`);
  }
}

// A new `loadedAt` that came from a `@require` / `@resource` alone: the
// script's own content hash is the same (see `dependenciesChanged` in
// src/script-build.ts).
function dependenciesOnlyChange(prior: ScriptMeta | undefined, next: ScriptMeta): boolean {
  return prior?.contentHash !== undefined && prior.contentHash === next.contentHash;
}

// Write a check's whole story into the per-script Log, mirroring the
// SW-console outcome line. The uneventful outcome is manual-only, so
// background polling doesn't fill the log with rows saying a healthy
// script is still healthy — those still get debug-gated console output
// via dlog.
//
// Every failure the UI surfaces on a script row also lands here, so
// clicking a red/amber badge always leads to an explanation: the entry
// carries the `state` the badge shows (INVALID / UPDATE FAILED, and
// OK for the recovery) — see `loadStateLogEntry` for the
// phrasing.
//
// **One row per uneventful check, two when there's news.** A check
// that finds nothing writes a single `Checked for updates and found no change`
// line. A check with something to report writes `Checking for updates`
// and then the outcome, which carries its own severity and is what the
// status badge links to.
//
// "Still broken" is a freshly computed verdict, not an echo: an
// `invalid` row can't take the size+mtime skip (`canSkip` requires
// `status === 'ok'`), so every check refetches and re-runs split +
// parse + validate.
//
// **Opportunistic checks log too.** They report the same facts a manual
// check would, and the whole point of a background check is to notice a
// failure the user hasn't gone looking for yet — a badge that turns
// amber on its own should have a matching Log line. (Trigger mode still
// gates the *non*-events: the uneventful row is manual-only.)
//
// Exported for unit tests — the public entry points would need the
// whole chrome.storage pipeline stubbed to reach it.
//
// `kind` is what the pass did:
// - `check`: an update check.
// - `files`: resolved `@require` / `@resource` files again after a
//   settings change, reading no script. It reports what changed, and
//   never that it checked for updates.
// - `skipped`: nothing was loaded (automatic updates are off, or the
//   check after an import), so only a new copy found at the script's URL
//   gets an entry.
export function emitScriptOutcomeLog(
  scriptId: string,
  prior: ScriptMeta | undefined,
  next: StoredScript | null,
  mode: UpdateMode,
  kind: OutcomeKind = 'check',
): void {
  const source = refreshLogSource(mode);
  // A check that found nothing to say is ONE line naming both the
  // check and its result — see `NO_CHANGE_MESSAGE`. Only a check with
  // something to report gets a preamble, because there the result is
  // its own line (and its own severity) and needs the check named
  // separately.
  //
  // Written after the work, so both halves land together. The SW
  // console is where a check is bracketed live; the Log tab is a
  // record of what happened.
  // A row that went away during the check — deleted by the user, or
  // dropped by this very check because its file was no longer listed
  // — has no Log any more: `removeScript` cleared it. Writing here
  // would leave an orphan `log:` row for a script nothing displays.
  // The SW console line in `logScriptOutcome` is the record.
  if (!next) return;
  emitPendingLog(scriptId, prior, next, source);
  if (kind === 'skipped') return;
  if (kind === 'check' && hasReportableOutcome(prior, next)) {
    logScriptEvent(scriptId, { level: 'info', source, message: 'Checking for updates' });
  }
  // Before the state verdict, and not gated by it: a script can be
  // `invalid` for an unrelated reason and still have picked up a local
  // stand-in this pass, and that substitution is exactly what the user
  // needs to know about while debugging the failure.
  for (const entry of localFileLogMessages(prior, next)) {
    logScriptEvent(scriptId, { ...entry, source });
  }
  const nextState = loadStateLogEntry(next);
  const priorState = prior ? loadStateLogEntry(prior) : null;
  if (nextState) {
    // Written even when the failure is byte-identical to the one
    // already in the log: every check re-runs the full fetch + parse +
    // validate — an `invalid` row can't take the size+mtime skip, which
    // requires `status === 'ok'` — so this is a fresh verdict on a
    // fresh read, and the check that produced it has to end somewhere.
    // A files pass read nothing, so it writes only a change.
    if (kind === 'check' || nextState.message !== priorState?.message) {
      logScriptEvent(scriptId, { ...nextState, source });
    }
    return;
  }
  if (prior && priorState) {
    // The row is healthy again. Log the recovery so the Log explains
    // why the badge went back to OK — without this the last word on the
    // script would be a failure that is no longer true.
    logScriptEvent(scriptId, { level: 'info', state: 'ok', source, message: recoveryMessage(prior) });
    // Recovering IS the outcome of this check. Falling through to the
    // uneventful line below would read as a contradiction when the
    // recovery didn't come with new bytes (a dependency host that
    // starts answering again clears the failure without touching the
    // script's own content, so `loadedAt` is preserved unless the
    // dependency's bytes changed meanwhile).
    if (prior.loadedAt === next.loadedAt) return;
  }
  if (!prior || prior.loadedAt !== next.loadedAt) {
    // The script's own file is the same, so its size is too. The changed
    // files have their own lines when they are local copies
    // (`localFileLogMessages`).
    const dependenciesOnly = dependenciesOnlyChange(prior, next);
    const size = next.size != null && !dependenciesOnly ? ` (${formatBytes(next.size)})` : '';
    // A new version is a clean slate for the WARNING / ERROR badge: the
    // old version's runtime errors say nothing about this one, and a
    // developer who just fixed one needs the badge to reflect only what
    // happens next. Shown as OK in the Log's status column for the same
    // reason. See `LogEntry.resetsLogLevel`.
    logScriptEvent(scriptId, {
      level: 'info',
      state: 'ok',
      resetsLogLevel: true,
      source,
      message: dependenciesOnly ? 'Loaded new content for its @require or @resource files' : `Loaded new content${size}`,
    });
    if (prior && !dependenciesOnly) void logNewConnectSites(scriptId, prior.header, next.header, source);
    // The new content's `@version` caught up with a probe that had been
    // ahead of us. The probes ride along unchanged on the refreshed row
    // (see `preserveConcurrentEdits` in script-store.ts), so the comparison is
    // between the old and new header against the same stored answer.
    // A URL the new header no longer names is the probe's to report.
    const wasBehind = prior && scriptOutdatedProbe(prior);
    if (wasBehind && versionRelation(scriptVersion(next), wasBehind.version) !== 'newer') {
      logNoLongerOutdated(scriptId,
        `The script changed from version ${scriptVersion(prior)} to ${scriptVersion(next) ?? 'one without a version number'}`);
    }
    // Replay parse-time diagnostics whenever a new version lands. They
    // appear AFTER the "Loaded new content" line so it's clear which
    // version the warning belongs to. A dependency-only change too: the
    // line above starts the badge over, and the header's warnings still
    // hold (a row that was invalid on a failed `@require` didn't log
    // them on any refresh while it stayed so).
    for (const entry of next.startupLogs ?? []) {
      logScriptEvent(scriptId, startupLogEntry(entry));
    }
    return;
  }
  if (mode === 'manual' && kind === 'check') {
    logScriptEvent(scriptId, { level: 'info', source, message: NO_CHANGE_MESSAGE });
    // A manual refresh is the user asking what state this script is in,
    // so a parse-time problem that is STILL TRUE gets restated — the
    // same reason `replayScriptLogsAtBoot` restates load state and
    // OUTDATED rather than leaving a badge or chip over a silent Log. Without
    // it the only line a permanently misconfigured script ever gets is
    // the one from the refresh that first loaded it: it scrolls away,
    // Clear log wipes it, and nothing brings it back until the next
    // Chrome restart. Manual only, like the line above — a background
    // check nobody asked for stays silent.
    for (const entry of next.startupLogs ?? []) {
      logScriptEvent(scriptId, startupLogEntry(entry));
    }
  }
}

// An update that added `@connect` sites the user hasn't allowed: they
// start as Ask (`grantsAfterUpdate`), which the Log explains.
async function logNewConnectSites(
  scriptId: string, prev: ParsedHeader | null, next: ParsedHeader | null, source: string,
): Promise<void> {
  if (!prev) return;
  const before = new Set(declaredSites(prev).map((s) => s.key));
  const added = declaredSites(next).filter((s) => !before.has(s.key));
  if (added.length === 0) return;
  try {
    const grants = await getConnectGrants(scriptId);
    const asked = added.filter((s) => declaredState(grants, next, s.key) === 'ask').map((s) => s.value);
    if (asked.length === 0) return;
    logScriptEvent(scriptId, {
      level: 'info', source,
      message: `The new version adds @connect sites that need your permission: ${asked.join(', ')}. `
        + "Manage connect permissions on the script's page.",
    });
  } catch (err) {
    console.info(`[SourceMonkey] could not check the script's new @connect sites: ${describe(err)}`);
  }
}

export type OutcomeKind = 'check' | 'files' | 'skipped';

// A new copy found at the script's URL, or the server back on ours.
// Whichever pass found it: a page-load check, an Update, the daily
// refresh.
function emitPendingLog(scriptId: string, prior: ScriptMeta | undefined, next: StoredScript, source: string): void {
  const pending = next.pendingUpdate;
  if (pending && pending.hash !== prior?.pendingUpdate?.hash) {
    logScriptEvent(scriptId, { level: 'info', source, message: pendingUpdateHint(pending, scriptVersion(next)) });
  } else if (!pending && prior?.pendingUpdate && next.contentHash === prior.contentHash) {
    logScriptEvent(scriptId, {
      level: 'info', source,
      message: pendingGoneMessage(prior.pendingUpdate, scriptVersion(next)),
    });
  }
}

// Fan a COLLECTION-level fact out into the Log of every script under
// that collection. Used for the failures that stop us from checking any
// of them (an unreadable listing, a throw out of the refresh) and for
// the matching recovery.
//
// **Always `info`, never warning/error.** These entries exist so a user
// reading one script's Log can see why it wasn't checked — the badge
// for a collection-level problem belongs on the collection row, which
// already renders `scanError` (see `renderCollectionSection` in
// collections.ts). Logging them higher would badge every script under
// the collection WARNING via the `loglevel:` sentinel, which is for
// things the script itself did.
//
// Plain append. A collection that stays unreadable re-logs on each pass,
// which is honest — every one of those passes really did try to read
// it. Reached from an Update / Update All click, and once a day from
// the background refresh.
function logCollectionEventToScripts(
  scripts: readonly ScriptMeta[],
  mode: UpdateMode,
  message: string,
): void {
  for (const s of scripts) {
    logScriptEvent(s.id, { level: 'info', source: refreshLogSource(mode), message });
  }
}

// The Log tab's Source label for a refresh pass. Spelled out per mode
// rather than composed from the mode name: these strings are read by
// users, and "opportunistic" describes our scheduling policy rather
// than anything they did or would recognize.
function refreshLogSource(mode: UpdateMode): string {
  return mode === 'manual' ? 'manual-update' : 'background-update';
}

// The single line a check writes when it has nothing to report: names
// the check AND its result, so a routine poll costs one row rather than
// a start/outcome pair. Manual-only (see `emitScriptOutcomeLog`).
const NO_CHANGE_MESSAGE = 'Checked for updates and found no change';

// Whether this check has anything to say beyond that one line — i.e.
// whether there was something to check for this script in the first
// place.
//
// Mirrors the branches of `emitScriptOutcomeLog` below, in the same
// order, and is only ever read by it. Kept as its own predicate so the
// "should we announce the check?" decision and the "what do we report?"
// decision are written once each rather than twice.
//
// True when: it's failing now, it was failing before (so this pass
// genuinely re-fetched and re-validated — an `invalid` row can't take
// the size+mtime skip), or the content changed. False only for the
// healthy-and-unchanged case, whose whole outcome is the one
// self-describing `NO_CHANGE_MESSAGE` row.
function hasReportableOutcome(
  prior: ScriptMeta | undefined,
  next: StoredScript,
): boolean {
  if (loadStateLogEntry(next)) return true;
  if (prior && loadStateLogEntry(prior)) return true;
  // A local stand-in that appeared, vanished, or changed on disk is an
  // outcome even when the script's own bytes didn't move — that's the
  // common shape while editing a required library.
  if (localFileLogMessages(prior, next).length > 0) return true;
  return !prior || prior.loadedAt !== next.loadedAt;
}

// How to phrase "the failure we last logged for this row is over".
// Keyed off the prior row's state so the line names what recovered —
// a bare "ok again" wouldn't tell the user whether the file came back,
// the parse started succeeding, or the server did.
function recoveryMessage(prior: ScriptMeta): string {
  if (prior.status === 'invalid') return 'Loads cleanly again (was invalid)';
  return 'Update succeeded again (collection is reachable)';
}

// Sentinel key in chrome.storage.session that records "we've already
// replayed the persisted per-script state for THIS Chrome session."
// session storage is cleared on Chrome shutdown, so a fresh Chrome
// session always misses the sentinel; SW restarts within a session
// always hit it.
//
// The key name predates the load-state leg and now under-describes what
// it gates. Kept as-is deliberately: renaming it would make one Chrome
// session miss its existing sentinel and replay a second time, which
// buys nothing.
const BOOT_REPLAY_SENTINEL_KEY = 'sm:startup-logs-replayed-at';

// Refill the Log tab from persisted state, once per Chrome session, at
// SW startup. Everything replayed here is so for the same reason: the
// facts live in `chrome.storage.local` and outlive the Chrome shutdown
// that wipes the session-scoped log, so without this a fresh session
// shows a red or amber badge over an empty Log until the user manually
// refreshes.
//
//   - **Load state** — a row that is currently `invalid` / `missing` /
//     carrying a `refreshError`. Nothing re-checks a script until it is
//     refreshed or its page is visited, so without this a script broken
//     since before the restart shows a badge over an empty Log.
//   - **Outdated** — a row whose persisted `versionProbes` put an
//     upstream ahead of it. The probe only logs the *transition*, and a
//     re-probe after the restart finds the same answer, so this is the
//     only line the OUTDATED chip would ever get. A check that is still
//     failing is restated too, for the same reason.
//   - **Parse-time diagnostics** — `script.startupLogs`.
//
// The sentinel makes it idempotent: SW restarts within the same Chrome
// session bail out immediately. Every leg reuses the exact message
// text the refresh paths use, so the Log tab is visually uniform.
//
// The sentinel is written AFTER the walk, not before: MV3 can evict the
// worker mid-loop, and claiming it up front would mark the session
// replayed while most scripts still had empty logs — the exact state
// this exists to prevent. A torn-down replay simply runs again on the
// next SW wake-up, duplicating a row for the scripts the first pass
// reached. Rare and bounded to one Chrome session.
export async function replayScriptLogsAtBoot(): Promise<void> {
  const got = await chrome.storage.session.get(BOOT_REPLAY_SENTINEL_KEY);
  if (got[BOOT_REPLAY_SENTINEL_KEY]) return;

  // One read of the script rows (no bodies) via getAllScriptMetas —
  // cheaper than per-collection reads when most scripts won't have
  // anything to replay anyway. Per-script work runs concurrently;
  // `appendScriptLog`'s own queue keeps each script's appends ordered.
  const scripts = await getAllScriptMetas();
  await Promise.all(scripts.map(async (script) => {
    await ensureLoadStateInLogTab(script);
    await ensureVersionCheckInLogTab(script);
    await ensurePendingInLogTab(script);
    await ensureStartupLogsInLogTab(script);
  }));

  await chrome.storage.session.set({ [BOOT_REPLAY_SENTINEL_KEY]: Date.now() });
}

// Restate a script's current load failure, if it has one.
//
// `source: 'extension-startup'` rather than a `*-refresh` label so the
// Log reads honestly: nothing was re-checked, we're just carrying the
// last known verdict forward across a browser restart. Not plain
// 'startup' either — that would read as the *script's* startup, which
// is what the `parser` source already covers.
//
// Plain append. The session sentinel already makes this run once per
// Chrome session, which is the only thing keeping the volume down that
// needs to.
async function ensureLoadStateInLogTab(script: ScriptMeta): Promise<void> {
  const entry = loadStateLogEntry(script);
  if (!entry) return;
  await appendScriptLog(script.id, { ...entry, source: 'extension-startup' });
}

// Restate OUTDATED for a row whose stored probe is still ahead of it, and
// a version check that is still failing.
// Same source and reasoning as `ensureLoadStateInLogTab`; same wording
// as the probe's own transition row.
//
// `ok` rows only, mirroring `probeOneScript`: an `invalid` / `missing`
// row keeps its stale probes but isn't running, so "(current is <v>)"
// would be false and the line would land after — and appear to
// override — the load-state line the row actually deserves.
async function ensureVersionCheckInLogTab(script: ScriptMeta): Promise<void> {
  if (script.status !== 'ok') return;
  const failed = scriptProbe(script);
  if (failed?.error) {
    await appendScriptLog(script.id, { level: 'info', source: 'extension-startup', message: probeFailureText(failed) });
  }
  const probe = scriptOutdatedProbe(script);
  if (!probe) return;
  const loadedVersion = scriptVersion(script);
  await appendScriptLog(script.id, { ...outdatedLogEntry(probe, loadedVersion), source: 'extension-startup' });
}

// Restate a new copy waiting, with the same wording as the check's own row.
async function ensurePendingInLogTab(script: ScriptMeta): Promise<void> {
  if (!script.pendingUpdate || script.status !== 'ok') return;
  await appendScriptLog(script.id, {
    level: 'info', source: 'extension-startup', message: pendingUpdateHint(script.pendingUpdate, scriptVersion(script)),
  });
}

// Replay `script.startupLogs` into the Log tab as `parser`-source rows.
//
// Plain append, like everything else here. A refresh that races this
// replay can leave a duplicate pair of rows — bounded to once per
// script per Chrome session, and a visible duplicate is a cheaper
// problem than a rule that has to explain when a line is dropped.
async function ensureStartupLogsInLogTab(script: ScriptMeta): Promise<void> {
  for (const sl of script.startupLogs ?? []) {
    await appendScriptLog(script.id, startupLogEntry(sl));
  }
}

// Roll a collection-level refresh up into one SW-console line, and fan
// the per-script outcomes out into the Log tab.
//
// The scan-failure case is handled separately from the per-script loop.
// `refreshCollection` deliberately leaves every script row untouched
// when the listing can't be read (see [docs/storage.md]) — so the
// per-script loop would report no change for every one of them, which
// is a lie: nothing was checked. Instead the reason is fanned out to
// each script (see `logCollectionEventToScripts` for why that's
// `info`).
//
// Exported for unit tests.
export function summarizeCollectionOutcome(
  label: string,
  prior: SourceSnapshot | undefined,
  next: RefreshedCollection,
  mode: UpdateMode,
  kind: OutcomeKind = 'check',
): void {
  const nextScripts = next.scripts;
  // A files pass doesn't list the collection, so its `scanError` is
  // the last refresh's, already reported.
  const scanError = kind === 'files' ? undefined : next.collection.scanError;
  if (scanError) {
    logCollectionEventToScripts(
      nextScripts, mode,
      // Same no-echo phrasing as the collections page's banner, since
      // `scanError` usually starts with its own `Could not read …`.
      // A message that already ends its sentence (a GitHub hint) gets no
      // second period.
      `This collection did not load: ${/[.!?]$/.test(scanError) ? scanError : `${scanError}.`} Still running the cached copy.`,
    );
    console.log(`[SourceMonkey] collection refresh: ${label}: scan failed: ${scanError}`);
    return;
  }
  if (kind === 'check' && prior?.collection.scanError) {
    logCollectionEventToScripts(nextScripts, mode, 'This collection is readable again');
  }
  const priorBy = prior?.scripts ?? new Map<string, ScriptMeta>();
  let changed = 0;
  let added = 0;
  let unchanged = 0;
  let errored = 0;
  let refreshFailed = 0;
  for (const n of nextScripts) {
    const prior = priorBy.get(n.id);
    emitScriptOutcomeLog(n.id, prior, n, mode, kind);
    if (n.status === 'invalid') { errored++; continue; }
    // A still-running row whose latest refresh failed counts as its own
    // bucket, not "unchanged" — the content is unchanged but the outcome
    // wasn't a clean check.
    if (n.refreshError) { refreshFailed++; continue; }
    if (!prior) { added++; continue; }
    if (prior.loadedAt !== n.loadedAt) changed++;
    else unchanged++;
  }
  const parts: string[] = [`${nextScripts.length} script(s)`];
  if (added) parts.push(`${added} new`);
  if (changed) parts.push(`${changed} updated`);
  if (unchanged) parts.push(`${unchanged} unchanged`);
  if (refreshFailed) parts.push(`${refreshFailed} refresh-failed`);
  if (errored) parts.push(`${errored} error`);
  console.log(`[SourceMonkey] collection refresh: ${label}: ${parts.join(', ')}`);
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}


// Convenience: kick off opportunistic checks for a batch of script IDs
// without awaiting. Each id gates independently; ids whose check is
// rate-limited or already in flight are dropped silently. Used by the
// background SW when a navigation matches one or more scripts.
//
// **This is a fan-out over one page's script set, so it always gets a
// batch** — the caller's when they have one (the same navigation's
// reload fast path, so the two halves of one commit share a single
// collection read and their file reads rather than one each), otherwise
// its own. The rule is uniform on purpose: making it depend on which
// call reached `gate()` first is exactly the ordering-sensitive shape
// `parseCheck` had to be fixed out of. See `updateScript`.
export function requestOpportunisticScriptChecks(
  scriptIds: string[],
  batch: RefreshBatch = createRefreshBatch(),
  trigger: HistoryTrigger = 'page-load',
): void {
  for (const id of scriptIds) {
    // Swallow rejections — opportunistic work shouldn't ever surface a
    // user-visible error; the failure was already logged by the fetch.
    //
    // `'defer'`: navigation-triggered, so it doesn't wait for the parse
    // verdict — and this call and the reload fast path's coalesce onto
    // whichever of them reaches the gate first. See `updateScript`.
    updateScript(id, 'opportunistic', 'if-stale', 'defer', batch, trigger).catch(() => {});
  }
}

// Test/debug hook so tests can reset the rate-limiter without
// timing-mock gymnastics.
export function _resetUpdaterStateForTests(): void {
  scriptState.clear();
  collectionState.clear();
  allCollectionsState.clear();
}
