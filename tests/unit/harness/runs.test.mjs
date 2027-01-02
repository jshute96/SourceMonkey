// Unit tests for the run registry behind `sm-dev list`, `stop` and
// the commands sent to a run (src/harness/runs.ts, compiled to lib/harness/runs.js): a
// run's record and socket, a line's round trip, and stale records.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

// A directory of the tests' own, so real runs never see these records.
const RUNS_DIR = mkdtempSync(path.join(os.tmpdir(), 'sm-test-runs-'));
process.env.SM_DEV_RUNS_DIR = RUNS_DIR;
after(() => rmSync(RUNS_DIR, { recursive: true, force: true }));

const { browserSentence, RunClient, RunControl, liveRuns, runIdOf, runTable, sendLine, socketPath, stopRun } = await import('../../../lib/harness/runs.js');
const { plainLine } = await import('../../../lib/harness/output-style.js');

// Runs `fn` as if on Windows.
function onWindows(fn) {
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...real, value: 'win32' });
  try {
    return fn();
  } finally {
    Object.defineProperty(process, 'platform', real);
  }
}

test('on Windows, each runs directory has pipe names of its own', () => {
  const inDir = (dir) => {
    process.env.SM_DEV_RUNS_DIR = dir;
    try {
      return onWindows(() => socketPath('D1'));
    } finally {
      process.env.SM_DEV_RUNS_DIR = RUNS_DIR;
    }
  };
  assert.match(inDir('/runs/a'), /^\\\\\.\\pipe\\sm-dev-.*-D1$/);
  assert.equal(inDir('/runs/a'), inDir('/runs/a/'));
  assert.notEqual(inDir('/runs/a'), inDir('/runs/b'));
});

// A run's handlers: `command` as given, and nothing to follow.
function handlers(command, follow = () => () => undefined) {
  return { command, follow };
}

// A run's record; `open` takes one without an id, and picks the id.
function fields(overrides = {}) {
  return { pid: process.pid, started: Date.now(), browser: 'http://127.0.0.1:9233', scripts: ['a/b.user.js'], ...overrides };
}

// A made-up run, well past any id the tests' own runs take.
let fakeIds = 900;
function record(overrides = {}) {
  return { id: `D${fakeIds++}`, ...fields(), ...overrides };
}

// A process that stays up until signaled, standing in for a run.
async function sleeper() {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  await new Promise((r) => child.on('spawn', r));
  return child;
}

test('a sent line reaches the run, and its output and exit code come back', async () => {
  const seen = [];
  const control = await RunControl.open(fields(), handlers(async (line, reply) => {
    seen.push(line);
    reply(`one ${line}`);
    reply('two');
    return line === 'fail' ? 3 : 0;
  }));
  try {
    assert.ok((await liveRuns()).some((r) => r.id === control.id));
    const out = [];
    assert.equal(await sendLine(control.id, 'menu T2', (l) => out.push(l)), 0);
    assert.deepEqual(seen, ['menu T2']);
    assert.deepEqual(out, ['one menu T2', 'two']);
    assert.equal(await sendLine(control.id, 'fail', () => undefined), 3);
  } finally {
    await control.close();
  }
  assert.ok(!(await liveRuns()).some((r) => r.id === control.id));
});

test('a held line keeps receiving until the run closes', async () => {
  let reply;
  const control = await RunControl.open(fields(), handlers(async (_line, r) => {
    reply = r;
    r('stopping');
    return 'hold';
  }));
  const out = [];
  const sent = sendLine(control.id, 'stop', (l) => out.push(l));
  while (!reply) await new Promise((r) => setTimeout(r, 10));
  reply('ended');
  await control.close();
  assert.equal(await sent, 0);
  assert.deepEqual(out, ['stopping', 'ended']);
});

test('one connection takes commands in turn; one that follows also gets what the run prints between them', async () => {
  const followers = new Set();
  const control = await RunControl.open(fields(), handlers(async (line, reply, sent) => {
    reply(`${line} ${sent.follows ? 'following' : 'not following'}`);
    return 0;
  }, (reply) => {
    followers.add(reply);
    return () => followers.delete(reply);
  }));
  try {
    const quiet = [];
    const plain = await RunClient.open(control.id, (l) => quiet.push(l));
    assert.equal(await plain.send('a'), 0);
    assert.equal(await plain.send('b'), 0);
    await plain.close();
    assert.deepEqual(quiet, ['a not following', 'b not following']);

    const seen = [];
    const following = await RunClient.open(control.id, (l) => seen.push(l), { follow: true });
    assert.equal(await following.send('c'), 0);
    for (const reply of followers) reply('printed meanwhile');
    assert.equal(await following.send('d'), 0);
    await following.close();
    assert.deepEqual(seen, ['c following', 'printed meanwhile', 'd following']);
    // Let go once it closed.
    while (followers.size > 0) await new Promise((r) => setTimeout(r, 10));
  } finally {
    await control.close();
  }
});

test('the client that started a run catches up on its log before the lines sent to it', async () => {
  let print;
  const handle = (logSize) => ({
    ...handlers(async () => 0, (reply) => {
      print = reply;
      // Printed as soon as it follows, before it has caught up.
      reply('live 1');
      return () => undefined;
    }),
    logSize,
  });
  const control = await RunControl.open(fields(), handle(() => 42));
  const out = [];
  const client = await RunClient.open(control.id, (l) => out.push(l), {
    follow: true,
    catchUp: async (size) => {
      await new Promise((r) => setTimeout(r, 50));
      out.push(`log to ${size}`);
    },
  });
  assert.deepEqual(out, ['log to 42', 'live 1']);
  print('live 2');
  await control.close();
  await client.ended;
  assert.deepEqual(out, ['log to 42', 'live 1', 'live 2']);
});

test('a client whose run closes before giving the log\'s size catches up on all of the log', async () => {
  let control;
  const handle = {
    ...handlers(async () => 0),
    // Never given: the connection ends first.
    logSize: () => {
      for (const socket of control.sockets) socket.destroy();
      return 42;
    },
  };
  control = await RunControl.open(fields(), handle);
  try {
    const sizes = [];
    const client = await RunClient.open(control.id, () => undefined, { follow: true, catchUp: async (size) => { sizes.push(size); } });
    await client.ended;
    assert.deepEqual(sizes, [undefined]);
    assert.equal(client.open, false);
  } finally {
    await control.close();
  }
});

test('a failed catch-up is reported, and the lines sent still show; without follow there is none', async () => {
  const control = await RunControl.open(fields(), {
    ...handlers(async () => 0, (reply) => {
      reply('live');
      return () => undefined;
    }),
    logSize: () => 42,
  });
  try {
    const out = [];
    const client = await RunClient.open(control.id, (l) => out.push(l), {
      follow: true, catchUp: async () => { throw new Error('Read failed'); },
    });
    // `live` can arrive in a later chunk than the log's size, after `open`
    // has resolved. The run sends it before it answers this command.
    assert.equal(await client.send('a'), 0);
    assert.equal(out.length, 2);
    assert.match(plainLine(out[0]), /could not be read from its log: Read failed$/);
    assert.equal(out[1], 'live');
    await client.close();

    let called = false;
    const plain = await RunClient.open(control.id, () => undefined, { catchUp: async () => { called = true; } });
    assert.equal(await plain.send('a'), 0);
    await plain.close();
    assert.equal(called, false);
  } finally {
    await control.close();
  }
});

test('runs take the lowest free id, and a killed run\'s socket doesn\'t hold one', async () => {
  const handle = handlers(async () => 0);
  const first = await RunControl.open(fields(), handle);
  const second = await RunControl.open(fields(), handle);
  try {
    assert.deepEqual([first.id, second.id], ['D1', 'D2']);
    await first.close();
    // A socket file nothing listens on, left by a process killed while
    // it listened. (Windows has no socket files.)
    if (process.platform !== 'win32') {
      const socket = path.join(RUNS_DIR, 'D1.sock');
      spawnSync(process.execPath, ['-e', "net.createServer().listen(process.argv[1], () => process.kill(process.pid, 'SIGKILL'))", socket]);
      assert.ok(existsSync(socket));
    }
    const third = await RunControl.open(fields(), handle);
    assert.equal(third.id, 'D1');
    await third.close();
  } finally {
    await first.close().catch(() => undefined);
    await second.close();
  }
});

test('typed run ids', () => {
  assert.equal(runIdOf('D2'), 'D2');
  assert.equal(runIdOf('d02'), 'D2');
  assert.equal(runIdOf('2'), null);
  assert.equal(runIdOf('T2'), null);
  // Named by start --run: taken as typed, with a capital D.
  assert.equal(runIdOf('Dmain'), 'Dmain');
  assert.equal(runIdOf('Dmy-run_2'), 'Dmy-run_2');
  assert.equal(runIdOf('dmain'), null);
  assert.equal(runIdOf('D'), null);
  assert.equal(runIdOf('Da.b'), null);
});

test('a record whose process has gone is dropped', async () => {
  // A pid that has exited: a child that ran and was waited for.
  const child = spawn(process.execPath, ['-e', '']);
  await new Promise((r) => child.on('exit', r));
  const stale = record({ pid: child.pid });
  await mkdir(RUNS_DIR, { recursive: true });
  await writeFile(path.join(RUNS_DIR, `${stale.id}.json`), JSON.stringify(stale));
  assert.ok(!(await liveRuns()).some((r) => r.id === stale.id));
  assert.ok(!(await readdir(RUNS_DIR)).includes(`${stale.id}.json`));
});

test('a record whose socket nothing listens on is gone, and its pid is never signaled', async () => {
  // A live process holding the dead run's pid, as after pid reuse.
  const child = await sleeper();
  try {
    const stale = record({ pid: child.pid });
    await writeFile(path.join(RUNS_DIR, `${stale.id}.json`), JSON.stringify(stale));
    assert.ok(!(await liveRuns()).some((r) => r.id === stale.id));
    const out = [];
    assert.equal(await stopRun(stale, (l) => out.push(l)), true);
    assert.deepEqual(out, [`[sm-dev] Run ${stale.id} had already ended`]);
    assert.equal(child.exitCode, null);
    assert.equal(child.signalCode, null);
  } finally {
    child.kill();
  }
});

test('stop falls back to SIGTERM for a run that drops the connection', async () => {
  const child = await sleeper();
  const target = record({ pid: child.pid });
  // Listening, as a stuck run's socket still would, but hanging up
  // without the answer a run gives `quit`.
  const server = net.createServer((socket) => socket.destroy());
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath(target.id), resolve);
    });
    const out = [];
    assert.equal(await stopRun(target, (l) => out.push(l)), true);
    assert.match(out[0], /did not answer, so it was sent SIGTERM, and has ended$/);
  } finally {
    server.close();
    child.kill();
  }
});

test('list prints a table', () => {
  const now = Date.now();
  const run = (overrides) => ({ ...fields({ started: now - 125_000 }), ...overrides });
  // With markup, it reads the same once plain: columns padded by the text shown.
  const few = [run({ id: 'D1', pid: 42, scripts: ['z.user.js'], tabs: 1 }), run({ id: 'D12', pid: 4567, scripts: [], browser: 'http://127.0.0.1:41234', owned: true })];
  assert.deepEqual(runTable(few, now, { markup: true }).map(plainLine), runTable(few, now));
  assert.deepEqual(runTable([
    run({ id: 'D1', pid: 42, scripts: ['sites/x/y.user.js', 'z.user.js'], tabs: 1 }),
    run({ id: 'D2', pid: 4567, scripts: ['a.user.js', 'b.user.js', 'c.user.js', 'd.user.js', 'e.user.js'], tabs: 3 }),
    // No tab count where the run keeps none.
    run({ id: 'D3', pid: 7, started: now - 3_725_000, browser: 'http://127.0.0.1:41234', owned: true, headless: true, scripts: [] }),
    run({ id: 'D4', pid: 8, headless: true, scripts: [], manager: 'tampermonkey' }),
  ], now), [
    'Run  PID   Uptime  Browser                            Manager       Tabs  Scripts',
    'D1   42    2m      127.0.0.1:9233                     SourceMonkey  1     y.user.js, z.user.js',
    'D2   4567  2m      127.0.0.1:9233                     SourceMonkey  3     a.user.js, b.user.js, c.user.js, (2 more)',
    'D3   7     1h02m   127.0.0.1:41234 (owned, headless)  SourceMonkey  -     -',
    'D4   8     2m      127.0.0.1:9233 (headless)          Tampermonkey  -     -',
  ]);
});

test('status says the browser as a sentence', () => {
  assert.equal(browserSentence({ browser: 'http://127.0.0.1:9233' }), 'connected to browser 127.0.0.1:9233');
  assert.equal(browserSentence({ browser: 'http://127.0.0.1:41234', owned: true, headless: true }), 'connected to owned headless browser 127.0.0.1:41234');
});
