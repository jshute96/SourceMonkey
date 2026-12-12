// The install-in-Tampermonkey skill's commands, run as its SKILL.md gives
// them. tests/fixtures/skill-commands.ts explains how these tests work.
// Skipped when sm-dev has no fetched copy of Tampermonkey.

import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

import { expect, type Page } from '@playwright/test';

import { skillTest, withPage, type SkillCommands, type System } from '../fixtures/skill-commands.js';

const test = skillTest('install-in-Tampermonkey', 'tampermonkey');

const ASK = /\/ask\.html/;

// Opens the install page, and clicks its button as the person would.
async function install(skill: SkillCommands, action: 'install-raw' | 'install-pointer', replace: Record<string, string>, button = 'Install'): Promise<void> {
  const page = await skill.opened(action, ASK, replace);
  await page.locator(`input[value="${button}"]`).first().click();
}

// Replaces the text in the page's script editor and saves it.
async function paste(page: Page, text: string): Promise<void> {
  const editor = page.locator('.CodeMirror').filter({ visible: true });
  await expect(editor).toContainText('==UserScript==');
  await editor.click();
  await page.keyboard.press('Control+A');
  await page.evaluate((pasted) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', pasted);
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, text);
  await page.keyboard.press('Control+S');
}

test('dashboard opens the list of scripts', async ({ skill }) => {
  const page = await skill.opened('dashboard', /options\.html#nav=dashboard$/);
  await expect(page.getByText('No script is installed')).toBeVisible();
});

// Only `<open>` and `<copy>` differ by system, and this test uses both, so
// the other tests run just the Linux commands.
for (const system of ['Linux', 'macOS', 'Windows'] as System[]) {
  test.describe(`with the ${system} commands`, () => {
    test.use({ system });

    test('install-paste copies the script to paste into a new one, or over it to reinstall', async ({ skill }) => {
      const file = skill.writeScript('one.user.js', 'One', 'document.title = "first";\n');
      await skill.run('install-paste', { '<script>': file }, 'cat');
      expect(skill.clipboard()).toBe(readFileSync(file, 'utf8'));
      await paste(await skill.opened('new', /options\.html#nav=new-user-script\+editor$/), skill.clipboard());
      await expect.poll(() => skill.scriptList()).toMatch(/: One\b/);

      skill.writeScript('one.user.js', 'One again', 'document.title = "second";\n');
      await skill.run('install-paste', { '<script>': file }, 'cat');
      const page = await skill.opened('dashboard', /options\.html#nav=dashboard$/);
      await page.locator('td.script_name').getByText('One', { exact: true }).click();
      await paste(page, skill.clipboard());
      await expect.poll(() => skill.scriptList()).toContain(': One again');
      expect(await skill.scriptList()).not.toMatch(/: One \d/);
    });
  });
}

test('install-raw installs a copy of the script, and reinstall updates it', async ({ skill }) => {
  const file = skill.writeScript('one.user.js', 'One', 'document.title = "first";\n');
  await install(skill, 'install-raw', { '<script>': file });
  await withPage(skill, async (expectTitle) => {
    await expectTitle('first');
    skill.writeScript('one.user.js', 'One', 'document.title = "second";\n');
    // TM ignores a file opened again within about a second of installing it.
    await skill.browser.context.pages()[0]!.waitForTimeout(2000);
    // The skill's reinstall runs the install command again.
    await install(skill, 'install-raw', { '<script>': file }, 'Reinstall');
    await expectTitle('second');
  });
  expect((await skill.scriptList()).match(/: One\b/g)).toHaveLength(1);
});

test('install-pointer installs a script that runs the local file, edits included', async ({ skill }) => {
  // A name the pointer has to percent-encode in its URL.
  const name = 'my dir/one #1.user.js';
  const file = skill.writeScript(name, 'One', 'document.title = "first";\n');
  const pointer = path.join(skill.dir, 'pointer.user.js');
  await skill.run('install-pointer', { '<script>': file, '<pointer>': pointer }, '"${CLAUDE_SKILL_DIR}');
  await install(skill, 'install-pointer', { '<pointer>': pointer });
  await expect.poll(() => skill.scriptList()).toMatch(/: One\b/);
  // The skill allows this once it's installed.
  rmSync(pointer);

  await withPage(skill, async (expectTitle) => {
    await expectTitle('first');
    skill.writeScript(name, 'One', 'document.title = "second";\n');
    await expectTitle('second');
  });
});

test('a pointer and a raw copy of the same script replace each other', async ({ skill }) => {
  const file = skill.writeScript('one.user.js', 'One');
  const pointer = path.join(skill.dir, 'pointer.user.js');
  await skill.run('install-pointer', { '<script>': file, '<pointer>': pointer }, '"${CLAUDE_SKILL_DIR}');
  await install(skill, 'install-raw', { '<script>': file });
  await expect.poll(() => skill.scriptList()).toContain(file);
  await install(skill, 'install-pointer', { '<pointer>': pointer }, 'Reinstall');
  await expect.poll(() => skill.scriptList()).toContain(pointer);
  await install(skill, 'install-raw', { '<script>': file }, 'Reinstall');
  await expect.poll(() => skill.scriptList()).toContain(file);
  expect((await skill.scriptList()).match(/: One\b/g)).toHaveLength(1);
});
