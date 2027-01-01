// The Options page's view of the daily background refresh: how many
// collections it covers, when it last ran, and a table to choose the
// collections and see how each one's last automatic refresh went
// (docs/updates.md#on-the-options-page).

import {
  AUTO_REFRESH_RESULT_KEY, hasChanges, outcomeChanges, readAutoRefreshResult, runSummary, runTotals,
  type AutoRefreshResult, type CollectionOutcome,
} from './auto-refresh-result.js';
import { AUTO_REFRESH_KEY, readAutoRefresh } from './collection-settings.js';
import { collectionAnchorId, effectiveDisplayName, makeCollectionTypeBubble } from './collection-display.js';
import { isSmDevCollection } from './location-kinds.js';
import { fitLabels } from './fit-labels.js';
import { formatTimestampMinutes, formatTimestampSeconds } from './log-format.js';
import { historyUrl } from './change-history.js';
import { namedPageUrl, openNamedTab, openTabBeside, wireOpenButton } from './page-links.js';
import { COLLECTION_PREFIX, COLLECTIONS_INDEX_KEY } from './structural-keys.js';
import { describeError, getCollections, type StoredCollection } from './script-store.js';
import { setCollectionOptions } from './worker-client.js';

function historyLink(text: string, filter: { collection?: string } = {}): HTMLAnchorElement {
  const a = document.createElement('a');
  a.href = historyUrl(filter);
  a.textContent = text;
  wireOpenButton(a, a.href, () => openTabBeside(a.href));
  return a;
}

// A collection's row. Kept across repaints, and its cells refilled only
// when they change, so a checkbox or link in use keeps the focus.
interface Row {
  tr: HTMLTableRowElement;
  box: HTMLInputElement;
  name: HTMLTableCellElement;
  type: HTMLTableCellElement;
  last: HTMLTableCellElement;
  changes: HTMLTableCellElement;
  // What the cells show.
  shown: string;
  // How many of the checkbox's changes are still being saved.
  saving: number;
}

function newRow(id: string, repaint: () => void): Row {
  const tr = document.createElement('tr');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.addEventListener('change', () => {
    row.saving++;
    setCollectionOptions(id, { autoRefresh: box.checked }).catch((err: unknown) => {
      console.info('[SourceMonkey] could not save the automatic refresh setting:', describeError(err));
    }).finally(() => {
      row.saving--;
      repaint();
    });
  });
  tr.insertCell().append(box);
  const row: Row = {
    tr, box, name: tr.insertCell(), type: tr.insertCell(), last: tr.insertCell(), changes: tr.insertCell(),
    shown: '', saving: 0,
  };
  return row;
}

function fillRow(row: Row, c: StoredCollection, outcome: CollectionOutcome | undefined): void {
  const name = effectiveDisplayName(c);
  // Until a change is saved, storage still has the old setting.
  if (row.saving === 0) row.box.checked = c.autoRefresh !== false;
  const shown = JSON.stringify([name, c.path, outcome]);
  if (row.shown === shown) return;
  row.shown = shown;
  row.box.setAttribute('aria-label', `Allow automatic updates of ${name}`);
  const hash = collectionAnchorId(c.id);
  const link = document.createElement('a');
  link.href = namedPageUrl('collections', hash);
  link.textContent = name;
  wireOpenButton(link, link.href, () => openNamedTab('collections', { hash }));
  row.name.replaceChildren(link);
  row.type.replaceChildren(makeCollectionTypeBubble(c.path));
  row.last.textContent = outcome ? formatTimestampMinutes(outcome.time) : 'Never';
  row.changes.replaceChildren(...(outcome ? describeOutcome(c.id, outcome) : []));
}

function describeOutcome(id: string, outcome: CollectionOutcome): (Node | string)[] {
  const parts: (Node | string)[] = [];
  if (hasChanges(outcome)) parts.push(historyLink(outcomeChanges(outcome), { collection: id }));
  if (outcome.stillFailing > 0) parts.push(`${outcome.stillFailing} still failing`);
  if (parts.length === 0 && !outcome.error) parts.push('No changes');
  const counts = parts.flatMap((p, i) => (i === 0 ? [p] : [', ', p]));
  if (!outcome.error) return counts;
  const error = document.createElement('div');
  error.textContent = `Update failed: ${outcome.error}`;
  return [error, ...counts];
}

// Resolves once the status and the table show what is stored.
export function initAutoRefreshStatus(): Promise<void> {
  const count = document.getElementById('auto-refresh-count')!;
  const toggle = document.getElementById('auto-refresh-toggle') as HTMLButtonElement;
  const table = document.getElementById('auto-refresh-collections')!;
  const body = table.querySelector('tbody')!;
  const last = document.getElementById('auto-refresh-last')!;
  const rows = new Map<string, Row>();

  const labels = ['Show collections', 'Hide collections'];
  fitLabels(toggle, labels);
  toggle.addEventListener('click', () => {
    table.hidden = !table.hidden;
    toggle.textContent = labels[table.hidden ? 0 : 1];
    toggle.setAttribute('aria-expanded', String(!table.hidden));
  });

  let lastShown = '';
  const paintLast = (result: AutoRefreshResult | null): void => {
    const shown = JSON.stringify(result);
    if (shown === lastShown) return;
    lastShown = shown;
    if (!result) {
      last.textContent = 'Last automatic update: none yet.';
      return;
    }
    last.textContent = `Last automatic update: ${formatTimestampSeconds(result.time)}. ${runSummary(result)}`;
    if (hasChanges(runTotals(result))) last.append(' ', historyLink('See history'), '.');
  };

  const paint = async (): Promise<void> => {
    const [got, all] = await Promise.all([
      chrome.storage.local.get([AUTO_REFRESH_KEY, AUTO_REFRESH_RESULT_KEY]), getCollections(),
    ]);
    const result = readAutoRefreshResult(got[AUTO_REFRESH_RESULT_KEY]);
    // sm-dev's test collections are never refreshed automatically.
    const collections = all.filter((c) => !isSmDevCollection(c.path));
    const allowed = collections.filter((c) => c.autoRefresh !== false).length;
    count.textContent = !readAutoRefresh(got[AUTO_REFRESH_KEY]) ? 'Automatic updates are off.'
      : collections.length === 0 ? 'There are no collections yet.'
      : `Enabled for ${allowed} of ${collections.length} collection${collections.length === 1 ? '' : 's'}.`;
    paintLast(result);
    const live = new Set(collections.map((c) => c.id));
    for (const [id, row] of rows) {
      if (live.has(id)) continue;
      row.tr.remove();
      rows.delete(id);
    }
    collections.forEach((c, i) => {
      let row = rows.get(c.id);
      if (!row) rows.set(c.id, row = newRow(c.id, () => void repaint()));
      fillRow(row, c, result?.collections[c.id]);
      // Moving a row would take the focus from its checkbox.
      if (body.children[i] !== row.tr) body.insertBefore(row.tr, body.children[i] ?? null);
    });
  };

  // One paint at a time, and one more for changes that land during it.
  let painting = false;
  let again = false;
  const repaint = async (): Promise<void> => {
    again = true;
    if (painting) return;
    painting = true;
    try {
      while (again) {
        again = false;
        await paint();
      }
    } catch (err) {
      console.info('[SourceMonkey] could not show the automatic refresh status:', describeError(err));
    } finally {
      painting = false;
    }
  };
  chrome.storage.local.onChanged.addListener((changes) => {
    if (Object.keys(changes).some((k) => k === AUTO_REFRESH_KEY || k === AUTO_REFRESH_RESULT_KEY
      || k === COLLECTIONS_INDEX_KEY || k.startsWith(COLLECTION_PREFIX))) void repaint();
  });
  return repaint();
}
