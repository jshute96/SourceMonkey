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

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port: free } = server.address() as net.AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return free;
}

function cli(...args: string[]): Promise<Result> {
  const env = { ...process.env, SM_DEV_REMOTE_DIR: dir, SM_DEV_RUNS_DIR: path.join(dir, 'runs'), SM_DEV_LOGS_DIR: dir, SM_DEV_REMOTE_BROWSER: path.join(dir, 'browser.sh') };
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [CLI, ...args], { env, timeout: 40_000 }, (_err, stdout, stderr) => {
      resolve({ code: child.exitCode, stdout, stderr });
    });
  });
}

// The page sm-dev asked the browser to open, opened.
async function openAsked(): Promise<Page> {
  await expect.poll(() => existsSync(opened), { timeout: 15_000 }).toBe(true);
  const url = readFileSync(opened, 'utf8').trim();
  rmSync(opened);
  const page = await launched.context.newPage();
  await page.goto(url);
  return page;
}

async function allow(): Promise<Result> {
  const connecting = cli('remote', 'connect');
  const page = await openAsked();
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

test('allowed once, a browser runs collection and script commands', async ({ scriptsDir }) => {
  test.setTimeout(90_000);
  expect((await cli('--remote', 'collection', 'list')).stderr).toContain('No browser is set up for remote control yet');

  const connected = await allow();
  expect(connected.stderr).toContain('click `Allow`');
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
  const added = await cli('--remote', 'collection', 'add', scriptsDir.path);
  expect(added.stdout).toContain('with 1 script');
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
  await cli('remote', 'port', String(await freePort()));
  const listing = cli('--remote', 'collections');
  const page = await openAsked();
  expect(await listing).toMatchObject({ code: 0 });
  // Another tab is open, so this one closes itself.
  await expect.poll(() => page.isClosed()).toBe(true);
});

test('turned off in Options, the browser has to be allowed again', async () => {
  test.setTimeout(90_000);
  await allow();
  const options = await launched.context.newPage();
  await options.goto(`${await sourceMonkeyOrigin()}/options.html`);
  await expect(options.locator('#remote-status')).toContainText('sm-dev is connected');
  await options.locator('#remote-name').fill('Work');
  await options.locator('#remote-save').click();
  await expect.poll(async () => (await cli('remote', 'list')).stdout, { timeout: 20_000 }).toContain('Work: default, connected');

  await options.locator('#remote-off').click();
  await expect(options.locator('#remote-status')).toHaveText('Remote control is off.');
  const connecting = cli('remote', 'connect');
  const page = await openAsked();
  await expect(page.getByRole('button', { name: 'Allow', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  expect((await connecting).stdout).toContain('Connected to Work');
});

test('in another browser than the one wanted, the page asks for nothing', async () => {
  const page = await launched.context.newPage();
  await page.goto(`${await sourceMonkeyOrigin()}/connect-remote-control.html?config=file://${dir}/remote-control.json&browser=another`);
  await expect(page.locator('#status')).toContainText('another browser or browser profile');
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
