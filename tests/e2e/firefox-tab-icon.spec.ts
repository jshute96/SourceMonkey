// Firefox gives an extension's pages no icon of their own accord, so the
// build adds one (scripts/build.mjs).
import { test, expect, IN_FIREFOX } from '../fixtures/extension';

test('SourceMonkey\'s tabs show its icon in Firefox', async ({ extensionContext, extensionId, sm: _sm }) => {
  test.skip(!IN_FIREFOX, 'Chrome shows the extension\'s icon itself');
  for (const name of ['collections', 'userscript', 'options', 'history', 'compare', 'welcome']) {
    const page = await extensionContext.newPage();
    await page.goto(`chrome-extension://${extensionId}/${name}.html`);
    await expect.poll(() => extensionContext.serviceWorkers()[0]!.evaluate(async (path) => (
      (await chrome.tabs.query({})).find((t) => t.url?.includes(path))?.favIconUrl
    ), `/${name}.html`), name).toMatch(/^(data:image\/png|moz-extension:.*icon-48\.png)/);
    await page.close();
  }
});
