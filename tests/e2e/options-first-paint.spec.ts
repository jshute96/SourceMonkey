// The Options page appears with its stored settings filled in, rather
// than showing empty controls first.

import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/extension';

type Recorded = Window & { firstShown?: { days: string; autoRefresh: boolean; last: string; token: string } };

// Delays the page's storage reads, and records what its controls show in
// the first frame where the page is visible.
async function recordFirstShown(page: Page, delayMs: number): Promise<void> {
  await page.addInitScript((delay) => {
    const area = chrome.storage.local;
    const get = area.get.bind(area) as (keys: unknown) => Promise<Record<string, unknown>>;
    (area as unknown as { get: typeof get }).get = async (keys) => {
      await new Promise((resolve) => setTimeout(resolve, delay));
      return get(keys);
    };
    const check = (): void => {
      const days = document.querySelector<HTMLInputElement>('#history-days');
      if (!days || getComputedStyle(days).visibility === 'hidden') {
        requestAnimationFrame(check);
        return;
      }
      (window as Recorded).firstShown = {
        days: days.value,
        autoRefresh: document.querySelector<HTMLInputElement>('#auto-refresh')!.checked,
        last: document.querySelector('#auto-refresh-last')!.textContent!.trim(),
        token: document.querySelector('#github-token-status')!.textContent!,
      };
    };
    requestAnimationFrame(check);
  }, delayMs);
}

const firstShown = (page: Page) => page.evaluate(() => (window as Recorded).firstShown);

test('appears with the stored settings filled in', async ({ extensionContext, extensionId, sm }) => {
  void sm;
  const page = await extensionContext.newPage();
  await recordFirstShown(page, 30);
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  await expect.poll(() => firstShown(page)).toEqual({
    days: '180',
    autoRefresh: true,
    last: 'Last automatic update: none yet.',
    token: expect.stringContaining('No token saved'),
  });
  await expect(page.locator('#storage-usage tr.total')).toBeVisible();
  await page.close();
});

test('appears after a second even if the settings are slow to read', async ({
  extensionContext, extensionId, sm,
}) => {
  void sm;
  const page = await extensionContext.newPage();
  await recordFirstShown(page, 4000);
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  await expect.poll(() => firstShown(page)).toMatchObject({ days: '' });
  await expect(page.locator('#history-days')).toHaveValue('180');
  await page.close();
});
