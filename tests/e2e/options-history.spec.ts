// The Options page's History section: how many days to keep, and deleting
// old or all history (docs/change-history.md#retention).

import { test, expect, EXTENSION_SCHEME } from '../fixtures/extension';

const DAY = 24 * 60 * 60 * 1000;

test('sets the retention days, and deletes old or all history after asking', async ({
  extensionContext, extensionId, sm, getServiceWorker,
}) => {
  const entry = (id: number, daysAgo: number, scripts = 0) => ({
    id, time: Date.now() - daysAgo * DAY, action: 'add-collection',
    collection: { id: `c${id}`, name: `C${id}`, location: `container:c${id}` },
    scripts: Array.from({ length: scripts }, (_, i) => ({
      change: 'added', operation: 'add-collection', trigger: 'ui', time: 1, scriptId: `s${id}-${i}`, name: 'S', location: 'x',
    })),
  });
  await sm.seedStorage({
    historyMeta: { nextId: 4, firstChunk: 0, seenId: 3 },
    'history:0': [entry(1, 40), entry(2, 20, 3), entry(3, 1)],
  });
  const sw = await getServiceWorker();
  const ids = () => sw.evaluate(async () => {
    const got = await chrome.storage.local.get('history:0');
    return ((got['history:0'] ?? []) as { id: number }[]).map((e) => e.id);
  });
  const page = await extensionContext.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  const days = page.locator('#history-days');
  // Typed over, since `fill` adds to a number box in Firefox.
  const setDays = async (n: string): Promise<void> => {
    await days.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(n);
  };
  const daysStatus = page.locator('#history-days-status');
  const deleteStatus = page.locator('#history-delete-status');
  const dialog = page.locator('dialog.confirm-dialog');
  const deleteOld = page.getByRole('button', { name: 'Delete old history…' });
  const deleteAll = page.getByRole('button', { name: 'Delete all history…' });
  await expect(days).toHaveValue('180');

  // Nothing that old: a message with only OK.
  await deleteOld.click();
  await expect(dialog.locator('.dlg-title')).toHaveText('There is no history older than 180 days');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeHidden();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();

  // Not a number of days.
  await setDays('0');
  await deleteOld.click();
  await expect(daysStatus).toHaveText('The number of days must be a whole number, 1 or more');
  await expect(dialog).toBeHidden();

  await setDays('30');
  await days.press('Enter');
  await expect(daysStatus).toHaveText('Saved');
  expect(await sw.evaluate(() => chrome.storage.local.get('smHistoryRetentionDays')))
    .toEqual({ smHistoryRetentionDays: 30 });
  expect(await ids()).toEqual([1, 2, 3]);

  await deleteOld.click();
  await expect(dialog.locator('.dlg-title')).toHaveText('Delete history older than 30 days?');
  await expect(dialog.locator('.dlg-body')).toHaveText('1 change will be deleted');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(await ids()).toEqual([1, 2, 3]);
  await deleteOld.click();
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(deleteStatus).toHaveText('Deleted 1 change');
  expect(await ids()).toEqual([2, 3]);

  // The page behind doesn't move when the dialog takes its scrollbar.
  const left = async () => (await days.boundingBox())!.x;
  const before = await left();
  await deleteAll.click();
  await expect(dialog.locator('.dlg-title')).toHaveText('Delete all history?');
  expect(await left()).toBe(before);
  await expect(dialog.locator('.dlg-body')).toHaveText('4 changes will be deleted');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(deleteStatus).toHaveText('Deleted 4 changes');
  expect(await ids()).toEqual([]);
  await deleteAll.click();
  await expect(dialog.locator('.dlg-title')).toHaveText('There is no history to delete');
  await dialog.getByRole('button', { name: 'OK' }).click();

  const [history] = await Promise.all([
    extensionContext.waitForEvent('page'),
    page.getByRole('button', { name: 'History', exact: true }).click(),
  ]);
  await expect(history).toHaveURL(`${EXTENSION_SCHEME}//${extensionId}/history.html`);
  await history.close();
  await page.close();
});

test('the GitHub token Show button keeps its width, and needs something in the box', async ({
  extensionContext, extensionId, sm,
}) => {
  void sm;
  const page = await extensionContext.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  const box = page.locator('#github-token');
  const reveal = page.locator('#github-token-reveal');
  const width = async () => (await box.boundingBox())!.width;
  await expect(reveal).toBeDisabled();
  const before = await width();

  await box.fill('ghp_x');
  await page.getByRole('button', { name: 'Show', exact: true }).click();
  await expect(box).toHaveAttribute('type', 'text');
  await expect(page.getByRole('button', { name: 'Hide', exact: true })).toBeEnabled();
  expect(await width()).toBe(before);

  // Emptied, it is disabled and hides the next one.
  await box.fill('');
  await expect(reveal).toBeDisabled();
  await expect(box).toHaveAttribute('type', 'password');
  await page.close();
});
