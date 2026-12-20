// The change history page (history.html): every recorded change to the
// collections, newest first, with filters. See docs/change-history.md.
//
// Reads the history rows and the live collections and scripts straight
// from storage, and asks the worker for the two changes it makes:
// marking the history seen, and re-adding a removed collection. A
// removed script is installed again from its install page.
//
// URL parameters pick the starting filters: `?collection=<id>`,
// `?script=<id>` and `?batch=<id>`. `?copies=0` leaves out the script's
// other copies.

import {
  HISTORY_META_KEY, isUnseenNews, readHistory, scriptChangeMatcher,
  type HistoryAction, type HistoryEntry, type HistoryTrigger, type ScriptChange, type ScriptChangeKind,
} from './change-history.js';
import { getAllScriptMetas, getCollections, describeError, probeCollectionLocation, type StoredCollection } from './script-store.js';
import type { ScriptMeta } from '../script-build.js';
import { createCollection, markHistorySeen } from './worker-client.js';
import {
  collectionHasManifest, effectiveDisplayName, makeCollectionTypeBubble, makeSchemeChip,
} from './collection-display.js';
import { isContainerCollection } from './directories.js';
import { markInstallBypass } from './install-capture.js';
import { locationCell, locationRowFor } from './location-cell.js';
import { scriptSchemeKind } from './location-kinds.js';
import { locationKey } from './script-keys.js';
import { preloadSiteIcons, readCachedIcons, renderCachedIcon, renderSiteIconInto } from './site-icon.js';
import { compareScriptNames, displayLocation, previewUrl, scriptDisplayName, viewerUrl } from '../script-display.js';
import {
  HELP_URL, installHomeLinkHandler, installScriptLinkHandler, namedPageUrl, openNamedTab, openTabBeside, wireOpenButton,
} from './page-links.js';

wireOpenButton(document.getElementById('open-collections')!, namedPageUrl('collections'), () => openNamedTab('collections'));
wireOpenButton(document.getElementById('open-help')!, HELP_URL, () => openTabBeside(HELP_URL));
installHomeLinkHandler();
installScriptLinkHandler();

// ---------- Labels ----------

const TRIGGER_LABELS: Record<HistoryTrigger, string> = {
  ui: 'Manual',
  background: 'Background',
  'tab-focus': 'Tab focus',
  'page-load': 'Page load',
  url: 'URL launch',
  'sm-dev': 'sm-dev',
};

const ACTION_LABELS: Record<HistoryAction, string> = {
  refresh: 'Refresh',
  'add-collection': 'Add collection',
  'remove-collection': 'Remove collection',
  'install-script': 'Install script',
  import: 'Import',
  'remove-script': 'Remove script',
  'move-script': 'Move script',
  'local-copy': 'Make local copy',
  'delete-local': 'Delete local copy',
};

const CHANGE_LABELS: Record<ScriptChangeKind, string> = {
  added: 'Added',
  updated: 'Updated',
  removed: 'Removed',
  failed: 'Failed',
};

// Entries with more scripts than this start collapsed, for the actions
// that list a whole collection.
const COLLAPSE_OVER = 5;
const COLLAPSIBLE: ReadonlySet<HistoryAction> = new Set(['add-collection', 'remove-collection', 'import']);

// ---------- Checkbox menus ----------

type TriggerGroup = 'manual' | 'background' | 'url' | 'sm-dev';
type CollectionType = 'directory' | 'manifest' | 'scripts';
type LocationKind = 'file' | 'http' | 'github' | 'imported';

interface MenuDef<K extends string> {
  key: string;
  label: string;
  items: readonly (readonly [K, string])[];
}

const MENUS = {
  trigger: {
    key: 'trigger', label: 'Trigger',
    items: [['manual', 'Manual'], ['background', 'Background'], ['url', 'URL launch'], ['sm-dev', 'sm-dev']],
  } as MenuDef<TriggerGroup>,
  action: {
    key: 'action', label: 'Action',
    items: Object.entries(ACTION_LABELS) as [HistoryAction, string][],
  } as MenuDef<HistoryAction>,
  change: {
    key: 'change', label: 'Change',
    items: Object.entries(CHANGE_LABELS) as [ScriptChangeKind, string][],
  } as MenuDef<ScriptChangeKind>,
  ctype: {
    key: 'ctype', label: 'Collection type',
    items: [['directory', 'Directory'], ['manifest', 'Manifest'], ['scripts', 'Scripts']],
  } as MenuDef<CollectionType>,
  location: {
    key: 'location', label: 'Location',
    items: [['file', 'Local disk'], ['http', 'Web'], ['github', 'GitHub'], ['imported', 'Imported']],
  } as MenuDef<LocationKind>,
};
type MenuKey = keyof typeof MENUS;

function triggerGroup(t: HistoryTrigger): TriggerGroup {
  if (t === 'ui') return 'manual';
  if (t === 'url' || t === 'sm-dev') return t;
  return 'background';
}

function collectionType(location: string): CollectionType {
  if (isContainerCollection(location)) return 'scripts';
  return collectionHasManifest(location) ? 'manifest' : 'directory';
}

function locationKind(location: string): LocationKind {
  const k = scriptSchemeKind(location);
  // A scratch script has no update source either.
  return k === 'scratch' ? 'imported' : k;
}

// ---------- State ----------

interface FilterState {
  search: string;
  collectionId: string;
  scriptId: string;
  // Whether a chosen script's other copies are listed with it.
  copies: boolean;
  batch: string;
  menus: Record<MenuKey, Set<string>>;
}

function allChecked(): Record<MenuKey, Set<string>> {
  const out = {} as Record<MenuKey, Set<string>>;
  for (const key of Object.keys(MENUS) as MenuKey[]) out[key] = new Set(MENUS[key].items.map(([k]) => k));
  return out;
}

const params = new URLSearchParams(location.search);
const filters: FilterState = {
  search: '',
  collectionId: params.get('collection') ?? '',
  scriptId: params.get('script') ?? '',
  copies: params.get('copies') !== '0',
  batch: params.get('batch') ?? '',
  menus: allChecked(),
};

let entries: HistoryEntry[] = [];
// Entries newer than this were added since the last visit. Fixed at
// load, so what's marked new stays marked while the page is open.
let newAfterId: number | null = null;
let collections: StoredCollection[] = [];
let scripts: ScriptMeta[] = [];
let collectionsById = new Map<string, StoredCollection>();
let scriptsById = new Map<string, ScriptMeta>();
let liveLocations = new Set<string>();
// The cached icons of removed scripts, by icon cache key.
let cachedIcons = new Map<string, string>();
// How far the history has been marked seen.
let seenId = 0;
// How many entries are drawn until Show all is used.
const DRAW_LIMIT = 200;
let drawAll = false;
// Entries the person expanded or collapsed, by id. Each is the opposite
// of how `startsCollapsed` has it start.
const toggled = new Set<number>();

const searchInput = document.getElementById('search') as HTMLInputElement;
const collectionSelect = document.getElementById('filter-collection') as HTMLSelectElement;
const scriptSelect = document.getElementById('filter-script') as HTMLSelectElement;
const copiesBox = document.getElementById('show-copies') as HTMLInputElement;
const menuLine = document.getElementById('menu-line')!;
const clearBtn = document.getElementById('clear-filters') as HTMLButtonElement;
const batchNote = document.getElementById('batch-note')!;
const entriesEl = document.getElementById('entries')!;
const menuButtons = new Map<MenuKey, HTMLButtonElement>();

// ---------- Loading ----------

async function load(): Promise<void> {
  const [history, cs, ss] = await Promise.all([readHistory(), getCollections(), getAllScriptMetas('history page')]);
  entries = history.entries;
  if (newAfterId === null) newAfterId = history.meta.seenId;
  collections = cs;
  scripts = ss;
  collectionsById = new Map(cs.map((c) => [c.id, c]));
  scriptsById = new Map(ss.map((s) => [s.id, s]));
  liveLocations = new Set(ss.map((s) => locationKey(s.fileUrl)));
  seenId = history.meta.seenId;
  await loadIcons();
  // A chosen script picks its collection too, and keeps doing so when it
  // moves to another one.
  const chosen = selectedScript();
  if (chosen) filters.collectionId = chosen.collectionId;
  fillSelects();
  writeUrl();
  render();
}

// Read all the cached icons the entries need at once, so each redraw
// doesn't read them again.
async function loadIcons(): Promise<void> {
  const live = new Map<string, ScriptMeta>();
  const goneKeys = new Set<string>();
  for (const e of entries) {
    for (const s of e.scripts) {
      const script = scriptsById.get(s.scriptId);
      if (script) live.set(script.id, script);
      else for (const key of s.iconKeys ?? []) goneKeys.add(key);
    }
  }
  [cachedIcons] = await Promise.all([readCachedIcons(goneKeys), preloadSiteIcons([...live.values()], 1)]);
}

// Tell the worker that everything listed has been seen, which clears the
// bell. Not while a filter may be hiding some of it, or while the page
// is in a background tab.
function markShownSeen(): void {
  const newest = entries.at(-1)?.id ?? 0;
  if (newest <= seenId || anyNarrowed() || document.visibilityState !== 'visible') return;
  seenId = newest;
  markHistorySeen(newest).catch((err: unknown) => console.info('[SourceMonkey] could not mark the history seen:', err));
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void load();
});

// ---------- Filter controls ----------

function fillSelects(): void {
  collectionSelect.replaceChildren(new Option('All collections', ''));
  for (const c of collections) collectionSelect.append(new Option(effectiveDisplayName(c), c.id));
  if (!collections.some((c) => c.id === filters.collectionId)) filters.collectionId = '';
  collectionSelect.value = filters.collectionId;

  scriptSelect.replaceChildren(new Option('All scripts', ''));
  const inCollection = scripts
    .filter((s) => s.collectionId === filters.collectionId)
    .map((s) => [s.id, scriptDisplayName(s)] as const)
    .sort((a, b) => compareScriptNames(a[1], b[1]));
  for (const [id, name] of inCollection) scriptSelect.append(new Option(name, id));
  if (!inCollection.some(([id]) => id === filters.scriptId)) filters.scriptId = '';
  scriptSelect.value = filters.scriptId;
  scriptSelect.disabled = !filters.collectionId;
}

function buildMenuButtons(): void {
  for (const key of Object.keys(MENUS) as MenuKey[]) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'filter-menu-btn';
    btn.setAttribute('aria-haspopup', 'true');
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      toggleMenu(key, btn);
    });
    menuButtons.set(key, btn);
    menuLine.insertBefore(btn, menuLine.querySelector('.spacer'));
  }
}

let openMenuEl: HTMLElement | null = null;
let openMenuKey: MenuKey | null = null;

function closeMenu(): void {
  openMenuEl?.remove();
  openMenuEl = null;
  openMenuKey = null;
}

function toggleMenu(key: MenuKey, btn: HTMLButtonElement): void {
  const wasOpen = openMenuKey === key;
  closeMenu();
  if (wasOpen) return;
  const def = MENUS[key];
  const checked = filters.menus[key];
  const menu = document.createElement('div');
  menu.className = 'filter-menu';
  const links = document.createElement('div');
  links.className = 'menu-links';
  const boxes: HTMLInputElement[] = [];
  const setAll = (on: boolean): void => {
    for (const [k] of def.items) {
      if (on) checked.add(k);
      else checked.delete(k);
    }
    for (const b of boxes) b.checked = on;
    filtersChanged();
  };
  links.append(linkButton('All', () => setAll(true)), linkButton('None', () => setAll(false)));
  menu.append(links);
  for (const [k, label] of def.items) {
    const row = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = checked.has(k);
    box.addEventListener('change', () => {
      if (box.checked) checked.add(k);
      else checked.delete(k);
      filtersChanged();
    });
    boxes.push(box);
    row.append(box, label);
    menu.append(row);
  }
  menu.addEventListener('click', (ev) => ev.stopPropagation());
  document.body.append(menu);
  const r = btn.getBoundingClientRect();
  menu.style.top = `${r.bottom + window.scrollY + 2}px`;
  menu.style.left = `${r.left + window.scrollX}px`;
  openMenuEl = menu;
  openMenuKey = key;
}

document.addEventListener('click', () => closeMenu());
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && openMenuEl) {
    const btn = openMenuKey ? menuButtons.get(openMenuKey) : undefined;
    closeMenu();
    btn?.focus();
  }
});

function linkButton(label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'link-button';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

function menuNarrowed(key: MenuKey): boolean {
  return filters.menus[key].size < MENUS[key].items.length;
}

function anyNarrowed(): boolean {
  return filters.search !== '' || filters.collectionId !== '' || filters.scriptId !== '' || filters.batch !== ''
    || (Object.keys(MENUS) as MenuKey[]).some(menuNarrowed);
}

function paintFilterControls(): void {
  for (const [key, btn] of menuButtons) {
    const def = MENUS[key];
    const checked = filters.menus[key];
    const narrowed = menuNarrowed(key);
    btn.classList.toggle('filter-active', narrowed);
    if (!narrowed) {
      btn.textContent = def.label;
    } else {
      const names = def.items.filter(([k]) => checked.has(k)).map(([, label]) => label);
      btn.textContent = names.length === 0
        ? `${def.label}: None`
        : names.length <= 2 ? `${def.label}: ${names.join(', ')}` : `${def.label}: ${names.length} of ${def.items.length}`;
    }
  }
  searchInput.classList.toggle('filter-active', filters.search !== '');
  collectionSelect.classList.toggle('filter-active', filters.collectionId !== '');
  scriptSelect.classList.toggle('filter-active', filters.scriptId !== '');
  copiesBox.checked = filters.copies;
  copiesBox.disabled = filters.scriptId === '';
  clearBtn.disabled = !anyNarrowed();
  batchNote.hidden = filters.batch === '';
}

function filtersChanged(): void {
  writeUrl();
  render();
}

// Keep the URL's filters in step, so a reload shows the same view.
function writeUrl(): void {
  const url = new URL(location.href);
  for (const [name, value] of [['collection', filters.collectionId], ['script', filters.scriptId], ['batch', filters.batch],
    ['copies', filters.scriptId && !filters.copies ? '0' : '']]) {
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  history.replaceState(null, '', url);
}

let searchTimer: ReturnType<typeof setTimeout> | undefined;
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    filters.search = searchInput.value.trim();
    render();
  }, 150);
});
collectionSelect.addEventListener('change', () => {
  filters.collectionId = collectionSelect.value;
  filters.scriptId = '';
  fillSelects();
  filtersChanged();
});
scriptSelect.addEventListener('change', () => {
  filters.scriptId = scriptSelect.value;
  filtersChanged();
});
copiesBox.addEventListener('change', () => {
  filters.copies = copiesBox.checked;
  filtersChanged();
});
clearBtn.addEventListener('click', () => {
  clearTimeout(searchTimer);
  filters.search = '';
  searchInput.value = '';
  filters.collectionId = '';
  filters.scriptId = '';
  filters.copies = true;
  filters.batch = '';
  filters.menus = allChecked();
  closeMenu();
  fillSelects();
  filtersChanged();
});

// ---------- Matching ----------

// The live collection or script a dropdown names. A collection is matched
// by location as well as id, so one removed and added back keeps its
// past; a script by `scriptChangeMatcher`.
function selectedCollection(): StoredCollection | undefined {
  return collectionsById.get(filters.collectionId);
}

function selectedScript(): ScriptMeta | undefined {
  return scriptsById.get(filters.scriptId);
}

function entryPasses(e: HistoryEntry): boolean {
  if (filters.batch && e.batch !== filters.batch) return false;
  if (!filters.menus.trigger.has(triggerGroup(e.trigger))) return false;
  if (!filters.menus.action.has(e.action)) return false;
  if (!filters.menus.ctype.has(collectionType(e.collection.location))) return false;
  // A script's changes, and its copies', are listed from all collections.
  const c = filters.scriptId ? undefined : selectedCollection();
  if (c && e.collection.id !== c.id && e.collection.location !== c.path) return false;
  return true;
}

function includes(text: string, needle: string): boolean {
  return text.toLowerCase().includes(needle);
}

// A location matches as shown, or as stored with its escapes.
function locationIncludes(location: string, needle: string): boolean {
  return includes(location, needle) || includes(displayLocation(location), needle);
}

function scriptPasses(s: ScriptChange, collectionMatchesSearch: boolean, isSelected: ((s: ScriptChange) => boolean) | null): boolean {
  if (!filters.menus.change.has(s.change)) return false;
  if (!filters.menus.location.has(locationKind(s.location))) return false;
  if (isSelected && !isSelected(s)) return false;
  if (filters.search && !collectionMatchesSearch) {
    const q = filters.search.toLowerCase();
    if (!includes(s.name, q) && !locationIncludes(s.location, q)) return false;
  }
  return true;
}

// Script-level filters that are narrowed: an entry with no script
// passing them is hidden.
function scriptFiltersNarrowed(): boolean {
  return menuNarrowed('change') || menuNarrowed('location') || filters.scriptId !== '';
}

// ---------- Rendering ----------

function render(): void {
  paintFilterControls();
  const q = filters.search.toLowerCase();
  const script = selectedScript();
  const isSelected = script ? scriptChangeMatcher(script, scripts, filters.copies) : null;
  const frag = document.createDocumentFragment();
  const rows: { entry: HistoryEntry; visible: ScriptChange[] }[] = [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (!entryPasses(e)) continue;
    const collectionMatchesSearch = q === '' || includes(e.collection.name, q) || locationIncludes(e.collection.location, q);
    const visible = e.scripts.filter((s) => scriptPasses(s, collectionMatchesSearch, isSelected));
    if (visible.length === 0 && (e.scripts.length > 0 || scriptFiltersNarrowed() || !collectionMatchesSearch)) continue;
    rows.push({ entry: e, visible });
  }
  // The new section runs down to the oldest unseen background change on
  // screen. Manual changes made since are in it too, with a lighter bar.
  const isNews = (e: HistoryEntry): boolean => newAfterId !== null && isUnseenNews(e, newAfterId);
  const lastNew = rows.map((r) => isNews(r.entry)).lastIndexOf(true);
  if (lastNew >= 0) frag.append(sectionHeading('New changes', true));
  // All of the new section is drawn, since it is about to count as seen.
  const drawn = drawAll ? rows : rows.slice(0, Math.max(DRAW_LIMIT, lastNew + 1));
  drawn.forEach(({ entry, visible }, i) => {
    const box = renderEntry(entry, visible);
    if (i <= lastNew) box.classList.add('is-new');
    if (i <= lastNew && !isNews(entry)) box.classList.add('is-manual');
    frag.append(box);
    if (i === lastNew && i < rows.length - 1) frag.append(sectionHeading('Earlier changes', false));
  });
  if (rows.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'history-empty';
    empty.textContent = entries.length === 0
      ? 'No changes have been recorded yet.'
      : 'No changes match the filters.';
    entriesEl.replaceChildren(empty);
    markShownSeen();
    return;
  }
  const table = document.createElement('div');
  table.className = 'history-table';
  table.append(tableHead(), frag);
  entriesEl.replaceChildren(table);
  if (drawn.length < rows.length) {
    const all = linkButton(`Show all ${rows.length} entries`, () => {
      drawAll = true;
      render();
    });
    all.classList.add('show-all');
    entriesEl.append(all);
  }
  markShownSeen();
}

function sectionHeading(text: string, isNew: boolean): HTMLElement {
  const d = cell('section-heading', text);
  d.classList.toggle('is-new', isNew);
  return d;
}

// The column headings: one row for the entries' columns and one for
// their scripts', on the same grids as the rows they describe.
function tableHead(): HTMLElement {
  const head = document.createElement('div');
  head.className = 'history-head';
  const row = (className: string, labels: readonly string[]): HTMLElement => {
    const d = document.createElement('div');
    d.className = className;
    d.append(...labels.map((label) => cell('', label)));
    return d;
  };
  head.append(
    row('entry-row', ['Time', 'Trigger', 'Action', 'Collection', 'Summary']),
    // No label over the scheme chips or the Install button.
    row('script-row', ['Change', 'Script', '', 'Version', 'Location or error', '']),
  );
  return head;
}

function startsCollapsed(e: HistoryEntry): boolean {
  return COLLAPSIBLE.has(e.action) && e.scripts.length > COLLAPSE_OVER;
}

function renderEntry(e: HistoryEntry, visible: readonly ScriptChange[]): HTMLElement {
  const box = document.createElement('div');
  box.className = 'entry';
  box.dataset.entryId = String(e.id);

  const row = document.createElement('div');
  row.className = 'entry-row';
  row.append(
    cell('entry-time', formatTime(e.time)),
    triggerCell(e),
    cell('entry-action', ACTION_LABELS[e.action] ?? e.action),
    collectionCell(e),
  );

  // A search or a script filter shows every entry open, so the matches
  // are on screen.
  const filtering = filters.search !== '' || scriptFiltersNarrowed();
  const collapsed = !filtering && startsCollapsed(e) !== toggled.has(e.id);
  const summary = document.createElement('div');
  summary.className = 'entry-summary';
  summary.textContent = summarize(e.scripts);
  if (visible.length < e.scripts.length) summary.textContent += ` (showing ${visible.length})`;
  if (!filtering && e.scripts.length > 0 && (startsCollapsed(e) || toggled.has(e.id))) {
    summary.append(linkButton(collapsed ? 'Show' : 'Hide', () => {
      if (toggled.has(e.id)) toggled.delete(e.id);
      else toggled.add(e.id);
      render();
    }));
  }
  const readd = readdCollectionButton(e);
  if (readd) summary.append(readd);
  row.append(summary);
  box.append(row);

  if (!collapsed) for (const s of visible) box.append(renderScript(e, s));
  return box;
}

function cell(className: string, text: string): HTMLElement {
  const d = document.createElement('div');
  d.className = className;
  d.textContent = text;
  return d;
}

function triggerCell(e: HistoryEntry): HTMLElement {
  const d = cell('entry-trigger', TRIGGER_LABELS[e.trigger] ?? e.trigger);
  if (e.trigger === 'url' && e.triggerDetail) d.title = `collections.html?${e.triggerDetail}`;
  return d;
}

function collectionCell(e: HistoryEntry): HTMLElement {
  const d = document.createElement('div');
  d.className = 'entry-collection';
  const name = document.createElement('span');
  name.className = 'collection-name';
  name.textContent = e.collection.name;
  name.title = displayLocation(e.collection.location);
  d.append(name, makeCollectionTypeBubble(e.collection.location));
  return d;
}

// `2 scripts updated, 1 failed`: the noun on the first count only.
function summarize(list: readonly ScriptChange[]): string {
  if (list.length === 0) return 'No scripts';
  const counts = new Map<ScriptChangeKind, number>();
  for (const s of list) counts.set(s.change, (counts.get(s.change) ?? 0) + 1);
  const parts: string[] = [];
  for (const kind of ['added', 'updated', 'removed', 'failed'] as const) {
    const n = counts.get(kind);
    if (!n) continue;
    parts.push(parts.length === 0 ? `${n} ${n === 1 ? 'script' : 'scripts'} ${kind}` : `${n} ${kind}`);
  }
  return parts.join(', ');
}

function renderScript(e: HistoryEntry, s: ScriptChange): HTMLElement {
  const row = document.createElement('div');
  row.className = 'script-row';

  const badgeCell = document.createElement('div');
  const badge = document.createElement('span');
  badge.className = `change-badge change-${s.change}`;
  badge.textContent = s.change;
  badgeCell.append(badge);

  const live = scriptsById.get(s.scriptId);
  const nameCell = document.createElement('div');
  nameCell.className = 'script-name';
  const slot = document.createElement('span');
  slot.className = 'site-icon';
  if (live) {
    void renderSiteIconInto(slot, live, [], 1);
  } else {
    const key = s.iconKeys?.find((k) => cachedIcons.has(k));
    renderCachedIcon(slot, key ? cachedIcons.get(key)! : null);
  }
  let name: HTMLElement;
  if (live) {
    const a = document.createElement('a');
    a.href = viewerUrl(s.scriptId);
    a.target = '_blank';
    name = a;
  } else {
    name = document.createElement('span');
    nameCell.classList.add('gone');
    name.title = 'This script has been removed';
  }
  name.classList.add('name');
  name.textContent = s.name;
  nameCell.append(slot, name);

  const chipCell = document.createElement('div');
  if (isContainerCollection(e.collection.location)) chipCell.append(makeSchemeChip(s.location));

  const version = cell('script-version', versionText(s));
  version.title = version.textContent ?? '';
  version.classList.toggle('gone', !live);

  const message = document.createElement('div');
  message.className = 'script-message';
  if (s.change === 'failed') {
    message.classList.add('error');
    message.textContent = s.error ?? '';
  } else {
    const row = locationRowFor(s.location);
    if (!row.unopenable) row.onActivate = () => openLocation(row.href, message);
    message.append(locationCell(row));
  }

  const actions = document.createElement('div');
  const install = installButton(e, s);
  if (install) actions.append(install);

  row.append(badgeCell, nameCell, chipCell, version, message, actions);
  return row;
}

// Open a script's location in a new tab. The install capture stands down
// for it first, or a `.user.js` URL would open the install page.
function openLocation(url: string, cellEl: HTMLElement): void {
  cellEl.querySelector('.open-error')?.remove();
  markInstallBypass(url).then(() => openTabBeside(url)).catch((err: unknown) => {
    const note = cell('open-error', `Could not open this location: ${describeError(err)}`);
    cellEl.append(note);
  });
}

function versionText(s: ScriptChange): string {
  if (s.change === 'updated') {
    if (s.oldVersion && s.newVersion) return `${s.oldVersion} \u2192 ${s.newVersion}`;
    return s.newVersion ?? 'Content changed';
  }
  return s.newVersion ?? s.oldVersion ?? '';
}

// ---------- Install and Re-add ----------

// Opens the install page for a removed script whose location can be
// fetched again, and that no script has now. Only for scripts a person
// removed: one dropped by a refresh, or by deleting a local copy, has no
// file to install.
function installButton(e: HistoryEntry, s: ScriptChange): HTMLElement | null {
  if (s.change !== 'removed' || scriptsById.has(s.scriptId)) return null;
  if (e.action !== 'remove-script' && e.action !== 'remove-collection') return null;
  const kind = scriptSchemeKind(s.location);
  if (kind === 'scratch' || kind === 'imported') return null;
  if (liveLocations.has(locationKey(s.location))) return null;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Install…';
  btn.title = 'Open the install page for this script';
  const url = chrome.runtime.getURL(previewUrl(s.location));
  wireOpenButton(btn, url, () => openTabBeside(url));
  return btn;
}

// A removed collection with a location to add again, and none there now.
function readdCollectionButton(e: HistoryEntry): HTMLElement | null {
  if (e.action !== 'remove-collection' || isContainerCollection(e.collection.location)) return null;
  if (collections.some((c) => c.path === e.collection.location)) return null;
  const cell = document.createElement('span');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Re-add collection';
  btn.title = 'Add this collection again from its location, with the same scripts turned off';
  btn.disabled = readdsRunning.has(e.id);
  btn.addEventListener('click', () => void readdCollection(e));
  cell.append(btn);
  const problem = readdErrors.get(e.id);
  if (problem) {
    const note = document.createElement('span');
    note.className = 'readd-error';
    note.textContent = ` ${problem}`;
    cell.append(note);
  }
  return cell;
}

// The re-adds running, and why the last one failed, by entry id. Kept
// here rather than in the rows, since any change to the history redraws
// them.
const readdsRunning = new Set<number>();
const readdErrors = new Map<number, string>();

async function readdCollection(e: HistoryEntry): Promise<void> {
  readdsRunning.add(e.id);
  readdErrors.delete(e.id);
  render();
  try {
    // Refused here when it can't be read now. Added anyway, it would be
    // empty, and its next refresh would turn all its scripts on.
    await probeCollectionLocation(e.collection.location);
    const result = await createCollection({
      kind: 'location', path: e.collection.location, name: e.collection.name,
      ...e.collection.settings,
      turnedOff: e.scripts.filter((s) => !s.enabled).map((s) => s.location),
    });
    if (!result) readdErrors.set(e.id, 'This collection is already added');
  } catch (err) {
    readdErrors.set(e.id, describeError(err));
  }
  readdsRunning.delete(e.id);
  // Drops the button when the collection was added.
  await load();
}

// ---------- Time ----------

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function formatTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} `
    + `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// ---------- Start ----------

buildMenuButtons();
void load();

// A change recorded while the page is open shows at once, and a
// collection or script added or removed updates the dropdowns and the
// struck-through names.
let reloadTimer: ReturnType<typeof setTimeout> | undefined;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (!(HISTORY_META_KEY in changes)) return;
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => void load(), 100);
});
