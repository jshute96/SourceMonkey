// Reads `file://` URLs in Firefox, where extension pages and the
// background script can't (docs/firefox.md#local-files).
//
// A content script in a tab that shows a `file://` page can, once the
// person turns on "Access local files on your computer" for the
// extension. So each read runs in such a tab, any one the person has
// open. Firefox doesn't let an extension open one.

export const NO_FILE_TAB =
  'Firefox can only read local files while a tab shows one. Open any local folder or file in a tab, such as file:///, then try again.';

/** No tab can read a local file now, so nothing is known about the file. */
export class NoFileTabError extends Error {
  constructor() {
    super(NO_FILE_TAB);
    this.name = 'NoFileTabError';
  }
}

// The tab that answered last, tried first: a folder scan makes many reads.
let lastTab: number | null = null;

async function fileTabs(): Promise<number[]> {
  // Firefox lists these only with local file access on.
  const tabs = await chrome.tabs.query({ url: 'file:///*' }).catch(() => []);
  // A tab Firefox has unloaded has no page to run in. Reloading one from
  // here can leave it blank, so it waits for the person to select it.
  const ids = tabs.filter((t) => !t.discarded && t.id !== undefined).map((t) => t.id!);
  return ids.sort((a, b) => Number(b === lastTab) - Number(a === lastTab));
}

/** Whether some open tab can read local files. */
export async function hasFileTab(): Promise<boolean> {
  return (await fileTabs()).length > 0;
}

// What a folder's listing is served as.
const FOLDER_TYPE = 'application/http-index-format';

type TabRead = { bytes: ArrayBuffer; contentType: string; modified: string } | { failed: true };

// Runs in the tab. `no-store`, so an edited file is never read from a cache.
//
// A read of a file doesn't tell when it was modified, as Chrome's does
// with a `Last-Modified` header, but its folder's listing does. The
// listing is read first: after an edit in between, the file then still
// counts as changed.
async function readInTab(url: string): Promise<TabRead> {
  const read = (from: string) => fetch(from, { cache: 'no-store' });
  let modified = '';
  if (!url.endsWith('/')) {
    try {
      const file = new URL(url);
      const name = decodeURIComponent(file.pathname.slice(file.pathname.lastIndexOf('/') + 1));
      for (const row of (await (await read(new URL('.', file).href)).text()).split('\n')) {
        // `201: name size modified type`, each percent-encoded.
        const fields = row.split(' ');
        if (fields[0] !== '201:' || decodeURIComponent(fields[1]!) !== name) continue;
        modified = decodeURIComponent(fields[3]!);
        break;
      }
    } catch {
      // The file can be readable when its folder isn't.
    }
  }
  try {
    const response = await read(url);
    return { bytes: await response.arrayBuffer(), contentType: response.headers.get('content-type') ?? '', modified };
  } catch {
    return { failed: true };
  }
}

/**
 * `fetch` for a `file://` URL. Rejects as `fetch` does when the file
 * can't be read, and with `NoFileTabError` when no tab can read one.
 */
export function fetchThroughFileTab(url: string, signal?: AbortSignal): Promise<Response> {
  if (!signal) return readThroughFileTab(url);
  return new Promise((resolve, reject) => {
    const stop = (): void => reject(new DOMException('The read was stopped', 'AbortError'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    readThroughFileTab(url).then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

async function readThroughFileTab(url: string): Promise<Response> {
  for (const tabId of await fileTabs()) {
    let read: TabRead | undefined;
    try {
      const [injected] = await chrome.scripting.executeScript({
        target: { tabId }, func: readInTab, args: [url],
        // Not once the tab has loaded, which may be never.
        injectImmediately: true,
      });
      read = injected?.result as TabRead | undefined;
    } catch {
      // The tab closed or went elsewhere, or is a page Firefox keeps
      // scripts out of. Another may do.
    }
    if (!read) continue;
    if (tabId !== lastTab) {
      lastTab = tabId;
      // Firefox unloads tabs when memory is short. Not this one.
      chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {});
    }
    // Asked for a file as if it were a folder, with a slash after its
    // name, Firefox gives the file.
    const notFolder = url.endsWith('/') && 'contentType' in read && !read.contentType.startsWith(FOLDER_TYPE);
    if ('failed' in read || notFolder) throw new TypeError('The file could not be read');
    return new Response(read.bytes, {
      headers: {
        ...(read.contentType ? { 'content-type': read.contentType } : {}),
        ...(read.modified ? { 'last-modified': read.modified } : {}),
      },
    });
  }
  throw new NoFileTabError();
}
