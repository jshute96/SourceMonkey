// publish-on-GreasyFork's greasyfork-scripts.py and greasyfork-url.py:
// how they read paths and manifests. Each test builds a small git repo
// with its manifest in a subdirectory, and `match` / `link` read a local
// stand-in for Greasy Fork's user API, so nothing goes to the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const SCRIPTS = fileURLToPath(new URL('../../skills/publish-on-GreasyFork/scripts/', import.meta.url));
const SCRIPTS_TOOL = path.join(SCRIPTS, 'greasyfork-scripts.py');
const URL_TOOL = path.join(SCRIPTS, 'greasyfork-url.py');
const PYTHON = execFileSync('python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim();
const REMOTE = 'https://github.com/someone/repo.git';
const RAW = 'https://raw.githubusercontent.com/someone/repo/main';
const USER = '1-someone';

// The environment without git's own variables, which a git hook sets and
// which would point git (and the tools' `git rev-parse`) at another repo.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));

// Runs a tool from `cwd`. Resolves with its exit status and output; a
// failing run doesn't reject, since some tests expect one. Python writes
// `\r\n` line ends on Windows, so they're made `\n`.
async function run(tool, cwd, ...args) {
  const lf = (text) => text.replace(/\r\n/g, '\n');
  try {
    const { stdout, stderr } = await promisify(execFile)(PYTHON, [tool, ...args], { cwd, env: ENV, encoding: 'utf8' });
    return { status: 0, stdout: lf(stdout), stderr: lf(stderr) };
  } catch (e) {
    return { status: e.code, stdout: lf(e.stdout), stderr: lf(e.stderr) };
  }
}

// A git repo with its manifest in `sub/`, as SourceMonkey's userscripts/
// is: two scripts, one already recorded, and a library a script
// @requires from GitHub.
function makeRepo(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'greasyfork-tools-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: root, env: ENV });
  execFileSync('git', ['remote', 'add', 'origin', REMOTE], { cwd: root, env: ENV });
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const header = (name, extra = '') =>
    `// ==UserScript==\n// @name        ${name}\n// @version     1.0\n// @match       https://example.com/*\n${extra}// ==/UserScript==\n`;
  write('sub/site/a.user.js', header('A'));
  write('sub/site/b.user.js', header('B', `// @require     ${RAW}/sub/lib/helper.js\n`));
  write('sub/lib/helper.js', '// A helper.\n');
  write('other/c.user.js', header('C'));
  write('sub/script_manifest.json', JSON.stringify({
    scripts: [
      { path: 'site/a.user.js', category: 'site' },
      'site/b.user.js',
      '../other/c.user.js',
    ],
    libraries: [{
      path: 'lib/helper.js',
      github_url: `${RAW}/sub/lib/helper.js`,
      greasyfork: { id: 9, url: 'https://greasyfork.org/scripts/9-helper', latest_version_url: 'https://update.greasyfork.org/scripts/9/90/helper.js' },
    }],
  }, null, 2) + '\n');
  return root;
}

// Serves the user's published scripts, as Greasy Fork's API would.
async function fakeApi(t, scripts) {
  const server = http.createServer((req, res) => {
    if (req.url === `/en/users/${USER}.json`) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ scripts }));
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

const published = (id, name) => ({ id, name, version: '1.0', url: `https://greasyfork.org/scripts/${id}-${name.toLowerCase()}` });
const manifestOf = (root) => JSON.parse(fs.readFileSync(path.join(root, 'sub/script_manifest.json'), 'utf8'));

test('raw-url reads a path from the working directory', async (t) => {
  const root = makeRepo(t);
  const want = `${RAW}/sub/site/a.user.js\n`;
  assert.equal((await run(SCRIPTS_TOOL, root, 'raw-url', 'sub/site/a.user.js')).stdout, want);
  assert.equal((await run(SCRIPTS_TOOL, path.join(root, 'sub'), 'raw-url', 'site/a.user.js')).stdout, want);
  assert.equal((await run(SCRIPTS_TOOL, path.join(root, 'other'), 'raw-url', path.join(root, 'sub/site/a.user.js'))).stdout, want);
});

test('raw-url names a missing path as given, and refuses one outside the repo', async (t) => {
  const root = makeRepo(t);
  const missing = await run(SCRIPTS_TOOL, path.join(root, 'sub'), 'raw-url', 'nope.user.js');
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /no such file: nope\.user\.js/);
  const outside = await run(SCRIPTS_TOOL, root, 'raw-url', SCRIPTS_TOOL);
  assert.notEqual(outside.status, 0);
  assert.match(outside.stderr, /is not in the repo/);
});

test('import reads its paths from the working directory', async (t) => {
  const root = makeRepo(t);
  const { status, stdout, stderr } = await run(URL_TOOL, path.join(root, 'sub'), 'import', 'site/a.user.js', '--print');
  assert.equal(status, 0, stderr);
  assert.match(stdout, new RegExp(`urls=${encodeURIComponent(`${RAW}/sub/site/a.user.js`)}`.replace(/[.]/g, '\\.')));
});

test('--code-file rewrites a GitHub @require from the --manifest named, on either side of the command', async (t) => {
  const root = makeRepo(t);
  const without = await run(URL_TOOL, root, 'new', '--code-file', 'sub/site/b.user.js', '--print');
  assert.notEqual(without.status, 0);
  assert.match(without.stderr, /no Greasy Fork library recorded/);
  for (const args of [
    ['--manifest', 'sub/script_manifest.json', 'new', '--code-file', 'sub/site/b.user.js', '--print'],
    ['new', '--code-file', 'sub/site/b.user.js', '--manifest', 'sub/script_manifest.json', '--print'],
  ]) {
    const { status, stderr } = await run(URL_TOOL, root, ...args);
    assert.equal(status, 0, stderr);
    assert.match(stderr, /-> https:\/\/update\.greasyfork\.org\/scripts\/9\/90\/helper\.js/, args.join(' '));
  }
});

test('match pairs paths given from any directory with a manifest in a subdirectory', async (t) => {
  const root = makeRepo(t);
  const api = await fakeApi(t, [published(101, 'A'), published(103, 'C')]);
  const common = ['--user', USER, '--api-base', api];
  for (const [cwd, manifest, script] of [
    [root, 'sub/script_manifest.json', 'sub/site/a.user.js'],
    [path.join(root, 'sub'), 'script_manifest.json', 'site/a.user.js'],
    [path.join(root, 'sub/site'), '../script_manifest.json', './a.user.js'],
  ]) {
    const { status, stdout, stderr } = await run(SCRIPTS_TOOL, cwd, ...common, '--manifest', manifest, 'match', script);
    assert.equal(status, 0, stderr);
    assert.match(stdout, /published and matched \(1\):\n.*101 +local v1\.0 \/ posted v1\.0 +site\/a\.user\.js/, cwd);
  }
  // An entry outside the manifest's directory keeps its `../` spelling.
  const { stdout } = await run(SCRIPTS_TOOL, root, ...common, '--manifest', 'sub/script_manifest.json', 'match', 'other/c.user.js');
  assert.match(stdout, /103 +local v1\.0 \/ posted v1\.0 +\.\.\/other\/c\.user\.js/);
});

test('link pairs a path spelled through a symlink', { skip: process.platform === 'win32' && 'Needs symlinks' }, async (t) => {
  const root = makeRepo(t);
  const link = `${root}-link`;
  fs.symlinkSync(root, link);
  t.after(() => fs.rmSync(link));
  const api = await fakeApi(t, [published(101, 'A')]);
  const { status, stdout, stderr } = await run(SCRIPTS_TOOL, root, '--user', USER, '--api-base', api,
    '--manifest', 'sub/script_manifest.json', 'link', '--dry-run', path.join(link, 'sub/site/a.user.js'));
  assert.equal(status, 0, stderr);
  assert.match(stdout, /would record +101 +site\/a\.user\.js/);
});

test('link records ids on the entries and keeps the rest of the manifest', async (t) => {
  const root = makeRepo(t);
  const api = await fakeApi(t, [published(101, 'A'), published(102, 'B')]);
  const before = manifestOf(root);
  const { status, stderr } = await run(SCRIPTS_TOOL, path.join(root, 'sub'), '--user', USER, '--api-base', api,
    '--manifest', 'script_manifest.json', 'link', 'site/a.user.js', 'site/b.user.js');
  assert.equal(status, 0, stderr);
  const after = manifestOf(root);
  assert.deepEqual(after.scripts, [
    { path: 'site/a.user.js', category: 'site', greasyfork: { id: 101, url: published(101, 'A').url } },
    { path: 'site/b.user.js', greasyfork: { id: 102, url: published(102, 'B').url } },
    '../other/c.user.js',
  ]);
  assert.deepEqual(after.libraries, before.libraries);
});
