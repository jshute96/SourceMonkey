// Unit tests for the SW-side GM_registerMenuCommand registry.
//
// The module is pure in-memory state with no chrome.* dependency, so
// it imports directly. What's worth pinning down is the document
// scoping: the registry holds commands for one page per tab (its top
// document and its frames' documents), and both the clear and the
// unregister paths have to respect that or a navigation can delete
// registrations nothing will resend (see the fresh-document race in
// docs/GM-APIs.md, and docs/frames.md).

import { test } from 'node:test';
import { strict as assert } from 'node:assert';

const {
  registerMenuCommand,
  unregisterMenuCommand,
  getMenuCommandsForTab,
  findMenuCommand,
  menuCommandGroup,
  clearTab,
  pruneDocuments,
  topDocument,
  hasFrameDocuments,
} = await import('../../dist/extension/gm-menu.js');

// Each test picks its own tabId so the module-level state can't leak
// between them.
let nextTabId = 1;
const freshTab = () => nextTabId++;

const names = async (tabId, scriptId) =>
  ((await getMenuCommandsForTab(tabId)).get(scriptId) ?? []).map((c) => c.name);

test('registerMenuCommand keeps declaration order and reports visible changes', async () => {
  const tab = freshTab();
  assert.equal(await registerMenuCommand(tab, 'doc', 's1', 'c1', 'First'), true);
  assert.equal(await registerMenuCommand(tab, 'doc', 's1', 'c2', 'Second'), true);
  assert.deepEqual(await names(tab, 's1'), ['First', 'Second']);

  // Same id, same name — nothing visible changed, so no menu rebuild.
  assert.equal(await registerMenuCommand(tab, 'doc', 's1', 'c1', 'First'), false);
  // Same id, new name — an in-place update, order preserved.
  assert.equal(await registerMenuCommand(tab, 'doc', 's1', 'c1', 'Renamed'), true);
  assert.deepEqual(await names(tab, 's1'), ['Renamed', 'Second']);
});

test('a register from a new document replaces the previous document state', async () => {
  const tab = freshTab();
  await registerMenuCommand(tab, 'docA', 's1', 'c1', 'From A');
  await registerMenuCommand(tab, 'docB', 's1', 'c2', 'From B');
  // Not appended: the previous document's callbacks died with it.
  assert.deepEqual(await names(tab, 's1'), ['From B']);
});

test('clearTab keeps the document being navigated to', async () => {
  const tab = freshTab();
  // The race the scoping exists for: the new document's wrapper
  // registers before the navigation's clear runs.
  await registerMenuCommand(tab, 'docB', 's1', 'c1', 'From B');
  await clearTab(tab, 'docB');
  assert.deepEqual(await names(tab, 's1'), ['From B']);
});

test('clearTab drops any other document, including a later one on bfcache restore', async () => {
  const tab = freshTab();
  await registerMenuCommand(tab, 'docB', 's1', 'c1', 'From B');
  // Back/forward to an earlier document: docB's rows can never fire.
  await clearTab(tab, 'docA');
  assert.deepEqual([...(await getMenuCommandsForTab(tab)).keys()], []);
});

test('clearTab with no document, or an unknown one, drops everything', async () => {
  const tab = freshTab();
  await registerMenuCommand(tab, 'docA', 's1', 'c1', 'From A');
  await clearTab(tab);
  assert.deepEqual([...(await getMenuCommandsForTab(tab)).keys()], []);

  // An empty id means "caller doesn't know" — it must not protect
  // state it can't identify.
  await registerMenuCommand(tab, 'docA', 's1', 'c1', 'From A');
  await clearTab(tab, '');
  assert.deepEqual([...(await getMenuCommandsForTab(tab)).keys()], []);
});

test('unregisterMenuCommand only touches its own document', async () => {
  const tab = freshTab();
  await registerMenuCommand(tab, 'docB', 's1', 'shared', 'From B');
  // A stale unregister from the previous document, carrying an id that
  // legitimately exists in both (an explicit `{id: 'shared'}`).
  assert.equal(await unregisterMenuCommand(tab, 'docA', 's1', 'shared'), false);
  assert.deepEqual(await names(tab, 's1'), ['From B']);

  assert.equal(await unregisterMenuCommand(tab, 'docB', 's1', 'shared'), true);
  assert.deepEqual(await names(tab, 's1'), []);
  // Last command gone → the tab drops out of the registry entirely.
  assert.deepEqual([...(await getMenuCommandsForTab(tab)).keys()], []);
});

test('unregisterMenuCommand is silent on unknown ids', async () => {
  const tab = freshTab();
  await registerMenuCommand(tab, 'doc', 's1', 'c1', 'First');
  assert.equal(await unregisterMenuCommand(tab, 'doc', 's1', 'nope'), false);
  assert.equal(await unregisterMenuCommand(tab, 'doc', 'other-script', 'c1'), false);
  assert.equal(await unregisterMenuCommand(freshTab(), 'doc', 's1', 'c1'), false);
});

test('findMenuCommand resolves a click back to its entry', async () => {
  const tab = freshTab();
  await registerMenuCommand(tab, 'doc', 's1', 'c1', 'First');
  assert.deepEqual(await findMenuCommand(tab, 's1', 'c1'), { commandId: 'c1', name: 'First', documentId: 'doc' });
  assert.equal(await findMenuCommand(tab, 's1', 'gone'), null);
  assert.equal(await findMenuCommand(tab, 'other-script', 'c1'), null);
});

test('getMenuCommandsForTab returns an empty map for an untracked tab', async () => {
  assert.deepEqual([...(await getMenuCommandsForTab(freshTab())).keys()], []);
});

// ---- Frames: one page, several documents ----

test('a frame\'s commands merge after the top frame\'s, whichever registered first', async () => {
  const tab = freshTab();
  await registerMenuCommand(tab, 'frame1', 's1', 'c1', 'From frame', 'top');
  await registerMenuCommand(tab, 'top', 's1', 'c1', 'From top');
  assert.deepEqual(await names(tab, 's1'), ['From top', 'From frame']);
  assert.equal(await topDocument(tab), 'top');
});

test('the same commandId in two documents stays apart, and resolves by document', async () => {
  const tab = freshTab();
  await registerMenuCommand(tab, 'top', 's1', 'shared', 'Top');
  await registerMenuCommand(tab, 'frame1', 's1', 'shared', 'Frame', 'top');
  assert.deepEqual(await names(tab, 's1'), ['Top', 'Frame']);
  assert.equal((await findMenuCommand(tab, 's1', 'shared', 'frame1')).name, 'Frame');
  assert.equal((await findMenuCommand(tab, 's1', 'shared')).name, 'Top');
  assert.equal(await unregisterMenuCommand(tab, 'frame1', 's1', 'shared'), true);
  assert.deepEqual(await names(tab, 's1'), ['Top']);
});

test('a register under another page replaces the tab\'s commands, frames included', async () => {
  const tab = freshTab();
  await registerMenuCommand(tab, 'topA', 's1', 'c1', 'A');
  await registerMenuCommand(tab, 'frameA', 's1', 'c2', 'A frame', 'topA');
  await registerMenuCommand(tab, 'frameB', 's1', 'c3', 'B frame', 'topB');
  assert.deepEqual(await names(tab, 's1'), ['B frame']);
});

test('clearTab keeps the new page\'s frames that registered before the clear', async () => {
  const tab = freshTab();
  await registerMenuCommand(tab, 'frameB', 's1', 'c1', 'B frame', 'topB');
  await clearTab(tab, 'topB');
  assert.deepEqual(await names(tab, 's1'), ['B frame']);
  await clearTab(tab, 'topC');
  assert.deepEqual([...(await getMenuCommandsForTab(tab)).keys()], []);
});

test('pruneDocuments drops frames that are gone, never the top frame', async () => {
  const tab = freshTab();
  await registerMenuCommand(tab, 'top', 's1', 'c1', 'Top');
  await registerMenuCommand(tab, 'frame1', 's1', 'c2', 'Frame 1', 'top');
  await registerMenuCommand(tab, 'frame2', 's1', 'c3', 'Frame 2', 'top');
  assert.equal(await pruneDocuments(tab, new Set(['frame2'])), true);
  assert.deepEqual(await names(tab, 's1'), ['Top', 'Frame 2']);
  assert.equal(await pruneDocuments(tab, new Set(['frame2'])), false);
  assert.equal(await hasFrameDocuments(tab), true);
  await pruneDocuments(tab, new Set());
  assert.equal(await hasFrameDocuments(tab), false);
});

// As in TM: a repeated caption shows once and runs the newest
// registration; each registration keeps its own id underneath.
test('a caption registered again shows once, as its first registration', async () => {
  const tab = freshTab();
  await registerMenuCommand(tab, 'doc', 's1', 'c1', 'Same');
  await registerMenuCommand(tab, 'doc', 's1', 'c2', 'Other');
  await registerMenuCommand(tab, 'doc', 's1', 'c3', 'Same');
  const shown = (await getMenuCommandsForTab(tab)).get('s1');
  assert.deepEqual(shown.map((c) => [c.name, c.commandId]), [['Same', 'c1'], ['Other', 'c2']]);
  // Picking it runs both registrations, in order.
  assert.deepEqual((await menuCommandGroup(tab, 's1', shown[0])).map((c) => c.commandId), ['c1', 'c3']);
  // Another script's caption is its own.
  await registerMenuCommand(tab, 'doc', 's2', 'c4', 'Same');
  assert.deepEqual(await names(tab, 's2'), ['Same']);
  assert.deepEqual((await menuCommandGroup(tab, 's2', (await getMenuCommandsForTab(tab)).get('s2')[0])).map((c) => c.commandId), ['c4']);
});

test('unregistering one of a repeated caption leaves the entry for the rest', async () => {
  const tab = freshTab();
  await registerMenuCommand(tab, 'doc', 's1', 'c1', 'Same');
  await registerMenuCommand(tab, 'doc', 's1', 'c2', 'Same');
  await unregisterMenuCommand(tab, 'doc', 's1', 'c1');
  const shown = (await getMenuCommandsForTab(tab)).get('s1');
  assert.deepEqual(shown.map((c) => c.commandId), ['c2']);
  assert.deepEqual((await menuCommandGroup(tab, 's1', shown[0])).map((c) => c.commandId), ['c2']);
});

test('the same caption in the top frame and a frame shows once, and runs in both', async () => {
  const tab = freshTab();
  await registerMenuCommand(tab, 'frame', 's1', 'c1', 'Same', 'top');
  await registerMenuCommand(tab, 'top', 's1', 'c1', 'Same');
  const shown = (await getMenuCommandsForTab(tab)).get('s1');
  assert.deepEqual(shown.map((c) => c.documentId), ['top']);
  assert.deepEqual((await menuCommandGroup(tab, 's1', shown[0])).map((c) => c.documentId), ['top', 'frame']);
  // The frame going leaves the top frame's.
  await pruneDocuments(tab, new Set());
  assert.deepEqual((await menuCommandGroup(tab, 's1', shown[0])).map((c) => c.documentId), ['top']);
});
