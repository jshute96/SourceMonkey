# Writing specs with the harness fixture

What you did by hand with sm-dev, captured as a Playwright spec.

```js
import { test, expect } from 'sourcemonkey/harness';

test('adds the button', async ({ page, loadUserscript, gm, reports }) => {
  await loadUserscript('sites/x/y.user.js', { values: { units: 'metric' } });
  await page.goto('https://x.com/items/42');
  await reports.waitForStart();                 // on a timeout (10s), says why it was skipped
  await page.click('#add-button');
  await expect(page.locator('.added')).toBeVisible();
  expect(await gm.get('lastItem')).toBe('42');
  expect(reports.errors()).toEqual([]);
});
```

- Run it with `npx playwright test sites/x/y.spec.mjs`, using the
  repo's own `playwright.config`. The script runs in the real
  SourceMonkey: by default a hidden browser per worker with the
  package's build loaded. A repo's fixture file may connect to its own
  browser instead, which needs SourceMonkey loaded.
- Call `loadUserscript` before the `page.goto` that should see it.
- What you did by hand maps over: `menu` → `gm.fireMenu(label)`
  (`menu 'Run this script'` → `gm.runScript()`),
  `values` / `get` / `set` → `gm.list()` / `gm.get()` / `gm.set()`,
  `--from-saved` → `serveHtml`, `match` →
  `loadUserscript(path, { url })` (throws on a miss).
- Serve saved copies of the real pages, not pages built from the
  script's selectors. A hand-made page encodes what you think the site
  looks like, so it hides the differences a spec should catch (label
  text, which element carries a state, default form values).
  - For a page behind a login, ask the person to sign in, in an
    `--open-browser` run, and save the page with `savehtml` (or
    `saveHtml` in a spec run once against the live site).
- Specs are ES modules (`.mjs`, or `"type": "module"`).
- A `GM_xmlhttpRequest` really goes out unless the spec answers it:
  `await gm.interceptRequests(fn)`, or `await gm.failHosts('api.x.com')`
  for a 503 to exercise a fallback. Say at the top of a spec that depends on
  a live service.
- Check the script's side effects (`gm.openedTabs()`, `downloads()`,
  `requests()`, `notifications()`) with `expect.poll`: they arrive a
  moment after the call.
- A request to a host the script's `@connect` lines don't cover waits on
  SourceMonkey's prompt: answer it with
  `gm.answerConnectPrompt(gm.connectPrompts()[0].promptId, 'allow')`.
- `page.route` can serve made-up URLs (`https://x.test/big.png`) for
  tests with no site behind them. `loadUserscript(path, { url })` alone
  tests matching with no page load at all.
- To test two installed copies of one script in one document (each
  with its own sandbox and storage), load it twice and give the second
  load a `copy` name: `loadUserscript(path)`, then
  `loadUserscript(path, { copy: 'second' })`. Any name works. Without
  `copy`, the second load replaces the first.
- Waiting for a smooth scroll to settle: poll the target element's
  `getBoundingClientRect().top` until it stops changing, not
  `window.scrollY`. On pages that lazy-load content above the target,
  `scrollY` can sit still while the element is still moving.
- `page.clock` fakes time only for scripts in the page's world. A script
  with `@inject-into content` runs in its own world, where timers keep
  real time.
- In a hidden browser, WebGL may be missing, so a page with a map or 3D
  view can time out with nothing wrong in the script. Check with
  `!!document.createElement('canvas').getContext('webgl2')`, and use a
  visible browser (`--headed`) for those pages. See
  [test-browser-differences.md](test-browser-differences.md#webgl-3d-views-maps-and-games).
- Fixture reference:
  [writing-tests.md](https://github.com/jshute96/SourceMonkey/blob/main/docs/user-guide/writing-tests.md)
  has the rest: `serveHtml` options, `saveHtml`.

## Specs that need a login

These run in a browser the person has signed in to, which the repo's
fixture file connects to.

- That browser needs SourceMonkey: `sm-dev --existing-browser manager
  install`, with the browser's `--browser PORT`.
- In the fixture file, use `browser.contexts()[0]` as the `context`, and
  check it with `hasSourceMonkey(context)` before the tests. See
  [writing-tests.md](https://github.com/jshute96/SourceMonkey/blob/main/docs/user-guide/writing-tests.md#how-it-runs-the-scripts).

**Don't change the user's state on the site**, unless they asked you to
allow it or gave you a test account to use.

- Loading a page can be enough to change something. A feed reader, for
  example, may mark articles read as they scroll by.
- Make a spec that can change the user's state opt-in, so a plain test run
  skips it. Turn it on only when the person asks:

  ```js
  test.skip(process.env.READER_TESTS !== '1',
    'Can mark articles read. Set READER_TESTS=1 to run it.');
  ```

**Fail quickly when logged out**, with a message that names the site.
Otherwise each test waits out its timeouts on the sign-in page.

- Find where the site sends a logged-out visitor by opening the page in
  a temp browser. It may be another host, or the site's home page.
- Watch for that URL, and close the page with a reason. Whatever the
  test is waiting for then fails with it:

  ```js
  // Call it before the first goto.
  function failIfLoggedOut(page, site, loginUrl) {
    let timer;
    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame()) return;
      clearTimeout(timer);
      if (!loginUrl.test(frame.url())) return;
      const reason = `Not logged in to ${site} in the test browser`;
      timer = setTimeout(() => {
        console.log(reason);
        page.close({ reason }).catch(() => {});
      }, 2000);
    });
    page.on('close', () => clearTimeout(timer));
  }
  ```

  - The two seconds are for sites that bounce a logged-in page through
    their sign-in page.
  - The reason is logged too, because a failed `expect` shows it only at
    the end of its call log.
- To check that a site *is* logged in, look for something only a
  logged-in page shows, such as an account menu. Staying off the
  sign-in page doesn't prove it, since the redirect can come seconds
  after the load.
- With more than a few sites, keep their sign-in URLs in one file, for
  the specs and for a script that checks all the logins at once.

**Don't run specs that fake requests in parallel** in one browser.
`gm.interceptRequests` and `gm.failHosts` also catch the requests of
scripts in other specs' tabs.
