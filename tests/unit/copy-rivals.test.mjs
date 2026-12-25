// Unit tests for the rules that decide which copies of a script compete
// (src/extension/copy-rivals.ts): what ticking one in a collection view,
// picking one from the versions list, or installing one switches off,
// and what keeps a newly arrived copy off.

import { test } from 'node:test';
import { strict as assert } from 'node:assert';

const { copiesThatKeepOff, copiesToTurnOff, copiesToTurnOffFromVersions } = await import('../../dist/extension/copy-rivals.js');

const ON = { path: 'container:local', enabled: true };
const OFF = { path: 'container:uuid-1', enabled: false };
const OFF2 = { path: 'container:uuid-2', enabled: false };
const RUN = { path: 'container:sm-dev:D1-ab12', enabled: true };

// A copy `id` in collection `cid` (`coll`), ticked unless `enabled` is false.
const copy = (id, cid, coll, enabled = true) => ({ script: { id, collectionId: cid, enabled }, collection: coll });
const ids = (rows) => rows.map((r) => r.script.id).sort();

test('turning a copy on in an enabled collection turns off every other active copy, but no run\'s', () => {
  const own = copy('a', 'on', ON, false);
  const rows = [own, copy('b', 'on', ON), copy('c', 'other', { path: '/x', enabled: true }),
    copy('d', 'off', OFF), copy('r', 'run', RUN)];
  assert.deepEqual(ids(copiesToTurnOff(own, rows)), ['b', 'c']);
});

test('turning a copy on in a disabled collection unticks only the ticked copies in that collection', () => {
  const own = copy('a', 'off', OFF, false);
  const rows = [own, copy('b', 'off', OFF), copy('c', 'off', OFF, false), copy('d', 'on', ON), copy('e', 'off2', OFF2)];
  assert.deepEqual(ids(copiesToTurnOff(own, rows)), ['b']);
});

test('picking from the versions list in a disabled collection turns off every other ticked copy', () => {
  const own = copy('a', 'off', OFF, false);
  const rows = [own, copy('b', 'off', OFF), copy('c', 'off', OFF, false), copy('d', 'on', ON),
    copy('e', 'off2', OFF2), copy('r', 'run', RUN)];
  assert.deepEqual(ids(copiesToTurnOffFromVersions(own, rows)), ['b', 'd', 'e']);
});

test('picking from the versions list in an enabled collection turns off what a checkbox would', () => {
  const own = copy('a', 'on', ON, false);
  const rows = [own, copy('b', 'on', ON), copy('c', 'other', { path: '/x', enabled: true }),
    copy('d', 'off', OFF), copy('r', 'run', RUN)];
  assert.deepEqual(ids(copiesToTurnOffFromVersions(own, rows)), ids(copiesToTurnOff(own, rows)));
});

test('a copy in a run\'s collection turns nothing off', () => {
  const own = copy('r', 'run', RUN);
  assert.deepEqual(copiesToTurnOff(own, [own, copy('b', 'on', ON)]), []);
  assert.deepEqual(copiesToTurnOffFromVersions(own, [own, copy('b', 'on', ON)]), []);
});

test('a new copy is kept off by an active copy elsewhere or a ticked one in its own collection', () => {
  const own = copy('n', 'off', OFF);
  assert.deepEqual(ids(copiesThatKeepOff(own, [own, copy('b', 'off', OFF)])), ['b']);
  assert.deepEqual(ids(copiesThatKeepOff(own, [own, copy('c', 'on', ON)])), ['c']);
  // A ticked copy in another disabled collection, and a run's copy, don't count.
  assert.deepEqual(copiesThatKeepOff(own, [own, copy('d', 'off2', OFF2), copy('r', 'run', RUN)]), []);
});

test('a copy with no listed collection is never a rival, and turns nothing off', () => {
  const hidden = copy('h', 'gone', undefined);
  const own = copy('a', 'on', ON);
  assert.deepEqual(copiesThatKeepOff(own, [own, hidden]), []);
  assert.deepEqual(copiesToTurnOff(own, [own, hidden]), []);
  assert.deepEqual(copiesToTurnOff(hidden, [own, hidden]), []);
  assert.deepEqual(copiesToTurnOffFromVersions(hidden, [own, hidden]), []);
});
