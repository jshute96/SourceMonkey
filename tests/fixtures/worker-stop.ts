// Stop the extension's service worker the way Chrome does when it has
// been idle for 30 seconds, for tests of what has to survive that.
//
// Page-level CDP (`ServiceWorker.stopAllWorkers`) doesn't reach an
// extension's worker, so this uses the Stop button on
// chrome://serviceworker-internals. Nothing starts a new worker until
// an event arrives: `wakeServiceWorker` sends one.

import type { BrowserContext } from '@playwright/test';
import { expect } from '@playwright/test';

export async function stopServiceWorker(ctx: BrowserContext, extensionId: string): Promise<void> {
  const internals = await ctx.newPage();
  try {
    await internals.goto('chrome://serviceworker-internals/');
    const registration = internals.locator('.serviceworker-registration', { hasText: extensionId });
    await registration.getByRole('button', { name: 'Stop' }).first().click();
    await expect(registration.locator('.serviceworker-running-status .value').first()).toHaveText('STOPPED');
  } finally {
    await internals.close();
  }
}

// Start a new worker by loading a page: the worker's navigation
// listeners wake it. Calls through `sm` then reach the new worker.
export async function wakeServiceWorker(ctx: BrowserContext, url: string): Promise<void> {
  const page = await ctx.newPage();
  await page.goto(url);
  await page.close();
}
