// Unit tests for src/harness/command-completion.ts (compiled to
// lib/harness/command-completion.js): what Tab inserts and lists at the
// `--interactive` prompt.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { completeCommand } from '../../../lib/harness/command-completion.js';
import { plainLine } from '../../../lib/harness/output-style.js';

const inserted = (text) => completeCommand(text).insert;
const listed = (text, columns = 200) => completeCommand(text).list(columns).map(plainLine);
// The flags listed, without their descriptions.
const flags = (text) => listed(text).map((line) => line.split(/[\s[]/)[0]);

test('command names', () => {
  assert.equal(inserted('snap'), 'shot ');
  assert.equal(inserted('scri'), 'pt', 'as far as `script` and `scripts` agree');
  assert.equal(inserted('sta'), '');
  assert.deepEqual(listed('sta'), ['start   status']);
  assert.deepEqual(listed('bogus '), []);
});

test('subcommands, with and without what they act on', () => {
  assert.equal(inserted('script sa'), 've ');
  assert.equal(inserted('script 2 sa'), 've ');
  assert.equal(inserted('scripts 2 sa'), 've ');
  assert.equal(inserted('script s'), '');
  assert.deepEqual(listed('script 2 s'), ['script [script] show', 'script [script] save <dir>']);
  assert.equal(inserted('script 2 inst'), '', '`install` takes no script before it');
  assert.deepEqual(listed('script 2 x'), [], 'no subcommand starts with x');
});

test('a subcommand that needs its subject first is listed, not inserted', () => {
  assert.equal(inserted('script un'), '');
  assert.deepEqual(listed('script un'), ['script <script> uninstall']);
  assert.equal(inserted('script 2 un'), 'install ');
});

test('the syntaxes listed are the ones that still fit', () => {
  assert.ok(listed('script ').includes('script install <file|url>'));
  for (const text of ['script 2', 'script 2 ']) {
    assert.ok(listed(text).includes('script [script] save <dir>'), text);
    assert.ok(!listed(text).includes('script install <file|url>'), text);
  }
  // No flags until a `-`.
  assert.deepEqual(listed('script 2 save '), ['script [script] save <dir>']);
  assert.deepEqual(listed('collection c20 rename '), ['collection <collection> rename <name>']);
  assert.deepEqual(listed('click '), ['click <selector>']);
});

test('a command that takes nothing more lists nothing', () => {
  for (const text of ['status ', 'script 2 save dir ', 'script 2 enable ', 'reload T2 ', 'script list C1 ', 'stop --all ', 'eval --file f ']) assert.deepEqual(listed(text), [], text);
  for (const text of ['script 2 save di', 'load a b ', 'click a b ', 'open --tab T2 ', 'type --file f ']) assert.equal(listed(text).length, 1, text);
});

test('flags: those the subcommand takes, less the ones given', () => {
  assert.equal(inserted('script 2 save --fl'), 'at ');
  assert.deepEqual(flags('script 2 save --f'), ['--flat', '--force']);
  const left = flags('script 2 save --flat --');
  assert.ok(left.includes('--include') && left.includes('--help'));
  assert.ok(!left.includes('--flat') && !left.includes('--file'));
  assert.equal(inserted('eval --scr'), 'ipt', 'no space, as its value goes after `=`');
});

test('before a subcommand, flags name the ones that take them', () => {
  assert.match(listed('script --fl')[0], /^--flat +For `?save`?: /);
  // `--force` means something else to each.
  assert.ok(listed('script --force').length > 1);
});

test('at a flag\'s value, only that flag is listed', () => {
  assert.deepEqual(flags('script 2 save --include '), ['--include']);
  assert.deepEqual(flags('script 2 save --include re'), ['--include']);
  assert.deepEqual(flags('script list --json=s'), ['--json']);
  assert.equal(inserted('script 2 save --include '), '');
});

test('text and blocks are left alone', () => {
  assert.equal(inserted('eval "a --fi'), '');
  assert.equal(inserted('eval a --fi'), 'le ');
  assert.deepEqual(completeCommand('eval {{\n--fi').list(80), []);
  assert.equal(inserted('eval {{ a --fi'), '');
});

test('lines fit the terminal', () => {
  for (const text of ['', 'script ', 'script --', 'click --']) {
    for (const line of listed(text, 60)) assert.ok(line.length <= 60, line);
  }
});

test('a leading tab rules out what takes one only as --tab', () => {
  assert.equal(inserted('wait --tab T2 lo'), 'g ');
  assert.equal(inserted('wait T2 lo'), '');
  assert.deepEqual(listed('wait T2 '), []);
  assert.ok(flags('reload --').includes('--tab'));
  assert.ok(!flags('reload T2 --').includes('--tab'));
});

test('the command after a -- is completed on its own', () => {
  assert.equal(inserted('status -- snap'), 'shot ');
  assert.equal(inserted('status -- script 2 sa'), 've ');
  assert.deepEqual(listed('status -- '), listed(''));
  assert.ok(flags('status --').includes('--frames'), 'a flag until a space follows');
  assert.ok(flags('tabs -- script 2 save --').includes('--flat'));
  assert.equal(inserted('script 2 save -'), '-');
});

test('help takes topics and commands, then subcommands', () => {
  assert.equal(inserted('help snap'), 'shot ');
  assert.equal(inserted('help saved'), '-pages ', 'a topic');
  for (const name of ['script', 'scripts']) assert.equal(inserted(`help ${name} sa`), 've ');
  assert.deepEqual(listed('help script s'), ['save  show']);
  assert.deepEqual(listed('help click '), [], 'it has no subcommands');
  assert.deepEqual(listed('help script save '), []);
  assert.deepEqual(listed('help saved-pages '), []);
});
