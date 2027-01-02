// The toolbar popup, "Active scripts" (popup.html): the scripts that
// match the current tab, grouped by collection, with toggles, statuses,
// menu commands and per-script actions. The service worker builds the
// view (src/extension/popup-view.ts, `popupViewForTab` in background.ts);
// this page renders it and sends back what the person clicks. Design:
// docs/status-popup.md.
//
// Opened by the worker with `action.openPopup`, it shows the active tab
// of its own window. `?tab=<id>` names a tab instead, so tests can open
// the page in an ordinary tab; `&close=1` then has it close itself as
// a popup would.

import { isFirefox } from '../browser.js';
import {
  POPUP_CHANGED_MESSAGE,
  POPUP_CLOSE_MESSAGE,
  POPUP_CLOSING_MESSAGE,
  POPUP_COMMAND_MESSAGE,
  POPUP_NO_SCRIPTS,
  POPUP_RUN_SCRIPT_MESSAGE,
  POPUP_RUN_SCRIPT_LABEL,
  POPUP_NOT_INJECTABLE,
  POPUP_PILL_CLICK_HINT,
  POPUP_PORT_PREFIX,
  POPUP_RELOAD_MESSAGE,
  POPUP_SET_ENABLED_MESSAGE,
  POPUP_SET_COMMANDS_OPEN_MESSAGE,
  POPUP_STATUS_LABELS,
  POPUP_STATUS_TOOLTIPS,
  POPUP_VIEW_MESSAGE,
  RELOAD_NO_SCRIPTS_LABEL,
  REMOVED_GROUP_ID,
  SCRIPTS_BLOCKED_DETAIL,
  SCRIPTS_BLOCKED_HEADING,
  SCRIPTS_OFF_HEADING,
  TURN_OFF_ALL_TITLE,
  TURN_ON_ALL_TITLE,
  type PopupChangedMessage,
  type PopupClosingMessage,
  type PopupCommandRequest,
  type PopupRunScriptRequest,
  type PopupGroup,
  type PopupReloadRequest,
  type PopupRow,
  type PopupSetCommandsOpenRequest,
  type PopupSetEnabledRequest,
  type PopupStatus,
  type PopupView,
  type PopupViewRequest,
  type ReloadMode,
} from './popup-view.js';
import { TAB_NO_MESSAGING_DETAIL, TAB_NO_MESSAGING_HEADING } from './tab-messaging.js';
import { SM_DEV_CONTROL_LABEL } from './tab-status.js';
import { closeMenu, moreMenuButton, openMenu as openSharedMenu, type MenuItem as SharedMenuItem } from './more-menu.js';
import { collectionAnchorId, EDIT_COLLECTION_HASH_PREFIX, makeCollectionTypeBubble } from './collection-display.js';
import {
  namedPageUrl, openBackgroundTab, openExtensionTab, openExtensionWindow, openHow, openNamedTab, openScriptTab, type NamedPage,
  type OpenHow,
  stopAutoscroll,
} from './page-links.js';
import { touchesStructuralRows } from './structural-keys.js';
import { enableTitle, watchSoloModifier } from './solo-click.js';
import { ENABLE_TITLE, viewerUrl } from '../script-display.js';
import { ignoreResizeObserverLoopErrors } from './resize-observer-loop.js';
import {
  openVersionMenu, updateVersionMenu, versionMenuKey, versionsButton,
  type VersionMenuActions, type VersionMenuModel, type VersionPill,
} from './version-menu.js';
import type { VersionCopy } from './version-copies.js';
import { probeUserScriptsApi, USER_SCRIPTS_OFF_HEADING, userScriptsFixLine } from './user-scripts-access.js';

// The checkbox tooltip's second line while the global switch is off:
// the box still sets the script's own flag, which has no effect for now.
// (Under a disabled collection, `enableTitle` adds its own line.)
const SCRIPT_ALL_OFF_HINT = 'Script will not run because script injection is off';

const COLLECTION_SWITCH_TITLE = 'Enable scripts under this collection';
const COLLECTION_ALL_OFF_HINT = 'This collection\'s scripts will not run because script injection is off';

// Why a disabled script's per-script reloads are grayed.
const INACTIVE_RELOAD_TITLE = 'This script is disabled, so it isn\'t running on this page';
const ALL_OFF_RELOAD_TITLE = 'Script injection is off, so this script isn\'t running on this page';

// More menu commands than this start collapsed behind a disclosure row.
const COMMANDS_SHOWN_OPEN = 4;

const params = new URLSearchParams(location.search);
const tabParam = params.get('tab');
// In a real popup, opening a page or running a command should close
// it, as Chrome's own menus do. In a tab (tests) there is nothing to
// close, unless `&close=1` asks for the popup's behavior anyway.
const inPopup = tabParam === null || params.has('close');

const bannersEl = document.getElementById('banners') as HTMLElement;
const scriptsEl = document.getElementById('scripts') as HTMLElement;
const pageMenuBtn = document.getElementById('page-menu') as HTMLButtonElement;
// The global switch, left of the ⋯ button. Hidden until a view says
// which way it is.
const scriptsSwitch = makeSwitch(true, { title: TURN_OFF_ALL_TITLE });
scriptsSwitch.id = 'scripts-switch';
scriptsSwitch.hidden = true;
scriptsSwitch.setAttribute('aria-label', 'Script injection');
pageMenuBtn.before(scriptsSwitch);
scriptsSwitch.addEventListener('change', () => quietly(setEnabled('all', '', scriptsSwitch.checked)));

let tabId: number | null = null;
// The current port to the worker (`connectToWorker`).
let workerPort: chrome.runtime.Port | null = null;
let view: PopupView | null = null;
// "Allow User Scripts" is off, so nothing injects: probed by the popup
// itself on each refresh, since the view comes from the worker.
let userScriptsOff = false;
// Scripts whose command list the person opened or closed in this popup,
// overriding the default (closed past COMMANDS_SHOWN_OPEN). The worker
// keeps them for the tab's lifetime (`view.commandsOpen`); these cover
// a toggle until the next view brings it back.
const commandsOpen = new Map<string, boolean>();

// The header's home links (icon, product name).
for (const home of document.querySelectorAll<HTMLElement>('a.page-home')) {
  onOpenClick(home, namedPageUrl('collections'), () => openNamedTab('collections').then(closeSoon));
}
pageMenuBtn.addEventListener('click', () => {
  openMenu(pageMenuBtn, [
    // A plain reload, every script included. The popup stays open
    // through it, as for the selective reloads, and redraws.
    { label: 'Reload page', run: () => reloadPlain(), hidden: tabId === null },
    {
      label: RELOAD_NO_SCRIPTS_LABEL,
      run: () => reloadTab({ kind: 'none' }),
      // Nothing to keep out on a page where only manual scripts match,
      // or none do: no reload runs a manual script. Nor in a blocked copy.
      hidden: !view?.perScriptReload || view.scriptsBlocked || view.groups.every((g) => g.rows.every((r) => r.manual)),
    },
    namedPageItem('Collections page', 'collections'),
    namedPageItem('SourceMonkey options', 'options'),
  ]);
});

async function start(): Promise<void> {
  tabId = tabParam !== null ? Number(tabParam) : await activeTabId();
  if (tabId !== null) connectToWorker(tabId);
  if (isFirefox() && tabId !== null) closeWithTab(tabId);
  // Names, enabled flags and the collection list live in storage. Only
  // those rows: the session area churns with every tab's state and
  // every Log entry, and the worker reports this tab's state itself.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && touchesStructuralRows(Object.keys(changes))) scheduleRefresh();
  });
  await refresh();
}

// The port the worker reports this tab's changes over (badge state,
// menu commands). It drops when the worker goes idle or restarts, so it
// is reopened, with a refresh for whatever was missed meanwhile.
function connectToWorker(id: number): void {
  const port = chrome.runtime.connect({ name: POPUP_PORT_PREFIX + id });
  workerPort = port;
  port.onMessage.addListener((message) => {
    const type = (message as Partial<PopupChangedMessage> | null)?.type;
    if (type === POPUP_CHANGED_MESSAGE) scheduleRefresh();
    else if (type === POPUP_CLOSE_MESSAGE) closeSoon();
  });
  port.onDisconnect.addListener(() => {
    // Read, so Chrome doesn't report it as unchecked.
    void chrome.runtime.lastError;
    setTimeout(() => {
      connectToWorker(id);
      scheduleRefresh();
    }, 1000);
  });
}

async function activeTabId(): Promise<number | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id ?? null;
}

// Changes come in bursts (a toggle writes storage, then the worker
// re-badges every tab), so they collapse into one redraw.
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleRefresh(): void {
  if (refreshTimer !== null) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    quietly(refresh());
  }, 50);
}

// Refreshes can overlap (a toggle's storage write, then the worker's
// report), and their replies can arrive out of order: only the latest
// request's reply is drawn.
let refreshSeq = 0;
// The last view drawn, serialized, so a refresh that changed nothing
// doesn't redraw (which would close an open menu).
let drawnJson: string | null = null;

async function refresh(): Promise<void> {
  if (tabId === null) {
    render(null);
    return;
  }
  const seq = ++refreshSeq;
  const req: PopupViewRequest = { type: POPUP_VIEW_MESSAGE, tabId, keepIds: layoutIds(), keepUrl: layoutUrl ?? undefined };
  let next: PopupView | null;
  const probe = probeUserScriptsApi();
  try {
    next = (await chrome.runtime.sendMessage(req)) as PopupView | null;
  } catch {
    next = null;
  }
  const off = !(await probe).usable;
  if (seq !== refreshSeq) return;
  recheckBannerAt(next?.bannerRecheckAt ?? null);
  const json = JSON.stringify({ next, off });
  if (json === drawnJson) return;
  drawnJson = json;
  view = next;
  userScriptsOff = off;
  render(view);
}

// A refresh for when the page stops settling, which nothing reports
// should the worker's own post-load check not come first.
let recheckTimer: ReturnType<typeof setTimeout> | null = null;

function recheckBannerAt(at: number | null): void {
  if (recheckTimer !== null) clearTimeout(recheckTimer);
  recheckTimer = at === null ? null : setTimeout(() => {
    recheckTimer = null;
    scheduleRefresh();
  }, Math.max(0, at - Date.now()) + 100);
}

function closeSoon(): void {
  if (!inPopup) return;
  // So the worker doesn't take this close for the second click of a
  // double click on the icon.
  const msg: PopupClosingMessage = { type: POPUP_CLOSING_MESSAGE };
  try {
    workerPort?.postMessage(msg);
  } catch {
    // Disconnected; nothing is waiting on it.
  }
  closePopup();
}

// Chrome closes a popup whose tab closes or is left; Firefox doesn't.
function closeWithTab(id: number): void {
  chrome.tabs.onRemoved.addListener((removed) => { if (removed === id) closeSoon(); });
  chrome.tabs.onActivated.addListener((now) => {
    void chrome.windows.getCurrent().then((w) => {
      if (w.id === now.windowId && now.tabId !== id) closeSoon();
    });
  });
}

function closePopup(): void {
  window.close();
  // Firefox ignores a close while the popup is still opening.
  if (isFirefox()) setInterval(() => window.close(), 50);
}

// Run a click's action, logging rather than dropping a failure (the tab
// closed meanwhile, say). An unhandled rejection in an extension page
// lands in chrome://extensions/?errors, where it reads as SourceMonkey
// being broken.
function quietly(work: Promise<unknown>): void {
  work.catch((err) => console.info('[SourceMonkey] popup action failed:', err));
}

// ---------- Rendering ----------

// Whether script rows are on screen, so a banner coming or going now
// does so under the pointer, rather than as part of the first draw.
let listShown = false;
// Whether a banner coming or going holds the rows where they are on
// screen (`keepListInPlace`). Not for a redraw after the header's
// switch: the click was above the list, so the banners just push it
// down or pull it up, and the list keeps its own scroll position.
let holdRows = true;

function render(v: PopupView | null): void {
  // A redraw while a menu is open would leave it pointing at a button
  // that is gone.
  closeMenu();
  // Emptying the scroll box would scroll it back to the top.
  const scrollTop = scriptsEl.scrollTop;
  const listHeight = scriptsEl.clientHeight;
  const scrolling = scriptsEl.scrollHeight > scriptsEl.clientHeight;
  const bannersHeight = bannersEl.offsetHeight;
  const anchor = listShown ? topAnchor() : null;
  const focus = focusedControl();
  try {
    draw(v);
  } finally {
    restoreFocus(focus);
    scriptsEl.scrollTop = scrollTop;
    const grew = bannersEl.offsetHeight - bannersHeight;
    if (grew !== 0 && listShown && holdRows) keepListInPlace(grew, scrollTop, listHeight, scrolling);
    // The anchor is kept in place in the list, which moved by `grew`.
    if (anchor && !holdRows) anchor.top += grew;
    if (anchor) restoreAnchor(anchor);
    listShown = scriptsEl.querySelector('.row') !== null;
    // An open versions menu follows its row's new button, and shows
    // the copies as they are now.
    const key = versionMenuKey();
    if (key) {
      const btn = scriptsEl.querySelector<HTMLButtonElement>(`.row[data-script-id="${CSS.escape(key)}"] button.versions-btn`);
      updateVersionMenu(btn, btn && v ? versionMenuModel(v, key) : null, VERSION_MENU_ACTIONS);
    }
  }
}

// The redraw replaces every row and collection heading, which would
// drop keyboard focus on <body> whenever the popup redraws, such as
// from a toggle's storage write arriving after the user moved on.
// Focus goes back to the same control in the new copy: same row or
// heading, and the same place among its controls with that tag and
// those classes (a row's menu commands are all alike).
interface FocusedControl { holder: string; selector: string; index: number }

function focusedControl(): FocusedControl | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !scriptsEl.contains(active)) return null;
  const owner = active.closest<HTMLElement>('.row[data-script-id], .group-head[data-collection-id]');
  if (!owner) return null;
  const holder = owner.classList.contains('row')
    ? `.row[data-script-id="${CSS.escape(owner.dataset.scriptId!)}"]`
    : `.group-head[data-collection-id="${CSS.escape(owner.dataset.collectionId!)}"]`;
  const classes = [...active.classList].map((c) => `.${CSS.escape(c)}`).join('');
  const selector = `${active.tagName.toLowerCase()}${classes}`;
  const index = [...owner.querySelectorAll(selector)].indexOf(active);
  return { holder, selector, index };
}

function restoreFocus(f: FocusedControl | null): void {
  if (!f) return;
  const active = document.activeElement;
  // Focus moved on to something the redraw kept.
  if (active && active !== document.body && active.isConnected) return;
  const owner = scriptsEl.querySelector(f.holder);
  owner?.querySelectorAll<HTMLElement>(f.selector)[f.index]?.focus({ preventScroll: true });
}

// The redraw replaces every row, which leaves Chrome's own scroll
// anchoring nothing to hold on to. So it is done here: the row or
// collection heading at the top of the list's view stays where it was
// on screen. Otherwise a row above it changing height (a command list
// coming or going after a reload, a pill rewrapping its name) would
// move everything in view.
interface Anchor { key: string; top: number }

function topAnchor(): Anchor | null {
  const listTop = scriptsEl.getBoundingClientRect().top;
  for (const e of scriptsEl.querySelectorAll('.row, .group-head')) {
    // A heading stuck to the top (its group's rows scrolled under it)
    // stays put whatever the scroll, so it can't anchor it.
    if (e.classList.contains('group-head') && e.parentElement!.getBoundingClientRect().top < listTop) continue;
    const r = e.getBoundingClientRect();
    if (r.bottom > listTop) return { key: anchorKey(e), top: r.top };
  }
  return null;
}

function restoreAnchor(anchor: Anchor): void {
  for (const e of scriptsEl.querySelectorAll('.row, .group-head')) {
    if (anchorKey(e) !== anchor.key) continue;
    scriptsEl.scrollTop += e.getBoundingClientRect().top - anchor.top;
    return;
  }
}

function anchorKey(e: Element): string {
  const script = e.getAttribute('data-script-id');
  return script ? `script:${script}` : `collection:${e.getAttribute('data-collection-id') ?? ''}`;
}

// A banner appeared above the list while the popup was open (the
// reload banner, after a toggle). Keep the rows where they were, so the
// one just clicked stays under the pointer: the banner covers the top
// of the list's view rather than pushing it down.
// - Already scrolling, the popup is at its full height and the list
//   just got shorter: scroll it on by the banner's height.
// - Not scrolling, pin the list to its old height less the banner's,
//   scrolled down by that much. Scrolling back up grows the popup
//   instead (`growPinnedList`), and the pin goes once the top is back.
// - Not when the banner would hide more than it leaves: then the popup
//   just grows.
// The banner going (ticking the box back, say) undoes this: the list
// scrolls back by as much, and a pinned one grows into the space.
// The list has no padding or border, so its heights are its content's.
function keepListInPlace(grew: number, scrollTop: number, listHeight: number, scrolling: boolean): void {
  const pinned = scriptsEl.style.maxHeight !== '';
  if (grew < 0 && pinned) {
    scriptsEl.style.maxHeight = `${listHeight - grew}px`;
  } else if (grew > 0 && !scrolling) {
    if (listHeight - grew < grew) return;
    scriptsEl.style.maxHeight = `${listHeight - grew}px`;
  } else if (!scrolling) {
    return;
  }
  // The new height can bring a scrollbar in or take it away. Fit the
  // gutter to it now, not when the observer below runs: until then the
  // rows lay out with both, a heading can rewrap a line taller, and
  // `growPinnedList` would keep that height.
  fitGutter();
  scriptsEl.scrollTop = scrollTop + grew;
  growPinnedList();
}

// Only grows: rows added while pinned (a command list opened, say) are
// scrolled to as usual, without the popup shrinking.
function growPinnedList(): void {
  if (!scriptsEl.style.maxHeight) return;
  if (scriptsEl.scrollTop <= 0) unpinList();
  else {
    const height = Math.max(parseFloat(scriptsEl.style.maxHeight), scriptsEl.scrollHeight - scriptsEl.scrollTop);
    scriptsEl.style.maxHeight = `${height}px`;
  }
}

function unpinList(): void {
  scriptsEl.style.maxHeight = '';
}

scriptsEl.addEventListener('scroll', growPinnedList);

// The popup is always wider by a scrollbar (see popup.html). Without
// one, the rows pad that strip (`--gutter`); with one, the scrollbar
// fills it. Either way the rows keep their width and don't rewrap. The
// list's content box changes width as a scrollbar comes or goes, which
// the observer sees before the frame is painted.
const scrollbarWidth = measureScrollbar();
document.body.style.setProperty('--scrollbar-width', `${scrollbarWidth}px`);
// `--gutter` is set on the body rather than the list, so the header's
// ⋯ can line up with the rows' ⋯ (see popup.html). It is set before
// the first frame too, so the first frame needs no fix-up.
// Later, when a scrollbar comes or goes, the frame lays out once with
// both scrollbar and gutter; a row can rewrap, and the observer's fix
// resizes the list again in the same frame. Chrome reports that as a
// ResizeObserver loop error, which is harmless and kept out of the
// Errors panel.
document.body.style.setProperty('--gutter', `${scrollbarWidth}px`);
ignoreResizeObserverLoopErrors();
function fitGutter(): void {
  const scrolling = scriptsEl.offsetWidth > scriptsEl.clientWidth;
  document.body.style.setProperty('--gutter', scrolling ? '0px' : `${scrollbarWidth}px`);
}
new ResizeObserver(fitGutter).observe(scriptsEl);

// At a fractional scale (`devicePixelRatio` 1.359375, say), a popup
// of whole CSS px can end partway through a screen pixel: 223px is
// 303.14 screen rows. Chrome shows only the whole rows (303, which
// `visualViewport` reports), but places the fixed border overlay as if
// the page went on to the next whole row (304). Its bottom line then
// falls in the row that isn't shown. So the overlay ends short by the
// rows not shown (none at a whole-number scale). Chrome resizes the
// popup as its content changes, which fires `resize`.
// - The small epsilon keeps float error from rounding up a product
//   that should be whole (200 * 1.1 is 220.00000000000003).
// - At most one screen pixel: anything more (a page scrollbar or pinch
//   zoom in a tab, where `visualViewport` is smaller for other
//   reasons) isn't this rounding.
function trimEdges(): void {
  const dpr = window.devicePixelRatio;
  const trim = (laid: number, shown: number) => {
    const rows = Math.ceil(laid * dpr - 1e-6) - Math.round(shown * dpr);
    return `${Math.min(Math.max(rows, 0), 1) / dpr}px`;
  };
  document.body.style.setProperty('--edge-trim-x', trim(window.innerWidth, visualViewport!.width));
  document.body.style.setProperty('--edge-trim-y', trim(window.innerHeight, visualViewport!.height));
}
trimEdges();
window.addEventListener('resize', trimEdges);

// The same as page-top.ts has, kept here so the popup loads one file less.
function measureScrollbar(): number {
  const probe = el('div', { style: 'position: absolute; visibility: hidden; overflow: scroll; width: 100px' });
  document.body.append(probe);
  const width = probe.offsetWidth - probe.clientWidth;
  probe.remove();
  return width;
}

function draw(v: PopupView | null): void {
  bannersEl.replaceChildren();
  scriptsEl.replaceChildren();
  document.body.dataset.ready = 'true';
  const scriptsOff = v?.scriptsOff === true;
  document.body.classList.toggle('scripts-off', scriptsOff);
  scriptsSwitch.hidden = v === null;
  scriptsSwitch.checked = !scriptsOff;
  const blocked = v?.scriptsBlocked === true;
  scriptsSwitch.disabled = blocked;
  scriptsSwitch.title = blocked ? SCRIPTS_BLOCKED_HEADING : scriptsOff ? TURN_ON_ALL_TITLE : TURN_OFF_ALL_TITLE;
  // On every page, as the switch is.
  if (blocked) {
    // Alone: nothing else the popup could show matters until it's fixed.
    bannersEl.append(el('div', { class: 'banner-row user-scripts-off scripts-blocked' },
      el('span', {}, el('strong', {}, SCRIPTS_BLOCKED_HEADING), SCRIPTS_BLOCKED_DETAIL)));
    return;
  }
  if (scriptsOff) {
    const turnOn = el('button', { type: 'button' }, 'Turn on');
    turnOn.addEventListener('click', () => quietly(setEnabled('all', '', true)));
    bannersEl.append(el('div', { class: 'banner-row scripts-off' }, el('span', {}, SCRIPTS_OFF_HEADING), turnOn));
  }
  // On every page: it's why no page runs scripts.
  if (userScriptsOff) {
    bannersEl.append(el('div', { class: 'banner-row user-scripts-off' },
      el('span', {}, el('strong', {}, USER_SCRIPTS_OFF_HEADING), userScriptsFixLine('span'))));
  }
  if (!v || !v.injectable) {
    scriptsEl.append(el('div', { class: 'empty-page' }, POPUP_NOT_INJECTABLE));
    return;
  }
  if (v.smDev) bannersEl.append(el('div', { class: 'banner-row sm-dev' }, el('span', {}, SM_DEV_CONTROL_LABEL)));
  // Not while user scripts are off: that banner explains the page.
  if (v.noMessaging && !userScriptsOff) {
    const reload = el('button', { type: 'button' }, 'Reload');
    reload.addEventListener('click', () => quietly(reloadPlain()));
    const reopen = el('button', { type: 'button' }, 'Open in new tab');
    reopen.addEventListener('click', () => quietly(openInNewTab()));
    bannersEl.append(el('div', { class: 'banner-row no-messaging' },
      el('span', {}, el('strong', {}, TAB_NO_MESSAGING_HEADING), TAB_NO_MESSAGING_DETAIL),
      el('div', { class: 'actions' }, reload, reopen)));
  }
  // Not while user scripts are off: a reload wouldn't run them. Once
  // they're on again, a page that loaded meanwhile asks for a reload
  // (UNTRACKED).
  if (v.banner && !userScriptsOff) {
    const reload = el('button', { type: 'button' }, 'Reload');
    reload.addEventListener('click', () => quietly(reloadPlain()));
    bannersEl.append(el('div', { class: 'banner-row reload' }, el('span', {}, v.banner), reload));
  }
  const groups = arrange(v);
  if (groups.length === 0) {
    scriptsEl.append(el('div', { class: 'empty-page' }, POPUP_NO_SCRIPTS));
    return;
  }
  for (const group of groups) {
    const section = el('section', { class: 'group', 'data-collection-id': group.collection.id }, groupHead(group));
    for (const row of group.rows) section.append(scriptRow(row, group));
    scriptsEl.append(section);
  }
}

// ---------- A layout that stays put ----------
//
// Where each row sits (collection group, order) and the groups' order
// are fixed by the first view, and kept for as long as the popup is
// open. The view puts enabled collections first, so turning one off or
// on would otherwise move its group, and a row could leave the pointer.
// Reopening the popup sorts afresh, and so does a reload started here
// (`resetLayout`): the page starts over, so its rows do too.
//
// The worker is sent every id placed here (`keepIds`), so a placed row
// keeps being listed even when another copy of its script becomes the
// one the identity rule would pick.

interface PlacedGroup { collectionId: string; ids: string[] }
let layout: PlacedGroup[] | null = null;
// The URL the layout was placed for. On another URL (the page
// navigated) it's another page's layout, and is placed afresh.
let layoutUrl: string | null = null;

// Place the rows afresh on the next view, as on opening the popup.
function resetLayout(): void {
  layout = null;
}

function layoutIds(): string[] {
  return (layout ?? []).flatMap((g) => g.ids);
}

function arrange(v: PopupView): PopupGroup[] {
  // Where the view would put each row now.
  const fresh = new Map<string, { row: PopupRow; collectionId: string }>();
  for (const g of v.groups) for (const row of g.rows) fresh.set(row.id, { row, collectionId: g.collection.id });
  if (layoutUrl !== v.url) {
    layout = null;
    layoutUrl = v.url;
  }
  if (!layout) {
    layout = v.groups.map((g) => ({ collectionId: g.collection.id, ids: g.rows.map((r) => r.id) }));
  } else {
    // A row whose collection changed (the script moved) leaves its old
    // group; then anything not placed yet goes at the end of its group,
    // or in a new group at the end, above the removed scripts' group.
    const placed = new Set<string>();
    for (const g of layout) {
      g.ids = g.ids.filter((id) => {
        const now = fresh.get(id);
        return !now || now.collectionId === g.collectionId;
      });
      for (const id of g.ids) placed.add(id);
    }
    for (const [id, info] of fresh) {
      if (placed.has(id)) continue;
      let group = layout.find((g) => g.collectionId === info.collectionId);
      if (!group) {
        group = { collectionId: info.collectionId, ids: [] };
        const removedAt = layout.findIndex((g) => g.collectionId === REMOVED_GROUP_ID);
        layout.splice(removedAt < 0 ? layout.length : removedAt, 0, group);
      }
      group.ids.push(id);
    }
  }
  const collections = new Map(v.collections.map((c) => [c.id, c]));
  return layout
    .map((g) => ({
      collection: collections.get(g.collectionId)!,
      // A row the view no longer has (its script was deleted) drops out.
      rows: g.ids.map((id) => fresh.get(id)?.row).filter((r): r is PopupRow => r !== undefined),
    }))
    .filter((g) => g.collection !== undefined && g.rows.length > 0);
}

// A pill whose click reloads the page, as the banner's Reload does.
function reloadPill(row: PopupRow, status: PopupStatus): HTMLElement {
  const pill = el('button', {
    type: 'button',
    class: `pill ${PILL_CLASSES[status]}`,
    title: row.tooltip ?? '',
    'data-status': status,
  }, POPUP_STATUS_LABELS[status]);
  pill.addEventListener('click', () => quietly(reloadPlain()));
  return pill;
}

function groupHead(group: PopupGroup): HTMLElement {
  const c = group.collection;
  // Scripts removed since the page loaded: a plain heading, with no
  // collection to open or toggle.
  if (c.id === REMOVED_GROUP_ID) {
    return el('div', { class: 'group-head', 'data-collection-id': c.id },
      el('span', { class: 'group-title' }, el('span', { class: 'collection-name' }, c.name)));
  }
  const hash = collectionAnchorId(c.id);
  const name = el('a', {
    class: 'collection-name', href: namedPageUrl('collections', hash), target: '_blank',
    title: 'Open collection',
  }, c.name);
  onOpenClick(name, namedPageUrl('collections', hash), () => openNamedTab('collections', { hash }).then(closeSoon));
  const off = !c.enabled || c.switchedOff === true;
  const menuBtn = moreMenuButton('Collection actions');
  menuBtn.addEventListener('click', () => openMenu(menuBtn, [
    namedPageItem('Collection details', 'collections', hash),
    namedPageItem('Collection options', 'collections', EDIT_COLLECTION_HASH_PREFIX + c.id),
  ]));
  // The collection's own switch. It stays usable while the global
  // switch is off, and shows what the collection will do once that is
  // back on. Exclusive, as the collections page's (Ctrl/Cmd-click opts
  // out).
  const toggle = makeSwitch(c.enabled, {
    small: true,
    title: c.switchedOff ? `${COLLECTION_SWITCH_TITLE}\n${COLLECTION_ALL_OFF_HINT}` : COLLECTION_SWITCH_TITLE,
  });
  toggle.classList.add('collection-switch');
  const takeSolo = watchSoloModifier(toggle);
  toggle.addEventListener('change', () => quietly(setEnabled('collection', c.id, toggle.checked, takeSolo())));
  // The name and bubble share one inline box, so a name that wraps
  // keeps the bubble right after its last word.
  const title = el('span', { class: 'group-title' }, name, ' ', makeCollectionTypeBubble(c.path));
  return el('div', { class: 'group-head' + (off ? ' off' : ''), 'data-collection-id': c.id },
    toggle, title, menuBtn);
}

const PILL_CLASSES: Record<PopupStatus, string> = {
  OK: 'ok', ERROR: 'error', REJECTED: 'rejected', RELOAD: 'reload', MISSING: 'missing',
  UNEXPECTED: 'unexpected', NOT_LOADED: 'not-loaded', UNTRACKED: 'untracked', PENDING: 'pending', STILL_RUNNING: 'still-running',
  WARNING: 'warning', INVALID: 'invalid', NOT_RUN: 'not-run',
};

function scriptRow(row: PopupRow, group: PopupGroup): HTMLElement {
  if (group.collection.id === REMOVED_GROUP_ID) return removedRow(row);
  const boxTitle = group.collection.enabled && group.collection.switchedOff && !row.manual
    ? `${ENABLE_TITLE}\n${SCRIPT_ALL_OFF_HINT}`
    : enableTitle(row.otherCopies, !group.collection.enabled);
  const box = el('input', { type: 'checkbox', title: boxTitle }) as HTMLInputElement;
  box.checked = row.checked;
  // Exclusive, as everywhere: turning it on turns the script's other
  // active copies off, unless Ctrl/Cmd-clicked.
  const takeSolo = watchSoloModifier(box);
  box.addEventListener('change', () => quietly(setEnabled('script', row.id, box.checked, takeSolo())));

  const name = el('a', { class: 'script-name', href: viewerUrl(row.id), target: '_blank', title: 'Open the script page' }, row.name);
  onOpenClick(name, viewerUrl(row.id), () => openScriptTab(row.id).then(closeSoon));

  const main = el('div', { class: 'row-main' }, box, name);
  // A fixed slot, so the pills line up whether or not a row has the
  // versions button.
  const slot = el('span', { class: 'versions-slot' });
  const copies = view?.versions?.[row.id];
  if (copies && view) {
    const btn = versionsButton(copies.length, row.name);
    const shown = view;
    btn.addEventListener('click', () =>
      openVersionMenu(btn, row.id, versionMenuModel(shown, row.id)!, VERSION_MENU_ACTIONS));
    slot.append(btn);
  }
  main.append(slot);
  if (row.status === 'PENDING' || row.status === 'UNTRACKED') {
    // Reload to run, or Reload: a click does just that.
    main.append(reloadPill(row, row.status));
  } else if (row.status) {
    const pill = el('a', {
      class: `pill ${PILL_CLASSES[row.status]}`,
      href: viewerUrl(row.id, 'log'),
      target: '_blank',
      title: row.tooltip ?? '',
      'data-status': row.status,
    }, POPUP_STATUS_LABELS[row.status]);
    onOpenClick(pill, viewerUrl(row.id, 'log'), () => openScriptTab(row.id, 'log').then(closeSoon));
    main.append(pill);
  } else if (copies) {
    // No pill: an empty one's width, so the versions button stays in
    // its column.
    main.append(el('span', { class: 'pill-spacer' }));
  }
  const menuBtn = moreMenuButton('Script actions');
  const inactiveTitle = row.checked && group.collection.enabled && group.collection.switchedOff
    ? ALL_OFF_RELOAD_TITLE : INACTIVE_RELOAD_TITLE;
  // Not for a manual script: no reload runs it, so running it alone or
  // keeping it out is nothing.
  const perScriptReload = view?.perScriptReload === true && !row.manual;
  menuBtn.addEventListener('click', () => openMenu(menuBtn, [
    scriptPageItem('Script details', row.id),
    scriptPageItem('Script log', row.id, 'log'),
    { separator: true, hidden: !perScriptReload },
    // Grayed for a script that won't run (its box, its collection or
    // script injection is off): running it alone or keeping it out would
    // do nothing.
    {
      label: 'Reload page with only this script', run: () => reloadTab({ kind: 'only', scriptId: row.id }),
      hidden: !perScriptReload, disabled: !row.active, title: row.active ? undefined : inactiveTitle,
    },
    {
      label: 'Reload page without this script', run: () => reloadTab({ kind: 'without', scriptId: row.id }),
      hidden: !perScriptReload, disabled: !row.active, title: row.active ? undefined : inactiveTitle,
    },
  ]));
  main.append(menuBtn);

  const held = !group.collection.enabled || (group.collection.switchedOff === true && !row.manual);
  const cls = 'row' + (row.active ? '' : ' off') + (row.checked && held ? ' muted' : '');
  const out = el('div', { class: cls, 'data-script-id': row.id }, main);
  // Independent facts (the copy's version, where it ran in iframes), so
  // a line each.
  for (const line of row.lines) out.append(el('div', { class: 'row-line' }, line));
  if (row.commands.length > 0 || row.runnable) out.append(commandList(row));
  return out;
}

// The versions menu for row `id`: its copies, under the collections
// the popup knows, with this tab's status for each copy the popup
// lists (and Invalid for one that failed to load).
function versionMenuModel(v: PopupView, id: string): VersionMenuModel | null {
  const copies = v.versions?.[id];
  if (!copies) return null;
  const rows = new Map<string, PopupRow>();
  for (const g of v.groups) {
    for (const r of g.rows) rows.set(r.id, r);
  }
  const name = rows.get(id)?.name ?? '';
  return {
    scriptName: name,
    copies,
    collections: v.collections
      .filter((c) => c.id !== REMOVED_GROUP_ID)
      .map((c) => ({ id: c.id, name: c.name, path: c.path, enabled: c.enabled })),
    pillFor: (copy) => versionPill(rows.get(copy.id), copy),
  };
}

// A copy's pill in the versions menu. The pill opens the copy's Log
// tab, so a Reload to run pill's tooltip takes the log hint instead of
// the reload one.
function versionPill(row: PopupRow | undefined, copy: VersionCopy): VersionPill | null {
  const status: PopupStatus | null = row?.status ?? (copy.invalid !== undefined ? 'INVALID' : null);
  if (!status) return null;
  let text = row?.tooltip ?? null;
  if (text) {
    const cut = text.lastIndexOf('\n');
    if (cut >= 0) text = text.slice(0, cut);
  } else {
    text = status === 'INVALID' && copy.invalid
      ? `${POPUP_STATUS_TOOLTIPS.INVALID}: ${copy.invalid}` : POPUP_STATUS_TOOLTIPS[status];
  }
  return {
    label: POPUP_STATUS_LABELS[status],
    className: `pill ${PILL_CLASSES[status]}`,
    title: `${text}\n${POPUP_PILL_CLICK_HINT}`,
  };
}

const VERSION_MENU_ACTIONS: VersionMenuActions = {
  setEnabled: (id, enabled, solo) => setEnabled('script', id, enabled, solo, true),
  wireLink(a, link) {
    a.target = '_blank';
    if (link.kind === 'collection') {
      const hash = collectionAnchorId(link.id);
      a.href = namedPageUrl('collections', hash);
      onOpenClick(a, a.href, () => openNamedTab('collections', { hash }).then(closeSoon));
    } else {
      const tab = link.kind === 'log' ? 'log' : undefined;
      onOpenClick(a, a.href, () => openScriptTab(link.id, tab).then(closeSoon));
    }
  },
};

// A script removed since the page loaded that still runs in it: its
// name, status and menu commands, with nothing to toggle or open.
function removedRow(row: PopupRow): HTMLElement {
  const main = el('div', { class: 'row-main' }, el('span', { class: 'script-name' }, row.name));
  if (row.status) {
    main.append(el('span', {
      class: `pill ${PILL_CLASSES[row.status]}`, title: row.tooltip ?? '', 'data-status': row.status,
    }, POPUP_STATUS_LABELS[row.status]));
  }
  // No ⋯ menu, but its space, so the pill lines up with the other rows'.
  const menuSpace = moreMenuButton('');
  menuSpace.classList.add('menu-space');
  main.append(menuSpace);
  const out = el('div', { class: 'row off', 'data-script-id': row.id }, main);
  if (row.commands.length > 0) out.append(commandList(row));
  return out;
}

function commandList(row: PopupRow): HTMLElement {
  const list = el('div', { class: 'commands' });
  // A manual script's own item comes first, and never folds away with
  // the script's commands.
  if (row.runnable) {
    const run = el('button', { type: 'button', class: 'command run-script' }, POPUP_RUN_SCRIPT_LABEL);
    run.addEventListener('click', () => quietly(runScript(row.id)));
    list.append(run);
  }
  if (row.commands.length === 0) return list;
  const long = row.commands.length > COMMANDS_SHOWN_OPEN;
  const open = commandsOpen.get(row.id) ?? view?.commandsOpen?.[row.id] ?? !long;
  if (long) {
    const toggle = el('button', { type: 'button', class: 'disclose', 'aria-expanded': String(open) },
      open ? '▾ Hide commands' : `▸ ${row.commands.length} commands`);
    toggle.addEventListener('click', () => {
      commandsOpen.set(row.id, !open);
      render(view);
      if (tabId !== null) {
        const req: PopupSetCommandsOpenRequest = {
          type: POPUP_SET_COMMANDS_OPEN_MESSAGE, tabId, scriptId: row.id, open: !open,
        };
        quietly(chrome.runtime.sendMessage(req));
      }
    });
    list.append(toggle);
  }
  if (!open) return list;
  for (const cmd of row.commands) {
    const btn = el('button', { type: 'button', class: 'command' }, cmd.name);
    btn.addEventListener('click', () => quietly(runCommand(row.id, cmd.commandId, cmd.documentId)));
    list.append(btn);
  }
  return list;
}

// How a click on something that opens a page opens it (`openHow` in
// src/extension/page-links.ts). In the popup:
// - plain: `openPlain`, then the popup closes;
// - background: the popup (and any menu) stays open, to open several
//   pages in a row;
// - tab, window: the popup closes, since they leave it behind.
// Handled here even on links: Chrome closes a real popup when a link
// opens a tab its own way.
//
// Wire `target` to open `url` by the click's gesture. `openPlain`
// defaults to a plain new tab. Each closes the popup only once the page
// is open: closing it ends this page, and an open still in flight with
// it. The middle button fires `auxclick`, not `click`.
function onOpenClick(
  target: HTMLElement, url: string,
  openPlain: () => Promise<unknown> = () => openExtensionTab(url).then(closeSoon),
  onOpened?: (how: OpenHow) => void,
): void {
  const handle = (ev: MouseEvent): void => {
    const how = openHow(ev);
    if (!how) return;
    ev.preventDefault();
    onOpened?.(how);
    if (how === 'plain') quietly(openPlain());
    else if (how === 'background') quietly(openBackgroundTab(url));
    else if (how === 'tab') quietly(openExtensionTab(url).then(closeSoon));
    else quietly(openExtensionWindow(url).then(closeSoon));
  };
  target.addEventListener('click', handle);
  target.addEventListener('auxclick', handle);
  stopAutoscroll(target);
}

// ---------- Actions ----------

async function reloadPlain(): Promise<void> {
  if (tabId === null) return;
  resetLayout();
  await chrome.tabs.reload(tabId);
}

// The page's URL in a new tab just to its right: the fix for a tab that
// can't message SourceMonkey when a reload doesn't help.
async function openInNewTab(): Promise<void> {
  if (tabId === null) return;
  const tab = await chrome.tabs.get(tabId);
  if (!tab.url) return;
  await chrome.tabs.create({ url: tab.url, windowId: tab.windowId, index: tab.index + 1, openerTabId: tabId });
}

async function reloadTab(mode: ReloadMode): Promise<void> {
  if (tabId === null) return;
  // A reload without one script keeps the layout, so that script stays
  // in Enabled, shown as not loaded, where it was clicked.
  if (mode.kind !== 'without') resetLayout();
  const req: PopupReloadRequest = { type: POPUP_RELOAD_MESSAGE, tabId, mode };
  await chrome.runtime.sendMessage(req);
}

async function runCommand(scriptId: string, commandId: string, documentId?: string): Promise<void> {
  if (tabId === null) return;
  const req: PopupCommandRequest = {
    type: POPUP_COMMAND_MESSAGE, tabId, scriptId, commandId, ...(documentId ? { documentId } : {}),
  };
  await chrome.runtime.sendMessage(req);
  closeSoon();
}

// Run a manual script. The popup stays open, so the row's status and
// any commands the run registers show up as they arrive.
async function runScript(scriptId: string): Promise<void> {
  if (tabId === null) return;
  const req: PopupRunScriptRequest = { type: POPUP_RUN_SCRIPT_MESSAGE, tabId, scriptId };
  await chrome.runtime.sendMessage(req);
}

// Ticks a script's or collection's box. The worker writes the row, and
// the storage change redraws the popup. When the write fails nothing
// changes, so the view would match the one drawn and be skipped: forget
// it, so the redraw puts the box back as stored.
// `solo`: Ctrl/Cmd-clicked, so other copies are left alone
// (docs/script-enablement.md).
async function setEnabled(
  target: PopupSetEnabledRequest['target'], id: string, enabled: boolean, solo = false, fromVersions = false,
): Promise<void> {
  const req: PopupSetEnabledRequest = {
    type: POPUP_SET_ENABLED_MESSAGE, target, id, enabled, solo, ...(fromVersions ? { fromVersions } : {}),
  };
  const reply = (await chrome.runtime.sendMessage(req)) as { ok?: boolean } | null;
  if (reply?.ok !== true) {
    drawnJson = null;
    await refresh();
  } else if (target === 'all') {
    // The switch, banner and row statuses all change: drawn now,
    // rather than when the worker's change report arrives.
    holdRows = false;
    try {
      await refresh();
    } finally {
      holdRows = true;
    }
  }
}

// An on/off switch: a checkbox with role="switch", drawn by `.switch`
// in styles.css. The collections page draws its own the same way.
function makeSwitch(checked: boolean, opts: { small?: boolean; title?: string } = {}): HTMLInputElement {
  const box = el('input', { type: 'checkbox', class: opts.small ? 'switch small' : 'switch', role: 'switch' }) as HTMLInputElement;
  box.checked = checked;
  if (opts.title) box.title = opts.title;
  return box;
}

// ---------- Menus ----------

// The popup's items: a page item (`url`) opens by any of
// `onOpenClick`'s gestures, and a background open leaves the menu up.
interface MenuItem extends Omit<SharedMenuItem, 'run'> {
  run?: () => Promise<unknown>;
  // The page `run` opens, for the other ways to open it (`onOpenClick`).
  url?: string;
}

// Menu items that open a script's viewer page, by any of
// `onOpenClick`'s gestures.
function scriptPageItem(label: string, scriptId: string, tab?: 'log'): MenuItem {
  return { label, run: () => openScriptTab(scriptId, tab).then(closeSoon), url: viewerUrl(scriptId, tab) };
}

function namedPageItem(label: string, page: NamedPage, hash?: string): MenuItem {
  return { label, run: () => openNamedTab(page, { hash }).then(closeSoon), url: namedPageUrl(page, hash) };
}

function openMenu(btn: HTMLButtonElement, items: MenuItem[]): void {
  openSharedMenu(btn, items.map(({ url, run, ...rest }): SharedMenuItem => {
    if (url && run) {
      return { ...rest, wire: (b, close) => onOpenClick(b, url, run, (how) => { if (how !== 'background') close(); }) };
    }
    return { ...rest, ...(run ? { run: () => quietly(run()) } : {}) };
  }));
  growForMenu(btn);
}

// A popup with little in it is shorter than its menus, which would cut one
// off. It grows to hold the menu, and stays that size, as the versions menu
// does it (version-menu.ts). A menu that fits above its button stays there.
function growForMenu(btn: HTMLButtonElement): void {
  const menu = document.querySelector<HTMLElement>('body > .menu');
  if (!menu) return;
  const r = btn.getBoundingClientRect();
  const below = r.bottom + 2;
  const needed = below + menu.offsetHeight + 6;
  // The height is the body's `max-height` in popup.html.
  if (needed <= document.documentElement.clientHeight || r.top - menu.offsetHeight - 2 >= 0 || needed > 590) return;
  menu.style.top = `${below}px`;
  document.body.style.minHeight = `${needed}px`;
}

function el(tag: string, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids);
  return e;
}

// Last, so every module-level binding above is initialized before the
// first render reads it.
quietly(start());
