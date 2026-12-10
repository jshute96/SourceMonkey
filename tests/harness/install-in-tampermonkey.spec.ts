// The install-in-Tampermonkey skill's commands, run as its SKILL.md gives
// them. tests/fixtures/skill-commands.ts explains how these tests work.
// Skipped when sm-dev has no fetched copy of Tampermonkey.

import { readFileSync } from 'node:fs';

import { expect } from '@playwright/test';

import { skillTest, type SkillCommands, type System } from '../fixtures/skill-commands.js';
import { UserscriptServer } from '../fixtures/userscript-server.js';

const test = skillTest('install-in-Tampermonkey', 'tampermonkey');

// Follows the skill's install steps: copies the script, opens the new
// script page, then pastes and saves as the person would.
async function install(skill: SkillCommands, action: 'install-raw' | 'install-pointer', file: string): Promise<void> {
  await skill.run(action, { '<script>': file }, action === 'install-raw' ? 'cat' : '"${CLAUDE_SKILL_DIR}');
  const page = await skill.opened('new', /options\.html#nav=new-user-script\+editor$/);
  const editor = page.locator('.CodeMirror').filter({ visible: true });
  await expect(editor).toContainText('==UserScript==');
  await editor.click();
  await page.keyboard.press('Control+A');
  await page.evaluate((text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, skill.clipboard());
  await page.keyboard.press('Control+S');
}

test('dashboard opens the list of scripts', async ({ skill }) => {
  const page = await skill.opened('dashboard', /options\.html#nav=dashboard$/);
  await expect(page.getByText('No script is installed')).toBeVisible();
});

// Only `<open>` and `<copy>` differ by system, and this test uses both, so
// the other tests run just the Linux commands.
for (const system of ['Linux', 'macOS'] as System[]) {
  test.describe(`with the ${system} commands`, () => {
    test.use({ system });

    test('install-raw installs a copy of the script', async ({ skill }) => {
      const file = skill.writeScript('one.user.js', 'One', 'document.title = "raw";\n');
      await install(skill, 'install-raw', file);
      expect(skill.clipboard()).toBe(readFileSync(file, 'utf8'));
      await expect.poll(() => skill.scriptList()).toMatch(/: One\b/);
    });
  });
}

test('install-pointer installs a script that runs the local file, edits included', async ({ skill }) => {
  const file = skill.writeScript('one.user.js', 'One', 'document.title = "first";\n');
  await install(skill, 'install-pointer', file);
  await expect.poll(() => skill.scriptList()).toContain('One (from local file)');

  const server = await UserscriptServer.start();
  try {
    server.setRoute('/page.html', '<title>Page</title>', { contentType: 'text/html' });
    const page = await skill.browser.context.newPage();
    await page.goto(`${server.baseUrl}/page.html`);
    await expect(page).toHaveTitle('first');
    skill.writeScript('one.user.js', 'One', 'document.title = "second";\n');
    await page.reload();
    await expect(page).toHaveTitle('second');
  } finally {
    await server.stop();
  }
});
