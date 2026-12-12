// Tests for the install-in-* skills' commands, one spec for each skill.
// The commands come from the skill's own SKILL.md, so a wrong URL,
// extension ID or command there fails a test.
//
// `skillTest(skill, manager)` gives a `test` whose `skill` fixture has a
// new browser with that manager installed. For example,
// `skill.opened('install', url, { '/path/file.user.js': file })`:
//
// 1. Finds the `install` action in SKILL.md, and its command:
//      <open> "<control-page>?add=/path/file.user.js"
// 2. Fills in `<open>` and `<control-page>` from the skill's setup
//    section, and the example path with the test's own file.
// 3. Runs the command in bash, as an agent would. A stand-in
//    `google-chrome` passes the URL to the test's browser.
// 4. Returns the tab that opens, once its URL matches `url`.
//
// The test then does what the person would do in that tab, such as click
// Install, and checks the manager's scripts with `skill.scriptList()`.
//
// Each action needs a test: nothing notices a new one without. The
// skills' prose isn't tested.
//
// The parsing depends on SKILL.md's layout: a "* `action`:" list item
// for each action, a "- `<control-page>`:" item giving the URL, and a
// table of `<open>` and `<copy>` with a column for each system.
//
// The stand-ins, which are on PATH for the commands:
//
// - `google-chrome` starts Chromium on the test browser's profile, so
//   Chromium hands the URL to the browser already running there, as
//   Chrome does for a person, and exits.
// - A headless browser refuses URLs handed over that way. So the browser
//   is a headed one on Ozone's `headless` platform (Chromium's display
//   layer on Linux), which draws no windows and needs no display.
// - `xclip` writes a file, so a test neither needs the real one nor
//   touches the person's clipboard.
// - `open` and `pbcopy` let the macOS commands run here on Linux, and
//   `start` and `powershell.exe` the Windows ones.

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { chromium, expect, test as base, type Page } from '@playwright/test';

import { launchExtensionBrowser, type LaunchedExtensionBrowser } from '../../lib/harness/extension-launch.js';
import { fetchedVersion } from '../../lib/harness/manager-fetch.js';
import { MANAGERS, type ManagerName } from '../../lib/harness/managers.js';
import { renderUserscript } from './scripts-dir.js';
import { UserscriptServer } from './userscript-server.js';

const SKILLS = fileURLToPath(new URL('../../skills', import.meta.url));
const CLI = fileURLToPath(new URL('../../lib/harness/cli.js', import.meta.url));
const NO_WINDOWS = '--ozone-platform=headless';
// That platform's screen is 1x1 by default, which leaves a page no area,
// so nothing in it counts as visible.
const SIZES = ['--ozone-override-screen-size=1600,1200', '--window-size=1280,900'];
// How long a command's tab may take to reach its URL.
const OPEN_TIMEOUT_MS = 15_000;

/** A column of the skills' table of each system's commands. */
export type System = 'Linux' | 'macOS' | 'Windows';

/**
 * A `test` for a skill's commands, with its `skill` fixture. Set which
 * system's commands run with `test.use({ system })`.
 */
export function skillTest(skill: string, manager: ManagerName) {
  return base.extend<{ system: System; skill: SkillCommands }>({
    system: ['Linux', { option: true }],
    skill: async ({ system }, use, testInfo) => {
      testInfo.skip(process.platform !== 'linux', 'The windowless browser these run against is Linux only');
      testInfo.skip(manager !== 'sourcemonkey' && fetchedVersion(manager) === null,
        `No ${MANAGERS[manager].name} fetched: run sm-dev --manager ${MANAGERS[manager].short} manager fetch`);
      testInfo.setTimeout(90_000);
      const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'sm-dev-skill-')));
      try {
        const browser = await launchExtensionBrowser({ manager, fileAccess: true, headed: true, args: [NO_WINDOWS, ...SIZES] });
        try {
          if (manager === 'violentmonkey') await violentmonkeyReady(browser, dir);
          await use(new SkillCommands(skill, manager, browser, dir, system));
        } finally {
          await browser.close();
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  });
}

// Serves a page the test's scripts match. `check` gets a function that
// reloads the page until a script has set its title to the one given.
export async function withPage(skill: SkillCommands, check: (expectTitle: (title: string) => Promise<void>) => Promise<void>): Promise<void> {
  const server = await UserscriptServer.start();
  try {
    server.setRoute('/page.html', '<title>Page</title>', { contentType: 'text/html' });
    const page = await skill.browser.context.newPage();
    await check((title) => expect(async () => {
      await page.goto(`${server.baseUrl}/page.html`);
      // TM runs scripts shortly after the page loads.
      await expect(page).toHaveTitle(title, { timeout: 1000 });
    }).toPass({ timeout: 10_000 }));
  } finally {
    await server.stop();
  }
}

// Waits until VM catches `.user.js` files. Just after the browser
// launches, it misses them, and the tab shows the file's text.
async function violentmonkeyReady(browser: LaunchedExtensionBrowser, dir: string): Promise<void> {
  const file = path.join(dir, 'ready.user.js');
  writeFileSync(file, renderUserscript({ relativePath: '', meta: { name: 'Ready' }, body: '' }));
  const page = await browser.context.newPage();
  for (let tries = 0; tries < 15; tries++) {
    // VM's install page can cut off this navigation.
    await page.goto(pathToFileURL(file).href).catch(() => undefined);
    const caught = await page.waitForURL(/\/confirm\/index\.html/, { timeout: 1000 }).then(() => true, () => false);
    if (caught) return page.close();
  }
  throw new Error('Violentmonkey did not open its install page for a file');
}

interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export class SkillCommands {
  private readonly skillDir: string;
  private readonly text: string;
  private readonly clipboardFile: string;
  private readonly env: NodeJS.ProcessEnv;

  /** `dir` is the test's temp folder, which also holds the stand-ins and sm-dev's files. */
  constructor(
    skill: string, private readonly manager: ManagerName, readonly browser: LaunchedExtensionBrowser,
    readonly dir: string, private readonly system: System,
  ) {
    this.skillDir = path.join(SKILLS, skill);
    this.text = readFileSync(path.join(this.skillDir, 'SKILL.md'), 'utf8');
    this.clipboardFile = path.join(dir, 'clipboard');
    const bin = path.join(dir, 'bin');
    mkdirSync(bin);
    const standIn = (name: string, body: string): void => writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    const chrome = `exec "$TEST_CHROMIUM" --user-data-dir="$TEST_PROFILE" ${NO_WINDOWS} "$@"`;
    standIn('google-chrome', chrome);
    standIn('open', `[ "$1" = -a ] && [ "$2" = "Google Chrome" ] || exit 1\nshift 2\n${chrome}`);
    standIn('xclip', '[ "$*" = "-selection clipboard" ] || exit 1\ncat > "$TEST_CLIPBOARD"');
    standIn('pbcopy', 'cat > "$TEST_CLIPBOARD"');
    standIn('start', `[ "$1" = chrome ] || exit 1\nshift\n${chrome}`);
    standIn('powershell.exe', '[ "$1" = -NoProfile ] && [ "$2" = -Command ] || exit 1\ncat > "$TEST_CLIPBOARD"');
    this.env = {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      TEST_CHROMIUM: chromium.executablePath(),
      TEST_PROFILE: browser.profile,
      TEST_CLIPBOARD: this.clipboardFile,
      CLAUDE_SKILL_DIR: this.skillDir,
    };
  }

  /**
   * Runs the command the skill gives for `action`, and returns the tab
   * it opens, once the tab's URL matches `url`. `replace` maps the
   * command's example paths to the test's own.
   */
  async opened(action: string, url: RegExp, replace?: Record<string, string>): Promise<Page> {
    const { context } = this.browser;
    const matches = (page: Page): Promise<boolean> => page.waitForURL(url, { timeout: OPEN_TIMEOUT_MS }).then(() => true, () => false);
    const [page] = await Promise.all([
      context.waitForEvent('page', { predicate: matches, timeout: OPEN_TIMEOUT_MS }).catch(() => null),
      this.run(action, replace),
    ]);
    if (!page) throw new Error(`The ${action} command opened no tab matching ${url}. Open tabs: ${context.pages().map((p) => p.url()).join(', ')}`);
    return page;
  }

  /** Writes a script for pages on 127.0.0.1 under `dir`, and returns its path. */
  writeScript(relativePath: string, name: string, body = ''): string {
    const file = path.join(this.dir, relativePath);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, renderUserscript({ relativePath, meta: { name, match: ['http://127.0.0.1/*'], grant: ['none'] }, body }));
    return file;
  }

  /** The scripts installed in the manager, as `sm-dev script list` prints them. */
  async scriptList(): Promise<string> {
    const { code, stdout, stderr } = await this.smDev('script', 'list');
    if (code !== 0) throw new Error(`sm-dev script list failed: ${stderr}`);
    return stdout;
  }

  /**
   * The command the skill gives for an action: the first code span in
   * the action's list item that starts with `starts`.
   */
  private command(action: string, starts = '<open>'): string {
    const item = this.text.split(/^(?=\* |## )/m).find((part) => part.startsWith(`* \`${action}\`:`));
    if (!item) throw new Error(`SKILL.md has no action ${action}`);
    const spans = [...item.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    const found = spans.find((span) => span.startsWith(starts));
    if (!found) throw new Error(`SKILL.md gives no ${starts} command for ${action}`);
    return found;
  }

  // The URL the skill gives for `<control-page>`.
  private controlPage(): string {
    const url = /^- `<control-page>`:[^`]*`([^`]+)`/m.exec(this.text)?.[1];
    if (!url) throw new Error('SKILL.md gives no URL for <control-page>');
    return url;
  }

  // What the skill's table gives for `<open>` or `<copy>` on the system.
  private systemCommand(placeholder: string): string {
    const cells = (start: string): string[] => {
      const row = this.text.split('\n').find((line) => line.startsWith(start));
      if (!row) throw new Error(`SKILL.md has no table row starting ${start}`);
      return row.split('|').map((cell) => cell.trim());
    };
    const cell = cells(`| \`${placeholder}\` |`)[cells('| | Linux |').indexOf(this.system)];
    const command = /^`([^`]+)`$/.exec(cell ?? '')?.[1];
    if (!command) throw new Error(`SKILL.md gives no ${placeholder} for ${this.system}`);
    return command;
  }

  /**
   * Runs an action's command, with `replace`'s placeholders filled in,
   * and `<control-page>`, `<open>` and `<copy>` with what the skill
   * gives for them.
   */
  async run(action: string, replace: Record<string, string> = {}, starts?: string): Promise<void> {
    let command = this.command(action, starts);
    for (const [placeholder, value] of Object.entries(replace)) {
      if (!command.includes(placeholder)) throw new Error(`The ${action} command has no ${placeholder}: ${command}`);
      command = command.replace(placeholder, () => value);
    }
    if (command.includes('<control-page>')) command = command.replace('<control-page>', () => this.controlPage());
    for (const placeholder of ['<open>', '<copy>']) {
      if (command.includes(placeholder)) command = command.replace(placeholder, () => this.systemCommand(placeholder));
    }
    const result = await this.exec('bash', ['-c', `set -o pipefail\n${command}`]);
    if (result.code !== 0) throw new Error(`Failed with ${result.code}: ${command}\n${result.stderr}`);
  }

  /** What the commands last copied. */
  clipboard(): string {
    return existsSync(this.clipboardFile) ? readFileSync(this.clipboardFile, 'utf8') : '';
  }

  // Runs an sm-dev command on the browser's manager.
  private smDev(...words: string[]): Promise<CommandResult> {
    return this.exec(process.execPath, [CLI, '--existing-browser', '--manager', MANAGERS[this.manager].short, ...words], {
      SM_DEV_RUNS_DIR: this.dir,
      SM_DEV_LOGS_DIR: this.dir,
      SM_DEV_BROWSER: this.browser.endpoint,
      SM_DEV_TM_IDS: path.join(this.dir, 'tm-ids.json'),
    });
  }

  private exec(file: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<CommandResult> {
    return new Promise((resolve) => {
      const child = execFile(file, args, { env: { ...this.env, ...env }, cwd: this.dir, timeout: 30_000 }, (_err, stdout, stderr) => {
        resolve({ code: child.exitCode, stdout, stderr });
      });
      // With nothing to write: a write could fail if the command has ended.
      child.stdin?.end();
    });
  }
}
