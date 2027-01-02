// A script's location as a link, with a copy button beside it: the
// viewer's Location row, and the history page's rows. Its CSS
// (`.filename-cell`) is in styles.css.

import { canOpenInTab } from '../browser.js';
import { appendWithSlashBreaks, displayLocation } from '../script-display.js';
import { isFileUrl, isHttpUrl, isStoredTextUrl, locationFsPath, pathToFileUrl } from './directories.js';
import { githubRawToBlobUrl } from '../github-urls.js';
import { makeCopyButton } from './copy-button.js';
import { tagLocalFile, updateChipElement, type LocalFileTag } from './file-changes.js';
import type { UpdateChip } from '../script-display.js';

export interface LocationRow {
  // What the row reads as — the decoded URL, or the bare fs path for
  // file:// scripts.
  text: string;
  // What the anchor points at (and what the tooltip surfaces): always
  // the real, encoded URL.
  href: string;
  // The link's tooltip, in place of `href`.
  title?: string;
  // Optional trailing control, e.g. the viewer's copy-to-clipboard
  // button. Moved into the cell on every render.
  trailing?: HTMLElement;
  // For a `file://` location: the file, as `markFileChanges` wants it
  // tagged, so the caller can run that over the panel after the render
  // (see file-changes.ts).
  localFile?: LocalFileTag;
  // A chip after the location for a newer copy the script hasn't
  // loaded (`updateChip`).
  updateChip?: UpdateChip;
  // A location nothing can open: a scratch script's, which names a
  // storage row rather than a place. Rendered as text, no anchor, as is
  // any the browser won't open (`canOpenInTab`).
  unopenable?: boolean;
  // Intercepts activation of the location anchor. Both viewer modes
  // use it, because a plain navigation to a `.user.js` URL — http(s)
  // or file:// — is captured straight back into a preview (see
  // install-capture.ts):
  //   - preview mode routes the click through View raw source, which
  //     stands the capture down first;
  //   - installed mode stands the capture down for that one
  //     navigation, so the row's link opens what it says it opens.
  // Wired for `auxclick` too, or a middle-click would take the plain
  // path.
  onActivate?: () => void;
}

export function locationCell(row: LocationRow): Node {
  const cell = document.createElement('span');
  cell.className = 'filename-cell';
  if (row.unopenable || !canOpenInTab(row.href)) {
    const textEl = document.createElement('span');
    textEl.className = 'filename-text';
    textEl.title = row.text;
    appendWithSlashBreaks(textEl, row.text);
    if (row.localFile) tagLocalFile(textEl, row.localFile);
    cell.appendChild(textEl);
    if (row.trailing) cell.appendChild(row.trailing);
    if (row.updateChip) cell.appendChild(updateChipElement(row.updateChip));
    return cell;
  }

  // Wrap the path in an anchor so it doubles as an open-in-new-tab
  // link. http(s) URLs navigate normally; file:// links are accepted
  // by the anchor but Chromium typically refuses to navigate to them
  // from a chrome-extension page — the path is still readable, still
  // selectable, and the Copy button beside it is the reliable
  // "send this to another app" affordance.
  const pathEl = document.createElement('a') as HTMLAnchorElement;
  pathEl.className = 'filename-text';
  pathEl.href = row.href;
  pathEl.target = '_blank';
  pathEl.rel = 'noopener noreferrer';
  // Display text is the bare fs path for file:// scripts, and the
  // percent-decoded URL for the rest; the tooltip surfaces the actual
  // href, so the encoded form the browser will request is one hover
  // away and the user can see what would open (file://... vs
  // http://...) without clicking through. Slash-aware appender lets
  // long paths wrap at `/` boundaries before breaking mid-segment.
  pathEl.title = row.title ?? row.href;
  appendWithSlashBreaks(pathEl, row.text);
  if (row.onActivate) {
    const handler = row.onActivate;
    for (const type of ['click', 'auxclick']) {
      pathEl.addEventListener(type, (ev) => {
        ev.preventDefault();
        handler();
      });
    }
  }
  if (row.localFile) tagLocalFile(pathEl, row.localFile);
  cell.appendChild(pathEl);

  // The caller's button is a single long-lived element; appendChild
  // moves it into the new cell on every render, so any in-flight
  // "Copied" flash carries across.
  if (row.trailing) cell.appendChild(row.trailing);
  if (row.updateChip) cell.appendChild(updateChipElement(row.updateChip));

  return cell;
}

// The row for a location on its own, shown the way the viewer shows an
// installed script's (`scriptAbsolutePath`): a local file as its path, a
// GitHub file as its page, anything else as its URL, decoded. The copy
// button copies it undecoded, so it still works where it's pasted.
export function locationRowFor(location: string): LocationRow {
  const shown = isFileUrl(location) ? locationFsPath(location) : githubRawToBlobUrl(location) ?? location;
  const isUrl = isHttpUrl(shown) || isStoredTextUrl(shown);
  return {
    text: displayLocation(shown),
    href: isUrl ? shown : pathToFileUrl(shown),
    unopenable: isStoredTextUrl(shown),
    trailing: makeCopyButton({ label: 'Copy location to clipboard', text: () => shown }),
  };
}
