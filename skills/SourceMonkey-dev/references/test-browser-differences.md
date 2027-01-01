# How the test browser differs from a person's browser

A script can fail in a run but work in a person's browser, because of the
browser `sm-dev` started or how `sm-dev` runs the script. Look for the script
or site below before deciding that the script is broken.

`--headed` and the other browser options go before the command:
`sm-dev --headed start ...`, not `sm-dev start --headed ...`.

## Sites that block the test browser

Many big sites block headless browsers: Google (`/sorry`), Reddit, Amazon, IMDb
(403), Codeforces and other Cloudflare sites, DuckDuckGo (empty results),
Vimeo, YouTube live chat and captions.

Try these in order:

1. Use `--headed`, which opens a visible temp browser (muted too).
2. Use Google Chrome, which gets past some checks the temp browser's Chromium
   doesn't (Google's `/sorry`, say). Each run gets a new, empty profile and a
   free port, and `stop` closes the browser and deletes the profile:

   ```sh
   sm-dev --run Dname --headed --browser-type chrome start <file> <url> --detach
   ```

- Reddit's "Prove your humanity" page shows up on most fresh browsers, and one
  `reload` usually gets past it, with nothing to solve.
- Don't solve captchas. If a captcha, a Cloudflare checkbox or a firewall's
  "Access Blocked" stops Chrome too, the site can't be tested this way.

## WebGL: 3D views, maps and games

WebGL can be missing or work differently in a headless browser. For example, a
script that captures 3D models from Sketchfab captured none headless, but worked
in a visible browser.

- Test these scripts with `--headed`, on a machine with a GPU, before recording
  a failure. If there's no GPU or display to use, say so in the result.
- Check whether the page can use WebGL at all:

  ```sh
  sm-dev --run Dname eval --page "!!document.createElement('canvas').getContext('webgl2')"
  ```
- Don't use `--browser-type chrome` without `--headed` for these scripts.
  Headless Chrome can lack WebGL where headless Chromium draws it in software.

## Reading the clipboard

Writing to the clipboard works, headless too. A page that reads it needs a
permission that the test browser doesn't grant, with or without `--headed`.

## Hidden and background tabs

In the default temp browser, every tab reports `visible` and focused, even a
background tab or a minimized window, headless or headed. To test what a script
does when its tab is hidden:

- Start the run with `--browser-type chrome` (headless works too). There, `newtab`
  hides the tab behind it, as switching tabs would, and `focus T1` shows T1 again.
  - Background tabs then get no animation frames, and `click` on one fails until
    it's in front.
  - Their timers can be throttled too. If a script's timers seem stalled, `focus`
    its tab.
  - An `--open-browser` browser's tabs behave the same way.
- Or fake it in the page:

  ```sh
  sm-dev --run Dname eval --page "Object.defineProperty(document, 'hidden', {get: () => true}); Object.defineProperty(document, 'visibilityState', {get: () => 'hidden'}); document.dispatchEvent(new Event('visibilitychange'))"
  ```

## Early scripts in tabs the page opens

In a tab that a run's tab opened (a popup, or a link to a new tab),
`@run-at document-start` code may run after the page's first inline scripts,
where SourceMonkey alone would run it first. A script that hooks `fetch` or
`XMLHttpRequest` early may miss page code there.

- To avoid this, open the URL with `newtab`. Scripts run at their normal time in
  the tabs the run opens itself.
