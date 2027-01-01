// The skills release script: every skill is in a plugin or listed as
// unreleased, version rules, the copy into a release repo, and SKILL.md
// frontmatter that strict YAML parsers (such as `npx skills`) accept, with
// each skill named like its directory.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PLUGINS, compareVersions, copySkills, currentVersion, mappingProblems, setVersion, targetProblems, trackedSkills,
  versionProblem,
} from '../../scripts/release-skills.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('every skill is in one plugin or listed as unreleased', () => {
  assert.deepEqual(mappingProblems(trackedSkills()), []);
});

test('mappingProblems reports unplaced, duplicated and missing skills', () => {
  const problems = mappingProblems(['a', 'b', 'c'], { p1: ['a', 'x'], p2: ['a'] }, ['b']);
  assert.ok(problems.some((p) => p.includes('a is in both p1 and p2')));
  assert.ok(problems.some((p) => p.includes("skills/x doesn't exist")));
  assert.ok(problems.some((p) => p.includes('c is in no plugin')));
});

test('versionProblem allows the next release, or a fourth number on the last one', () => {
  const ctx = { packageVersion: '0.7.0', latestTag: 'v0.6.2', current: '0.6.2' };
  assert.equal(versionProblem('0.7.0', ctx), null);
  assert.equal(versionProblem('0.6.2.1', ctx), null);
  assert.match(versionProblem('0.6.3', ctx), /doesn't match a SourceMonkey release/);
  assert.match(versionProblem('0.6', ctx), /must be X\.Y\.Z/);
  assert.match(versionProblem('0.6.2', ctx), /already has version 0\.6\.2/);
  assert.equal(versionProblem('0.6.2', { ...ctx, sameVersion: true }), null);
  assert.match(versionProblem('0.6.2.1', { ...ctx, current: '0.6.2.2' }), /older than/);
});

test('versionProblem puts a fourth number only on the latest release', () => {
  const ctx = { packageVersion: '0.7.0', latestTag: 'v0.6.2', current: null };
  assert.match(versionProblem('0.7.0.1', ctx), /Use 0\.7\.0, or 0\.6\.2 or 0\.6\.2\.N$/);
  // With no release yet, only package.json's version works.
  assert.equal(versionProblem('0.7.0', { ...ctx, latestTag: null }), null);
  assert.match(versionProblem('0.7.0.1', { ...ctx, latestTag: null }), /Use 0\.7\.0$/);
  // Right after tagging, before package.json moves on, the choices aren't repeated.
  assert.match(versionProblem('0.6.3', { ...ctx, packageVersion: '0.6.2' }), /Use 0\.6\.2 or 0\.6\.2\.N$/);
});

test('compareVersions treats a missing fourth number as 0', () => {
  assert.ok(compareVersions('0.6.2.1', '0.6.2') > 0);
  assert.equal(compareVersions('0.6.2.0', '0.6.2'), 0);
  assert.ok(compareVersions('0.6.10', '0.6.9') > 0);
});

test('copySkills and setVersion fill a release repo', () => {
  const target = mkdtempSync(path.join(tmpdir(), 'release-skills-'));
  try {
    const plugins = { 'sourcemonkey-tampermonkey': PLUGINS['sourcemonkey-tampermonkey'] };
    const write = (file, data) => {
      mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
      writeFileSync(path.join(target, file), JSON.stringify(data, null, 2) + '\n');
    };
    const entry = { name: 'sourcemonkey-tampermonkey', version: '0.6.1' };
    write('.claude-plugin/marketplace.json', { name: 'm', plugins: [entry] });
    write('.agents/plugins/marketplace.json', { name: 'm', plugins: [{ name: entry.name }] });
    for (const file of ['.claude-plugin/plugin.json', 'plugin.json', '.antigravity-plugin/plugin.json']) {
      write(`plugins/${entry.name}/${file}`, { name: entry.name, version: '0.6.1' });
    }
    // A file left from an earlier copy is removed.
    write(`plugins/${entry.name}/skills/old-skill/SKILL.md`, {});

    assert.deepEqual(targetProblems(target, plugins), []);
    const extra = { ...plugins, 'sourcemonkey-other': [] };
    const problems = targetProblems(target, extra);
    assert.ok(problems.some((p) => p.includes('.claude-plugin/marketplace.json has no entry for the plugin sourcemonkey-other')));
    assert.ok(problems.some((p) => p.includes('The plugin sourcemonkey-other has no plugin.json')));
    assert.ok(targetProblems(target, {}).some((p) => p.includes('which PLUGINS doesn\'t have')));
    assert.equal(currentVersion(target), '0.6.1');
    const files = copySkills(target, plugins);
    assert.ok(files.includes(path.join('plugins', entry.name, 'skills', 'install-in-Tampermonkey', 'SKILL.md')));
    assert.ok(!existsSync(path.join(target, 'plugins', entry.name, 'skills', 'old-skill')));
    assert.equal(
      readFileSync(path.join(target, 'plugins', entry.name, 'skills', 'install-in-Tampermonkey', 'SKILL.md'), 'utf8'),
      readFileSync(path.join(REPO, 'skills', 'install-in-Tampermonkey', 'SKILL.md'), 'utf8'),
    );

    if (process.platform !== 'win32') {
      const pointer = path.join(target, 'plugins', entry.name, 'skills', 'install-in-Tampermonkey', 'scripts', 'convert-to-file-pointer.py');
      assert.ok(statSync(pointer).mode & 0o100, 'an executable script stays executable');
    }

    const changed = setVersion(target, '0.6.2', plugins);
    assert.equal(changed.length, 3);
    assert.equal(currentVersion(target), '0.6.2');
    const claudePlugin = JSON.parse(readFileSync(path.join(target, 'plugins', entry.name, '.claude-plugin/plugin.json'), 'utf8'));
    assert.equal(claudePlugin.version, '0.6.1', "Claude's plugin.json version is left alone");
  } finally {
    rmSync(target, { recursive: true, force: true });
  }
});

// Claude Code reads frontmatter leniently, but other agents and tools use a
// strict YAML parser, which rejects a plain value holding ": " or " #".
test('SKILL.md frontmatter values are valid YAML scalars', () => {
  for (const skill of readdirSync(path.join(REPO, 'skills'))) {
    const file = path.join(REPO, 'skills', skill, 'SKILL.md');
    if (!existsSync(file)) continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    assert.equal(lines[0], '---', `${skill}: SKILL.md starts with frontmatter`);
    const end = lines.indexOf('---', 1);
    for (const line of lines.slice(1, end)) {
      const m = /^([\w-]+): (.*)$/.exec(line);
      assert.ok(m, `${skill}: frontmatter line ${JSON.stringify(line)} is "key: value"`);
      const value = m[2];
      if (value.startsWith('"')) {
        assert.doesNotThrow(() => JSON.parse(value), `${skill}: ${m[1]} is a valid quoted string`);
      } else {
        assert.ok(!/: | #/.test(value) && !/^[\[{&*!|>'%@`]/.test(value),
          `${skill}: quote the ${m[1]} value, since it holds YAML syntax`);
      }
    }
  }
});

// Agents other than Claude Code show the frontmatter name, so it keeps the
// directory's capitals (`install-in-SourceMonkey`, not all lowercase).
test('each skill is named like its directory', () => {
  for (const skill of readdirSync(path.join(REPO, 'skills'))) {
    const file = path.join(REPO, 'skills', skill, 'SKILL.md');
    if (!existsSync(file)) continue;
    const name = /^name: (.*)$/m.exec(readFileSync(file, 'utf8'))?.[1];
    assert.equal(name, skill, `${skill}: the name in SKILL.md matches the directory`);
  }
});
