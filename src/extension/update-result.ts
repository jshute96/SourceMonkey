// What an update did, and its wording: shared by the Update buttons on
// the collections page and the script page. Pure, so unit tests can
// load it.

import type { ScriptMeta } from '../script-build.js';
import { plural, type ChangeCounts } from './auto-refresh-result.js';

export interface RowChange {
  // What to say happened, or null when the row changed without there
  // being an update to announce (a fresh refresh failure, a file that
  // vanished out from under a row that stayed).
  kind: 'added' | 'updated' | null;
  failed: boolean;
}

// How an update changed one script, from its rows before and after.
// Null if it didn't.
export function classifyChange(
  prior: ScriptMeta | undefined,
  next: ScriptMeta,
): RowChange | null {
  const failed = next.status !== 'ok';
  if (!prior) return { kind: 'added', failed };
  // A fresh refresh failure (the cached body keeps running, so status
  // stays `ok` and loadedAt doesn't move) still deserves a red flash so
  // the user notices the collection went stale.
  if (next.refreshError && next.refreshError !== prior.refreshError) {
    return { kind: null, failed: true };
  }
  // Recovery: a row that WAS refresh-failed and now isn't reads as an
  // update even when the body is unchanged (HTTP 304 / size+mtime skip,
  // which preserve loadedAt) — otherwise the row would silently drop its
  // red highlight with no "it came back" confirmation.
  if (prior.refreshError && !next.refreshError) return { kind: 'updated', failed };
  const reread = next.loadedAt !== prior.loadedAt;
  const statusChanged = next.status !== prior.status;
  if (!reread && !statusChanged) return null;
  return { kind: 'updated', failed };
}

// One script's result, for a button that updates one script.
// - A script whose update failed (`refreshError`) counts as failed even
//   if the last one failed the same way: it is running an earlier copy,
//   and there may be a newer one that it couldn't load.
// - A script that was invalid, and still is with the same content and
//   error, counts as unchanged.
export type ScriptOutcome = 'updated' | 'unchanged' | 'failed';
export function scriptOutcome(prior: ScriptMeta | undefined, next: ScriptMeta): ScriptOutcome {
  if (next.refreshError) return 'failed';
  if (next.status !== 'ok') {
    const same = prior?.status === next.status && prior.contentHash === next.contentHash
      && prior.errorMessage === next.errorMessage;
    return same ? 'unchanged' : 'failed';
  }
  return classifyChange(prior, next) ? 'updated' : 'unchanged';
}

export interface UpdateCounts extends ChangeCounts {
  // Collections that couldn't be read or saved.
  unread: number;
  // Whether the change history has any of the updated, added or removed
  // scripts. It leaves out a script whose own text is the same: one that
  // only recovered from a failure, or had only a `@require` or
  // `@resource` file change.
  recorded: boolean;
}

export function noCounts(): UpdateCounts {
  return { updated: 0, added: 0, removed: 0, failed: 0, unread: 0, recorded: false };
}

// Add one collection's changes, from its scripts before and after.
// `inHistory` is false for a collection the history leaves out.
export function countChanges(
  counts: UpdateCounts, prior: readonly ScriptMeta[], next: readonly ScriptMeta[], inHistory = true,
): void {
  const before = new Map(prior.map((s) => [s.id, s]));
  for (const script of next) {
    const old = before.get(script.id);
    before.delete(script.id);
    const outcome = scriptOutcome(old, script);
    if (outcome === 'unchanged') continue;
    if (outcome === 'failed') {
      counts.failed++;
      continue;
    }
    counts[old ? 'updated' : 'added']++;
    if (inHistory && script.contentHash !== old?.contentHash) counts.recorded = true;
  }
  counts.removed += before.size;
  if (inHistory && before.size > 0) counts.recorded = true;
}

// The result in two parts, since only the changes can link to the
// history and only the failures are red. Either can be empty.
export interface ResultText {
  changes: string;
  failures: string;
}

// `2 scripts updated, 1 added` and `1 failed`, for Update All.
export function updateAllText(counts: UpdateCounts): ResultText {
  const named = (['updated', 'added', 'removed'] as const).filter((k) => counts[k] > 0)
    .map((k, i) => `${i === 0 ? plural(counts[k], 'script') : counts[k]} ${k}`);
  const failures: string[] = [];
  if (counts.failed > 0) failures.push(`${named.length > 0 ? counts.failed : plural(counts.failed, 'script')} failed`);
  if (counts.unread > 0) failures.push(`${plural(counts.unread, 'collection')} failed`);
  return { changes: named.join(', '), failures: failures.join(', ') };
}

// `2 changed, 1 added` and `1 failed`, for one collection. It follows
// `Updated: `, so the updates are called changes.
export function collectionText(counts: UpdateCounts): ResultText {
  const changes = ([['updated', 'changed'], ['added', 'added'], ['removed', 'removed']] as const)
    .filter(([k]) => counts[k] > 0).map(([k, word]) => `${counts[k]} ${word}`);
  return { changes: changes.join(', '), failures: counts.failed > 0 ? `${counts.failed} failed` : '' };
}

// `Updated: 1.2.0 → 1.3.0`, or only `Updated` if either copy has no
// version.
export function versionResult(before: string | undefined, after: string | undefined): string {
  if (!before || !after) return 'Updated';
  return before === after ? 'Updated (same version)' : `Updated: ${before} \u2192 ${after}`;
}

// The shortest time an update shows as running. A local one can finish
// in a few milliseconds, too quick to see that the button did anything.
const MIN_BUSY_MS = 400;
export function busyLongEnough(): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, MIN_BUSY_MS); });
}
