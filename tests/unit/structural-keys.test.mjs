// The collection index decides which stored collections count
// (docs/storage.md#collections-missing-from-the-index). The collections
// page shows only those, so code that acts on another one, by running its
// scripts say, does it with nothing showing it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listedCollectionRows } from '../../dist/extension/structural-keys.js';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

// The modules that scan for collection rows by key, unlisted ones
// included, and why each may. Others use `listedCollectionRows` on rows
// they have read, or `getCollections`.
const SCANNERS = {
  'extension/structural-keys.ts': 'defines the key layout',
  'extension/match-index.ts': 'keeps an unlisted collection\'s switch in case it is listed later; findMatchesForUrl leaves it out',
  'extension/sticky-numbers.ts': 'only numbers them',
  'extension/storage-usage.ts': 'adds up everything stored',
  'extension/auto-refresh-options.ts': 'only watches for changes, to repaint',
};

test('only the listed modules scan for collection rows', () => {
  const scan = /startsWith\(\s*(?:COLLECTION_PREFIX|['"`]collection:['"`]|collectionKey\(\s*''\s*\))\s*\)/;
  const found = readdirSync(src, { recursive: true })
    .map((entry) => String(entry).split(path.sep).join('/'))
    .filter((rel) => rel.endsWith('.ts'))
    .filter((rel) => scan.test(readFileSync(path.join(src, rel), 'utf8').replace(/^\s*\/\/.*$/gm, '')));
  assert.deepEqual(found.sort(), Object.keys(SCANNERS).sort(),
    'Use listedCollectionRows or getCollections, or add the module to SCANNERS with a reason.');
});

test('listedCollectionRows: the listed collections, by the key\'s id, in index order', () => {
  const rows = {
    collections: ['b', 'a', 'gone'],
    'collection:a': { id: 'a', enabled: false },
    'collection:b': { id: 'b' },
    // Not listed, and claiming a listed one's id.
    'collection:x': { id: 'a', enabled: true },
    'script:s': { id: 's', collectionId: 'x' },
  };
  assert.deepEqual([...listedCollectionRows(rows)], [['b', { id: 'b' }], ['a', { id: 'a', enabled: false }]]);
});

test('listedCollectionRows: no index, or a damaged one, lists nothing', () => {
  assert.equal(listedCollectionRows({ 'collection:a': { id: 'a' } }).size, 0);
  assert.equal(listedCollectionRows({ collections: 'a', 'collection:a': { id: 'a' } }).size, 0);
});
