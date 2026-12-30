// The details panel — the `<dl>` of parsed-header fields plus the
// where-did-this-come-from rows — shared by the installed-script
// viewer and the not-yet-installed preview.
//
// The two modes render the same rows from the same code; rows whose
// data a mode doesn't have simply aren't passed in (a preview has no
// Collection or Status; an unparseable file has no header). Row order
// is fixed here so the panel doesn't reshuffle between modes.
//
// What earns a row: the panel is NOT a mirror of the header block.
// The header block is on screen already — the first code tab opens on
// it — so a row that only repeats a tag verbatim is asking the reader
// to look at the same string twice. A row earns its place when it is
//   - identity a reader scans for (Name, Description, Version),
//   - something we resolved or computed that the file doesn't say
//     (Collection, Location, hosting-site page, Size, Status, the
//     upstream version probes), or
//   - a claim worth acting on (Homepage, Match / Include / Exclude,
//     Network access).
// Tags that fail all three — `@author`, `@namespace`, `@run-at`,
// `@icon`, … — stay in the code view where they were written.
//
// `@grant` is the deliberate omission, and the reasoning is specific
// to what our GM surface can actually do:
//   - `GM_xmlhttpRequest` is the API that reaches other origins, and
//     only the hosts its `@connect` lines name, or that the user allowed
//     when asked (`connect-prompt.ts`), get past the page's own origin.
//     The Network access row lists both, so it tells that story more
//     precisely than a grant name would.
//   - Most of the rest act within reach the page already has: styles,
//     elements, menu commands, resources, per-script storage.
//   - `GM_download` and `GM_openInTab` genuinely do reach outside the
//     page and are NOT `@connect`-gated. They are the case this
//     omission trades away; see the TODO note in docs/script-viewer.md.

import { openInNewTabAnchor } from './code-links.js';
import type { ConnectGrants } from './connect-grants.js';
import { makeCopyButton } from './copy-button.js';
import { standInTag, tagLocalFile } from './file-changes.js';
import { locationCell, type LocationRow } from './location-cell.js';
import { PENDING_ONLINE_TOOLTIP, rowTooltip, type DetailsMode } from './details-tooltips.js';
import { matchTargetInfo, sameDirLinkUrl, type MatchTarget } from '../match-targets.js';
import { isConnectAll } from '../gm-connect.js';
import { connectLinkUrl } from '../script-links.js';
import { renderPatternIconInto } from './site-icon.js';
import type { StoredCollection } from './script-store.js';
import type { StoredRequire, StoredResource } from '../external-files.js';
import { isContainerCollection, locationFsPath } from '../file-locations.js';
import {
  appendWithSlashBreaks,
  displayLocation,
  formatBytes,
  logIdScriptNumber,
  stripSriFragment,
  type PreviewSideKind,
} from '../script-display.js';
import { sitePageRow } from './script-sites.js';
import {
  effectiveDisplayName,
  makeCollectionTypeBubble,
  collectionAnchorId,
} from './collection-display.js';
import { openExtensionTab, wireNamedTabLink } from './page-links.js';
import { declaredHomepage, getValue, getValues, type ParsedHeader } from '../userscript-header.js';
import { versionRelation, type VersionRelation } from '../version-compare.js';
import { probeLabel, withoutRepeatedUpdateProbe, type VersionProbe } from '../version-probe.js';

// What an install preview calls its download: the line over its
// details panel here, and its side's Collection value on the compare
// page. A download that fails validation can't be installed at all.
export const DOWNLOADED_VERSION_LABEL = 'Downloaded version (not installed yet)';
const DOWNLOADED_INVALID_LABEL = 'Downloaded version (can\'t be installed)';

// What a newer copy the script page names is called, by kind: the
// labels of the `Version on disk` / `Version at URL` rows, and for a
// probed URL its version row's label with the URL's header named. The
// compare page labels its preview side with these when DIFF on one of
// those rows opened it.
export const PREVIEW_SIDE_LABELS: Readonly<Record<PreviewSideKind, string>> = {
  disk: 'Version on disk',
  online: 'Version at URL',
  update: 'Version at update URL',
  download: 'Version at download URL',
};

export interface DetailsModel {
  header: ParsedHeader | null;
  // Which viewer is rendering. Only the label tooltips read it — a
  // preview has nothing installed, so a few rows describe themselves
  // differently there. Defaults to 'installed'.
  mode?: DetailsMode;
  // Loaded `@require` / `@resource` entries, when the caller has them.
  // Only their byte counts are used, to qualify the Size row: the
  // script's own size understates what a page pays to run it when the
  // script pulls in a jQuery. What each declaration IS stays in the
  // code view, where every require and resource has its own tab.
  //
  // A preview passes what its parse check resolved; an installed script
  // passes its stored rows; an unparsed file passes neither and the Size
  // row shows only the script's own bytes.
  files?: {
    requires?: readonly StoredRequire[];
    resources?: readonly StoredResource[];
    // The files are snapshots sm-dev pushed with a scratch script, not
    // files a refresh rereads.
    pushed?: boolean;
  };
  // Where the script itself was loaded from. Only the Match / Include /
  // Exclude rows read it: a pattern that names no site can still be
  // linked when it points into the script's own directory (see
  // `sameDirLinkUrl`). Distinct from `location.href`, which for a
  // github collection is the blob *page*, not the file.
  scriptUrl?: string;
  // A preview of a script that already has installed copies: the panel
  // opens with a line naming it as the download, and its Version and
  // Location values take the compare page's green for the new side.
  // Without it, the panel could read as one of the copies in the table
  // above. `invalid`: the download failed validation.
  downloaded?: 'installable' | 'invalid';
  // Installed scripts only.
  logId?: string;
  collection?: StoredCollection | null;
  // Appended to the right of the Collection row's display name — the
  // viewer's Move control. A node rather than a flag so the details
  // renderer stays free of store calls; the caller owns the behavior.
  collectionTrailing?: Node;
  status?: Node;
  location?: LocationRow;
  size?: string;
  // What the script's upstream `@updateURL` / `@downloadURL` last
  // claimed, when those point somewhere we don't load from. Rendered
  // directly under the Version row so "what we run" and "what's
  // published" read together. A preview passes nothing — it hasn't been
  // probed, and inventing a row would imply we had checked.
  versionProbes?: readonly VersionProbe[];
  // A newer copy an Update would load: the edited file on disk, or a
  // copy found at the script's URL while automatic updates are off.
  // Rendered under the Version row, with DIFF and Update buttons.
  pendingVersion?: PendingVersion;
  // The buttons on the version rows above. Without them, the rows show
  // only their values.
  versionActions?: VersionRowActions;
  // The user's answers to the connection prompt for this script, listed
  // under Network access after the `@connect` values, each with a button
  // that takes it back. Installed scripts only.
  connect?: ConnectAnswersRow;
}

// A copy an Update would load, for the `Version on disk` or
// `Version at URL` row.
export interface PendingVersion {
  where: 'disk' | 'online';
  // Its `@version`, if it has one.
  version?: string;
  // Where it is, as a preview location: what the DIFF compares against.
  location: string;
}

// What the version rows' buttons do. The viewer supplies them, since
// they open pages and run a refresh.
export interface VersionRowActions {
  // The compare page for `location` against this copy, its side
  // labeled as `as`.
  diffHref: (location: string, as: PreviewSideKind) => string;
  refresh: () => void;
  // Open the install preview for `url`.
  install: (url: string) => void;
  // Open `url` itself, for the URL rows' links.
  openRaw: (url: string) => void;
}

export interface ConnectAnswersRow {
  grants: ConnectGrants;
  // `host` null is "all sites".
  revoke: (host: string | null) => void;
  forgetDenied: (host: string) => void;
}

export function renderDetails(container: HTMLElement, model: DetailsModel): void {
  // Set before any row is built and read only by `appendRow`. Threading
  // it through every add* helper would touch a dozen signatures to
  // deliver one value that can't vary within a single render.
  currentMode = model.mode ?? 'installed';
  container.replaceChildren();
  const dl = document.createElement('dl');
  const h = model.header;

  if (model.downloaded) {
    // A line of its own above the rows rather than a row: it names what
    // the whole panel shows, not one value.
    const line = document.createElement('p');
    line.className = 'new-version';
    line.textContent = model.downloaded === 'invalid' ? DOWNLOADED_INVALID_LABEL : DOWNLOADED_VERSION_LABEL;
    container.append(line);
  }
  // The tint goes on the value's text, so it stops before the Location
  // row's copy button.
  const newSide = (dd: HTMLElement | undefined): void => {
    if (dd && model.downloaded) (dd.querySelector('.filename-text') ?? dd).classList.add('new-side');
  };

  if (h) {
    // Bold: the name is what the rest of the panel describes.
    const name = getValue(h, 'name');
    let beforeVersion: HTMLElement | undefined;
    if (name) {
      const b = document.createElement('b');
      b.textContent = name;
      beforeVersion = appendRow(dl, 'Name', b);
    }
    beforeVersion = addText(dl, 'Description', getValue(h, 'description')) ?? beforeVersion;
    const version = getValue(h, 'version');
    const probes = probesWorthShowing(version, model.versionProbes,
      model.pendingVersion?.where === 'online' ? model.pendingVersion.version : undefined);
    // A script with no `@version` normally gets no Version row at all.
    // It gets one reading `<none>` when a probe or a copy an Update
    // would load DID find a version: that absence is one half of the
    // comparison, and the rows below are meaningless without it.
    // Marked so `paintPendingVersion` can find it after the render, or
    // where to put one.
    if (beforeVersion) beforeVersion.dataset.row = 'before-version';
    const versionDd = version
      ? addText(dl, 'Version', version)
      : probes.length > 0 || model.pendingVersion
        ? appendRow(dl, 'Version', document.createTextNode(NO_VERSION))
        : undefined;
    newSide(versionDd);
    if (versionDd) versionDd.dataset.row = 'version';
    versionContext = { version, actions: model.versionActions };
    if (model.pendingVersion && versionDd) {
      dl.append(...pendingVersionRow(model.pendingVersion));
    }
    addVersionProbes(dl, version, probes, model.versionActions);
  }

  // Collection row: the colored bubble + display name combo the
  // collections page uses, with the display name doubling as a
  // back-link to the collections page (anchored to this collection's
  // section). Above Location so the "where did this come from" rows are
  // grouped.
  if (model.collection) {
    appendRow(dl, 'Collection', collectionCell(model.collection, model.collectionTrailing));
  }
  if (model.location) {
    newSide(appendRow(dl, 'Location', locationCell(model.location)));
    addSitePage(dl, model.location.href, h ? declaredHomepage(h) : undefined);
  }
  // Straight after the hosting-site row: both name a page about this
  // script, one derived from where it lives and one claimed by the file
  // itself, and reading them together is what shows when they disagree.
  //
  // Outside the `location` block on purpose, even though it reads as
  // part of that group: `@homepage` comes from the header alone, so a
  // script whose parent collection row has vanished (no Location row,
  // see `currentFilenamePath`) must not lose it too.
  if (h) addLink(dl, 'Homepage', declaredHomepage(h));

  // Always, for an installed script: its `#E4` is written nowhere in
  // the file, and it is what a console line, a stack trace's
  // `//# sourceURL=` and sm-dev (`E4`) name the script by.
  if (model.logId) {
    const dd = appendRow(dl, 'Log ID', logIdCell(model.logId));
    // The tooltip's third line names this script's own number.
    const number = logIdScriptNumber(model.logId);
    const dt = dd.previousElementSibling as HTMLElement | null;
    if (number !== null && dt) dt.title = `${dt.title ? `${dt.title}\n` : ''}E${number} is the script's ID in sm-dev.`;
  }

  if (h) {
    addPatterns(dl, 'Match', getValues(h, 'match'), model.scriptUrl);
    addPatterns(dl, 'Include', getValues(h, 'include'), model.scriptUrl);
    addPatterns(dl, 'Exclude', getValues(h, 'exclude'), model.scriptUrl);
    // Directly under the match targets, because it is the same
    // question asked outward: those rows say which pages the script
    // reads, this one says where it may send what it read. `@grant`
    // gets no row beside it — the rest of the GM surface acts within
    // the reach the page already has, so `@connect` is where the
    // interesting part of an install decision lives. See
    // `docs/script-viewer.md`.
    addConnect(dl, getValues(h, 'connect'), model.connect);
  }

  // Last of the "what does this actually pull in" group, under the
  // reach rows and above the byte total those files contribute to.
  addLocalFiles(dl, model.files);

  if (model.size) {
    appendRow(
      dl,
      'Size',
      document.createTextNode(model.size + dependencySizeSuffix(model.files)),
    );
  }
  if (model.status) {
    appendRow(dl, 'Status', model.status);
  }

  container.appendChild(dl);
}

// What the Version row shows when the script declares no `@version`.
// Only rendered when a probe DID find one upstream — see
// `renderDetails`. Angle brackets mark it as our word for an absence
// rather than a version string a file could actually carry.
export const NO_VERSION = '<none>';

// Which probes get a row. A probe earns one when it has something the
// reader can act on:
//
//   - its version differs from ours (`newer` / `older`);
//   - exactly one side declares a `@version` at all (`unknown`) — we
//     can't say which is ahead, but "they publish 2.0 and we declare
//     nothing" is still a difference worth seeing;
//   - the latest check FAILED, whatever the version says. This row is
//     the only surface a probe failure has: probes run downstream of
//     the refresh and deliberately can't set a status or a
//     `refreshError` (see `runVersionProbes` in `script-updater.ts`),
//     and nothing logs them. Dropping the row would let a permanently
//     broken `@updateURL` go silent, and the script would read as up to
//     date when it had never once been checked.
//
// These cases are dropped, as rows the reader would learn nothing from:
//
//   - the version matches ours AND the check succeeded, the expected
//     state of an up-to-date script;
//   - an update URL that found the same version as the download URL,
//     or as `refreshVersion`, the new copy at the script's own URL
//     (see `withoutRepeatedUpdateProbe`).
//
// Exported so the caller can ask "will any probe render?" before
// deciding how to draw the Version row above them.
export function probesWorthShowing(
  loadedVersion: string | undefined,
  probes: readonly VersionProbe[] | undefined,
  refreshVersion?: string,
): readonly VersionProbe[] {
  return withoutRepeatedUpdateProbe(probes ?? [], refreshVersion).filter((probe) => {
    if (probe.error) return true;
    if (probe.version === undefined) return true;
    return versionRelation(loadedVersion, probe.version) !== 'same';
  });
}

// The installed version and the row buttons, from the last
// `renderDetails`, for `paintPendingVersion` to build its row with.
// Set the same way as `currentMode`, and for the same reason.
let versionContext: { version?: string; actions?: VersionRowActions } = {};

// Put the `Version on disk` / `Version at URL` row under the Version
// row, replacing one there, or remove it when `pending` is null. For a
// local file the viewer learns this after the render, once the file
// probe has run and the file has been read. A panel with no Version
// row gets one reading `<none>` with it, as `renderDetails` would draw,
// and loses it with the row.
export function paintPendingVersion(container: HTMLElement, pending: PendingVersion | null): void {
  for (const el of container.querySelectorAll('[data-row="pending-version"]')) el.remove();
  if (!pending) return;
  const versionDd = container.querySelector('dd[data-row="version"]');
  if (versionDd) {
    versionDd.after(...pendingVersionRow(pending));
    return;
  }
  const dl = container.querySelector('dl');
  if (!dl) return;
  const [dt, dd] = makeRow('Version', document.createTextNode(NO_VERSION));
  dt.dataset.row = 'pending-version';
  dd.dataset.row = 'pending-version';
  const before = dl.querySelector(':scope > dd[data-row="before-version"]');
  if (before) before.after(dt, dd, ...pendingVersionRow(pending));
  else dl.prepend(dt, dd, ...pendingVersionRow(pending));
}

// The row for a copy an Update would load: its version, relative to
// ours, with DIFF and Update.
function pendingVersionRow(pending: PendingVersion): [HTMLElement, HTMLElement] {
  const { version, actions } = versionContext;
  const relation = versionRelation(version, pending.version);
  const value = versionValue(pending.version, relation);
  // Tinted like the UPDATE AVAILABLE chip: this is the copy it means.
  value.classList.add('version-pending');
  const [dt, dd] = makeRow(PREVIEW_SIDE_LABELS[pending.where], value);
  // `Version at URL` is also the label under a probed URL, whose
  // tooltip points at the URL row above. This one has no such row.
  if (pending.where === 'online') dt.title = PENDING_ONLINE_TOOLTIP;
  if (actions) {
    dd.append(
      diffButton(actions.diffHref(pending.location, pending.where),
        pending.where === 'disk' ? 'Show the differences in the file on disk' : 'Show the differences in the version at the location URL'),
      rowButton('Update',
        pending.where === 'disk' ? 'Update to this version from disk' : 'Update to this version from the location URL',
        actions.refresh),
    );
  }
  dt.dataset.row = 'pending-version';
  dd.dataset.row = 'pending-version';
  return [dt, dd];
}

// Two rows per probe worth showing: the URL, labeled by the header
// that named it ("Update URL" or "Download URL"), and "Version at URL"
// under it.
//
// The value says how that copy relates to ours ("2.1 (Newer)") because
// the relation is the part a user acts on; the bare number alone would
// make them do the comparison themselves. Where there is no relation to
// state, the bare number is all we can honestly report.
//
// A copy we can install gets DIFF, and a newer one gets Install too. It
// installs as another copy: scripts update only from their own
// location.
function addVersionProbes(
  dl: HTMLDListElement,
  loadedVersion: string | undefined,
  probes: readonly VersionProbe[],
  actions: VersionRowActions | undefined,
): void {
  for (const probe of probes) {
    const relation = versionRelation(loadedVersion, probe.version);
    const kind = probe.kinds.includes('update') ? 'update' : 'download';
    // Not `locationRowFor`: that shows a GitHub raw URL as its blob
    // page, and this row shows the URL the header names.
    // The URL first: its row's label names which header it is, so the
    // version row under it can be just `Version at URL`. The text and
    // tooltip show the URL decoded. The copy button gives it as
    // requested, with its % escapes, as the Location row's does.
    const href = escapedUrl(probe.url);
    const label = probeLabel(probe.kinds);
    const urlDd = appendRow(dl, label.charAt(0).toUpperCase() + label.slice(1), locationCell({
      text: displayLocation(probe.url),
      title: displayLocation(probe.url),
      href,
      trailing: makeCopyButton({ label: 'Copy URL to clipboard', text: () => href }),
      ...(actions ? { onActivate: () => actions.openRaw(href) } : {}),
    }));
    // A newer copy there is what the OUTDATED chip means: its URL and
    // version take the chip's tint. On the text only, so the tint stops
    // before the copy button.
    if (relation === 'newer') urlDd.querySelector('.filename-text')?.classList.add('version-newer');
    const dd = appendRow(
      dl,
      'Version at URL',
      probe.version === undefined || relation === 'same'
        ? document.createTextNode(probeValueText(probe, relation))
        : versionValue(probe.version, relation, probeValueText(probe, relation)),
    );
    const tip = probeTitleText(probe, relation);
    if (tip) dd.title = tip;
    if (actions && probe.version !== undefined && relation !== 'same' && probeIsScript(probe)) {
      dd.append(diffButton(actions.diffHref(probe.url, kind), `Show the differences in the version at the ${label}`));
      if (relation === 'newer') {
        dd.append(rowButton('Install…', `Open the install page with the script at the ${label}`,
          () => actions.install(probe.url)));
      }
    }
  }
}

function escapedUrl(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

// Whether a probed URL serves the whole script, so it can be compared
// and installed. An `@updateURL` is often a `.meta.js` holding only the
// metadata block; an `@downloadURL` is the script.
function probeIsScript(probe: VersionProbe): boolean {
  if (probe.kinds.includes('download')) return true;
  try {
    return !new URL(probe.url).pathname.endsWith('.meta.js');
  } catch {
    return false;
  }
}

// A version value: the text, highlighted when it is newer than ours.
// In a span of its own, so buttons can follow it.
function versionValue(version: string | undefined, relation: VersionRelation, text?: string): HTMLElement {
  const span = document.createElement('span');
  span.className = 'version-value';
  if (relation === 'newer') span.classList.add('version-newer');
  span.textContent = text ?? (version === undefined ? NO_VERSION
    : relation === 'newer' ? `${version} (Newer)`
    : relation === 'older' ? `${version} (Older)`
    : relation === 'edited' ? `${version} (Base of this local edit)`
    : version);
  return span;
}

// DIFF on a version row: opens the compare page in a new tab, like the
// versions panel's DIFF.
function diffButton(href: string, title: string): HTMLButtonElement {
  const btn = rowButton('DIFF', title, () => { void openExtensionTab(href); });
  btn.classList.add('version-diff');
  btn.dataset.href = href;
  return btn;
}

function rowButton(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'version-action';
  btn.textContent = label;
  btn.title = title;
  btn.addEventListener('click', onClick);
  return btn;
}

// What the row reads as. Whichever of the version and the error is the
// news goes in the value; the other one goes in the tooltip.
function probeValueText(probe: VersionProbe, relation: VersionRelation): string {
  // No version ever resolved, so the error IS the finding. The `unknown`
  // fallback covers a probe recorded before any attempt completed —
  // shouldn't outlive a check, but must not render blank if it does.
  if (probe.version === undefined) return probe.error ?? 'unknown';
  if (relation === 'newer' || relation === 'older') {
    return `${probe.version} (${relation === 'newer' ? 'Newer' : 'Older'})`;
  }
  // Our `@version` is theirs plus a `-local` tail — a copy made for
  // editing. Neither newer nor older: the release we started from.
  if (relation === 'edited') return `${probe.version} (Base of this local edit)`;
  // `unknown`: we declare no `@version` and they do. No qualifier — the
  // number is all we can say, and the Version row above reads `<none>`,
  // so the contrast is on screen without us guessing at a direction.
  if (relation === 'unknown') return probe.version;
  // `same` — reachable only when the check errored (see
  // `probesWorthShowing`). The version is old news and matches ours
  // anyway, so the failed re-check is what the row is here to say.
  return probe.error ?? probe.version;
}

// The URL has its own row below, so the tooltip carries only what the
// value displaced. Empty when there is nothing to add.
function probeTitleText(probe: VersionProbe, relation: VersionRelation): string {
  if (!probe.error) return '';
  // The value is showing a version, so the tooltip carries the failure
  // — otherwise the row reads as freshly confirmed when it isn't.
  if (relation !== 'same') return `Last check failed: ${probe.error}`;
  // The value is showing the error, so the tooltip carries the version
  // we last saw there, which is the part it displaced.
  return probe.version !== undefined ? `Last known version: ${probe.version}` : '';
}

// What the page keeps of a script that was uninstalled while it was
// open, for `renderRemovedDetails`. Plain data: it is saved in
// `history.state` so a reload still has it.
export interface RemovedDetails {
  name: string;
  collection?: StoredCollection;
  location?: LocationRow;
  homepage?: string;
}

// The details panel for a removed script: who it was and where to find
// it again. The same rows, built the same way, as the installed panel's
// — Name, the collection it was in, Location, the hosting site's page,
// Homepage — and each left out when there is nothing to put in it.
export function renderRemovedDetails(container: HTMLElement, model: RemovedDetails): void {
  currentMode = 'installed';
  container.replaceChildren();
  const dl = document.createElement('dl');
  const b = document.createElement('b');
  b.textContent = model.name;
  appendRow(dl, 'Name', b);
  if (model.collection) appendRow(dl, 'Was in', collectionCell(model.collection));
  if (model.location) {
    appendRow(dl, 'Location', locationCell(model.location));
    addSitePage(dl, model.location.href, model.homepage);
  }
  addLink(dl, 'Homepage', model.homepage);
  container.appendChild(dl);
}

// The publishing site's page for the script, derived from the Location
// URL — the location is a raw-code URL, this is the page a person can
// read. `sitePageRow` owns which sites are recognized and when the row
// would only repeat something already on screen; see
// `script-sites.ts`.
//
// Labeled with the site's own name ("Greasy Fork page") rather than a
// generic "Home page": the panel already has a Homepage row fed by the
// script's `@homepage`, and two rows with the same label saying
// different things would be worse than either alone.
function addSitePage(dl: HTMLDListElement, locationUrl: string, homepage: string | undefined): void {
  const row = sitePageRow(locationUrl, homepage);
  if (!row) return;
  appendRow(dl, row.label, openInNewTabAnchor(row.url, row.url));
}

function addText(dl: HTMLDListElement, label: string, value: string | undefined): HTMLElement | undefined {
  if (!value) return undefined;
  return appendRow(dl, label, document.createTextNode(value));
}

// `@connect` row: hosts and the wildcard/`self` forms, rendered like
// the Match patterns above it (always bullets, each with its site's
// icon and a link to it; see `connectValueNode`).
//
// The user's prompt answers follow in their own list, each with a
// Reset button: a grant made in a hurry has to be as easy to find and
// undo as the header lines are.
function addConnect(dl: HTMLDListElement, values: string[], answers?: ConnectAnswersRow): void {
  // An answer reads `host: Allowed [Reset]`; "All sites" is bold too,
  // since it is a category rather than a host.
  type Answer = { host: string | null; allowed: boolean; reset: () => void };
  const items: Answer[] = [];
  const allSites: Answer | undefined = answers?.grants.allHosts
    ? { host: null, allowed: true, reset: () => answers.revoke(null) }
    : undefined;
  // `@connect *` grants nothing, but it is the line that asks for all
  // sites, so an "Allow all sites" answer shows there, not a second time.
  const declaresAll = values.some(isConnectAll);
  if (answers) {
    if (allSites && !declaresAll) items.push(allSites);
    for (const host of answers.grants.hosts) items.push({ host, allowed: true, reset: () => answers.revoke(host) });
    for (const host of answers.grants.denied ?? []) items.push({ host, allowed: false, reset: () => answers.forgetDenied(host) });
  }
  if (values.length === 0 && items.length === 0) return;
  // Two lists, each under a heading and present only when non-empty:
  // what the header declares, then what the user answered at the
  // prompt (which only asks about hosts `@connect` doesn't cover).
  // `@connect *` covers none, so answers about single hosts are listed
  // as undeclared even beside it.
  const cell = document.createElement('div');
  const addGroup = <T>(heading: string, list: readonly T[], make: (v: T) => Node): void => {
    if (list.length === 0) return;
    const h = document.createElement('div');
    h.className = 'list-heading';
    h.textContent = heading;
    cell.append(h, bulletList(list, make));
  };
  const answerNode = (item: Answer): Node => {
    const span = document.createElement('span');
    span.className = 'connect-answer';
    // One element for the label and its colon: the span is a flex row,
    // so separate pieces would each get the gap, putting a space before
    // the colon.
    const label = document.createElement('span');
    if (item.host === null) {
      label.append(allSitesNode(), ':');
    } else {
      // A denied host gets no favicon fetch: opening this page must not
      // contact a site the user refused.
      label.append(connectValueNode(item.host, item.allowed), ':');
    }
    span.append(label);
    const verdict = document.createElement('b');
    verdict.textContent = item.allowed ? 'Allowed' : 'Denied';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Reset';
    btn.title = `Clear this ${item.allowed ? 'approval' : 'denial'}. The next request will prompt again.`;
    const reset = item.reset;
    btn.addEventListener('click', () => {
      btn.disabled = true;
      reset();
    });
    span.append(verdict, btn);
    return span;
  };
  addGroup('Declared in @connect:', values, (v) => {
    if (!isConnectAll(v)) return connectValueNode(v);
    return allSites ? answerNode(allSites) : ignoredAllSitesNode();
  });
  addGroup('Undeclared in @connect:', items, answerNode);
  appendRow(dl, 'Network access', cell);
}

// A `@connect *` line the user hasn't answered with "Allow all sites".
function ignoredAllSitesNode(): HTMLElement {
  const span = document.createElement('span');
  span.className = 'connect-answer';
  const all = document.createElement('b');
  all.textContent = 'All sites';
  const label = document.createElement('span');
  label.append(all, ':');
  const verdict = document.createElement('span');
  verdict.textContent = 'Ignored';
  span.append(label, verdict);
  span.title = 'SourceMonkey ignores `@connect *` and asks before each new site instead. '
    + 'You can allow all sites from that prompt.';
  return span;
}

// The bold "All sites" of an "Allow all sites" prompt answer.
function allSitesNode(): HTMLElement {
  const all = document.createElement('b');
  all.textContent = 'All sites';
  all.title = 'The script can access any site and act as you.';
  return all;
}

function addLink(dl: HTMLDListElement, label: string, value: string | undefined): void {
  if (!value) return;
  const info = safeUrl(value);
  appendRow(dl, label, info ? openInNewTabAnchor(info, value) : document.createTextNode(value));
}

// Every `@require` / `@resource` whose body was read from a local file
// instead of the URL it declares, with the file we actually read.
//
// This row is a disclosure, not a listing: it exists because running
// something other than what a declaration names must never be silent
// (see docs/local-file-overrides.md). So it is absent for the
// overwhelming majority of scripts, and its presence is the whole
// signal. That also keeps it inside the panel's "earns a row" rule —
// it reports what we resolved, never what the header said.
//
// `@require` also wears a `local` chip on its own code tab, but
// `@resource` gets no tab at all, and the install preview has no Log
// tab to fall back on — so for a resource stand-in before install this
// row is the only surface there is.
function addLocalFiles(dl: HTMLDListElement, files: DetailsModel['files']): void {
  const entries: { kind: string; declared: string; file: LoadedFile & { localUrl: string } }[] = [];
  const groups: readonly [string, readonly LoadedFile[] | undefined][] = [
    ['@require', files?.requires],
    ['@resource', files?.resources],
  ];
  for (const [kind, list] of groups) {
    for (const f of list ?? []) {
      if (f.localUrl) entries.push({ kind, declared: f.url, file: { ...f, localUrl: f.localUrl } });
    }
  }
  if (entries.length === 0) return;

  appendRow(dl, 'Local overrides', listNode(entries, (e) => {
    const span = document.createElement('span');
    span.className = 'local-override-cell';

    const kind = document.createElement('span');
    kind.className = 'local-override-kind';
    kind.textContent = e.kind;
    span.appendChild(kind);

    // The local path is the value, because it's what the row promises
    // and what the reader needs in order to go open the file.
    //
    // Rendered as a BARE filesystem path, not the `file://` URL we
    // hold: the Location row above resolves its own `file://` location
    // the same way (`locationFsPath`, then `displayLocation`), and two
    // path styles in one panel would read as two different kinds of
    // thing. The code tab's tooltip keeps the URL form deliberately —
    // there it sits directly under the declared URL, and the pair reads
    // as "asked for this, got that".
    const localPath = locationFsPath(e.file.localUrl);
    const path = document.createElement('span');
    path.className = 'local-override-path';
    appendWithSlashBreaks(path, displayLocation(localPath));
    // Which declaration it stood in for rides along as the tooltip,
    // in the URL display form every other declared ref uses.
    path.title = `Stands in for ${displayLocation(stripSriFragment(e.declared))}`
      + (files?.pushed ? '\n\nSnapshot of this file, pushed by sm-dev' : '');
    // A stand-in the user has since deleted or edited gets a chip
    // saying so: this row still claims to load the bytes it holds,
    // until the next refresh (or, for a pushed snapshot, the next push).
    tagLocalFile(path, standInTag(localPath, e.file, files?.pushed));
    span.appendChild(path);

    // Copies the same path the row shows — for a local file that IS the
    // useful thing to paste, and it matches what the Location row's
    // button gives you for a `file://` script.
    span.appendChild(makeCopyButton({
      label: 'Copy local file path to clipboard',
      text: () => localPath,
    }));
    return span;
  }));
}

// Tail on the Size row accounting for what the script loads alongside
// itself: ` (plus 2 @require files: 125 KB, 1 @resource file: 4 KB)`,
// carrying only the halves that exist and '' when neither does.
//
// Counts entries that actually loaded and reported a size, NOT the
// declarations in the header. A `@require` that failed to fetch
// contributes no bytes, so counting it would promise a total the
// number beside it doesn't include.
//
// A failure that stops the script therefore shows up as the tail going
// missing entirely, not as a short count: `attachFiles` reports it with
// EMPTY lists, so one broken dependency drops the whole suffix. A
// `@resource` the script runs without just isn't counted. The declarations
// themselves stay visible in the metadata block either way, and the
// error itself is in the Status row.
function dependencySizeSuffix(files: DetailsModel['files']): string {
  const parts: string[] = [];
  const groups: readonly [string, readonly LoadedFile[] | undefined][] = [
    ['@require', files?.requires],
    ['@resource', files?.resources],
  ];
  for (const [tag, entries] of groups) {
    const sizes = (entries ?? []).map((e) => e.size).filter((s): s is number => s != null);
    if (sizes.length === 0) continue;
    const total = sizes.reduce((a, b) => a + b, 0);
    const noun = sizes.length === 1 ? 'file' : 'files';
    parts.push(`${sizes.length} ${tag} ${noun}: ${formatBytes(total)}`);
  }
  return parts.length === 0 ? '' : ` (plus ${parts.join(', ')})`;
}

// What the Size and Local overrides rows read off a loaded dependency,
// narrowed to what both stored shapes have in common — `StoredRequire`
// and `StoredResource` differ in how they carry their bodies, and none
// of that matters here.
interface LoadedFile {
  // The DECLARED url, kept even when a local file stood in for it.
  url: string;
  size?: number;
  // Present exactly when this entry was overridden from local disk.
  localUrl?: string;
  // The stand-in's listing mtime when it was read, for the edit
  // (`modified`) chip (file-changes.ts).
  fsMtime?: number;
}

// `@match` / `@include` / `@exclude` row: each pattern that resolves to
// a usable linkUrl via the same wildcard-trim rule as the site favicon
// becomes a clickable open-in-new-tab anchor, led by that site's
// favicon (the globe when the pattern names no site). A pattern naming
// no site gets a second chance against the script's own directory.
// Patterns we can't linkify either way (`<all_urls>`, regex literals,
// a host wildcard with nothing to anchor on) render as plain text so
// the row still shows every entry.
//
// Always a bulleted list, even for one pattern: these rows sit
// together and an icon-led inline value beside an icon-led list read
// as two different things.
function addPatterns(
  dl: HTMLDListElement,
  label: string,
  values: string[],
  scriptUrl: string | undefined,
): void {
  if (values.length === 0) return;
  appendRow(dl, label, bulletList(values, (p) => patternValueNode(p, scriptUrl)));
}

// One value renders inline; several render as a `<ul>` (folded when
// long — see `bulletList`). Generic in the item type so the rows whose
// items aren't plain strings (Local overrides) share the same
// one-vs-many rule rather than reimplementing it.
function listNode<T>(values: readonly T[], make: (v: T) => Node): Node {
  if (values.length === 1) return make(values[0]);
  return bulletList(values, make);
}

// How many items a details-panel list shows before folding the rest
// behind a "(N more)" link. Long enough that ordinary scripts never
// fold; short enough that a fifty-site `@match` block doesn't push the
// code box off the screen.
const LIST_FOLD_AT = 10;

// A `<ul>` of `values`, folded past `LIST_FOLD_AT`: the tail is hidden
// behind a last bullet reading "(N more)", which swaps the whole list
// in and turns into "(show fewer)". All items are rendered up front —
// the fold is display only — so a per-item side effect (a favicon
// fetch) happens once, whether or not the reader ever expands.
function bulletList<T>(values: readonly T[], make: (v: T) => Node): HTMLUListElement {
  const ul = document.createElement('ul');
  const items: HTMLLIElement[] = [];
  for (const v of values) {
    const li = document.createElement('li');
    li.appendChild(make(v));
    ul.appendChild(li);
    items.push(li);
  }
  // A "(1 more)" bullet takes the line it would save; show the item.
  const hidden = items.slice(LIST_FOLD_AT);
  if (hidden.length < 2) return ul;

  const toggleLi = document.createElement('li');
  toggleLi.className = 'list-fold';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'list-fold-toggle';
  toggleLi.appendChild(toggle);
  ul.appendChild(toggleLi);
  const setFolded = (folded: boolean): void => {
    for (const li of hidden) li.hidden = folded;
    toggle.textContent = folded ? `(${hidden.length} more)` : '(show fewer)';
    toggle.setAttribute('aria-expanded', String(!folded));
  };
  toggle.addEventListener('click', () => setFolded(!hidden[0].hidden));
  setFolded(true);
  return ul;
}

function patternValueNode(pattern: string, scriptUrl: string | undefined): Node {
  const target = matchTargetInfo(pattern);
  return siteCell(pattern, target, target?.linkUrl ?? sameDirLinkUrl(pattern, scriptUrl));
}

// A `@connect` value (or a prompt-answer host) in the same icon + link
// cell as a Match pattern. `connectLinkUrl` picks the site: a host
// links to its https root, `*.host` to the bare host, and `self` / `*`
// name no single site, so they stay plain text beside the globe.
// `fetchIcon` false keeps the globe (still linked) instead of looking
// up the site's favicon.
function connectValueNode(value: string, fetchIcon = true): Node {
  const linkUrl = connectLinkUrl(value);
  const target = linkUrl && fetchIcon ? { origin: new URL(linkUrl).origin, linkUrl } : null;
  return siteCell(value, target, linkUrl, connectNoLinkTitle(value));
}

// The globe's tooltip for `self`, which names no single site to link
// to. The icon's generic "Unable to extract link" would read as a
// fault for it, when it is just a broader rule. Any other unlinked
// value (`foo*.com`) is read as a literal host that matches nothing, so
// it keeps the generic tooltip. (`*` shows as "All sites", with no
// icon; see `addConnect`.)
function connectNoLinkTitle(value: string): string | undefined {
  const v = value.trim().toLowerCase();
  if (v === 'self') return 'The sites in this script\'s @match and @include rules, and the page it is running on';
  return undefined;
}

// One value with its site icon: a Match pattern or a `@connect` value.
// `noLinkTitle` replaces the icon's default tooltip when there's no
// link.
function siteCell(
  value: string,
  target: MatchTarget | null,
  linkUrl: string | null,
  noLinkTitle?: string,
): HTMLElement {
  let text: Node;
  if (!linkUrl) {
    // Non-linkable value (`<all_urls>`, regex literal, `*`, etc.);
    // render as plain text but still allow slash-aware wrapping in case
    // it is long.
    const span = document.createElement('span');
    appendWithSlashBreaks(span, value);
    text = span;
  } else {
    text = openInNewTabAnchor(linkUrl, value);
  }
  // Icon first, then the value; both open the same URL.
  const cell = document.createElement('span');
  cell.className = 'pattern-cell';
  const slot = document.createElement('span');
  slot.className = 'site-icon pattern-icon';
  renderPatternIconInto(slot, target, linkUrl, noLinkTitle);
  cell.append(slot, text);
  return cell;
}

function logIdCell(logId: string): Node {
  const span = document.createElement('span');
  span.className = 'log-id-cell';
  span.textContent = logId;
  return span;
}

// Collection-row cell: colored type bubble on the left (linking out to
// the underlying file:// / http(s):// URL), followed by the
// collection's display name as a back-link to the collections page
// anchored at this collection's section. Also each side's Collection
// cell on the compare page.
export function collectionCell(collection: StoredCollection, trailing?: Node): Node {
  const cell = document.createElement('span');
  cell.className = 'collection-cell';

  cell.appendChild(makeCollectionTypeBubble(collection.path));

  const nameLink = document.createElement('a');
  nameLink.className = 'collection-display-name';
  appendWithSlashBreaks(nameLink, effectiveDisplayName(collection));
  // The collections page is a named tab: this opens it beside the
  // viewer rather than replacing it, reusing the one that is already
  // open and scrolling it to this collection. See src/extension/page-links.ts.
  wireNamedTabLink(nameLink, 'collections', collectionAnchorId(collection.id));
  // Tooltip surfaces the raw stored path; the anchor itself jumps to
  // the section on the collections page. Container collections have a
  // synthetic `container:…` path which would leak — skip then.
  if (!isContainerCollection(collection.path)) nameLink.title = collection.path;
  cell.appendChild(nameLink);
  if (trailing) cell.appendChild(trailing);

  return cell;
}

// See `renderDetails` — the mode the rows currently being built belong
// to, for their label tooltips.
let currentMode: DetailsMode = 'installed';

function appendRow(dl: HTMLDListElement, label: string, value: Node): HTMLElement {
  const [dt, dd] = makeRow(label, value);
  dl.append(dt, dd);
  return dd;
}

function makeRow(label: string, value: Node): [HTMLElement, HTMLElement] {
  const dt = document.createElement('dt');
  dt.textContent = label;
  const tip = rowTooltip(label, currentMode);
  if (tip) dt.title = tip;
  const dd = document.createElement('dd');
  dd.appendChild(value);
  return [dt, dd];
}

// Header values are file content, so a `@homepage` can be anything.
// Only linkify what parses as an absolute http(s) URL — a relative or
// javascript: value stays plain text.
function safeUrl(value: string): string | null {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}
