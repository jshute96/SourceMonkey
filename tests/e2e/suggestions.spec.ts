// The collections page's suggestion box (src/suggestions.ts):
// what it lists, closing it, and the Options checkbox that mirrors it.

import { test, expect } from '../fixtures/extension';

const KEY = 'smShowSuggestions';
const EXAMPLES = 'sourcemonkey-examples';
const EXAMPLE_COM = 'sourcemonkey-example-com';
const GREASYFORK = 'sourcemonkey-greasyfork';

test.describe('suggestion box', () => {

  test('lists every suggestion on a fresh profile, with site links in titles and a list description as bullets', async ({
    extensionContext, extensionId, sm,
  }) => {
    void sm;
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    const items = page.locator('.suggestions .suggestion');
    await expect(items).toHaveCount(3);
    await expect(items.nth(0)).toHaveAttribute('data-suggestion-id', EXAMPLE_COM);
    await expect(items.nth(1)).toHaveAttribute('data-suggestion-id', EXAMPLES);
    await expect(items.nth(2)).toHaveAttribute('data-suggestion-id', GREASYFORK);
    await expect(items.nth(0).locator('span.suggestion-description')).toHaveCount(1);
    await expect(items.nth(2).locator('ul.suggestion-description li')).toHaveCount(2);
    // `**…**` in a description shows in bold, without the asterisks.
    await expect(items.nth(2).locator('ul.suggestion-description li').first().locator('strong'))
      .toHaveText('Show test results for all scripts tested with SourceMonkey.');
    // A site named in a title links to the site; the rest of the title
    // links to the suggestion's info page.
    await expect(items.nth(0).locator('a.suggestion-site')).toHaveAttribute('href', 'https://example.com/');
    await expect(items.nth(2).locator('a.suggestion-site')).toHaveAttribute('href', 'https://greasyfork.org/');
    await expect(items.nth(2).locator('.suggestion-title a').first())
      .toHaveText('SourceMonkey scripts for ');
    await expect(items.nth(1).locator('a.suggestion-site')).toHaveCount(0);
    await page.close();
  });

  test('closing is remembered, and the Options checkbox is the same setting', async ({
    extensionContext, extensionId, sm,
  }) => {
    void sm;
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/collections.html`);
    await page.locator('.suggestions .suggestions-close').click();
    await expect(page.locator('.suggestions')).toHaveCount(0);
    await expect.poll(() => page.evaluate((k) => chrome.storage.local.get(k).then((g) => g[k]), KEY))
      .toBe(false);
    await page.reload();
    await expect(page.locator('#collections .empty-placeholder')).toBeVisible();
    await expect(page.locator('.suggestions')).toHaveCount(0);

    const options = await extensionContext.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    const cb = options.locator('#show-suggestions');
    await expect(cb).not.toBeChecked();
    await cb.check();
    await expect(page.locator('.suggestions .suggestion')).toHaveCount(3);
    await cb.uncheck();
    await expect(page.locator('.suggestions')).toHaveCount(0);
    await options.close();
    await page.close();
  });
});
