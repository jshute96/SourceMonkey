// Tests for src/suggestions.ts (compiled to dist/suggestions.js):
// which suggestions the collections page's box lists.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  SUGGESTIONS, pendingSuggestions,
} from '../../dist/suggestions.js';

const ids = (list) => list.map((s) => s.id);
const header = (name, namespace) => ({
  tags: [{ tag: 'name', value: name }, ...(namespace ? [{ tag: 'namespace', value: namespace }] : [])],
});

test('pendingSuggestions: everything on an empty profile', () => {
  assert.deepEqual(ids(pendingSuggestions([], [])), ids(SUGGESTIONS));
});

test('pendingSuggestions: a collection counts as installed by any of its paths', () => {
  for (const path of [
    'https://github.com/jshute96/SourceMonkey/tree/main/userscripts/api-examples',
    'https://jshute96.github.io/SourceMonkey/userscripts/api-examples/script_manifest.json',
    'https://jshute96.github.io/SourceMonkey/userscripts/examples/script_manifest.json',
  ]) {
    assert.ok(!ids(pendingSuggestions([path], [])).includes('sourcemonkey-examples'), path);
  }
  for (const path of [
    'https://github.com/jshute96/SourceMonkey/tree/main/userscripts/example.com',
    'https://jshute96.github.io/SourceMonkey/userscripts/example.com/script_manifest.json',
  ]) {
    assert.ok(!ids(pendingSuggestions([path], [])).includes('sourcemonkey-example-com'), path);
  }
  for (const path of [
    'https://github.com/jshute96/SourceMonkey/tree/main/userscripts/greasyfork',
    'https://jshute96.github.io/SourceMonkey/userscripts/greasyfork/script_manifest.json',
  ]) {
    assert.ok(!ids(pendingSuggestions([path], [])).includes('sourcemonkey-greasyfork'), path);
  }
});

test('pendingSuggestions: a script counts as installed by @namespace and @name', () => {
  // No suggestion is a script now, so this one is made up.
  const script = {
    id: 'a-script', title: 'A script', description: '', kind: 'script', infoUrl: '', location: '',
    scriptIdentity: { namespace: 'https://example.com/ns', names: ['A script', 'Its old name'] },
  };
  for (const n of ['A script', 'Its old name']) {
    assert.deepEqual(pendingSuggestions([], [null, header(n, 'https://example.com/ns')], [script]), [], n);
  }
  // Same name, other namespace: a different script.
  assert.deepEqual(ids(pendingSuggestions([], [header('A script', 'https://example.com')], [script])), ['a-script']);
});

test('SUGGESTIONS: each siteLink names text in its title', () => {
  for (const s of SUGGESTIONS) {
    if (s.siteLink) assert.ok(s.title.includes(s.siteLink.text), s.id);
  }
});
