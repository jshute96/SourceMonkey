# Requests to other sites

## Where a request comes from matters

A `GM_xmlhttpRequest` goes from the extension, not the page. It carries
different cookies, no `Origin`, and `Sec-Fetch-Site: none`, a value no
page can produce and that some firewalls reject. `sm-dev` and the
harness send it from the real extension, as an installed script does,
but a page-context `fetch` (from `sm-dev eval --page`) doesn't.

**When a design depends on a request from a new place, send one real
request from there first.** One script was rewritten at length around
"the page can fetch from the other site now", checked with a
page-context `fetch`, and then every API call from the script returned
403.

- A 403 the page can't reproduce is probably the site's edge network
  (CDN or firewall), not its server. With Cloudflare, the failing
  response lacks the `cf-cache-status` header the working one has.
- A site behind a Cloudflare challenge ("Just a moment...") answers a
  cross-site `GM_xmlhttpRequest` with the challenge page. Prefer a JSON
  API over scraping such a site.

## `@connect`

List each host the script requests from with `@connect`. A request to
an unlisted host waits on SourceMonkey's permission prompt (see
"Permission prompts" in `SourceMonkey-dev`), and a person may deny it.
Handle the denial: log it, and say on the page what didn't load.

- In SourceMonkey, a host that a new version of an installed script adds
  to `@connect` can also wait on the prompt, until the person allows it.
- Tampermonkey refuses an unlisted host without asking when the script
  lists only specific hosts.
- `@connect *` doesn't avoid the prompt in either one. Use it only when
  the hosts can't be known ahead, such as sites the person enters, and
  list the known ones beside it.

A redirect to another host is checked too, so list the host a request
ends up at as well as the one it starts from.

## Handling failures

- **An HTTP error calls `onload`**, not `onerror`. Check
  `response.status` before using the body.
- **Handle `onerror` and `ontimeout`, and set a `timeout`.** Without
  one, a stalled request can take minutes to fail.
- **Check that the body is what you asked for.** A login page or bot
  check can come back with status 200.

## Scraping other pages

A script that `fetch`es a page and parses it gets the HTML as served,
before page scripts run. That can differ from the page in the browser,
and from a saved page, which holds the DOM after scripts ran.

- One site served order cards with their status text encrypted, and the
  page's scripts decoded it. The script's parse found nothing and
  reported "0 orders" with no error.
- When a parse of fetched HTML finds less than the page shows, compare
  the fetched HTML with the rendered DOM for the parts the script reads:
  `sm-dev eval --page` with a `fetch(url).then(r => r.text())`, against
  `probe` or `snapshot` on the live tab.
- When the content needs page code to run, load the page in a hidden
  same-origin iframe and read its DOM once the content appears.

## Watching or changing the page's own requests

`GM_webRequest` exists only in Tampermonkey, and doesn't work in Chrome.
Wrap the page's `fetch` and `XMLHttpRequest` instead:

- Run at `document-start` in the page's world, and wrap
  `unsafeWindow.fetch` and `unsafeWindow.XMLHttpRequest.prototype`.
  Page code may save its own reference to `fetch` as it loads, and a
  later wrapper never sees those calls.
- **Even at `document-start`, the page's first inline scripts can run
  before yours**, and requests they make are missed. In SourceMonkey,
  this can happen:
  - on a reload, or in a frame;
  - on any load, if the script has a storage `@grant` such as
    `GM_getValue`. SourceMonkey fetches the stored values before it
    starts the script, which delays the start.
- Requests from the page's workers, and those the browser makes for
  images, stylesheets and scripts, don't go through these functions.
