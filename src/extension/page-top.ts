// The top part of a page that stays in place as it scrolls, the space a
// page keeps for its scrollbar, and the size of a screen pixel.

// The width a scrollbar takes from a page: 0 where they overlay it.
function measureScrollbar(): number {
  const probe = document.createElement('div');
  probe.style.cssText = 'position: absolute; visibility: hidden; width: 100px; height: 100px; overflow: scroll;';
  document.body.appendChild(probe);
  const width = probe.offsetWidth - probe.clientWidth;
  probe.remove();
  return width;
}

// For a `has-dialogs` page: give styles.css the width of the space to
// keep. Browser zoom changes it, and fires `resize`.
export function keepScrollbarSpace(): void {
  const set = (): void => {
    document.documentElement.style.setProperty('--scrollbar-width', `${measureScrollbar()}px`);
  };
  window.addEventListener('resize', set);
  set();
}

// Set `--device-px` on the page to the size of one screen pixel in CSS
// px, for lengths that CSS rounds to whole screen pixels. Browser zoom
// changes it, and fires `resize`.
export function trackDevicePixel(): void {
  const set = (): void => {
    document.documentElement.style.setProperty('--device-px', `${1 / window.devicePixelRatio}px`);
  };
  window.addEventListener('resize', set);
  set();
}

// For a page with a `#page-top`, which stays in place (styles.css): set
// its height as `--sticky-top` on the page, for what sticks under it and
// for where jumps land, and mark it `scrolled` once something has
// scrolled beneath it, which draws a line under it.
export function trackPageTop(): void {
  const top = document.getElementById('page-top')!;
  const root = document.documentElement;
  new ResizeObserver(() => {
    root.style.setProperty('--sticky-top', `${top.offsetHeight}px`);
  }).observe(top, { box: 'border-box' });
  const markScrolled = (): void => { top.classList.toggle('scrolled', window.scrollY > 0); };
  window.addEventListener('scroll', markScrolled, { passive: true });
  markScrolled();
}
