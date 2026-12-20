// Tests for src/extension/change-history.ts (compiled to
// dist/extension/change-history.js): the diff that turns two reads of
// a collection into script changes, the entries built from snapshots,
// the bell's count, and the append with its retention cap.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// A chrome.storage.local stand-in for the append tests.
const store = new Map();
globalThis.chrome = {
  storage: {
    local: {
      async get(keys) {
        const list = typeof keys === 'string' ? [keys] : keys;
        const out = {};
        for (const k of list) if (store.has(k)) out[k] = structuredClone(store.get(k));
        return out;
      },
      async set(items) {
        for (const [k, v] of Object.entries(items)) store.set(k, structuredClone(v));
      },
      async getBytesInUse(keys) {
        return keys.reduce((n, k) => n + (store.has(k) ? k.length + JSON.stringify(store.get(k)).length : 0), 0);
      },
      async remove(keys) {
        for (const k of typeof keys === 'string' ? [keys] : keys) store.delete(k);
      },
    },
  },
};

const {
  diffScripts, entriesFromSnapshots, unseenChanges, recordHistory, readHistory, markHistorySeen,
  historyUrl, scriptChangeMatcher, withinTouched, HISTORY_CHUNK_SIZE, HISTORY_MAX_BYTES, HISTORY_MAX_CHUNKS,
} = await import('../../dist/extension/change-history.js');

function script(id, opts = {}) {
  const tags = [{ tag: 'name', value: opts.name ?? `Script ${id}` }];
  if (opts.version) tags.push({ tag: 'version', value: opts.version });
  if (opts.namespace) tags.push({ tag: 'namespace', value: opts.namespace });
  if (opts.icon) tags.push({ tag: 'icon', value: opts.icon });
  return {
    id,
    collectionId: opts.collectionId ?? 'c1',
    relativePath: opts.relativePath ?? `${id}.user.js`,
    fileUrl: `file:///scripts/${id}.user.js`,
    header: { tags },
    matching: { matches: ['https://example.com/*'], excludes: [], includes: [] },
    contentHash: opts.hash ?? `h-${id}`,
    enabled: opts.enabled ?? true,
    ...(opts.refreshError ? { refreshError: opts.refreshError } : {}),
  };
}

const DIR = '/home/me/scripts';

beforeEach(() => store.clear());

test('diffScripts reports added, updated by hash, and removed scripts', () => {
  const prior = [script('a', { version: '1.0' }), script('b'), script('c', { enabled: false })];
  const after = [script('a', { version: '1.1', hash: 'h-a2' }), script('b'), script('d', { version: '2.0' })];
  const changes = diffScripts(prior, after, DIR, 'ui');
  assert.deepEqual(changes.map((c) => [c.change, c.scriptId]), [
    ['updated', 'a'], ['added', 'd'], ['removed', 'c'],
  ]);
  assert.equal(changes[0].oldVersion, '1.0');
  assert.equal(changes[0].newVersion, '1.1');
  assert.equal(changes[1].newVersion, '2.0');
  assert.deepEqual(changes.map((c) => c.enabled), [true, true, false]);
  assert.equal(changes[0].location, 'file:///scripts/a.user.js');
});

test('diffScripts records a failure only when it starts, and never for ui', () => {
  const ok = [script('a')];
  const failing = [script('a', { refreshError: 'The server returned 404' })];
  assert.deepEqual(diffScripts(ok, failing, DIR, 'ui'), []);
  const started = diffScripts(ok, failing, DIR, 'background');
  assert.equal(started.length, 1);
  assert.equal(started[0].change, 'failed');
  assert.equal(started[0].error, 'The server returned 404');
  assert.deepEqual(diffScripts(failing, failing, DIR, 'background'), []);
});

test('diffScripts lists a script in a scripts collection by its installed location', () => {
  const s = script('a', { relativePath: 'https://example.com/a.user.js' });
  const [change] = diffScripts([], [s], 'container:abc', 'ui');
  assert.equal(change.location, 'https://example.com/a.user.js');
});

test('entriesFromSnapshots writes added and removed collections, and batches multiple', () => {
  const c1 = { id: 'c1', path: DIR, displayName: 'Mine' };
  const c2 = { id: 'c2', path: '/home/me/other', displayName: 'Other' };
  const before = new Map([['c1', { collection: c1, scripts: [script('a')] }]]);
  const after = new Map([['c2', { collection: c2, scripts: [] }]]);
  const entries = entriesFromSnapshots('import', 'ui', before, after);
  assert.equal(entries.length, 2);
  assert.ok(entries[0].batch);
  assert.equal(entries[0].batch, entries[1].batch);
  const byId = Object.fromEntries(entries.map((e) => [e.collection.id, e]));
  assert.deepEqual(byId.c1.scripts.map((s) => s.change), ['removed']);
  assert.deepEqual(byId.c2.scripts, []);
  assert.equal(byId.c2.collection.name, 'Other');
});

test('entriesFromSnapshots skips collections that did not change', () => {
  const c1 = { id: 'c1', path: DIR, displayName: 'Mine' };
  const snap = new Map([['c1', { collection: c1, scripts: [script('a')] }]]);
  assert.deepEqual(entriesFromSnapshots('install-script', 'ui', snap, snap), []);
});

test('unseenChanges counts script changes, and whole collections as one', () => {
  const entries = [
    { id: 1, trigger: 'background', action: 'refresh', scripts: [{ change: 'updated' }] },
    { id: 2, trigger: 'background', action: 'refresh', scripts: [{ change: 'updated' }, { change: 'updated' }] },
    { id: 3, trigger: 'url', action: 'add-collection', scripts: [{ change: 'added' }, { change: 'added' }] },
    { id: 4, trigger: 'ui', action: 'refresh', scripts: [{ change: 'failed' }] },
  ];
  assert.deepEqual(unseenChanges(entries, 0), { count: 4, failed: false });
  assert.deepEqual(unseenChanges(entries, 1), { count: 3, failed: false });
  entries.push({ id: 5, trigger: 'tab-focus', action: 'refresh', scripts: [{ change: 'failed' }] });
  assert.deepEqual(unseenChanges(entries, 3), { count: 1, failed: true });
});

function newEntry(n) {
  return { action: 'refresh', trigger: 'background', collection: { id: 'c1', name: 'Mine', location: DIR }, scripts: [{ change: 'updated', scriptId: `s${n}`, name: 'S', location: 'x' }] };
}

test('recordHistory appends with increasing ids, and markHistorySeen moves seenId', async () => {
  await recordHistory([newEntry(1), newEntry(2)]);
  await recordHistory([newEntry(3)]);
  let { meta, entries } = await readHistory();
  assert.deepEqual(entries.map((e) => e.id), [1, 2, 3]);
  assert.equal(meta.nextId, 4);
  assert.equal(meta.seenId, 0);
  await markHistorySeen(2);
  ({ meta } = await readHistory());
  assert.equal(meta.seenId, 2);
  // Never past the newest entry, and never backwards.
  await markHistorySeen(99);
  await markHistorySeen(1);
  ({ meta } = await readHistory());
  assert.equal(meta.seenId, 3);
});

test('recordHistory drops whole chunks past the cap', async () => {
  const total = HISTORY_CHUNK_SIZE * (HISTORY_MAX_CHUNKS + 1);
  const batch = [];
  for (let i = 0; i < total; i++) batch.push(newEntry(i));
  // Appended in pieces, so the cap is applied as it grows.
  for (let i = 0; i < batch.length; i += 250) await recordHistory(batch.slice(i, i + 250));
  const { meta, entries } = await readHistory();
  assert.equal(meta.nextId, total + 1);
  assert.ok(meta.firstChunk > 0);
  assert.ok(entries.length <= HISTORY_CHUNK_SIZE * HISTORY_MAX_CHUNKS);
  assert.equal(entries.at(-1).id, total);
  assert.ok(!store.has('history:0'));
});

test('recordHistory keeps the history under its byte limit', async () => {
  const big = (n) => ({ ...newEntry(n), scripts: [{ change: 'updated', scriptId: `s${n}`, name: 'x'.repeat(50_000), location: 'x' }] });
  const bytes = () => chrome.storage.local.getBytesInUse([...store.keys()].filter((k) => k.startsWith('history:')));
  for (let i = 1; i <= 40; i++) await recordHistory([big(i)]);
  assert.ok(await bytes() <= HISTORY_MAX_BYTES);
  let { entries } = await readHistory();
  assert.equal(entries.at(-1).id, 40);
  assert.ok(entries.length > 15);
  // Old chunks go first, whole.
  for (let i = 41; i <= 130; i++) await recordHistory([i < 100 ? newEntry(i) : big(i)]);
  assert.ok(await bytes() <= HISTORY_MAX_BYTES);
  assert.ok(!store.has('history:0'));
  ({ entries } = await readHistory());
  assert.equal(entries.at(-1).id, 130);
});

test('readHistory(after) reads only the rows that can hold newer entries', async () => {
  await recordHistory(Array.from({ length: 150 }, (_, i) => newEntry(i)));
  const { entries } = await readHistory(120);
  assert.equal(entries[0].id, 100);
  assert.equal(entries.at(-1).id, 150);
});

test('recordHistory leaves out a change already recorded by an overlapping check', async () => {
  const update = (from, to) => ({ ...newEntry(0), scripts: [{ change: 'updated', scriptId: 'dup', name: 'S', location: 'x', oldHash: from, newHash: to }] });
  await recordHistory([update('a', 'b')]);
  await recordHistory([update('a', 'b')]);
  assert.equal((await readHistory()).entries.length, 1);
  // Back, and then the same change again, are changes of their own.
  await recordHistory([update('b', 'a')]);
  await recordHistory([update('a', 'b')]);
  assert.equal((await readHistory()).entries.length, 3);
});

test('recordHistory does not throw when the entries cannot be worked out', async () => {
  await recordHistory(() => { throw new Error('no'); });
  assert.deepEqual((await readHistory()).entries, []);
});

test('withinTouched keeps only what an operation touched', () => {
  const c = (id) => ({ id, path: `/${id}`, displayName: id, enabled: true });
  const before = new Map([
    ['c1', { collection: c('c1'), scripts: [script('a'), script('b')] }],
    ['c2', { collection: c('c2'), scripts: [script('x')] }],
  ]);
  const after = new Map([
    ['c1', { collection: c('c1'), scripts: [script('b', { hash: 'new' })] }],
    ['c2', { collection: c('c2'), scripts: [script('x'), script('a')] }],
    ['c3', { collection: c('c3'), scripts: [] }],
  ]);
  const summary = (touched) => entriesFromSnapshots('move-script', 'ui', ...withinTouched(touched, before, after))
    .map((e) => [e.collection.id, e.scripts.map((s) => `${s.change} ${s.scriptId}`)]);
  // A moved script, without the update to `b` or the new collection.
  assert.deepEqual(summary({ collections: new Set(), scripts: new Set(['a']) }), [
    ['c1', ['removed a']], ['c2', ['added a']],
  ]);
  assert.deepEqual(summary({ collections: new Set(['c3']), scripts: new Set() }), [['c3', []]]);
  assert.deepEqual(summary({ collections: new Set(), scripts: new Set() }), []);
});

test('a removed collection keeps its settings, and which scripts were off', () => {
  const collection = { id: 'c1', path: DIR, displayName: 'Mine', enabled: false, localFiles: false };
  const snap = new Map([['c1', { collection, scripts: [script('a', { enabled: false })] }]]);
  const [entry] = entriesFromSnapshots('remove-collection', 'ui', snap, new Map());
  assert.deepEqual(entry.collection.settings, { enabled: false, localFiles: false });
  assert.equal(entry.scripts[0].enabled, false);
});

test('a change names its icon by cache key, never an inline icon', () => {
  const keys = (icon) => diffScripts([], [script('a', { icon })], DIR, 'ui')[0].iconKeys;
  assert.deepEqual(keys(undefined), ['siteIcon:https://example.com']);
  assert.deepEqual(keys('https://example.com/i.png'), ['iconUrl:https://example.com/i.png']);
  assert.deepEqual(keys('data:image/png;base64,AAAA'), ['siteIcon:https://example.com']);
});

test('scriptChangeMatcher finds the changes of a script and its copies', () => {
  const main = script('a', { name: 'Tool', namespace: 'me' });
  const copy = script('b', { name: 'Tool', namespace: 'me' });
  const other = script('c', { name: 'Tool', namespace: 'someone' });
  const matches = scriptChangeMatcher(main, [main, copy, other]);
  const change = (over) => ({ scriptId: 'gone', name: 'Old', location: 'https://x/y.user.js', ...over });
  assert.ok(matches(change({ scriptId: 'a' })));
  // An installed copy, recorded under an earlier name.
  assert.ok(matches(change({ scriptId: 'b' })));
  // Removed copies: by name and namespace, or location in either spelling.
  assert.ok(matches(change({ name: 'Tool', namespace: 'me' })));
  assert.ok(matches(change({ location: '/scripts/a.user.js' })));
  assert.ok(!matches(change({ name: 'Tool' })));
  assert.ok(!matches(change({ scriptId: 'c', name: 'Tool', namespace: 'someone' })));
  assert.ok(!matches(change({})));

  // Without copies: the script, and an earlier install at its location.
  const twin = { ...script('d', { name: 'Tool', namespace: 'me' }), fileUrl: main.fileUrl };
  const only = scriptChangeMatcher(main, [main, copy, twin], false);
  assert.ok(only(change({ scriptId: 'a' })));
  assert.ok(only(change({ location: '/scripts/a.user.js' })));
  assert.ok(!only(change({ scriptId: 'd', location: '/scripts/a.user.js' })));
  assert.ok(!only(change({ name: 'Tool', namespace: 'me' })));
});

test('historyUrl carries only the filters given', () => {
  assert.equal(historyUrl(), 'history.html');
  assert.equal(historyUrl({ script: 's1' }), 'history.html?script=s1');
  assert.equal(historyUrl({ collection: 'c1', batch: '' }), 'history.html?collection=c1');
});
