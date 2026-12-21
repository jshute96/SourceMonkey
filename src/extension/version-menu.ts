// The versions button and the menu it opens: a small green card that
// lists every installed copy of a script, grouped by collection, for
// picking which one is enabled. Shared by the toolbar popup and the
// collections page; each page supplies the copies (version-copies.ts),
// the status pill per copy, and how its links open. Its look is
// `.version-menu` in styles.css. Design: docs/script-identity.md
// ("The versions menu").
//
// A click on a row enables that copy, turns its rivals off
// (`copiesToTurnOffFromVersions`, in the worker) and closes the menu.
// Ctrl/Cmd-click toggles only that copy and leaves the menu open, as
// on the enable checkboxes. The menu closes on a pick, Escape, the
// button again, or a click outside, which also goes through to what
// was clicked (as the ⋯ menus do, more-menu.ts).

import { makeCollectionTypeBubble, COLLECTION_OFF_TITLE } from './collection-display.js';
import { renderGlyph } from './glyph.js';
import { viewerUrl } from '../script-display.js';
import type { VersionCopy, VersionMenuCollection } from './version-copies.js';

export const VERSIONS_BUTTON_TITLE = 'Choose which version to enable';
export const VERSION_MENU_TITLE = 'Enable another version';
const OPEN_SCRIPT_TITLE = 'Open script page';
const POPUP_MAX_HEIGHT = 590;

// A copy's status pill. `className` picks its colours: the popup's own
// pill classes, or `.vm-pill.tone-error` from styles.css.
export interface VersionPill {
  label: string;
  className: string;
  title: string;
}

// Where a link in the menu goes.
export type VersionLink =
  | { kind: 'script'; id: string }
  | { kind: 'log'; id: string }
  | { kind: 'collection'; id: string };

export interface VersionMenuModel {
  scriptName: string;
  copies: readonly VersionCopy[];
  // In page order: the groups follow it.
  collections: readonly VersionMenuCollection[];
  // The pill for a copy, or null for one with nothing to report.
  pillFor(copy: VersionCopy): VersionPill | null;
}

export interface VersionMenuActions {
  // Turn a copy on or off. `solo`: change only that copy.
  setEnabled(id: string, enabled: boolean, solo: boolean): Promise<unknown>;
  // Make a link open its target the page's way. The menu has already
  // set an `href` (the script page, its Log tab, or the collections
  // page at that collection), which a page may replace.
  wireLink(a: HTMLAnchorElement, link: VersionLink): void;
}

// The button that opens the menu: a layers glyph and the number of
// copies, the copy itself included. `aria-expanded` shows its open
// state.
export function versionsButton(count: number, scriptName: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'versions-btn';
  b.title = VERSIONS_BUTTON_TITLE;
  b.setAttribute('aria-label', `Choose which version of ${scriptName} to enable, ${count} versions`);
  b.setAttribute('aria-haspopup', 'menu');
  b.setAttribute('aria-expanded', 'false');
  b.append(renderGlyph(document, 'sm-layers', 'versions-glyph'));
  const n = document.createElement('span');
  n.className = 'versions-count';
  n.textContent = String(count);
  b.append(n);
  return b;
}

interface OpenMenu {
  el: HTMLElement;
  btn: HTMLButtonElement;
  // Which script's menu this is, so a page that redraws its rows can
  // hand the menu its new button (`updateVersionMenu`).
  key: string;
  model: VersionMenuModel;
  actions: VersionMenuActions;
}

let open: OpenMenu | null = null;
let listening = false;

// The key of the open menu, or null.
export function versionMenuKey(): string | null {
  return open?.key ?? null;
}

// Open the menu for `key` under `btn`, or close it when it is already
// open there.
export function openVersionMenu(
  btn: HTMLButtonElement,
  key: string,
  model: VersionMenuModel,
  actions: VersionMenuActions,
): void {
  listen();
  const wasOpen = open?.btn === btn;
  closeVersionMenu();
  if (wasOpen) return;
  const el = document.createElement('div');
  el.className = 'version-menu';
  el.setAttribute('role', 'menu');
  el.setAttribute('aria-label', `${VERSION_MENU_TITLE} of ${model.scriptName}`);
  el.addEventListener('keydown', onKeyDown);
  document.body.append(el);
  open = { el, btn, key, model, actions };
  draw(open);
  btn.setAttribute('aria-expanded', 'true');
  place(open);
  const rows = rowsOf(el);
  (rows.find((r) => r.getAttribute('aria-checked') === 'true') ?? rows[0])?.focus();
}

// After the page redrew: the open menu's new button and copies. Closes
// the menu when the page has no button for it any more.
export function updateVersionMenu(
  btn: HTMLButtonElement | null,
  model: VersionMenuModel | null,
  actions?: VersionMenuActions,
): void {
  if (!open) return;
  if (!btn || !model) {
    closeVersionMenu();
    return;
  }
  const focusedId = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.vm-row')?.dataset.scriptId;
  open.btn.setAttribute('aria-expanded', 'false');
  open.btn = btn;
  open.model = model;
  if (actions) open.actions = actions;
  btn.setAttribute('aria-expanded', 'true');
  draw(open);
  place(open);
  if (focusedId) rowsOf(open.el).find((r) => r.dataset.scriptId === focusedId)?.focus();
}

export function closeVersionMenu(focusButton = false): void {
  if (!open) return;
  const { el, btn } = open;
  open = null;
  el.remove();
  btn.setAttribute('aria-expanded', 'false');
  document.body.style.removeProperty('min-height');
  if (focusButton && btn.isConnected) btn.focus();
}

function draw(m: OpenMenu): void {
  const { el, model, actions } = m;
  el.replaceChildren();
  el.append(div('vm-title', VERSION_MENU_TITLE));
  // Copies that run (ticked, collection on): the ones a pick turns off.
  const on = new Set(model.collections.filter((c) => c.enabled).map((c) => c.id));
  const running = model.copies.filter((c) => c.enabled && on.has(c.collectionId)).length;
  if (running > 1) {
    el.append(div('vm-note', `${running} versions are enabled. Choosing one turns the others off.`));
  }
  // The copies drawn, by group, and each one's pill, worked out once.
  // With no pills, the rows get no pill column at all, and the
  // locations take its room.
  const groups = model.collections.map((c) => ({
    c,
    copies: model.copies
      .filter((copy) => copy.collectionId === c.id)
      .sort((a, b) => a.location.localeCompare(b.location)),
  }));
  const pills = new Map(groups.flatMap((g) => g.copies).map((copy) => [copy.id, model.pillFor(copy)]));
  const hasPills = [...pills.values()].some((p) => p !== null);
  for (const { c, copies } of groups) {
    if (copies.length === 0) continue;
    const group = div('vm-group' + (c.enabled ? '' : ' off'));
    const head = div('vm-group-head');
    head.setAttribute('role', 'presentation');
    head.append(makeCollectionTypeBubble(c.path));
    const name = document.createElement('a');
    name.className = 'vm-collection-name';
    name.textContent = c.name;
    name.title = 'Open collection';
    actions.wireLink(name, { kind: 'collection', id: c.id });
    head.append(name);
    if (!c.enabled) head.append(span('vm-off-note', COLLECTION_OFF_TITLE));
    group.append(head);
    for (const copy of copies) group.append(row(m, copy, c, hasPills ? pills.get(copy.id) ?? null : undefined));
    el.append(group);
  }
  if (hasPills) sizePillColumn(el);
}

// One width for all the menu's pills, so the locations line up: the
// widest pill's own, or a floor that the short labels share. Only a
// wide label (`REFRESH FAILED`) widens the column. Measured once the
// pills are laid out at their natural widths.
const PILL_MIN_WIDTH = 72;
function sizePillColumn(el: HTMLElement): void {
  el.style.removeProperty('--vm-pill-width');
  // The exact width, rounded up: `offsetWidth` rounds, and a pill a
  // fraction too narrow cuts off its label.
  const widest = Math.max(0, ...[...el.querySelectorAll<HTMLElement>('.vm-pill')].map((p) => p.getBoundingClientRect().width));
  el.style.setProperty('--vm-pill-width', `${Math.max(PILL_MIN_WIDTH, Math.ceil(widest))}px`);
}

// `pill`: the copy's pill, null for none, or undefined when no copy in
// the menu has one and the row gets no slot for it.
function row(
  m: OpenMenu,
  copy: VersionCopy,
  collection: VersionMenuCollection,
  pill: VersionPill | null | undefined,
): HTMLElement {
  const r = div('vm-row' + (copy.enabled ? ' on' : ''));
  r.setAttribute('role', 'menuitemradio');
  r.setAttribute('aria-checked', String(copy.enabled));
  r.tabIndex = -1;
  r.dataset.scriptId = copy.id;
  const version = copy.version ?? 'No version';
  r.setAttribute('aria-label', `${version}, ${collection.name}, ${copy.location}`
    + (collection.enabled ? '' : `. ${COLLECTION_OFF_TITLE}`));

  const check = span('vm-check');
  if (copy.enabled) check.append(renderGlyph(document, 'sm-check', 'vm-check-glyph'));
  r.append(check);
  const v = span('vm-version', version);
  if (!copy.version) v.title = 'This copy declares no @version';
  // A long version is cut off with an ellipsis: then its tooltip gives it
  // whole. Measured on hover, once the menu is laid out.
  else v.addEventListener('mouseenter', () => { v.title = v.scrollWidth > v.clientWidth ? copy.version! : ''; });
  r.append(v);
  const loc = span('vm-location', copy.location);
  loc.title = copy.locationTitle;
  r.append(loc);

  if (pill !== undefined) {
    const slot = span('vm-pill-slot');
    if (pill) {
      const a = document.createElement('a');
      a.className = `vm-pill ${pill.className}`;
      a.href = viewerUrl(copy.id, 'log');
      a.textContent = pill.label;
      a.title = pill.title;
      m.actions.wireLink(a, { kind: 'log', id: copy.id });
      slot.append(a);
    }
    r.append(slot);
  }

  const openLink = document.createElement('a');
  openLink.className = 'vm-open';
  openLink.href = viewerUrl(copy.id);
  openLink.title = OPEN_SCRIPT_TITLE;
  openLink.setAttribute('aria-label', OPEN_SCRIPT_TITLE);
  openLink.append(renderGlyph(document, 'sm-open', 'vm-open-glyph'));
  m.actions.wireLink(openLink, { kind: 'script', id: copy.id });
  r.append(openLink);

  r.addEventListener('click', (ev) => {
    // A link inside the row (pill, open icon) does its own thing.
    if ((ev.target as Element | null)?.closest('a')) return;
    pick(copy.id, ev.ctrlKey || ev.metaKey);
  });
  return r;
}

// Pick a copy. Plain: enable it, which turns the others off, and close.
// Solo: toggle only it and stay open, showing the change at once.
function pick(id: string, solo: boolean): void {
  const m = open;
  if (!m) return;
  const copy = m.model.copies.find((c) => c.id === id);
  if (!copy) return;
  if (solo) {
    const enabled = !copy.enabled;
    run(m.actions.setEnabled(id, enabled, true));
    const copies = m.model.copies.map((c) => (c.id === id ? { ...c, enabled } : c));
    updateVersionMenu(m.btn, { ...m.model, copies });
    return;
  }
  // Nothing to change: it's on, and nothing a pick turns off is on
  // (`copiesToTurnOffFromVersions`: from an enabled collection, an
  // active copy; from a disabled one, any ticked copy).
  const on = new Set(m.model.collections.filter((c) => c.enabled).map((c) => c.id));
  const rivals = m.model.copies.some((c) => c.id !== id && c.enabled
    && (!on.has(copy.collectionId) || on.has(c.collectionId)));
  closeVersionMenu(true);
  if (!copy.enabled || rivals) run(m.actions.setEnabled(id, true, false));
}

function run(work: Promise<unknown>): void {
  work.catch((err: unknown) => console.info('[SourceMonkey] version menu action failed:', err));
}

function onKeyDown(ev: KeyboardEvent): void {
  if (!open) return;
  const rows = rowsOf(open.el);
  const current = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.vm-row') ?? null;
  const at = current ? rows.indexOf(current) : -1;
  const focus = (i: number): void => {
    rows[(i + rows.length) % rows.length]?.focus();
    ev.preventDefault();
  };
  if (ev.key === 'ArrowDown') focus(at + 1);
  else if (ev.key === 'ArrowUp') focus(at < 0 ? rows.length - 1 : at - 1);
  else if (ev.key === 'Home') focus(0);
  else if (ev.key === 'End') focus(rows.length - 1);
  else if ((ev.key === 'Enter' || ev.key === ' ') && current && ev.target === current) {
    ev.preventDefault();
    pick(current.dataset.scriptId!, ev.ctrlKey || ev.metaKey);
  } else if (ev.key === 'Tab') {
    ev.preventDefault();
    closeVersionMenu(true);
  }
}

function rowsOf(el: HTMLElement): HTMLElement[] {
  return [...el.querySelectorAll<HTMLElement>('.vm-row')];
}

// Under the button, left-aligned to it and kept inside the window;
// above it when there's no room below. A page that sizes to its
// content (the toolbar popup) grows to hold the menu.
function place(m: OpenMenu): void {
  const { el, btn } = m;
  const doc = document.documentElement;
  const r = btn.getBoundingClientRect();
  const gap = 3;
  const height = el.offsetHeight;
  const left = Math.max(4, Math.min(r.left, doc.clientWidth - el.offsetWidth - 4));
  // Chrome caps a toolbar popup at 600px tall, so the page can grow to
  // about that much to hold the menu, but no further.
  const room = Math.max(doc.clientHeight, POPUP_MAX_HEIGHT);
  let top = r.bottom + gap;
  if (top + height > doc.clientHeight && r.top - gap - height >= 0) top = r.top - gap - height;
  top = Math.max(4, Math.min(top, room - height - 4));
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  // Only ever grown while open, so a reposition on scroll doesn't
  // resize the popup under the pointer.
  const needed = top + height + 6;
  const now = parseFloat(document.body.style.minHeight) || 0;
  if (needed > doc.clientHeight && needed > now) document.body.style.minHeight = `${needed}px`;
}

function listen(): void {
  if (listening) return;
  listening = true;
  // Outside clicks close the menu and still reach what they hit. The
  // button's own click toggles it, through `openVersionMenu`.
  document.addEventListener('click', (ev) => {
    if (!open) return;
    const t = ev.target as Element | null;
    if (t?.closest('.versions-btn') === open.btn) return;
    // Inside the menu. The path, not `contains`: a Ctrl/Cmd-click
    // redraws the rows, which leaves the target detached. A link there
    // opens its target, and the menu closes after.
    if (ev.composedPath().includes(open.el)) {
      if (t?.closest('a')) setTimeout(() => closeVersionMenu(), 0);
      return;
    }
    closeVersionMenu();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && open) {
      closeVersionMenu(true);
      ev.preventDefault();
      ev.stopPropagation();
    }
  }, true);
  // Keep it under its button when what's behind it scrolls.
  document.addEventListener('scroll', (ev) => {
    if (open && !(ev.target instanceof Node && open.el.contains(ev.target))) place(open);
  }, true);
  window.addEventListener('resize', () => { if (open) place(open); });
}

function div(cls: string, text?: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  if (text !== undefined) d.textContent = text;
  return d;
}

function span(cls: string, text?: string): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = cls;
  if (text !== undefined) s.textContent = text;
  return s;
}
