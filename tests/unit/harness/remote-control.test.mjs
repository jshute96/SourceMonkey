// Remote control's pieces that need no browser: the proof each side
// gives, the config file, the browsers' names, and the server's start
// and stop. The whole path is in
// tests/harness/remote-control.spec.ts.

import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isPort, parseRemoteConfig, randomHex, remoteProof, sameProof } from '../../../lib/remote-protocol.js';
import { RemoteClient } from '../../../lib/harness/remote-client.js';
import { remoteSocketPath } from '../../../lib/harness/remote-server.js';
import { browserNamed, loadRemoteConfig, noteBrowser, portGiven, remoteConfigPath, saveRemoteConfig } from '../../../lib/harness/remote-config.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'sm-remote-config-'));
process.env.SM_DEV_REMOTE_DIR = dir;
beforeEach(() => rmSync(remoteConfigPath(), { force: true }));
after(() => rmSync(dir, { recursive: true, force: true }));

test('a proof depends on the key, the side, the address and both nonces', async () => {
  const [key, a, b] = [randomHex(), randomHex(), randomHex()];
  const proof = await remoteProof(key, 'server', '127.0.0.1:1', a, b);
  assert.ok(sameProof(proof, await remoteProof(key, 'server', '127.0.0.1:1', a, b)));
  for (const other of [
    remoteProof(randomHex(), 'server', '127.0.0.1:1', a, b), remoteProof(key, 'client', '127.0.0.1:1', a, b),
    remoteProof(key, 'server', '127.0.0.1:2', a, b), remoteProof(key, 'server', '127.0.0.1:1', b, a),
  ]) assert.equal(sameProof(proof, await other), false);
  assert.equal(sameProof(proof, undefined), false);
  assert.equal(sameProof(proof, ''), false);
});

test('the config is made once, readable by its owner alone', async () => {
  const [one, two] = await Promise.all([loadRemoteConfig(), loadRemoteConfig()]);
  assert.equal(one.key, two.key);
  assert.equal(one.port, 27183);
  if (process.platform !== 'win32') assert.equal(statSync(remoteConfigPath()).mode & 0o077, 0);
  assert.deepEqual(parseRemoteConfig(readFileSync(remoteConfigPath(), 'utf8')), { key: one.key, port: 27183, browsers: {} });
});

test('a damaged config is refused rather than replaced', async () => {
  writeFileSync(remoteConfigPath(), '{"key": "short", "port": 27183}');
  await assert.rejects(loadRemoteConfig(), /are damaged/);
});

test('the first browser is the default, and names stay unique', async () => {
  const config = await loadRemoteConfig();
  const note = (id, name = '') => noteBrowser(config, { id, name, type: 'Chrome' }, 1).name;
  assert.equal(note('a'), 'Chrome');
  assert.equal(note('b'), 'Chrome-2');
  assert.equal(note('b'), 'Chrome-2');
  assert.equal(config.default, 'a');
  // Renamed in Options, then its name cleared again.
  assert.equal(note('a', 'Work'), 'Work');
  assert.equal(note('b'), 'Chrome-2');
  assert.equal(browserNamed(config, 'WORK'), 'a');
  assert.equal(browserNamed(config, 'Chrome'), null);
  // A rename is taken as written, and a taken name gets a number.
  assert.equal(note('a', 'work'), 'work');
  assert.equal(note('a', 'Work'), 'Work');
  assert.equal(note('c', 'Work'), 'Work-2');
  assert.equal(note('a', 'Home'), 'Home');
  assert.equal(note('c', 'Work'), 'Work-2');
  assert.equal(note('c', 'Play'), 'Play');
  assert.equal(note('c', 'Work'), 'Work');
  delete config.browsers.c;
  assert.equal(note('a', 'Work'), 'Work');
  // Forgetting the default doesn't hand it to the next one that connects.
  const without = { ...config, browsers: { b: config.browsers.b } };
  delete without.default;
  noteBrowser(without, { id: 'b', name: '', type: 'Chrome' }, 2);
  assert.equal(without.default, undefined);
  await saveRemoteConfig(config);
  assert.deepEqual(await loadRemoteConfig(), config);
  // What the connect page reads of it.
  const shown = parseRemoteConfig(readFileSync(remoteConfigPath(), 'utf8'));
  assert.deepEqual([shown.default, shown.browsers], ['a', { a: { name: 'Work', type: 'Chrome' }, b: { name: 'Chrome-2', type: 'Chrome' } }]);
});

test('ports', () => {
  assert.ok(isPort(27183) && !isPort(80) && !isPort(70000) && !isPort(3000.5));
  assert.equal(portGiven('5000'), 5000);
  assert.throws(() => portGiven('http'), /must be a number from 1024 to 65535/);
});

// ---------- The server, in its own process ----------

const CLI = fileURLToPath(new URL('../../../lib/harness/cli.js', import.meta.url));

// Below the ports systems give outgoing connections, one of which could
// take it before the server does.
async function freePort() {
  for (;;) {
    const port = 10_000 + Math.floor(Math.random() * 20_000);
    const server = net.createServer();
    const free = await new Promise((resolve) => {
      server.once('error', () => resolve(false));
      server.listen(port, '127.0.0.1', () => resolve(true));
    });
    if (!free) continue;
    await new Promise((resolve) => server.close(resolve));
    return port;
  }
}

async function withServer(run) {
  const config = await loadRemoteConfig();
  config.port = await freePort();
  await saveRemoteConfig(config);
  try {
    await run(config);
  } finally {
    await (await RemoteClient.open(false))?.stop();
  }
}

test('a refused connection that is reset leaves the server running', () => withServer(async ({ port }) => {
  const client = await RemoteClient.open();
  for (let i = 0; i < 5; i++) {
    const socket = net.connect(port, '127.0.0.1');
    socket.on('error', () => undefined);
    await once(socket, 'connect');
    socket.write('GET / HTTP/1.1\r\nHost: x\r\nOrigin: https://example.com\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n'
      + 'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\n\r\n');
    socket.resetAndDestroy();
  }
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(await client.list(), []);
  client.close();
}));

test('commands starting together share one server, past a killed one\'s socket file', { skip: process.platform === 'win32' }, () => withServer(async () => {
  const leaveSocket = 'require("net").createServer().listen(process.argv[1], () => process.kill(process.pid, "SIGKILL"))';
  for (let round = 0; round < 4; round++) {
    await new Promise((resolve) => execFile(process.execPath, ['-e', leaveSocket, remoteSocketPath()], () => resolve()));
    assert.ok(existsSync(remoteSocketPath()));
    const clients = await Promise.all([1, 2, 3].map(() => RemoteClient.open()));
    for (const client of clients) client.close();
    const after = await RemoteClient.open(false);
    assert.ok(after, 'the server can be reached');
    await after.stop();
  }
}));

test('a server whose key was replaced stops, and leaves the new key', () => withServer(async (config) => {
  (await RemoteClient.open()).close();
  await saveRemoteConfig({ ...config, key: randomHex(), port: await freePort() });
  const replaced = readFileSync(remoteConfigPath(), 'utf8');
  const client = await RemoteClient.open();
  assert.deepEqual(await client.list(), []);
  client.close();
  assert.equal(readFileSync(remoteConfigPath(), 'utf8'), replaced);
}));

test('stopping ends a wait for a browser', () => withServer(async () => {
  const waiting = await RemoteClient.open();
  const ended = assert.rejects(waiting.nextBrowser(60_000), /was stopped/);
  const started = Date.now();
  await (await RemoteClient.open()).stop();
  await ended;
  assert.ok(Date.now() - started < 5_000);
}));

test('--remote is refused with the commands that can\'t use it', async () => {
  for (const words of [['start', 'x.user.js'], ['list'], ['stop'], ['frames'], ['--headed', 'collection', 'list'], ['--open-browser', 'collection', 'list']]) {
    const { code, stderr } = await new Promise((resolve) => {
      const child = execFile(process.execPath, [CLI, '--remote', ...words], { env: { ...process.env, SM_DEV_REMOTE_DIR: dir, SM_DEV_RUNS_DIR: path.join(dir, 'runs') } },
        (_err, _out, text) => resolve({ code: child.exitCode, stderr: text }));
    });
    assert.equal(code, 2, words[0]);
    assert.match(stderr, /doesn't work with `?--remote|not with `?--remote|can't be used with `?--remote|`?--open-browser`? flag can't/);
  }
});

test('the commands that only look answer just the client that asked', async () => {
  const { onlyInspects } = await import('../../../lib/harness/console-commands.js');
  for (const line of ['script E1 log', 'script E1 tabs', 'script E1 show']) assert.ok(onlyInspects(line), line);
  assert.equal(onlyInspects('script E1 disable'), false);
});
