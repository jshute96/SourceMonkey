// userscript-collections' update_site_icons.py: the icons it saves, the
// manifest entries it writes, and shrinking large icons with and without
// Pillow (the Python imaging library). A stand-in for sm-dev on the PATH
// answers its commands, so no browser starts and nothing goes to the
// network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TOOL = path.join(REPO, 'skills/userscript-collections/scripts/update_site_icons.py');
const ICONS = path.join(REPO, 'src/icons');
const PYTHON = execFileSync('python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim();
const HAS_PILLOW = spawnSync(PYTHON, ['-c', 'from PIL import Image']).status === 0;

// The stand-in. `fake.json` beside it lists what each script has:
//   {"sites/a.user.js": {"icon": {"url", "png"}, "sites": [{"path", "png"}], "invalid": true}}
// where `png` is a file in src/icons/. It logs its arguments to calls.log.
const FAKE_SM_DEV = `
import fs from 'node:fs';
import path from 'node:path';
const here = import.meta.dirname;
const args = process.argv.slice(2);
fs.appendFileSync(path.join(here, 'calls.log'), JSON.stringify(args) + '\\n');
const { root, icons, scripts } = JSON.parse(fs.readFileSync(path.join(here, 'fake.json'), 'utf8'));
const names = Object.keys(scripts);
const file = (rel) => path.join(root, rel);
const print = (value) => console.log(JSON.stringify(value));
if (args.includes('validate')) {
  const given = args.slice(args.indexOf('validate') + 1);
  print({ command: 'validate', results: names.filter((rel) => given.includes(file(rel)))
    .map((rel) => ({ script: file(rel), verdict: scripts[rel].invalid ? 'invalid' : 'ok' })) });
} else if (args.includes('status')) {
  print({ command: 'status', scripts: names.map((rel, i) => ({ id: String(i + 1), file: file(rel) })) });
} else if (args.includes('save')) {
  const { icon, sites = [] } = scripts[names[Number(args[args.indexOf('script') + 1]) - 1]];
  const dir = args[args.indexOf('save') + 1];
  const files = [];
  if (icon) {
    const name = path.posix.basename(new URL(icon.url).pathname);
    fs.copyFileSync(path.join(icons, icon.png), path.join(dir, name));
    files.push({ kind: 'icon', url: icon.url, path: name });
  }
  for (const site of sites) {
    if (site.path) fs.copyFileSync(path.join(icons, site.png), path.join(dir, site.path));
  }
  print({ command: 'script save', files, siteIcons: sites });
}
`;

// A collection with the given manifest entries, in a git repo of its own,
// and the stand-in set up to answer for `scripts`.
function setup(t, entries, scripts) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'update-site-icons-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'collection');
  const bin = path.join(base, 'bin');
  const noPillow = path.join(base, 'no-pillow');
  fs.mkdirSync(path.join(root, 'site-icons'), { recursive: true });
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(noPillow, 'PIL'), { recursive: true });
  fs.writeFileSync(path.join(noPillow, 'PIL/__init__.py'), 'raise ImportError("Hidden by the test")\n');

  fs.writeFileSync(path.join(bin, 'fake.mjs'), FAKE_SM_DEV);
  fs.writeFileSync(path.join(bin, 'fake.json'), JSON.stringify({ root, icons: ICONS, scripts }));
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(bin, 'sm-dev.cmd'), `@"${process.execPath}" "%~dp0fake.mjs" %*\r\n`);
  } else {
    fs.writeFileSync(path.join(bin, 'sm-dev'), `#!/bin/sh\nexec "${process.execPath}" "${bin}/fake.mjs" "$@"\n`, { mode: 0o755 });
  }

  // Without git's own variables, which a git hook sets and which would
  // point the tool's `git rev-parse` at another repo.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  // Windows spells it `Path`.
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH');
  env[pathKey] = bin + path.delimiter + env[pathKey];
  execFileSync('git', ['init', '-q'], { cwd: root, env });

  const manifest = path.join(root, 'script_manifest.json');
  fs.writeFileSync(manifest, JSON.stringify({ scripts: entries }));
  return {
    icon: (name) => path.join(root, 'site-icons', name),
    icons: () => fs.readdirSync(path.join(root, 'site-icons')).sort(),
    entries: () => JSON.parse(fs.readFileSync(manifest, 'utf8')).scripts,
    calls: () => fs.readFileSync(path.join(bin, 'calls.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)),
    run(args = [], { pillow = true } = {}) {
      const result = spawnSync(PYTHON, [TOOL, ...args], {
        cwd: root, encoding: 'utf8', env: pillow ? env : { ...env, PYTHONPATH: noPillow },
      });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      return result.stdout;
    },
  };
}

// A PNG's width and height, from its header.
function pngSize(file) {
  const data = fs.readFileSync(file);
  return [data.readUInt32BE(16), data.readUInt32BE(20)];
}

const SITE = (host, png = 'icon-16.png') => ({ path: `${host}.png`, png, sites: [`https://${host}/`] });

test('saves site icons and lists them in the manifest', (t) => {
  const c = setup(t, ['sites/a.user.js', { path: 'sites/b.user.js', category: 'x' }, 'sites/none.user.js'], {
    'sites/a.user.js': { sites: [SITE('one.test'), SITE('two.test')] },
    'sites/b.user.js': { sites: [SITE('one.test')] },
    // A site with no icon is reported without a path.
    'sites/none.user.js': { sites: [{ sites: ['https://none.test/'] }] },
  });
  fs.writeFileSync(c.icon('unused.png'), '');
  c.run();
  assert.deepEqual(c.entries(), [
    { path: 'sites/a.user.js', site_icons: ['site-icons/one.test.png', 'site-icons/two.test.png'] },
    { path: 'sites/b.user.js', category: 'x', site_icons: ['site-icons/one.test.png'] },
    'sites/none.user.js',
  ]);
  assert.deepEqual(c.icons(), ['one.test.png', 'two.test.png']);
  assert.equal(c.calls().at(-1).at(-1), 'stop', 'The run it started is stopped');
});

test("a script's own @icon is used instead of its sites' icons", (t) => {
  const c = setup(t, ['sites/a.user.js'], {
    'sites/a.user.js': { icon: { url: 'https://cdn.test/img/logo.png?v=2', png: 'icon-16.png' }, sites: [SITE('one.test')] },
  });
  c.run();
  assert.deepEqual(c.icons(), ['icon-cdn.test_img_logo_v_2.png']);
  assert.deepEqual(c.entries()[0].site_icons, ['site-icons/icon-cdn.test_img_logo_v_2.png']);
});

test('pinned, invalid and unnamed scripts keep their icons', (t) => {
  const old = (name, extra) => ({ path: `sites/${name}.user.js`, site_icons: [`site-icons/${name}-old.png`], ...extra });
  const c = setup(t, [old('pinned', { site_icons_pinned: true }), old('invalid'), old('unnamed'), old('named')], {
    'sites/pinned.user.js': { sites: [SITE('new.test')] },
    'sites/invalid.user.js': { invalid: true },
    'sites/unnamed.user.js': { sites: [SITE('new.test')] },
    'sites/named.user.js': { sites: [SITE('new.test')] },
  });
  for (const name of ['pinned', 'invalid', 'unnamed', 'named']) fs.writeFileSync(c.icon(`${name}-old.png`), '');
  const out = c.run(['sites/pinned.user.js', 'sites/invalid.user.js', 'sites/named.user.js']);
  assert.match(out, /sites\/invalid\.user\.js: skipped, since it is invalid/);
  assert.deepEqual(c.entries().map((e) => e.site_icons[0]), [
    'site-icons/pinned-old.png', 'site-icons/invalid-old.png', 'site-icons/unnamed-old.png', 'site-icons/new.test.png',
  ]);
  assert.deepEqual(c.icons(), ['invalid-old.png', 'new.test.png', 'pinned-old.png', 'unnamed-old.png']);
});

const LARGE_AND_SMALL = { 'sites/a.user.js': { sites: [SITE('large.test', 'icon-48.png'), SITE('small.test')] } };

test('with Pillow, large icons are scaled down', { skip: !HAS_PILLOW && 'Needs Pillow' }, (t) => {
  const c = setup(t, ['sites/a.user.js'], LARGE_AND_SMALL);
  c.run();
  assert.deepEqual(pngSize(c.icon('large.test.png')), [32, 32]);
  assert.deepEqual(pngSize(c.icon('small.test.png')), [16, 16]);
});

test('without Pillow, large icons are saved at full size', (t) => {
  const c = setup(t, ['sites/a.user.js'], LARGE_AND_SMALL);
  c.run([], { pillow: false });
  assert.deepEqual(pngSize(c.icon('large.test.png')), [48, 48]);
  assert.deepEqual(c.entries()[0].site_icons, ['site-icons/large.test.png', 'site-icons/small.test.png']);
});
