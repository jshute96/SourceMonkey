// The redirect response behind `GM_xmlhttpRequest`'s
// `redirect: 'manual'`, read from `chrome.webRequest`.
//
// Why this is needed:
//   - `fetch(url, { redirect: 'manual' })` stops at a redirect, but it
//     hands back an opaque response: status 0, no headers, no
//     `Location`. That holds in an extension service worker too.
//   - TM's `'manual'` gives the script the 3xx itself, with its status
//     and headers. So the status and headers come from the network
//     layer instead: `webRequest.onHeadersReceived` sees them before
//     `fetch` resolves.
//
// How a request is matched to its event:
//   - The request goes out with a fragment tag (`#sm-redirect-<n>`), or
//     the header rule's tag when it has one (`gm-xhr-headers.ts`).
//   - `webRequest` reports the URL with its fragment, and the server
//     never sees it, so the tag picks out this request and no other.
//   - Only extension requests are watched (`tabId: -1`). The listener is
//     added on first use and stays: adding a listener reaches the browser
//     asynchronously, so one added just before each `fetch` could miss
//     that request's headers.

// The parts of the redirect response the script gets.
export interface RedirectResponse {
  status: number;
  headers: Headers;
}

// How long to wait for the event once `fetch` has resolved. It
// normally arrives first; this only covers a late delivery.
const EVENT_WAIT_MS = 2000;

const TAG_PREFIX = 'sm-redirect-';
let nextTag = 1;

interface Watch {
  seen: RedirectResponse | null;
  notify: (() => void) | null;
}
const watches = new Map<string, Watch>();
let listening = false;

// Response headers `fetch` never shows a script; left out here too, so
// `'manual'` doesn't show more than a followed request would.
const HIDDEN_HEADERS = new Set(['set-cookie', 'set-cookie2']);

function onHeadersReceived(details: chrome.webRequest.WebResponseHeadersDetails): void {
  const watch = watches.get(details.url);
  if (!watch) return;
  const headers = new Headers();
  for (const { name, value } of details.responseHeaders ?? []) {
    if (value === undefined || HIDDEN_HEADERS.has(name.toLowerCase())) continue;
    // A header name or value `Headers` won't take is skipped rather
    // than failing the whole response.
    try { headers.append(name, value); } catch { /* skipped */ }
  }
  watch.seen = { status: details.statusCode, headers };
  watch.notify?.();
}

// The URL with a fresh tag, for a request that has no header rule's tag.
export function redirectTaggedUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = `${TAG_PREFIX}${nextTag++}`;
    return parsed.href;
  } catch {
    return url;
  }
}

// Starts watching for the response to `taggedUrl`, which must be the
// exact URL given to `fetch`. Call `stop` however the request ends.
// `response` ends early, with null, when `signal` aborts.
export function watchRedirect(taggedUrl: string, signal: AbortSignal): {
  response: () => Promise<RedirectResponse | null>;
  stop: () => void;
} {
  if (!listening) {
    listening = true;
    chrome.webRequest.onHeadersReceived.addListener(
      onHeadersReceived, { urls: ['<all_urls>'], tabId: -1 }, ['responseHeaders'],
    );
  }
  const watch: Watch = { seen: null, notify: null };
  watches.set(taggedUrl, watch);
  return {
    response: () => {
      if (watch.seen) return Promise.resolve(watch.seen);
      if (signal.aborted) return Promise.resolve(null);
      return new Promise((resolve) => {
        const done = (): void => {
          clearTimeout(timer);
          signal.removeEventListener('abort', done);
          resolve(watch.seen);
        };
        const timer = setTimeout(done, EVENT_WAIT_MS);
        watch.notify = done;
        signal.addEventListener('abort', done);
      });
    },
    stop: () => {
      if (watches.get(taggedUrl) === watch) watches.delete(taggedUrl);
    },
  };
}
