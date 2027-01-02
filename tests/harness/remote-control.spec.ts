// Remote control end to end (docs/remote-control.md): the real command
// line, its background server, and SourceMonkey in a browser that the
// commands reach with no debugging port. Playwright drives the browser
// only as the person would: to open the page sm-dev asks for and click.
//
// `SM_DEV_REMOTE_BROWSER` stands in for Google Chrome: a script that
// writes down the URL it is given, which the test then opens.

import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';
import WebSocket from 'ws';

import { launchExtensionBrowser, type LaunchedExtensionBrowser } from '../../lib/harness/extension-launch.js';
import { sourceMonkeyOrigin } from '../../lib/harness/extension-backend.js';
import { RemoteClient } from '../../lib/harness/remote-client.js';
import { test, expect } from '../fixtures/harness.js';

const CLI = fileURLToPath(new URL('../../lib/harness/cli.js', import.meta.url));

interface Result { code: number | null; stdout: string; stderr: string }

let launched: LaunchedExtensionBrowser;
let dir: string;
let port: number;
let opened: string;

test.skip(process.platform === 'win32', 'The stand-in browser is a shell script');

// Below the ports systems give outgoing connections, one of which could
// take it before the server does.
async function freePort(): Promise<number> {
  for (;;) {
    const port = 10_000 + Math.floor(Math.random() * 20_000);
    const server = net.createServer();
    const free = await new Promise<boolean>((resolve) => {
      server.once('error', () => resolve(false));
      server.listen(port, '127.0.0.1', () => resolve(true));
    });
    if (!free) continue;
    await new Promise((resolve) => server.close(resolve));
    return port;
  }
}

function cli(...args: string[]): Promise<Result> {
  const env = { ...process.env, SM_DEV_REMOTE_DIR: dir, SM_DEV_RUNS_DIR: path.join(dir, 'runs'), SM_DEV_LOGS_DIR: dir, SM_DEV_REMOTE_BROWSER: path.join(dir, 'browser.sh') };
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [CLI, ...args], { env, timeout: 40_000 }, (_err, stdout, stderr) => {
      resolve({ code: child.exitCode, stdout, stderr });
    });
  });
}

// The page `command` asked the browser to open, opened. A command that
// ends without asking fails the test with what it printed.
async function openAsked(command: Promise<Result>): Promise<Page> {
  let ended: Result | undefined;
  void command.then((result) => { ended = result; });
  await expect.poll(() => (existsSync(opened) ? 'asked' : ended ?? 'waiting'), { timeout: 15_000 }).toBe('asked');
  const url = readFileSync(opened, 'utf8').trim();
  rmSync(opened);
  const page = await launched.context.newPage();
  await page.goto(url);
  return page;
}

async function allow(): Promise<Result> {
  const connecting = cli('remote', 'connect');
  const page = await openAsked(connecting);
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  const result = await connecting;
  await page.close();
  return result;
}

test.beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'sm-remote-'));
  opened = path.join(dir, 'opened');
  port = await freePort();
  writeFileSync(path.join(dir, 'browser.sh'), `#!/bin/sh\nprintf '%s\\n' "$1" > '${opened}.tmp' && mv '${opened}.tmp' '${opened}'\n`);
  chmodSync(path.join(dir, 'browser.sh'), 0o755);
  expect(await cli('remote', 'port', String(port))).toMatchObject({ code: 0 });
  launched = await launchExtensionBrowser();
});

test.afterEach(async () => {
  await cli('remote', 'stop');
  await launched.close();
  rmSync(dir, { recursive: true, force: true });
});

test('allowed once, a browser runs collection and script commands', async ({ scriptsDir, fixtureServer }) => {
  test.setTimeout(90_000);
  expect((await cli('--remote', 'collection', 'list')).stderr).toContain('No browser is set up for remote control yet');

  const connected = await allow();
  expect(connected.stderr).toContain('click Allow');
  // The link, for another browser or profile.
  expect(connected.stderr).toMatch(/\n {2}chrome-extension:\/\/\w+\/connect-remote-control\.html\?config=file\S+\n/);
  expect(connected.stdout).toContain('the default browser for remote control');
  expect(connected.code).toBe(0);
  // The key is the person's alone, and no command line had it.
  const config = JSON.parse(readFileSync(path.join(dir, 'remote-control.json'), 'utf8')) as { key: string };
  expect(statSync(path.join(dir, 'remote-control.json')).mode & 0o077).toBe(0);
  expect(connected.stdout + connected.stderr).not.toContain(config.key);

  const list = JSON.parse((await cli('--json', 'remote', 'list')).stdout);
  expect(list).toMatchObject({ command: 'remote list', browsers: [{ connected: true, default: true }] });

  scriptsDir.write({ relativePath: 'one.user.js', meta: { name: 'One', match: ['https://example.com/*'] }, body: '' });
  const installed = await cli('--remote', 'script', 'install', path.join(scriptsDir.path, 'one.user.js'));
  expect(installed).toMatchObject({ code: 0, stderr: '' });
  expect((await cli('--remote', 'script', 'list')).stdout).toContain('E1: One');
  expect((await cli(`--remote=${list.browsers[0].name.toLowerCase()}`, 'script', 'E1', 'disable')).code).toBe(0);
  expect(JSON.parse((await cli('--remote', 'script', 'E1', 'show', '--json')).stdout)).toMatchObject({ script: { name: 'One', enabled: false } });
  // What a script did in the person's own tabs.
  scriptsDir.write({
    relativePath: 'logs.user.js', meta: { name: 'Logs', match: [`${fixtureServer.baseUrl}/*`], grant: ['GM_log'] }, body: 'GM_log("hello from it");',
  });
  expect((await cli('--remote', 'script', 'install', path.join(scriptsDir.path, 'logs.user.js'))).code).toBe(0);
  expect((await cli('--remote', 'script', 'Logs', 'tabs')).stdout).toContain('matches no open tabs');
  const visited = await launched.context.newPage();
  await visited.goto(`${fixtureServer.baseUrl}/`);
  await expect.poll(async () => (await cli('--remote', 'script', 'Logs', 'log')).stdout).toContain('hello from it');
  const tabs = (await cli('--remote', 'script', 'Logs', 'tabs')).stdout;
  expect(tabs).toMatch(/^E2: Logs matches 1 open tab:\n/);
  expect(tabs).toContain(`\n  ${fixtureServer.baseUrl}/: Running\n`);
  expect(tabs).toMatch(/\(tab \d+, the current tab\)/);
  // A new fragment is the same page.
  await visited.goto(`${fixtureServer.baseUrl}/#part`);
  expect((await cli('--remote', 'script', 'Logs', 'tabs')).stdout).toContain(`  ${fixtureServer.baseUrl}/#part: Running\n`);
  expect(JSON.parse((await cli('--remote', 'script', 'Logs', 'tabs', '--json')).stdout)).toMatchObject({ tabs: [{ url: `${fixtureServer.baseUrl}/#part`, state: 'running' }] });
  expect(JSON.parse((await cli('--remote', 'script', 'Logs', 'log', '--tail', '1', '--json')).stdout).entries).toHaveLength(1);

  const logFile = path.join(dir, 'log.txt');
  expect((await cli('--remote', 'script', 'Logs', 'log', '--out', logFile)).stdout).toMatch(/^Wrote .*log\.txt \(\d+ log entries\)\n$/);
  expect(readFileSync(logFile, 'utf8')).toMatch(/gm-log \(tab \d+\): hello from it\n/);

  const added = await cli('--remote', 'collection', 'add', scriptsDir.path);
  expect(added.stdout).toContain('with 2 scripts');
  expect((await cli('--remote', 'collection', 'update-file', scriptsDir.path)).stdout).toContain('unchanged');

  // The extension refuses anything but the calls meant for this, and a
  // failure there comes back as its own message.
  process.env.SM_DEV_REMOTE_DIR = dir;
  const client = await RemoteClient.open();
  try {
    await expect(client.call(list.browsers[0].internalId, 'resetAllState' as never, [])).rejects.toThrow('does not allow resetAllState');
    await expect(client.call(list.browsers[0].internalId, 'managed.uninstallScript', ['none'])).rejects.toThrow();
  } finally {
    client.close();
    delete process.env.SM_DEV_REMOTE_DIR;
  }
});

test('scripts are found by name, page and state, and mistakes name what works', async ({ scriptsDir, fixtureServer }) => {
  test.setTimeout(90_000);
  await allow();
  const page = `${fixtureServer.baseUrl}/`;
  for (const [at, version] of [['one', '1.0'], ['two', '2.0']]) {
    scriptsDir.write({ relativePath: `${at}/dark.user.js`, meta: { name: 'Dark mode', match: [`${page}*`], extra: [`// @namespace ${at}`, `// @version ${version}`] }, body: '' });
    expect((await cli('--remote', 'collection', 'add', path.join(scriptsDir.path, at))).code).toBe(0);
  }
  scriptsDir.write({ relativePath: 'other.user.js', meta: { name: 'Other', match: ['https://example.com/*'] }, body: '' });
  expect((await cli('--remote', 'script', 'install', path.join(scriptsDir.path, 'other.user.js'))).code).toBe(0);
  const tab = await launched.context.newPage();
  await tab.goto(page);
  await expect.poll(async () => (await cli('--remote', 'script', 'find', '--running')).stdout).toContain('E2: Dark mode 2.0');
  expect((await cli('--remote', 'script', 'E1', 'disable')).code).toBe(0);

  const found = JSON.parse((await cli('--remote', 'script', 'find', page, '--json')).stdout);
  expect(found.scripts).toMatchObject([
    { id: 'E2', active: true, wouldRun: true, runningTabs: 1 }, { id: 'E1', active: false, wouldRun: false },
  ]);
  expect(found.scripts).toHaveLength(2);
  const text = (await cli('--remote', 'script', 'find', page)).stdout;
  expect(text).toMatch(/^Enabled scripts that match .*:\n {2}E2: [^]*\nNot enabled, but match .*:\n {2}E1: /);
  expect((await cli('--remote', 'script', 'find', 'dark', '--enabled')).stdout).not.toContain('E1:');
  expect((await cli('--remote', 'script', 'find', 'e3')).stdout).toContain('E3: Other');
  expect((await cli('--remote', 'collection', 'find', `${path.sep}two`)).stdout).toMatch(/^ {2}C2: .*\n$/);

  const status = (await cli('--remote', 'status')).stdout;
  expect(status).toMatch(/^Browser: \S+ \(default\), connected by remote control\n/);
  expect(status).toContain('Installed: 3 scripts (2 enabled) in 3 collections');
  expect(status).toContain('Running: 2 scripts in 1 open tab\n');
  // Disabled since the page loaded, it runs there until a reload.
  expect(status).toContain('E1: Dark mode 1.0: Running (now disabled)');
  expect(status).toMatch(/Current tab:\n[^]*E2: Dark mode 2\.0: Running/);
  // Other tabs are only counted there, and listed by `tabs`.
  const elsewhere = await launched.context.newPage();
  await elsewhere.goto('about:blank');
  await expect.poll(async () => (await cli('--remote', 'status')).stdout).toContain('Current tab: No scripts match it\n');
  // Nor is it a newer tab opened in the background.
  await elsewhere.goto(`${await sourceMonkeyOrigin()}/options.html`);
  const backgroundTab = launched.context.waitForEvent('page');
  const made = await elsewhere.evaluate(async (url) => (await chrome.tabs.create({ url, active: false })).id, page);
  await (await backgroundTab).waitForLoadState();
  expect((await cli('--remote', 'status')).stdout).toContain('Current tab: No scripts match it\n');
  await elsewhere.evaluate((id) => chrome.tabs.remove(id!), made);
  const tabs = (await cli('--remote', 'tab')).stdout;
  expect(tabs).toContain(`Open tabs with scripts:\n  ${page}\n`);
  expect(tabs).toContain('E2: Dark mode 2.0: Running');
  expect(JSON.parse((await cli('--remote', 'tabs', '--json')).stdout)).toMatchObject({ command: 'tabs', tabs: [{ url: page, scripts: [{ script: { id: 'E1' } }, { script: { id: 'E2' }, state: 'running' }] }] });
  expect((await cli('--remote', 'tabs', 'T2')).stderr).toContain('takes no arguments');
  expect(JSON.parse((await cli('--remote', 'status', '--json')).stdout)).toMatchObject({
    command: 'status', remote: { default: true }, scriptsOn: true, scriptCount: 3, activeScriptCount: 2, runningScriptCount: 2, runningTabCount: 1,
  });

  // With no verb, it shows the one named.
  expect((await cli('--remote', 'scripts')).stdout).toContain('E3: Other');
  expect((await cli('--remote', 'script', 'e3')).stdout).toContain('https://example.com/*');
  expect((await cli('--remote', 'collection', 'c1', 'list')).stdout).toContain('E1: Dark mode');
  expect((await cli('--remote', 'script', 'e450')).stderr).toContain('There is no script');
  expect((await cli('--remote', 'script', 'dark')).stderr).toMatch(/names more than one script[^]*E2: Dark mode 2\.0[^]*E1: Dark mode 1\.0 \(disabled\)/);
  expect((await cli('--remote', 'script', 'e3', '--timeout-seconds', '5')).code).toBe(0);
  for (const words of [['e1', 'frob'], ['frob', 'e1'], ['e1', 'frob', '--tail', '20']]) {
    expect((await cli('--remote', 'script', ...words)).stderr).toContain('has no `frob` verb');
  }
  expect((await cli('--remote', 'collection', `${path.sep}`)).stderr).toMatch(/names more than one collection[^]*\n {2}C1: [^]*\n {2}C2: /);
  expect((await cli('--remote', 'script', 'list', `${path.sep}`)).stderr).toMatch(/names more than one collection[^]*\n {2}C1: [^]*\n {2}C2: /);
  expect((await cli('--remote', 'click', 'a')).stderr).toContain('can\'t control pages');
});

test('a server that stopped is started again, and the browser comes back by itself', async () => {
  test.setTimeout(90_000);
  await allow();
  expect((await cli('remote', 'stop')).stdout).toContain('Stopped');
  expect((await cli('remote', 'list')).stdout).toContain('not connected');
  // Its worker is awake, so no page is opened.
  expect(await cli('--remote', 'collections')).toMatchObject({ code: 0 });
  expect(existsSync(opened)).toBe(false);
});

test('the connect page wakes a browser, and takes a new port with no new approval', async () => {
  test.setTimeout(90_000);
  await allow();
  expect(await cli('remote', 'port', String(await freePort()))).toMatchObject({ code: 0, stderr: '' });
  const listing = cli('--remote', 'collections');
  const page = await openAsked(listing);
  expect(await listing).toMatchObject({ code: 0 });
  // Another tab is open, so this one closes itself.
  await expect.poll(() => page.isClosed()).toBe(true);
});

test('turned off on the page Options opens, the browser has to be allowed again', async () => {
  test.setTimeout(90_000);
  await allow();
  const options = await launched.context.newPage();
  await options.goto(`${await sourceMonkeyOrigin()}/options.html`);
  await expect(options.locator('#remote-status')).toContainText('sm-dev is connected');
  const opening = launched.context.waitForEvent('page');
  await options.locator('#remote-page').click();
  const settings = await opening;
  // The name sm-dev gave it, to change.
  await expect(settings.locator('#name')).toHaveValue(/^Chrom/);
  await settings.locator('#name').fill('Work');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await cli('remote', 'list')).stdout, { timeout: 20_000 }).toContain('Work: default, connected');

  await settings.getByRole('button', { name: 'Turn off remote control' }).click();
  await expect(options.locator('#remote-status')).toContainText('Remote control is off.');
  await expect(settings.locator('#ask')).toBeVisible();
  const connecting = cli('remote', 'connect');
  const page = await openAsked(connecting);
  await expect(page.getByRole('button', { name: 'Allow', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  expect((await connecting).stdout).toContain('Connected to Work');
});

test('the connection page names the browser, and makes it the default', async () => {
  test.setTimeout(90_000);
  // Another browser is the default already.
  const file = path.join(dir, 'remote-control.json');
  const before = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...before, default: 'other-browser', browsers: { 'other-browser': { name: 'Home', type: 'Chrome', seenAt: 1 } } }));
  const listed = async (): Promise<string[]> => JSON.parse((await cli('--json', 'remote', 'list')).stdout).browsers
    .map((b: { name: string; default?: true }) => `${b.name}${b.default ? '*' : ''}`).sort();

  const connecting = cli('remote', 'connect');
  const page = await openAsked(connecting);
  await expect(page.locator('#default')).not.toBeChecked();
  await expect(page.locator('#default-note')).toHaveText('The default is now "Home".');
  await expect(page.locator('#browsers')).toContainText('Home');
  // Only the default can do without a name, or share one.
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(page.locator('#result')).toContainText('Give this browser a name');
  await page.locator('#name').fill('home');
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(page.locator('#result')).toContainText('Another browser is named "Home"');
  await page.locator('#name').fill('Work');
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  expect((await connecting).stdout).toBe('Connected to Work\n');
  await expect(page.locator('#state')).toContainText('calls this browser "Work"');
  await expect(page.locator('#result')).toContainText('This browser is paired');
  // A reload shows the same, less what Allow said.
  await page.reload();
  await expect(page.locator('#name')).toHaveValue('Work');
  await expect(page.locator('#browsers')).toContainText('This browser');
  expect(await listed()).toEqual(['Home*', 'Work']);
  await page.close();

  // Connected, it opens the page itself, with no browser started.
  const opening = launched.context.waitForEvent('page');
  expect(await cli('remote', 'connect', 'work')).toMatchObject({ code: 0, stdout: 'Opened the connection page in Work\n' });
  const settings = await opening;
  expect(existsSync(opened)).toBe(false);
  await expect(settings.locator('#name')).toHaveValue('Work');
  await expect(settings.locator('#ask')).toBeHidden();
  await settings.locator('#name').fill('Office');
  await settings.locator('#default').check();
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(settings.locator('#result')).toHaveText('Saved.');
  await expect(settings.locator('#state')).toContainText('calls this browser "Office"');
  await expect(settings.locator('#default')).toBeDisabled();
  expect(await listed()).toEqual(['Home', 'Office*']);

  // With no name, a browser that is paired shows the same, and stays.
  const again = cli('remote', 'connect');
  const shown = await openAsked(again);
  expect((await again).stdout).toContain('Already connected to Office');
  await expect(shown.getByRole('button', { name: 'Save', exact: true })).toBeVisible();

  // Turned off, Options can open the page to pair it again.
  const options = await launched.context.newPage();
  await options.goto(`${await sourceMonkeyOrigin()}/options.html`);
  await settings.getByRole('button', { name: 'Turn off remote control' }).click();
  await expect(settings.locator('#ask')).toBeVisible();
  const reopening = launched.context.waitForEvent('page');
  await options.locator('#remote-page').click();
  const pairing = await reopening;
  await expect(pairing.locator('#name')).toHaveValue('Office');
  // The choice of default waits for the server when it isn't running.
  await cli('remote', 'default', 'Home');
  await cli('remote', 'stop');
  await pairing.reload();
  await pairing.locator('#default').check();
  await pairing.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(pairing.locator('#state')).toContainText('Remote control is on');
  expect(await cli('--remote=Office', 'collections')).toMatchObject({ code: 0 });
  await expect.poll(listed).toEqual(['Home', 'Office*']);

  // With sm-dev's file gone, the page says how to pair again.
  await pairing.reload();
  await expect(pairing.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
  rmSync(file);
  await pairing.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(pairing.locator('#message')).toContainText('run: sm-dev remote connect');

  // A name that isn't paired is a mistake, not a new browser's.
  expect((await cli('remote', 'connect', 'Nowhere')).stderr).toContain('There is no browser named');
});

test('the first browser isn\'t the default when the person says not', async () => {
  test.setTimeout(90_000);
  const connecting = cli('remote', 'connect');
  const page = await openAsked(connecting);
  await expect(page.locator('#default')).toBeChecked();
  await page.locator('#default').uncheck();
  await page.locator('#name').fill('spare');
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  expect((await connecting).stdout).not.toContain('default');
  expect((await cli('--remote', 'collections')).stderr).toContain('There is no default browser for remote control');

  // A choice made while sm-dev isn't running can be taken back.
  await cli('remote', 'stop');
  await page.locator('#default').check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#result')).toHaveText('Saved.');
  await page.locator('#default').uncheck();
  await page.locator('#result').evaluate((el) => { el.textContent = ''; });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#result')).toHaveText('Saved.');
  await expect(page.locator('#default')).not.toBeChecked();
  expect(await cli('--remote=spare', 'collections')).toMatchObject({ code: 0 });
  expect((await cli('--remote', 'collections')).stderr).toContain('There is no default browser for remote control');
});

test('in another browser than the one wanted, the page asks for nothing', async () => {
  const page = await launched.context.newPage();
  await page.goto(`${await sourceMonkeyOrigin()}/connect-remote-control.html?config=file://${dir}/remote-control.json&browser=another`);
  await expect(page.locator('#message')).toContainText('another browser or browser profile');
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible();
  await expect(page.locator('#allow')).toBeHidden();
});

test('the port takes only SourceMonkey, and only with the key', async () => {
  // Starts the server, and leaves it running.
  await allow();
  const attempt = (origin: string): Promise<string> => new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { origin });
    ws.on('unexpected-response', (_req, res) => resolve(`refused ${res.statusCode}`));
    ws.on('error', () => undefined);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', relay: 1, nonce: 'a'.repeat(64) })));
    ws.on('message', () => ws.send(JSON.stringify({ type: 'auth', proof: 'b'.repeat(64) })));
    ws.on('close', (code) => resolve(`closed ${code}`));
  });
  expect(await attempt('https://example.com')).toBe('refused 403');
  expect(await attempt(await sourceMonkeyOrigin())).toBe('closed 4001');
});
