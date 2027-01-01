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
  deleteHistory, expireHistory, readRetentionDays, retentionCutoff, HISTORY_RETENTION_KEY,
  historyUrl, inUpdate, parseUpdateWindow, scriptChangeMatcher, withinTouched, canMerge, mergeEntries,
  HISTORY_CHUNK_SIZE, HISTORY_MAX_BYTES, HISTORY_MAX_CHUNKS, HISTORY_MERGE_MS,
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
const by = (operation, trigger = 'ui') => ({ operation, trigger });

beforeEach(() => store.clear());

test('diffScripts reports added, updated by hash, and removed scripts', () => {
  const prior = [script('a', { version: '1.0' }), script('b'), script('c', { enabled: false })];
  const after = [script('a', { version: '1.1', hash: 'h-a2' }), script('b'), script('d', { version: '2.0' })];
  const changes = diffScripts(prior, after, DIR, by('refresh', 'ui'));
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
  assert.deepEqual(diffScripts(ok, failing, DIR, by('refresh', 'ui')), []);
  const started = diffScripts(ok, failing, DIR, by('refresh', 'background'));
  assert.equal(started.length, 1);
  assert.equal(started[0].change, 'failed');
  assert.equal(started[0].error, 'The server returned 404');
  assert.deepEqual(diffScripts(failing, failing, DIR, by('refresh', 'background')), []);
});

test('diffScripts lists a script in a scripts collection by its installed location', () => {
  const s = script('a', { relativePath: 'https://example.com/a.user.js' });
  const [change] = diffScripts([], [s], 'container:abc', by('install-script'));
  assert.equal(change.location, 'https://example.com/a.user.js');
});

test('entriesFromSnapshots writes added and removed collections', () => {
  const c1 = { id: 'c1', path: DIR, displayName: 'Mine' };
  const c2 = { id: 'c2', path: '/home/me/other', displayName: 'Other' };
  const before = new Map([['c1', { collection: c1, scripts: [script('a')] }]]);
  const after = new Map([['c2', { collection: c2, scripts: [] }]]);
  const entries = entriesFromSnapshots(by('import'), before, after);
  assert.equal(entries.length, 2);
  const byId = Object.fromEntries(entries.map((e) => [e.collection.id, e]));
  assert.deepEqual(byId.c1.scripts.map((s) => s.change), ['removed']);
  assert.deepEqual(byId.c2.scripts, []);
  assert.equal(byId.c2.collection.name, 'Other');
});

test('entriesFromSnapshots skips collections that did not change', () => {
  const c1 = { id: 'c1', path: DIR, displayName: 'Mine' };
  const snap = new Map([['c1', { collection: c1, scripts: [script('a')] }]]);
  assert.deepEqual(entriesFromSnapshots(by('install-script'), snap, snap), []);
});

test('unseenChanges counts the script changes of background refreshes', () => {
  const changes = (...kinds) => kinds.map((change, i) => ({ change, scriptId: `s${i}` }));
  const entries = [
    { id: 1, action: 'background-refresh', scripts: changes('updated') },
    { id: 2, action: 'background-refresh', scripts: changes('updated', 'updated') },
    { id: 3, scripts: changes('failed', 'added') },
    { id: 4, action: 'add-collection', scripts: changes('added') },
  ];
  assert.deepEqual(unseenChanges(entries, 0), { count: 3, failed: false });
  assert.deepEqual(unseenChanges(entries, 1), { count: 2, failed: false });
  entries.push({ id: 5, action: 'background-refresh', scripts: changes('failed') });
  assert.deepEqual(unseenChanges(entries, 3), { count: 1, failed: true });
  // Fixed by a later update, which is listed first.
  entries[4].scripts.unshift({ change: 'updated', scriptId: 's0' });
  assert.deepEqual(unseenChanges(entries, 3), { count: 2, failed: false });
  // Failing again, then fixed in a later entry.
  entries.push({ id: 6, action: 'background-refresh', scripts: changes('failed') });
  assert.equal(unseenChanges(entries, 3).failed, true);
  entries.push({ id: 7, action: 'background-refresh', scripts: changes('updated') });
  assert.equal(unseenChanges(entries, 3).failed, false);
});

// A background refresh, each in a collection of its own so they don't merge.
function newEntry(n, collectionId = `c${n}`) {
  return {
    action: 'background-refresh',
    collection: { id: collectionId, name: 'Mine', location: DIR },
    scripts: [{ change: 'updated', ...by('refresh', 'background'), scriptId: `s${n}`, name: 'S', location: 'x' }],
  };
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

// Stored entries with the given ages in days, oldest first.
function seedAges(ages) {
  const now = Date.now();
  const entries = ages.map((d, i) => ({ ...newEntry(i), id: i + 1, time: retentionCutoff(d, now) }));
  for (const e of entries) {
    const key = `history:${Math.floor(e.id / HISTORY_CHUNK_SIZE)}`;
    store.set(key, [...(store.get(key) ?? []), e]);
  }
  store.set('historyMeta', { nextId: ages.length + 1, firstChunk: 0, seenId: 0 });
}

test('history past the retention setting is deleted on an append and by expireHistory', async () => {
  const days = async () => (await readHistory()).entries.length;
  // Across chunks: the first is all old, the second partly.
  seedAges([...Array(120).fill(200), ...Array(30).fill(100)]);
  await expireHistory();
  assert.equal(await days(), 30);
  assert.ok(!store.has('history:0'));
  assert.equal((await readHistory()).meta.firstChunk, 1);

  store.set(HISTORY_RETENTION_KEY, 50);
  await recordHistory([newEntry(999)]);
  const { entries } = await readHistory();
  assert.deepEqual(entries.map((e) => e.id), [151]);

  assert.equal(readRetentionDays(undefined), 180);
  assert.equal(readRetentionDays(0), 180);
  assert.equal(readRetentionDays(7), 7);
});

test('deleteHistory deletes entries before a time, or all, and recording goes on', async () => {
  seedAges([30, 20, 10]);
  await deleteHistory(retentionCutoff(15, Date.now()));
  assert.deepEqual((await readHistory()).entries.map((e) => e.id), [3]);
  await deleteHistory(null);
  assert.deepEqual((await readHistory()).entries, []);
  await recordHistory([newEntry(5)]);
  assert.deepEqual((await readHistory()).entries.map((e) => e.id), [4]);

  // The last entry filling its chunk: the next one starts a new chunk.
  store.clear();
  seedAges(Array(HISTORY_CHUNK_SIZE - 1).fill(10));
  await deleteHistory(null);
  await recordHistory([newEntry(6)]);
  assert.deepEqual((await readHistory()).entries.map((e) => e.id), [HISTORY_CHUNK_SIZE]);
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
  const updates = async () => (await readHistory()).entries.map((e) => e.scripts.map((s) => s.count ?? 1)).flat();
  await recordHistory([update('a', 'b')]);
  await recordHistory([update('a', 'b')]);
  assert.deepEqual(await updates(), [1]);
  // Back, and then the same change again, are changes of their own.
  await recordHistory([update('b', 'a')]);
  await recordHistory([update('a', 'b')]);
  assert.deepEqual(await updates(), [3]);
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
  const summary = (touched) => entriesFromSnapshots(by('move-script'), ...withinTouched(touched, before, after))
    .map((e) => [e.collection.id, e.scripts.map((s) => `${s.change} ${s.scriptId}`)]);
  // A moved script, without the update to `b` or the new collection.
  assert.deepEqual(summary({ collections: new Set(), scripts: new Set(['a']) }), [
    ['c1', ['moved-to a']], ['c2', ['moved-from a']],
  ]);
  assert.deepEqual(summary({ collections: new Set(['c3']), scripts: new Set() }), [['c3', []]]);
  assert.deepEqual(summary({ collections: new Set(), scripts: new Set() }), []);
});

test('a removed collection keeps its settings, and which scripts were off', () => {
  const collection = { id: 'c1', path: DIR, displayName: 'Mine', enabled: false, localFiles: false, autoRefresh: false };
  const snap = new Map([['c1', { collection, scripts: [script('a', { enabled: false })] }]]);
  const [entry] = entriesFromSnapshots(by('remove-collection'), snap, new Map());
  assert.deepEqual(entry.collection.settings, { enabled: false, localFiles: false, autoRefresh: false });
  assert.equal(entry.scripts[0].enabled, false);
});

test('a change names its icon by cache key, never an inline icon', () => {
  const keys = (icon) => diffScripts([], [script('a', { icon })], DIR, by('refresh', 'ui'))[0].iconKeys;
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
  assert.equal(historyUrl({ collection: 'c1', script: '' }), 'history.html?collection=c1');
});

// ---------- Merging ----------

const T = 1_000_000_000;
const change = (kind, id, over = {}) => ({ change: kind, ...by('refresh'), scriptId: id, name: id, location: id, ...over });
const entry = (scripts, over = {}) => ({ collection: { id: 'c1', name: 'Mine', location: DIR }, scripts, ...over });

test('canMerge goes by action, time, and what has been seen', () => {
  const plain = { ...entry([]), id: 5, time: T };
  assert.ok(canMerge(plain, {}, T + HISTORY_MERGE_MS, 9));
  assert.ok(!canMerge(plain, {}, T + HISTORY_MERGE_MS + 1, 0));
  assert.ok(!canMerge(plain, { action: 'background-refresh' }, T, 0));
  const refresh = { ...plain, action: 'background-refresh' };
  assert.ok(canMerge(refresh, { action: 'background-refresh' }, T, 4));
  assert.ok(!canMerge(refresh, { action: 'background-refresh' }, T, 5));
  for (const action of ['add-collection', 'remove-collection', 'import']) {
    assert.ok(!canMerge({ ...plain, action }, { action }, T, 0));
    assert.ok(!canMerge({ ...plain, action }, {}, T, 0));
  }
});

test('mergeEntries joins repeated updates and failures, and lists the rest newest first', () => {
  const rows = (e) => e.scripts.map((s) => `${s.change} ${s.scriptId}${s.count ? ` x${s.count}` : ''}`);
  let e = { ...entry([change('added', 'a', { newVersion: '1' })]), id: 1, time: T };
  const merge = (...scripts) => { e = mergeEntries(e, entry(scripts), e.time + 1); };
  merge(change('updated', 'a', { oldVersion: '1', newVersion: '2', oldHash: 'h1', newHash: 'h2' }));
  merge(change('updated', 'b'));
  merge(change('updated', 'a', { oldVersion: '2', newVersion: '3', oldHash: 'h2', newHash: 'h3' }));
  assert.deepEqual(rows(e), ['updated a x2', 'updated b', 'added a']);
  const { oldVersion, newVersion, oldHash, newHash, time } = e.scripts[0];
  assert.deepEqual({ oldVersion, newVersion, oldHash, newHash, time }, { oldVersion: '1', newVersion: '3', oldHash: 'h1', newHash: 'h3', time: T + 3 });
  assert.equal(e.since, T);
  assert.equal(e.time, T + 3);

  merge(change('failed', 'b', { error: 'one' }));
  merge(change('failed', 'b', { error: 'two' }));
  assert.deepEqual(rows(e), ['failed b', 'updated a x2', 'updated b', 'added a']);
  assert.equal(e.scripts[0].error, 'two');
  // Only a script's latest row is extended.
  merge(change('updated', 'b'));
  assert.deepEqual(rows(e).slice(0, 2), ['updated b', 'failed b']);
});

test('recordHistory merges into a collection\'s latest entry, which moves to the end', async () => {
  const add = (id, collectionId = 'c1') => recordHistory([
    { ...entry([change('added', id)]), collection: { id: collectionId, name: collectionId, location: DIR } }]);
  const summary = async () => (await readHistory()).entries.map((e) => [e.id, e.collection.id, e.scripts.map((s) => s.scriptId).join()]);
  await add('m1');
  await add('m2');
  // Already the newest, so it keeps its id.
  assert.deepEqual(await summary(), [[1, 'c1', 'm2,m1']]);
  await add('m3', 'c2');
  await markHistorySeen(2);
  await add('m4');
  assert.deepEqual(await summary(), [[2, 'c2', 'm3'], [3, 'c1', 'm4,m2,m1']]);
});

test('recordHistory merges across chunks', async () => {
  await recordHistory([{ ...entry([change('added', 'x1')]), collection: { id: 'first', name: 'F', location: DIR } }]);
  await recordHistory(Array.from({ length: HISTORY_CHUNK_SIZE }, (_, i) => newEntry(i)));
  await recordHistory([{ ...entry([change('added', 'x2')]), collection: { id: 'first', name: 'F', location: DIR } }]);
  const { entries } = await readHistory();
  assert.equal(entries.length, HISTORY_CHUNK_SIZE + 1);
  assert.deepEqual(entries.at(-1).scripts.map((s) => s.scriptId), ['x2', 'x1']);
});

test('a link to one update matches its changes, and rows later updates joined', () => {
  const window = { from: 100, to: 200 };
  assert.equal(inUpdate({ time: 150 }, window), true);
  assert.equal(inUpdate({ time: 99 }, window), false);
  assert.equal(inUpdate({ time: 300 }, window), false);
  assert.equal(inUpdate({ time: 300, count: 2, since: 150 }, window), true);
  // Both of its updates came later, though its entry may be older.
  assert.equal(inUpdate({ time: 300, count: 2, since: 250 }, window), false);

  assert.equal(historyUrl({ collection: 'c1', update: window }), 'history.html?collection=c1&update=100-200');
  assert.deepEqual(parseUpdateWindow('100-200'), window);
  assert.equal(parseUpdateWindow('nope'), null);
  assert.equal(parseUpdateWindow(null), null);
});
