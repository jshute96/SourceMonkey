// The install-in-SourceMonkey skill's commands, run as its SKILL.md gives
// them. tests/fixtures/skill-commands.ts explains how these tests work.

import path from 'node:path';

import { expect, type Page } from '@playwright/test';

import { renderUserscript } from '../fixtures/scripts-dir.js';
import { skillTest, type SkillCommands, type System } from '../fixtures/skill-commands.js';
import { UserscriptServer } from '../fixtures/userscript-server.js';

const test = skillTest('install-in-SourceMonkey', 'sourcemonkey');

// Adds a directory as a collection, through the dialog.
async function installDirectory(skill: SkillCommands, directory: string): Promise<Page> {
  const page = await skill.opened('install-directory', /collections\.html\?add=/, { '/path/directory': directory });
  const dialog = page.locator('dialog[open]');
  await expect(dialog.locator('#collection-dialog-location')).toHaveValue(directory);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('section.collection')).toHaveCount(1);
  return page;
}

// Only `<open>` differs by system, and every command uses it the same way,
// so the other tests run just the Linux commands.
for (const system of ['Linux', 'macOS', 'Windows'] as System[]) {
  test.describe(`with the ${system} commands`, () => {
    test.use({ system });

    test('dashboard opens the collections page', async ({ skill }) => {
      const page = await skill.opened('dashboard', /collections\.html$/);
      await expect(page.locator('#add-form')).toBeVisible();
    });
  });
}

test('install opens the script\'s install page, and Install adds it', async ({ skill }) => {
  const file = skill.writeScript('one.user.js', 'One');
  const page = await skill.opened('install', /userscript\.html\?preview=/, { '/path/file.user.js': file });
  await expect(page.locator('#header-summary')).toContainText(file);
  expect(await skill.scriptList()).not.toContain('One');
  await page.locator('#install-btn').click();
  await expect.poll(() => skill.scriptList()).toContain('One');
  expect(await skill.scriptList()).toContain(file);
});

test('install-directory opens the new collection dialog, and Create adds its scripts', async ({ skill }) => {
  skill.writeScript('scripts/one.user.js', 'One');
  skill.writeScript('scripts/sub/two.user.js', 'Two');
  const page = await installDirectory(skill, path.join(skill.dir, 'scripts'));
  // Done with, so a reload doesn't add it again.
  await expect(page).not.toHaveURL(/add=/);
  const list = await skill.scriptList();
  expect(list).toContain('One');
  expect(list).toContain('Two');
});

test('install-directory with the filesystem root adds nothing', async ({ skill }) => {
  const page = await skill.opened('install-directory', /collections\.html\?add=/, { '/path/directory': '/' });
  const dialog = page.locator('dialog[open]');
  await expect(dialog.getByRole('button', { name: 'Create' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  // Left in place, to see what was asked for.
  await expect(page).toHaveURL(/add=/);
  await expect(page.locator('section.collection')).toHaveCount(0);
});

test('the refresh commands re-scan what they name', async ({ skill }) => {
  const server = await UserscriptServer.start();
  try {
    server.setRoute('/web.user.js', renderUserscript({ relativePath: '', meta: { name: 'Web', match: ['http://127.0.0.1/*'] }, body: '' }));
    skill.writeScript('scripts/one.user.js', 'One');
    await installDirectory(skill, path.join(skill.dir, 'scripts'));
    const web = await skill.opened('install', /userscript\.html\?preview=/, { '/path/file.user.js': `${server.baseUrl}/web.user.js` });
    await web.locator('#install-btn').click();
    await expect.poll(() => skill.scriptList()).toContain('Web');

    // Each command's page drops the parameter from its URL once the
    // refresh is done.
    const before = server.requestLog.length;
    const two = skill.writeScript('scripts/two.user.js', 'Two');
    await skill.opened('refresh-file', /collections\.html$/, { '/abs/path': two });
    expect(await skill.scriptList()).toContain('Two');

    skill.writeScript('scripts/three.user.js', 'Three');
    await skill.opened('refresh-local', /collections\.html$/);
    expect(await skill.scriptList()).toContain('Three');
    // Neither fetches the web script again.
    expect(server.requestLog.length).toBe(before);

    skill.writeScript('scripts/four.user.js', 'Four');
    await skill.opened('refresh', /collections\.html$/);
    expect(await skill.scriptList()).toContain('Four');
    expect(server.requestLog.length).toBeGreaterThan(before);
  } finally {
    await server.stop();
  }
});
