// publish-on-GreasyFork's greasyfork-url.py: the browser command it runs
// on each system, and what it reports when the browser isn't there.

import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const URL_TOOL = fileURLToPath(new URL('../../skills/publish-on-GreasyFork/scripts/greasyfork-url.py', import.meta.url));
const PYTHON = execFileSync('python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim();
// Runs the tool as if on the system given as `sys.platform`. The modules it
// uses load first, since some need that system's own modules.
const RUN_AS = 'import runpy, subprocess, sys, tempfile, urllib.request; sys.platform = sys.argv[1]; sys.argv = sys.argv[2:]; runpy.run_path(sys.argv[0], run_name="__main__")';

// Runs the tool with only `commands` (name to shell script) on PATH.
// Each one's `$OUT` is a file that `opened` reads.
function run(t, platform, commands, ...flags) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'greasyfork-url-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, body] of Object.entries(commands)) {
    fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  }
  const out = path.join(dir, 'out');
  const result = spawnSync(PYTHON, ['-c', RUN_AS, platform, URL_TOOL, '--direct', ...flags, 'import', 'https://example.test/a.user.js'],
    { encoding: 'utf8', env: { PATH: dir, OUT: out } });
  return { ...result, out };
}

// The arguments the browser got. The tool may exit before it writes them.
async function opened({ status, stderr, out }) {
  assert.equal(status, 0, stderr);
  for (let i = 0; i < 100 && !(fs.existsSync(out) && fs.readFileSync(out, 'utf8').endsWith('end\n')); i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return fs.readFileSync(out, 'utf8').split('\n').slice(0, -2);
}

const RECORD = 'printf \'%s\\n\' "$@" end > "$OUT"';
// The stand-in browsers are shell scripts.
const test = (name, fn) => nodeTest(name, { skip: process.platform === 'win32' && 'Needs a Unix shell' }, fn);

const FORM = /^https:\/\/greasyfork\.org\/en\/import#/;

test('Linux runs google-chrome', async (t) => {
  const args = await opened(run(t, 'linux', { 'google-chrome': RECORD }));
  assert.equal(args.length, 1);
  assert.match(args[0], FORM);
});

test('macOS runs open with Google Chrome', async (t) => {
  const args = await opened(run(t, 'darwin', { open: RECORD }));
  assert.deepEqual(args.slice(0, 2), ['-a', 'Google Chrome']);
  assert.equal(args.length, 3);
  assert.match(args[2], FORM);
});

// The Windows registry isn't here, so the tool falls back to a `chrome`
// command on PATH, as it does on Windows when Chrome's installer recorded
// no path.
test('Windows runs chrome', async (t) => {
  const args = await opened(run(t, 'win32', { chrome: RECORD }));
  assert.equal(args.length, 1);
  assert.match(args[0], FORM);
});

test('--browser is used on all systems', async (t) => {
  for (const platform of ['linux', 'darwin', 'win32']) {
    const args = await opened(run(t, platform, { mybrowser: RECORD }, '--browser', 'mybrowser'));
    assert.equal(args.length, 1);
    assert.match(args[0], FORM);
  }
});

test('no Chrome is an error that gives the fix', (t) => {
  const linux = run(t, 'linux', {});
  assert.equal(linux.status, 1);
  assert.match(linux.stderr, /browser command not found: google-chrome\nInstall Google Chrome, or give another/);
  const mac = run(t, 'darwin', { open: 'echo "Unable to find application named \'Google Chrome\'" >&2; exit 1' });
  assert.equal(mac.status, 1);
  assert.match(mac.stderr, /could not be opened: Unable to find application named 'Google Chrome'\nInstall Google Chrome, or give another/);
  const windows = run(t, 'win32', {});
  assert.equal(windows.status, 1);
  assert.match(windows.stderr, /browser command not found: chrome\nInstall Google Chrome, or give another/);
});
