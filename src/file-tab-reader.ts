// Reads `file://` URLs in Firefox, where extension pages and the
// background script can't (docs/firefox.md#local-files).
//
// A content script can, in a page that shows the file, once the person
// turns on "Access local files on your computer" for the extension. A
// page can read only its own file, so each read loads the file in a hidden
// frame, in any tab the person has open on a local file or folder. Firefox
// doesn't let an extension open such a tab.

/** Why, for the banner too (file-tab-banner.ts). */
export const NEEDS_FILE_TAB =
  'Firefox can only read local files while at least one other tab is open on a file: URL.';
export const NO_FILE_TAB = `${NEEDS_FILE_TAB} Open file:/// in a tab, then try again.`;

/** No tab can read a local file now, so nothing is known about the file. */
export class NoFileTabError extends Error {
  constructor() {
    super(NO_FILE_TAB);
    this.name = 'NoFileTabError';
  }
}

// The tab that answered last, tried first: a folder scan makes many reads.
let lastTab: number | null = null;

// Firefox shows these in viewers of its own, which scripts can't run in.
// SVG and XML files have no place for a frame.
const UNUSABLE_FILE = /\.(json|pdf|svg|xml)([?#]|$)/i;
const PAGE_FILE = /\.x?html?([?#]|$)/i;

async function fileTabs(): Promise<{ id: number; isPage: boolean }[]> {
  // Firefox lists these only with local file access on.
  const tabs = await chrome.tabs.query({ url: 'file:///*' }).catch(() => []);
  // A tab Firefox has unloaded has no page to run in. Reloading one from
  // here can leave it blank, so it waits for the person to select it.
  const usable = tabs.filter((t) => !t.discarded && t.id !== undefined && !UNUSABLE_FILE.test(t.url ?? ''));
  // A page of the person's own may forbid frames, so those come last.
  const score = (t: { id: number; isPage: boolean }): number => (t.isPage ? 2 : 0) + (t.id === lastTab ? 0 : 1);
  return usable.map((t) => ({ id: t.id!, isPage: PAGE_FILE.test(t.url ?? '') }))
    .sort((a, b) => score(a) - score(b));
}

/** Whether some open tab can read local files. */
export async function hasFileTab(): Promise<boolean> {
  return (await fileTabs()).length > 0;
}

// What a folder's listing is served as.
const FOLDER_TYPE = 'application/http-index-format';

type FrameRead = { bytes: ArrayBuffer; contentType: string };

// How long a file may take to start loading. One that Firefox would
// download rather than show never does.
const FRAME_START_MS = 5000;

// Frames at a time. More don't finish sooner, and each then takes longer:
// with a hundred, over a second.
const MAX_FRAMES = 8;
let framesInUse = 0;
const waiting: (() => void)[] = [];

async function withFrameSlot<T>(work: () => Promise<T>): Promise<T> {
  if (framesInUse >= MAX_FRAMES) await new Promise<void>((resolve) => waiting.push(resolve));
  else framesInUse += 1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // A call into a tab that never answers must not keep its place.
    return await Promise.race([work(), new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('The tab did not answer')), FRAME_LIFE_MS);
    })]);
  } finally {
    clearTimeout(timer);
    // Handed to the next in line, or given back.
    const next = waiting.shift();
    if (next) next();
    else framesInUse -= 1;
  }
}

// Long after any read is done.
const FRAME_LIFE_MS = 10_000;

// Runs in the tab. The sandbox stops an HTML file's scripts, and keeps a
// file Firefox can't show from being downloaded. The closed shadow root
// keeps the frame from scripts in the tab's own page, which could
// otherwise point it at another file, and so does its name, which they
// can't guess. Userscripts know it by how the name starts
// (userscript-prelude.js), and don't run in it.
function addFrame(url: string, key: string, life: number): number {
  const host = document.createElement('div');
  host.style.display = 'none';
  // Kept before anything here can fail, so it can always be removed.
  const hosts = ((globalThis as { __smHosts?: Map<string, Element> }).__smHosts ??= new Map());
  hosts.set(key, host);
  // In case whatever asked for the read is closed before it is done.
  setTimeout(() => {
    host.remove();
    hosts.delete(key);
  }, life);
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.name = `sourcemonkey-read-${key}`;
  frame.src = url;
  host.attachShadow({ mode: 'closed' }).append(frame);
  document.documentElement.append(host);
  return (globalThis as unknown as { browser: { runtime: { getFrameId(of: Element): number } } })
    .browser.runtime.getFrameId(frame);
}

function removeFrame(key: string): void {
  const hosts = (globalThis as { __smHosts?: Map<string, Element> }).__smHosts;
  hosts?.get(key)?.remove();
  hosts?.delete(key);
}

// Runs in the frame, which is blank until it shows the file. `no-store`, so
// an edited file is never read from a cache.
async function readOwnFile(): Promise<FrameRead | 'blank' | null> {
  if (location.protocol !== 'file:') return 'blank';
  try {
    // Not the URL asked for: for a symbolic link to a folder, Firefox
    // shows the folder it leads to, under that folder's URL.
    const response = await fetch(location.href, { cache: 'no-store' });
    return { bytes: await response.arrayBuffer(), contentType: response.headers.get('content-type') ?? '' };
  } catch {
    return null;
  }
}

// Reads a file through a frame in the tab: null when the file can't be
// read. Rejects when the tab can't be used.
function readInTab(tabId: number, url: string): Promise<FrameRead | null> {
  return withFrameSlot(() => readInFrame(tabId, url));
}

async function readInFrame(tabId: number, url: string): Promise<FrameRead | null> {
  const key = crypto.randomUUID();
  try {
    const [added] = await chrome.scripting.executeScript({
      // Not once the tab has loaded, which may be never.
      target: { tabId }, func: addFrame, args: [url, key, FRAME_LIFE_MS], injectImmediately: true,
    });
    const frameId = added?.result;
    if (typeof frameId !== 'number') throw new Error('The tab took no frame');
    // Asked until it answers. Events that report a frame's loading can
    // come before a listener just added hears them.
    const deadline = Date.now() + FRAME_START_MS;
    let refusals = 0;
    while (Date.now() < deadline) {
      try {
        const [read] = await chrome.scripting.executeScript({
          target: { tabId, frameIds: [frameId] }, func: readOwnFile, injectImmediately: true,
        });
        const result = read?.result as FrameRead | 'blank' | null | undefined;
        if (result === null || typeof result === 'object') return result;
        refusals = 0;
      } catch {
        // Firefox refuses in the page it shows for a missing file. It can
        // also refuse briefly while the frame changes pages.
        if (++refusals === 5) {
          // Rejects if it was the whole tab that went away.
          await chrome.scripting.executeScript({ target: { tabId }, func: () => {}, injectImmediately: true });
          return null;
        }
      }
      await new Promise((r) => setTimeout(r, refusals ? 10 : 5));
    }
    return null;
  } finally {
    chrome.scripting.executeScript({
      target: { tabId }, func: removeFrame, args: [key], injectImmediately: true,
    }).catch(() => {});
  }
}

// A read of a file doesn't tell when it was modified, as Chrome's does
// with a `Last-Modified` header, but its folder's listing does. Reads of
// files in one folder that overlap share its listing.
const listings = new Map<string, Promise<FrameRead | null>>();
function listingOf(tabId: number, folder: string): Promise<FrameRead | null> {
  const key = `${tabId} ${folder}`;
  let listing = listings.get(key);
  if (!listing) {
    listing = readInTab(tabId, folder).finally(() => listings.delete(key));
    listings.set(key, listing);
  }
  return listing;
}

async function modifiedTime(tabId: number, url: string): Promise<string> {
  try {
    const file = new URL(url);
    const name = decodeURIComponent(file.pathname.slice(file.pathname.lastIndexOf('/') + 1));
    const listing = await listingOf(tabId, new URL('.', file).href);
    if (!listing) return '';
    for (const row of new TextDecoder().decode(listing.bytes).split('\n')) {
      // `201: name size modified type`, each percent-encoded.
      const fields = row.split(' ');
      if (fields[0] === '201:' && decodeURIComponent(fields[1]!) === name) return decodeURIComponent(fields[3]!);
    }
  } catch {
    // The file can be readable when its folder isn't.
  }
  return '';
}

/**
 * `fetch` for a `file://` URL. Rejects as `fetch` does when the file
 * can't be read, and with `NoFileTabError` when no tab can read one.
 *
 * Takes no signal. Each read has a limit of its own, from when its turn
 * comes: a caller's would count the wait for other reads too.
 */
export async function fetchThroughFileTab(url: string): Promise<Response> {
  let refused = false;
  for (const { id: tabId, isPage } of await fileTabs()) {
    let read: FrameRead | null;
    let modified = '';
    try {
      // The time first: after an edit in between, the file then still
      // counts as changed.
      if (!url.endsWith('/')) modified = await modifiedTime(tabId, url);
      read = await readInTab(tabId, url);
    } catch {
      // The tab closed or went elsewhere, or is a page Firefox keeps
      // scripts out of. Another may do.
      continue;
    }
    if (!read && isPage) {
      // The page may forbid frames, which looks like a missing file.
      refused = true;
      continue;
    }
    if (tabId !== lastTab) {
      lastTab = tabId;
      // Firefox unloads tabs when memory is short. Not this one.
      chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {});
    }
    // Asked for a file as if it were a folder, with a slash after its
    // name, Firefox gives the file.
    if (!read || (url.endsWith('/') && !read.contentType.startsWith(FOLDER_TYPE))) throw new TypeError('The file could not be read');
    return new Response(read.bytes, {
      headers: {
        ...(read.contentType ? { 'content-type': read.contentType } : {}),
        ...(modified ? { 'last-modified': modified } : {}),
      },
    });
  }
  if (refused) throw new TypeError('The file could not be read');
  throw new NoFileTabError();
}
