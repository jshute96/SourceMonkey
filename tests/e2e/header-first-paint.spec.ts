// The collections page's header controls are in its HTML in their
// finished form, so the row doesn't move when collections.js runs.

import { test, expect } from '../fixtures/extension';

test('the collections page script leaves the header controls as the HTML drew them', async ({
  extensionContext, extensionId, sm,
}) => {
  void sm; // Resets state, so the global switch is on.
  const page = await extensionContext.newPage();
  await page.goto(`chrome-extension://${extensionId}/collections.html`);
  await expect(page.getByText('No collections yet')).toBeVisible();

  const { live, shipped } = await page.evaluate(async () => {
    const row = document.querySelector('.page-header-actions')!;
    const describe = () => [...row.children].map((el) => {
      const r = el.getBoundingClientRect();
      return { html: el.outerHTML, x: r.x, y: r.y, width: r.width, height: r.height };
    });
    const live = describe();
    // The same row, as the page's file has it.
    const text = await (await fetch(location.href)).text();
    const file = new DOMParser().parseFromString(text, 'text/html');
    row.innerHTML = file.querySelector('.page-header-actions')!.innerHTML;
    return { live, shipped: describe() };
  });
  expect(live.length).toBeGreaterThan(0);
  expect(live).toEqual(shipped);
  await page.close();
});
