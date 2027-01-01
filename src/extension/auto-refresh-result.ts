// How the last daily background refresh went, as the Options page shows
// it. The worker writes it when a run ends (auto-refresh.ts). Pure, so
// the page can import it without the refresh code.

export const AUTO_REFRESH_RESULT_KEY = 'smAutoRefreshResult';

// The kinds of script change counted, in the order shown.
export const COUNTED = ['updated', 'added', 'removed', 'failed'] as const;
export type ChangeCounts = Record<(typeof COUNTED)[number], number>;

// One collection's last automatic refresh. The change counts match the
// change history, so `failed` is scripts that started failing in it.
export interface CollectionOutcome extends ChangeCounts {
  // The run's start, in epoch ms.
  time: number;
  // Scripts that were failing before it, and still are.
  stillFailing: number;
  // Why the collection couldn't be read or saved, if it couldn't.
  error?: string;
}

export interface AutoRefreshResult {
  // When the last run started, in epoch ms.
  time: number;
  // Why the whole run failed, if it did.
  error?: string;
  // By collection id. One left out of the last run (excluded since) keeps
  // its outcome from an earlier one.
  collections: Record<string, CollectionOutcome>;
}

export function newOutcome(time: number): CollectionOutcome {
  return { time, updated: 0, added: 0, removed: 0, failed: 0, stillFailing: 0 };
}

// The stored value, or null if there is none.
export function readAutoRefreshResult(raw: unknown): AutoRefreshResult | null {
  const result = raw as AutoRefreshResult | undefined;
  return result?.collections ? result : null;
}

// The result to store: a collection not in this run keeps its outcome
// from an earlier one, while the collection exists.
export function withEarlierOutcomes(
  result: AutoRefreshResult, before: AutoRefreshResult | null, existing: readonly string[],
): AutoRefreshResult {
  const collections: AutoRefreshResult['collections'] = {};
  for (const id of existing) {
    const outcome = result.collections[id] ?? before?.collections[id];
    if (outcome) collections[id] = outcome;
  }
  return { ...result, collections };
}

export function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

export function hasChanges(counts: ChangeCounts): boolean {
  return COUNTED.some((k) => counts[k] > 0);
}

// The last run's totals, over all its collections.
export function runTotals(result: AutoRefreshResult): ChangeCounts & { unread: number } {
  const totals = { updated: 0, added: 0, removed: 0, failed: 0, unread: 0 };
  for (const c of Object.values(result.collections)) {
    if (c.time !== result.time) continue;
    for (const k of COUNTED) totals[k] += c[k];
    if (c.error) totals.unread++;
  }
  return totals;
}

// `2 scripts updated, 1 failed. Update failed for 1 collection.`
export function runSummary(result: AutoRefreshResult): string {
  if (result.error) return `Update failed: ${result.error.replace(/\.$/, '')}.`;
  const totals = runTotals(result);
  const counts = COUNTED.filter((k) => totals[k] > 0)
    .map((k, i) => `${i === 0 ? plural(totals[k], 'script') : totals[k]} ${k}`);
  const scripts = counts.length > 0 ? `${counts.join(', ')}.` : 'No changes.';
  return totals.unread > 0 ? `${scripts} Update failed for ${plural(totals.unread, 'collection')}.` : scripts;
}

// `2 updated, 1 failed`, for one collection's row.
export function outcomeChanges(outcome: CollectionOutcome): string {
  return COUNTED.filter((k) => outcome[k] > 0).map((k) => `${outcome[k]} ${k}`).join(', ');
}
