// The change history page (history.html): every recorded change to the
// collections, newest first, with filters. See docs/change-history.md.
//
// Reads the history rows and the live collections and scripts straight
// from storage, and asks the worker for the two changes it makes:
// marking the history seen, and re-adding a removed collection. A
// removed script is installed again from its install page.
//
// URL parameters pick the starting filters: `?collection=<id>` and
// `?script=<id>`. `?copies=0` leaves out the script's other copies.
// `?update=<from>-<to>` shows only the changes one update made.

import { fitLabels } from './fit-labels.js';
import { keepScrollbarSpace, trackPageTop } from './page-top.js';
import {
  formatUpdateWindow, inUpdate, isHistoryKey, isUnseenNews, parseUpdateWindow, readHistory, scriptChangeMatcher,
  type CollectionRef, type HistoryAction, type HistoryEntry, type HistoryOperation, type HistoryTrigger,
  type ScriptChange, type ScriptChangeKind, type UpdateWindow,
} from './change-history.js';
import { getAllScriptMetas, getCollections, describeError, probeCollectionLocation, type StoredCollection } from './script-store.js';
import type { ScriptMeta } from '../script-build.js';
import { createCollection, markHistorySeen } from './worker-client.js';
import {
  collectionAnchorId, collectionHasManifest, effectiveDisplayName, makeCollectionTypeBubble, makeSchemeChip,
} from './collection-display.js';
import { isContainerCollection, isSingleFileInput } from './directories.js';
import { markInstallBypass } from './install-capture.js';
import { locationCell, locationRowFor } from './location-cell.js';
import { scriptSchemeKind } from './location-kinds.js';
import { locationKey } from './script-keys.js';
import { preloadSiteIcons, readCachedIcons, renderCachedIcon, renderSiteIconInto } from './site-icon.js';
import { compareScriptNames, displayLocation, previewUrl, scriptDisplayName, viewerUrl } from '../script-display.js';
import {
  HELP_URL, installHomeLinkHandler, installScriptLinkHandler, namedPageUrl, openNamedTab, openTabBeside, wireNamedTabLink,
  wireOpenButton,
} from './page-links.js';

wireOpenButton(document.getElementById('open-collections')!, namedPageUrl('collections'), () => openNamedTab('collections'));
wireOpenButton(document.getElementById('open-help')!, HELP_URL, () => openTabBeside(HELP_URL));
installHomeLinkHandler();
keepScrollbarSpace();
trackPageTop();
installScriptLinkHandler();

// ---------- Labels ----------

const ACTION_LABELS: Record<HistoryAction, string> = {
  'background-refresh': 'Background update',
  'add-collection': 'Collection added',
  'remove-collection': 'Collection removed',
  import: 'Import',
};

const CHANGE_LABELS: Record<ScriptChangeKind, string> = {
  added: 'Added',
  updated: 'Updated',
  removed: 'Removed',
  // Which way is in the details.
  'moved-to': 'Moved',
  'moved-from': 'Moved',
  failed: 'Failed',
};

// How a change was made, for the change badge's tooltip. An operation
// the change itself describes has no text of its own.
const OPERATION_TEXT: Record<HistoryOperation, string> = {
  refresh: 'in an update',
  'add-collection': 'with its collection',
  'remove-collection': 'with its collection',
  'install-script': 'by an install',
  import: 'by an import',
  'remove-script': '',
  'move-script': '',
  'local-copy': 'by making a local copy',
  'delete-local': 'by deleting the local copy',
};

const TRIGGER_TEXT: Record<HistoryTrigger, string> = {
  ui: '',
  background: 'in the background',
  'tab-focus': 'on tab focus',
  'page-load': 'on page load',
  url: 'from a URL launch',
  'sm-dev': 'through sm-dev',
};

// Entries with more scripts than this start collapsed, for the actions
// that list a whole collection.
const COLLAPSE_OVER = 5;
const COLLAPSIBLE: ReadonlySet<HistoryAction> = new Set(['add-collection', 'remove-collection', 'import']);

// ---------- Checkbox menus ----------

type ActionGroup = HistoryAction | 'other';
type ChangeGroup = 'added' | 'updated' | 'removed' | 'moved' | 'failed';
type CollectionType = 'directory' | 'manifest' | 'scripts';
type LocationKind = 'file' | 'http' | 'github' | 'imported';

interface MenuDef<K extends string> {
  key: string;
  label: string;
  items: readonly (readonly [K, string])[];
}

const MENUS = {
  action: {
    key: 'action', label: 'Action',
    items: [...Object.entries(ACTION_LABELS) as [HistoryAction, string][], ['other', 'Other changes']],
  } as MenuDef<ActionGroup>,
  ctype: {
    key: 'ctype', label: 'Collection type',
    items: [['directory', 'Directory'], ['manifest', 'Manifest'], ['scripts', 'Scripts']],
  } as MenuDef<CollectionType>,
  change: {
    key: 'change', label: 'Script change',
    items: [['added', 'Add'], ['updated', 'Update'], ['removed', 'Remove'], ['moved', 'Move'], ['failed', 'Error']],
  } as MenuDef<ChangeGroup>,
  location: {
    key: 'location', label: 'Script location',
    items: [['file', 'Local disk'], ['http', 'Web'], ['github', 'GitHub'], ['imported', 'Imported']],
  } as MenuDef<LocationKind>,
};
type MenuKey = keyof typeof MENUS;

// A move is one kind of change to the filters and counts, whichever way
// the script went.
function changeGroup(kind: ScriptChangeKind): ChangeGroup {
  return kind === 'moved-to' || kind === 'moved-from' ? 'moved' : kind;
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
  // Show only the changes one update made. Set only by a link.
  update: UpdateWindow | null;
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
  update: parseUpdateWindow(params.get('update')),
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
const updateBtn = document.getElementById('filter-update') as HTMLButtonElement;
const clearBtn = document.getElementById('clear-filters') as HTMLButtonElement;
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
    const def = MENUS[key];
    fitLabels(btn, [def.label, ...[...def.items.keys()].map((n) => countLabel(def, n))]);
    menuButtons.set(key, btn);
    menuLine.insertBefore(btn, updateBtn);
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
  menu.style.top = `${r.bottom + 2}px`;
  // It scrolls if the window is too short for all of it.
  menu.style.maxHeight = `calc(100vh - ${r.bottom + 6}px)`;
  menu.style.left = `${r.left}px`;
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
  return filters.search !== '' || filters.collectionId !== '' || filters.scriptId !== ''
    || filters.update !== null || (Object.keys(MENUS) as MenuKey[]).some(menuNarrowed);
}

function countLabel(def: (typeof MENUS)[MenuKey], count: number): string {
  return count === 0 ? `${def.label}: None` : `${def.label}: ${count} of ${def.items.length}`;
}

function paintFilterControls(): void {
  for (const [key, btn] of menuButtons) {
    const def = MENUS[key];
    const checked = filters.menus[key];
    const narrowed = menuNarrowed(key);
    btn.classList.toggle('filter-active', narrowed);
    // The count, not the names, since the button is always wide enough
    // for its longest label. The tooltip has the names.
    const names = def.items.filter(([k]) => checked.has(k)).map(([, label]) => label);
    btn.textContent = !narrowed ? def.label : countLabel(def, names.length);
    btn.title = !narrowed ? '' : names.length === 0 ? 'Showing none' : `Showing: ${names.join(', ')}`;
  }
  searchInput.classList.toggle('filter-active', filters.search !== '');
  collectionSelect.classList.toggle('filter-active', filters.collectionId !== '');
  scriptSelect.classList.toggle('filter-active', filters.scriptId !== '');
  copiesBox.checked = filters.copies;
  copiesBox.disabled = filters.scriptId === '';
  updateBtn.hidden = filters.update === null;
  if (filters.update) updateBtn.textContent = `Update at ${formatTime(filters.update.to).slice(11)} \u00d7`;
  clearBtn.disabled = !anyNarrowed();
}

function filtersChanged(): void {
  writeUrl();
  renderFiltered();
}

// Draw the list for changed filters. They stay on screen while the page
// is scrolled, so when they change the results, go back to the top to
// show the new ones from their start.
function renderFiltered(): void {
  const before = shownRows;
  render();
  if (shownRows !== before) window.scrollTo(0, 0);
}

// Keep the URL's filters in step, so a reload shows the same view.
function writeUrl(): void {
  const url = new URL(location.href);
  for (const [name, value] of [['collection', filters.collectionId], ['script', filters.scriptId],
    ['copies', filters.scriptId && !filters.copies ? '0' : ''],
    ['update', filters.update ? formatUpdateWindow(filters.update) : '']]) {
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
    renderFiltered();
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
updateBtn.addEventListener('click', () => {
  filters.update = null;
  filtersChanged();
});
clearBtn.addEventListener('click', () => {
  clearTimeout(searchTimer);
  filters.search = '';
  searchInput.value = '';
  filters.collectionId = '';
  filters.scriptId = '';
  filters.copies = true;
  filters.update = null;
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
  if (!filters.menus.action.has(e.action ?? 'other')) return false;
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
  if (filters.update && !inUpdate(s, filters.update)) return false;
  if (!filters.menus.change.has(changeGroup(s.change))) return false;
  if (!filters.menus.location.has(locationKind(s.location))) return false;
  if (isSelected && !isSelected(s)) return false;
  if (filters.search && !collectionMatchesSearch) {
    const q = filters.search.toLowerCase();
    if (!includes(s.name, q) && !locationIncludes(s.location, q) && !includes(s.otherCollection?.name ?? '', q)) return false;
  }
  return true;
}

// Script-level filters that are narrowed: an entry with no script
// passing them is hidden.
function scriptFiltersNarrowed(): boolean {
  return menuNarrowed('change') || menuNarrowed('location') || filters.scriptId !== '' || filters.update !== null;
}

// ---------- Rendering ----------

// The entries and scripts the filters let through, to tell whether a
// change to the filters changed them.
let shownRows = '';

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
  shownRows = JSON.stringify(rows.map(({ entry, visible }) => [entry.id, ...visible.map((s) => entry.scripts.indexOf(s))]));
  // The new section runs down to the oldest unseen background refresh
  // on screen. Other changes made since are in it too, with a lighter bar.
  const isNews = (e: HistoryEntry): boolean => newAfterId !== null && isUnseenNews(e, newAfterId);
  const lastNew = rows.map((r) => isNews(r.entry)).lastIndexOf(true);
  if (lastNew >= 0) frag.append(sectionHeading('New changes', true));
  // All of the new section is drawn, since it is about to count as seen.
  const drawn = drawAll ? rows : rows.slice(0, Math.max(DRAW_LIMIT, lastNew + 1));
  drawn.forEach(({ entry, visible }, i) => {
    const box = renderEntry(entry, visible);
    if (i <= lastNew) box.classList.add('is-new');
    if (i <= lastNew && !isNews(entry)) box.classList.add('is-other');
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
    row('entry-row', ['Time', 'Collection', 'Summary']),
    // No label over the scheme chips or the Install button.
    row('script-row', ['Time', 'Change', 'Script', '', 'Version', 'Details', '']),
  );
  return head;
}

function startsCollapsed(e: HistoryEntry): boolean {
  return !!e.action && COLLAPSIBLE.has(e.action) && e.scripts.length > COLLAPSE_OVER;
}

function renderEntry(e: HistoryEntry, visible: readonly ScriptChange[]): HTMLElement {
  const box = document.createElement('div');
  box.className = 'entry';
  box.dataset.entryId = String(e.id);

  const row = document.createElement('div');
  row.className = 'entry-row';
  row.append(
    timeCell(e),
    collectionCell(e.collection),
  );

  // A search or a script filter shows every entry open, so the matches
  // are on screen.
  const filtering = filters.search !== '' || scriptFiltersNarrowed();
  const collapsed = !filtering && startsCollapsed(e) !== toggled.has(e.id);
  const summary = document.createElement('div');
  summary.className = 'entry-summary';
  // `Collection added: 3 scripts added`, or only the counts when the
  // entry has no action. The first part is bold.
  const main = document.createElement('span');
  main.className = 'summary-main';
  main.textContent = e.action ? ACTION_LABELS[e.action] : summarize(e.scripts);
  summary.append(main);
  if (e.action) summary.append(`: ${summarize(e.scripts)}`);
  if (visible.length < e.scripts.length) summary.append(` (showing ${visible.length})`);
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

// The entry's time. One with merged changes shows a range, from the first
// to the latest: `2026-12-19 13:45 - 14:32`. The tooltip has both dates,
// for a range that passes midnight.
function timeCell(e: HistoryEntry): HTMLElement {
  const last = formatTime(e.time);
  const first = formatTime(e.since ?? e.time);
  if (first === last) return cell('entry-time', last);
  const d = cell('entry-time', `${first} - ${last.slice(11)}`);
  d.title = `${first} - ${last}`;
  return d;
}

function collectionCell(collection: CollectionRef): HTMLElement {
  const d = document.createElement('div');
  d.className = 'entry-collection';
  d.append(collectionName(collection), makeCollectionTypeBubble(collection.location));
  return d;
}

// A collection's name as recorded, linked to its section on the
// collections page while the collection exists. One removed and added
// back has a new id, so it is also matched by location.
function collectionName(collection: CollectionRef): HTMLElement {
  const live = collectionsById.get(collection.id) ?? collections.find((c) => c.path === collection.location);
  const name = document.createElement(live ? 'a' : 'span');
  if (live) wireNamedTabLink(name as HTMLAnchorElement, 'collections', collectionAnchorId(live.id));
  name.className = 'collection-name';
  name.textContent = collection.name;
  // A scripts collection's location is an internal id, not a place.
  if (!isContainerCollection(collection.location)) name.title = displayLocation(collection.location);
  return name;
}

// `Updated on page load`, `Removed in an update`, and when. An update is
// left out where the change or what started it already implies one.
function changeTooltip(s: ScriptChange): string {
  const impliesUpdate = s.operation === 'refresh' && (s.change === 'updated' || TRIGGER_TEXT[s.trigger] !== '');
  const how = [
    s.count ? 'Last updated' : CHANGE_LABELS[s.change],
    impliesUpdate ? '' : OPERATION_TEXT[s.operation], TRIGGER_TEXT[s.trigger],
  ].filter(Boolean).join(' ');
  const detail = s.trigger === 'url' && s.triggerDetail ? ` (collections.html?${s.triggerDetail})` : '';
  return `${how}${detail}\n${formatTime(s.time)}`;
}

// `2 scripts updated, 1 failed`: the noun on the first count only.
// A script with more than one change of a kind counts once for it.
function summarize(list: readonly ScriptChange[]): string {
  if (list.length === 0) return 'no scripts';
  const changed = new Map<ChangeGroup, Set<string>>();
  for (const s of list) {
    const kind = changeGroup(s.change);
    if (!changed.has(kind)) changed.set(kind, new Set());
    changed.get(kind)!.add(s.scriptId);
  }
  const parts: string[] = [];
  for (const kind of ['added', 'updated', 'moved', 'removed', 'failed'] as const) {
    const n = changed.get(kind)?.size;
    if (!n) continue;
    parts.push(parts.length === 0 ? `${n} ${n === 1 ? 'script' : 'scripts'} ${kind}` : `${n} ${kind}`);
  }
  return parts.join(', ');
}

function renderScript(e: HistoryEntry, s: ScriptChange): HTMLElement {
  const row = document.createElement('div');
  row.className = 'script-row';

  const when = formatTime(s.time);
  const time = cell('script-time', when.slice(11));
  time.title = when;

  const badgeCell = document.createElement('div');
  const badge = document.createElement('span');
  badge.className = `change-badge change-${changeGroup(s.change)}`;
  badge.textContent = CHANGE_LABELS[s.change];
  badge.title = changeTooltip(s);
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
  } else if (s.otherCollection) {
    // Only scripts collections can be moved between, so no type bubble.
    message.append(s.change === 'moved-to' ? 'Moved to ' : 'Moved from ', collectionName(s.otherCollection));
  } else {
    const row = locationRowFor(s.location);
    if (!row.unopenable) row.onActivate = () => openLocation(row.href, message);
    message.append(locationCell(row));
  }

  const actions = document.createElement('div');
  const install = installButton(e, s);
  if (install) actions.append(install);

  row.append(time, badgeCell, nameCell, chipCell, version, message, actions);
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
  if (s.change !== 'updated') return s.newVersion ?? s.oldVersion ?? '';
  const versions = s.oldVersion && s.newVersion
    ? `${s.oldVersion} \u2192 ${s.newVersion}`
    : s.newVersion ?? 'Content changed';
  return s.count ? `${versions} (${s.count} updates)` : versions;
}

// ---------- Install and Re-add ----------

// The history keeps no script text, so one that was only in storage
// can't come back.
function canInstallAgain(s: ScriptChange): boolean {
  const kind = scriptSchemeKind(s.location);
  return kind !== 'scratch' && kind !== 'imported';
}

// Opens the install page for a removed script whose location can be
// fetched again, and that no script has now. Only for scripts a person
// removed: one dropped by a refresh, or by deleting a local copy, has no
// file to install.
function installButton(e: HistoryEntry, s: ScriptChange): HTMLElement | null {
  if (s.change !== 'removed' || scriptsById.has(s.scriptId)) return null;
  if (s.operation !== 'remove-script' && s.operation !== 'remove-collection') return null;
  // The install page takes only `.user.js` locations.
  if (!canInstallAgain(s) || !isSingleFileInput(s.location)) return null;
  if (liveLocations.has(locationKey(s.location))) return null;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Install…';
  btn.title = 'Open the install page for this script';
  // Its collection, or the same one added again.
  const into = collections.find((c) => c.path === e.collection.location)?.id;
  const url = chrome.runtime.getURL(previewUrl(s.location, into));
  wireOpenButton(btn, url, () => openTabBeside(url));
  return btn;
}

// A removed collection, unless it is there now. A scripts collection has
// no location of its own to read, so its scripts are installed again from
// theirs.
function readdCollectionButton(e: HistoryEntry): HTMLElement | null {
  if (e.action !== 'remove-collection') return null;
  if (collections.some((c) => c.path === e.collection.location)) return null;
  const cell = document.createElement('span');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Re-add collection';
  btn.title = !isContainerCollection(e.collection.location)
    ? 'Add this collection again from its location, with the same scripts turned off'
    : e.scripts.every(canInstallAgain)
      ? 'Add this collection again, and install its scripts from their locations'
      : 'Add this collection again, and install its scripts from their locations. Scripts that were imported can\'t be restored.';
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
    const { name, location: path, settings } = e.collection;
    const again = {
      path, name, ...settings,
      turnedOff: e.scripts.filter((s) => !s.enabled).map((s) => s.location),
    };
    let result;
    if (isContainerCollection(path)) {
      result = await createCollection({
        kind: 'scripts', ...again, scripts: e.scripts.filter(canInstallAgain).map((s) => s.location),
      });
    } else {
      // Refused here when it can't be read now. Added anyway, it would be
      // empty, and its next refresh would turn all its scripts on.
      await probeCollectionLocation(path);
      result = await createCollection({ kind: 'location', ...again });
    }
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
    + `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---------- Start ----------

buildMenuButtons();
void load();

// A change recorded while the page is open shows at once, and a
// collection or script added or removed updates the dropdowns, the
// struck-through names and the links.
let reloadTimer: ReturnType<typeof setTimeout> | undefined;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (!Object.keys(changes).some(isHistoryKey)) return;
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => void load(), 100);
});
