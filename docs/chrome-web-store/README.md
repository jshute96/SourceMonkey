# Chrome Web Store listing files

The text and images uploaded to SourceMonkey's Chrome Web Store
listing, and notes on how they were made.

- `description.txt`: the listing's description. The store shows it as
  plain text, so it uses no markup, just capitalized headings and •
  bullets.
- `promo-tile.png`: the 440x280 small promo tile, rendered from
  `promo-tile.html`.
- `screenshot1.png`, `screenshot2.png`: the listing's screenshots, also
  shown at the top of the main README.

## Promo tile

Render it again after changing `promo-tile.html`:

```sh
node docs/chrome-web-store/render-promo-tile.mjs
```

- The store shows the tile at about 374x237, on a light gray-blue card
  (`#f0f4f9`), with its corners rounded by about 13px at that size
  (about 15px at full size).
- So the dark frame's inner corners are rounded by 8px: about 15px less
  the 8px frame, which keeps the frame an even width round the corners.
  A thin border all the way round doesn't work: the rounding clips it
  at the corners.
- The colors are the extension's header bar colors, from
  `src/styles.css`.

## Screenshots

The store takes screenshots of exactly 1280x800 (or 640x400). These
show the whole browser window, toolbar included.

### Sizing the window

Run this command, then click the browser window within two seconds. It
resizes the active window (on Linux with X11, using `wmctrl`):

```sh
sleep 2 && wmctrl -r :ACTIVE: -b remove,maximized_vert,maximized_horz && wmctrl -r :ACTIVE: -e 0,-1,-1,1322,842
```

- The size given is 1322x842 because it includes the window's frame,
  which isn't in the capture. The frame's size depends on the desktop.
- Check that the capture is exactly 1280x800 with
  `identify <file>`, and adjust the size if it isn't.

### The popup screenshot

The popup can cover example.com's text. One way to move the page's text
column to the left of it is to add a style to the open page (with
`Runtime.evaluate` on that tab, through the browser's DevTools protocol,
which leaves the popup open):

```css
body { margin: 0 0 0 .5em; padding-left: 1em; padding-right: 0; max-width: 24em }
```

Reloading the tab puts the page back as it was.

### Border

The screenshots get a 1-pixel black border, so they stand out on
GitHub's white page. It replaces the outer pixel, so the size stays
1280x800. The command also fills any transparent window edges with
white:

```sh
convert screenshot1.png -background white -alpha remove -alpha off -shave 1x1 -bordercolor black -border 1 screenshot1.png
```
