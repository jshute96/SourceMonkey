// The install-in-Violentmonkey skill's commands, run as its SKILL.md gives
// them. tests/fixtures/skill-commands.ts explains how these tests work.
// Skipped when sm-dev has no fetched copy of Violentmonkey.

import { expect, type Page } from '@playwright/test';

import { skillTest, withPage, type SkillCommands, type System } from '../fixtures/skill-commands.js';

const test = skillTest('install-in-Violentmonkey', 'violentmonkey');

const CONFIRM = /\/confirm\/index\.html/;

// Opens the install page, and clicks the button named as the person would.
async function install(skill: SkillCommands, action: string, file: string, button: string | RegExp): Promise<Page> {
  const page = await skill.opened(action, CONFIRM, { '<script>': file });
  await page.getByRole('button', { name: button }).click();
  return page;
}

test('dashboard opens the list of scripts', async ({ skill }) => {
  const page = await skill.opened('dashboard', /options\/index\.html#scripts$/);
  await expect(page.locator('.page-options')).toBeVisible();
});

test('new opens the editor with a new script', async ({ skill }) => {
  const page = await skill.opened('new', /options\/index\.html#scripts\/_new$/);
  await expect(page.locator('.CodeMirror').filter({ visible: true })).toContainText('==UserScript==');
});

// Only `<open>` differs by system, and every command uses it the same way,
// so the other tests run just the Linux commands.
for (const system of ['Linux', 'macOS', 'Windows'] as System[]) {
  test.describe(`with the ${system} commands`, () => {
    test.use({ system });

    test('install-copy installs the script, and reinstall updates it', async ({ skill }) => {
      const file = skill.writeScript('one.user.js', 'One', 'document.title = "first";\n');
      await install(skill, 'install-copy', file, 'Install');
      await expect.poll(() => skill.scriptList()).toMatch(/: One\b/);

      await withPage(skill, async (expectTitle) => {
        await expectTitle('first');
        skill.writeScript('one.user.js', 'One', 'document.title = "second";\n');
        // The skill's reinstall runs the install command again.
        await install(skill, 'install-copy', file, 'Reinstall');
        await expectTitle('second');
      });
      expect((await skill.scriptList()).match(/: One\b/g)).toHaveLength(1);
    });
  });
}

test('install-tracked installs the script, and reinstalls it as the file changes', async ({ skill }) => {
  const file = skill.writeScript('one.user.js', 'One', 'document.title = "first";\n');
  await install(skill, 'install-tracked', file, /Track external edits/);
  await withPage(skill, async (expectTitle) => {
    await expectTitle('first');
    skill.writeScript('one.user.js', 'One', 'document.title = "second";\n');
    await expectTitle('second');
  });
});
