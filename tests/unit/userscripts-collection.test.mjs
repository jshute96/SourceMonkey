// Checks on userscripts/ as a collection (see userscripts/README.md): its
// script_manifest.json lists every userscript there, categorized by its
// top-level directory, each of those directories has a manifest of its
// own listing its scripts, and the generated README tables are up to
// date in userscripts/ and in the example.com, api-examples and bad-examples
// directories' own READMEs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const USERSCRIPTS = path.join(REPO, 'userscripts');
const UPDATE_README = path.join(REPO, 'skills/userscript-collections/scripts/update_readme.py');

test('userscripts/script_manifest.json lists every userscript, by directory', () => {
  const files = fs.readdirSync(USERSCRIPTS, { recursive: true })
    .map((f) => String(f).split(path.sep).join('/'))
    .filter((f) => f.endsWith('.user.js'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const { scripts } = JSON.parse(fs.readFileSync(path.join(USERSCRIPTS, 'script_manifest.json'), 'utf8'));
  assert.deepEqual(scripts.map((e) => e.path), files,
    'Out of date: run pnpm sm-dev manifest --dir userscripts userscripts --prune');
  for (const entry of scripts) {
    assert.equal(entry.category, entry.path.split('/')[0], `${entry.path}: category`);
  }
});

// Each category's directory has its own script_manifest.json, listing
// every userscript under it, sorted. The README gives its URL above the
// category's table, so a person can install just that group.
const listScripts = (dir) => fs.readdirSync(dir, { recursive: true })
  .map((f) => String(f).split(path.sep).join('/'))
  .filter((f) => f.endsWith('.user.js'))
  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const { scripts: allScripts } = JSON.parse(fs.readFileSync(path.join(USERSCRIPTS, 'script_manifest.json'), 'utf8'));
for (const category of [...new Set(allScripts.map((e) => e.category))]) {
  test(`userscripts/${category}/script_manifest.json lists every userscript there`, () => {
    const dir = path.join(USERSCRIPTS, category);
    // A manifest is a list of paths, or `{scripts: [{path, ...}]}`.
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'script_manifest.json'), 'utf8'));
    const listed = Array.isArray(manifest) ? manifest : manifest.scripts.map((e) => e.path);
    assert.deepEqual(listed, listScripts(dir),
      `Out of date: run pnpm sm-dev manifest userscripts/${category} --prune`);
  });
}

for (const dir of ['.', 'example.com', 'api-examples', 'bad-examples']) {
  test(`${path.join('userscripts', dir)}: README tables are up to date`, () => {
    try {
      execFileSync('python3', [UPDATE_README, '--check', '--root', path.join(USERSCRIPTS, dir)],
        { encoding: 'utf8', stdio: 'pipe' });
    } catch (e) {
      assert.fail(`${e.stderr || e.stdout}`.trim());
    }
  });
}
