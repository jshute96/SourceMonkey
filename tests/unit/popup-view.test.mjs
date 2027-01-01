// Tests for src/extension/popup-view.ts (compiled to dist/extension/popup-view.js):
// which scripts the toolbar popup lists, under which collection, with
// what status, tooltip and reload banner.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { bannerText, buildPopupView, frameLine } from '../../dist/extension/popup-view.js';
import { computeBadge } from '../../dist/extension/tab-status.js';

const URL_ = 'https://example.com/';
const COLLS = [
  { id: 'A', name: 'Alpha coll', path: '/a', enabled: true },
  { id: 'B', name: 'Beta coll', path: '/b', enabled: true },
];

function script(id, collectionId, extra = {}) {
  return { id, name: id, collectionId, enabled: true, identity: null, version: null, location: `/${collectionId}/${id}`, headerWarnings: false, ...extra };
}

function state(extra = {}) {
  return { documentId: 'd1', url: URL_, matches: [], actual: {}, loadMatchIds: [], ...extra };
}

function view({ st = state(), scripts, collections = COLLS, matching, commands = new Map(), rejected = {}, keepIds, loadUrlMatchingIds, deletedIds, runnable, now, userScriptsDisabled }) {
  const badgeRows = st ? computeBadge(st, new Set(Object.keys(rejected)), userScriptsDisabled).rows : [];
  return buildPopupView({
    url: URL_, injectable: true, state: st, badgeRows, rejected, userScriptsDisabled,
    matchingIds: new Set(matching ?? scripts.map((s) => s.id)),
    scripts, collections, menuCommands: commands, keepIds, loadUrlMatchingIds, deletedIds, now,
    // By default, every manual script can run here.
    manualRunnableIds: new Set(runnable ?? scripts.filter((s) => s.manual).map((s) => s.id)),
  });
}

const m = (id, collectionId = 'A') => ({ id, name: id, collectionId, matching: {}, world: 'USER_SCRIPT' });
const names = (groups) => groups.map((g) => `${g.collection.id}: ${g.rows.map((r) => `${r.name}=${r.status}`).join(', ')}`);

test('groups by collection in collection order, scripts by name', () => {
  const v = view({
    st: state({
      matches: [m('z', 'B'), m('b'), m('a')],
      actual: { z: { state: 'started', name: 'z' }, b: { state: 'started', name: 'b' }, a: { state: 'started', name: 'a' } },
      loadMatchIds: ['z', 'b', 'a'],
    }),
    scripts: [script('z', 'B'), script('b', 'A'), script('a', 'A'), script('off', 'A', { enabled: false })],
  });
  assert.deepEqual(names(v.groups), ['A: a=OK, b=OK, off=null', 'B: z=OK']);
  assert.equal(v.banner, null);
});

test('enabled collections come first, then disabled ones, each in collection order', () => {
  const collections = [
    { ...COLLS[0], enabled: false }, COLLS[1], { id: 'C', name: 'Gamma coll', path: '/c', enabled: false },
    { id: 'D', name: 'Delta coll', path: '/d', enabled: true },
  ];
  const v = view({
    st: state(),
    collections,
    scripts: [script('a', 'A'), script('b', 'B'), script('c', 'C'), script('d', 'D')],
  });
  assert.deepEqual(v.groups.map((g) => g.collection.id), ['B', 'D', 'A', 'C']);
  // The global switch doesn't count: the order stays as it was.
  const off = view({
    st: state(),
    collections: collections.map((c) => (c.enabled ? { ...c, switchedOff: true } : c)),
    scripts: [script('a', 'A'), script('b', 'B'), script('c', 'C'), script('d', 'D')],
  });
  assert.deepEqual(off.groups.map((g) => g.collection.id), ['B', 'D', 'A', 'C']);
});

test('the iframe line counts the frames, and says whether it ran in the page too', () => {
  assert.equal(frameLine(1, false), 'Only in an iframe');
  assert.equal(frameLine(6, false), 'Only in 6 iframes');
  assert.equal(frameLine(1, true), 'Also in an iframe');
  assert.equal(frameLine(3, true), 'Also in 3 iframes');
});

test('one row per identity: a running copy hides the disabled one', () => {
  const v = view({
    st: state({ matches: [m('s1')], actual: { s1: { state: 'started', name: 's1' } }, loadMatchIds: ['s1'] }),
    scripts: [
      script('s1', 'A', { identity: 'ns\u0000S', name: 'S' }),
      script('s2', 'B', { identity: 'ns\u0000S', name: 'S', enabled: false }),
    ],
  });
  assert.deepEqual(names(v.groups), ['A: S=OK']);
});

test('a kept row stays listed when another copy of its script takes over', () => {
  const v = view({
    st: state(),
    scripts: [
      script('s1', 'A', { identity: 'ns\u0000S', name: 'S', enabled: false, version: '1.0' }),
      script('s2', 'B', { identity: 'ns\u0000S', name: 'S', version: '2.0' }),
    ],
    keepIds: new Set(['s1']),
  });
  assert.deepEqual(names(v.groups), ['A: S=null', 'B: S=PENDING']);
  // Two rows for one script: each says its version, the one that's off too.
  assert.deepEqual(v.groups.map((g) => g.rows[0].lines), [['Version 1.0'], ['Version 2.0']]);
});

test('two active copies both show, each with its version', () => {
  const v = view({
    st: state({
      matches: [m('s1'), m('s2', 'B')],
      actual: { s1: { state: 'started', name: 'S' }, s2: { state: 'started', name: 'S' } },
      loadMatchIds: ['s1', 's2'],
    }),
    scripts: [
      script('s1', 'A', { identity: 'ns\u0000S', name: 'S', version: '1.0' }),
      script('s2', 'B', { identity: 'ns\u0000S', name: 'S', version: '2.0' }),
    ],
  });
  assert.deepEqual(v.groups.map((g) => g.rows[0].lines), [['Version 1.0'], ['Version 2.0']]);
});

test('a copy with no @version says so when the script has another row', () => {
  const v = view({
    st: state(),
    scripts: [
      script('s1', 'A', { identity: 'ns\u0000S', name: 'S', version: '1.0' }),
      script('s2', 'B', { identity: 'ns\u0000S', name: 'S' }),
    ],
  });
  assert.deepEqual(v.groups.map((g) => g.rows[0].lines), [['Version 1.0'], ['No version']]);
});

// With no copy running, the copy shown is the one closest to running
// and most likely to be turned back on (docs/script-enablement.md).
function shownCopy({ collections = COLLS, copies }) {
  const v = view({
    st: state(),
    collections,
    scripts: copies.map(([id, coll, extra]) => script(id, coll, { identity: 'ns\u0000S', name: 'S', ...extra })),
  });
  assert.equal(v.groups.length, 1);
  assert.equal(v.groups[0].rows.length, 1);
  return v.groups[0].rows[0].id;
}

test('with no copy running: one in an enabled collection before one ticked under a disabled collection', () => {
  const collections = [COLLS[0], { ...COLLS[1], enabled: false }];
  assert.equal(shownCopy({ collections, copies: [['s1', 'A', { enabled: false }], ['s2', 'B']] }), 's1');
});

test('with no copy running, under disabled collections: a ticked copy before an unticked one', () => {
  const collections = [{ ...COLLS[0], enabled: false }, { ...COLLS[1], enabled: false }];
  const id = shownCopy({ collections, copies: [['s1', 'A', { enabled: false, inactiveSince: 9 }], ['s2', 'B']] });
  assert.equal(id, 's2');
});

test('with no copy running: the most recently stopped, then collection name', () => {
  const off = { enabled: false };
  assert.equal(shownCopy({ copies: [['s1', 'A', { ...off, inactiveSince: 1 }], ['s2', 'B', { ...off, inactiveSince: 2 }]] }), 's2');
  assert.equal(shownCopy({ copies: [['s1', 'B', off], ['s2', 'A', off]] }), 's2');
});

test('with no copy running, in one collection: highest version, then location', () => {
  const off = { enabled: false };
  assert.equal(shownCopy({ copies: [['s1', 'A', { ...off, version: '1.10' }], ['s2', 'A', { ...off, version: '1.9' }]] }), 's1');
  assert.equal(shownCopy({ copies: [['s1', 'A', { ...off, location: '/z' }], ['s2', 'A', { ...off, location: '/a' }]] }), 's2');
});

test('a row says whether other copies of its script match the page', () => {
  const v = view({
    st: state(),
    scripts: [
      script('s1', 'A', { identity: 'ns\u0000S', name: 'S', enabled: false }),
      script('s2', 'B', { identity: 'ns\u0000S', name: 'S', enabled: false }),
      script('t', 'A'),
    ],
  });
  const rows = v.groups.flatMap((g) => g.rows);
  assert.deepEqual(rows.map((r) => [r.name, r.otherCopies]).sort(), [['S', true], ['t', false]]);
});

test('toggles since load: Reload to run, Still running, and the banner', () => {
  const v = view({
    st: state({ matches: [m('was')], actual: { was: { state: 'started', name: 'was' } }, loadMatchIds: ['was'] }),
    scripts: [script('was', 'A', { enabled: false }), script('now', 'A')],
  });
  // Still running in the page, so listed with the active scripts.
  assert.deepEqual(names(v.groups), ['A: now=PENDING, was=STILL_RUNNING']);
  assert.equal(v.banner, 'Reload required: Scripts changed');
  const was = v.groups[0].rows.find((r) => r.id === 'was');
  const now = v.groups[0].rows.find((r) => r.id === 'now');
  assert.match(was.tooltip, /^Disabled since this page loaded/);
  // A click on Reload to run reloads; the other pills open the Log.
  assert.match(now.tooltip, /\nClick to reload the page\.$/);
  assert.match(was.tooltip, /\nClick to open the script log\.$/);
});

test('a running script whose collection was turned off says so', () => {
  const v = view({
    st: state({ matches: [m('s')], actual: { s: { state: 'started', name: 's' } }, loadMatchIds: ['s'] }),
    collections: [{ ...COLLS[0], enabled: false }],
    scripts: [script('s', 'A')],
  });
  assert.equal(v.groups[0].rows[0].status, 'STILL_RUNNING');
  assert.match(v.groups[0].rows[0].tooltip, /^Its collection was disabled/);
  assert.equal(v.banner, 'Reload required: Scripts disabled');
});

test('an updated script raises the updated banner; tooltips carry details', () => {
  const v = view({
    st: state({
      matches: [m('u'), m('e')],
      actual: { u: { state: 'started', name: 'u' }, e: { state: 'error', name: 'e', message: 'Boom' } },
      loadMatchIds: ['u', 'e'],
      staleScriptIds: ['u'],
    }),
    scripts: [script('u', 'A'), script('e', 'A')],
  });
  assert.equal(v.banner, 'Reload required: Scripts updated');
  const e = v.groups[0].rows.find((r) => r.id === 'e');
  assert.equal(e.tooltip, 'Boom\nClick to open the script log.');
});

test('a reload with only one script names it in the others\' tooltips', () => {
  const v = view({
    st: state({ matches: [m('one'), m('two')], actual: { one: { state: 'started', name: 'one' } }, loadMatchIds: ['one', 'two'], skipOnly: 'one' }),
    scripts: [script('one', 'A', { name: 'One' }), script('two', 'A', { name: 'Two' })],
  });
  const two = v.groups[0].rows.find((r) => r.id === 'two');
  assert.equal(two.status, 'NOT_LOADED');
  assert.match(two.tooltip, /^Not run: the page was reloaded with only One\n/);
  assert.equal(v.perScriptReload, true);
});

test('an sm-dev tab: no per-script reloads, and a script it kept out is not "Reload to run"', () => {
  const v = view({
    st: state({ matches: [m('k')], loadMatchIds: [], smDevAllow: null, smDevRun: 'R1' }),
    scripts: [script('k', 'A')],
  });
  assert.equal(v.smDev, true);
  assert.equal(v.perScriptReload, false);
  assert.equal(v.groups[0].rows[0].status, 'NOT_LOADED');
  assert.equal(v.banner, null);
});

test('menu commands list under running scripts only', () => {
  const cmds = new Map([['s', [{ commandId: 'c1', name: 'Do it' }]], ['off', [{ commandId: 'c2', name: 'Gone' }]]]);
  const v = view({
    st: state({ matches: [m('s')], actual: { s: { state: 'started', name: 's' } }, loadMatchIds: ['s'] }),
    scripts: [script('s', 'A'), script('off', 'A', { enabled: false })],
    commands: cmds,
  });
  assert.deepEqual(v.groups[0].rows.map((r) => r.commands), [[], [{ commandId: 'c1', name: 'Do it' }]]);
});

test('a page no script can run on lists nothing', () => {
  const v = buildPopupView({
    url: 'chrome://version', injectable: false, state: null, badgeRows: [], rejected: {},
    matchingIds: new Set(), scripts: [], collections: COLLS, menuCommands: new Map(),
  });
  assert.equal(v.injectable, false);
  assert.deepEqual(v.groups, []);
});

test('a script Chrome refuses stays Rejected, not Reload to run', () => {
  const v = view({
    st: state({ matches: [m('r')], loadMatchIds: [] }),
    scripts: [script('r', 'A')],
    rejected: { r: 'Bad pattern' },
  });
  assert.equal(v.groups[0].rows[0].status, 'REJECTED');
  assert.match(v.groups[0].rows[0].tooltip, /^Bad pattern\n/);
  assert.equal(v.banner, null);
});

test('a script matching only the URL the page moved to in place says so', () => {
  const v = view({
    st: state({ matches: [m('spa')], loadMatchIds: [] }),
    scripts: [script('spa', 'A')],
    // It didn't match the load URL, so it wasn't left out by being off.
    loadUrlMatchingIds: new Set(),
  });
  const row = v.groups[0].rows[0];
  assert.equal(row.status, 'PENDING');
  assert.match(row.tooltip, /^This page changed its address since it loaded/);
  assert.equal(v.banner, 'Reload required: Some scripts haven\'t run on this page yet');
});

test('one that did match the load URL was enabled since', () => {
  const v = view({
    st: state({ matches: [m('late')], loadMatchIds: [] }),
    scripts: [script('late', 'A')],
    loadUrlMatchingIds: new Set(['late']),
  });
  assert.equal(v.banner, 'Reload required: New scripts to run');
});

test('banner wording', () => {
  assert.equal(bannerText({ updated: true }), 'Reload required: Scripts updated');
  assert.equal(bannerText({ updated: true, enabled: true }), 'Reload required: Scripts changed');
  assert.equal(bannerText({ disabled: true }), 'Reload required: Scripts disabled');
  assert.equal(bannerText({ enabled: true }), 'Reload required: New scripts to run');
  assert.equal(bannerText({ enabled: true, disabled: true }), 'Reload required: Scripts changed');
  assert.equal(bannerText({ updated: true, disabled: true }), 'Reload required: Scripts changed');
  assert.equal(bannerText({ updated: true, removed: true }), 'Reload required: Scripts changed');
  assert.equal(bannerText({ missing: true, updated: true }), 'Reload required: Scripts updated');
  assert.equal(bannerText({ notYetRun: true, missing: true }), 'Reload required: Some scripts haven\'t run on this page yet');
  assert.equal(bannerText({ missing: true }), 'Reload required: Some scripts are missing');
  assert.equal(bannerText({ unexpected: true }), 'Reload required: Unexpected scripts are running');
  assert.equal(bannerText({ missing: true, unexpected: true }), 'Reload required: Some scripts are missing or unexpected');
  assert.equal(bannerText({}), null);
});

test('a missing script raises the banner', () => {
  const v = view({
    st: state({ matches: [m('gone')], loadMatchIds: ['gone'] }),
    scripts: [script('gone', 'A')],
  });
  assert.equal(v.groups[0].rows[0].status, 'MISSING');
  assert.equal(v.banner, 'Reload required: Some scripts are missing');
});

test('a missing script raises no banner while the page is still loading', () => {
  const v = view({
    st: state({ matches: [m('slow')], loadMatchIds: ['slow'], settleBy: 2000 }),
    scripts: [script('slow', 'A')],
    now: 1000,
  });
  assert.equal(v.groups[0].rows[0].status, 'MISSING');
  assert.equal(v.banner, null);
  assert.equal(v.bannerRecheckAt, 2000);
});

test('a missing script raises the banner once the settling deadline passes', () => {
  const v = view({
    st: state({ matches: [m('slow')], loadMatchIds: ['slow'], settleBy: 2000 }),
    scripts: [script('slow', 'A')],
    now: 2000,
  });
  assert.equal(v.banner, 'Reload required: Some scripts are missing');
  assert.equal(v.bannerRecheckAt, null);
});

test('a running script with a warning shows Warning; every other status outranks it', () => {
  const v = view({
    st: state({
      matches: [m('hdr'), m('tab'), m('err'), m('quiet'), m('missing')],
      actual: {
        hdr: { state: 'started', name: 'hdr' },
        tab: { state: 'started', name: 'tab' },
        err: { state: 'error', name: 'err', message: 'boom' },
        quiet: { state: 'started', name: 'quiet' },
      },
      loadMatchIds: ['hdr', 'tab', 'err', 'quiet', 'missing'],
      warnedIds: ['tab', 'err', 'missing'],
    }),
    scripts: [
      script('hdr', 'A', { headerWarnings: true }), script('tab', 'A'), script('err', 'A'),
      script('quiet', 'A'), script('missing', 'A', { headerWarnings: true }),
    ],
  });
  const rows = v.groups[0].rows;
  assert.deepEqual(rows.map((r) => `${r.name}=${r.status}${r.warned ? '+warned' : ''}`), [
    'err=ERROR+warned', 'hdr=WARNING+warned', 'missing=MISSING', 'quiet=OK', 'tab=WARNING+warned',
  ]);
  assert.match(rows.find((r) => r.name === 'tab').tooltip, /^Running on this page, with warnings\n/);
});

test('an invalid script that targets the page shows as Invalid, with no banner', () => {
  const v = view({
    st: state(),
    scripts: [script('bad', 'A', { invalid: 'The @require lib.js could not be loaded' }), script('off', 'A', { enabled: false, invalid: '' })],
  });
  assert.deepEqual(names(v.groups), ['A: bad=INVALID, off=INVALID']);
  assert.match(v.groups[0].rows[0].tooltip, /failed to load, so it can't run: The @require lib\.js could not be loaded/);
  // Disabled, it says Invalid too.
  assert.equal(v.banner, null);
});

test('an unexpected script running in the page is listed with the active scripts', () => {
  const v = view({
    st: state({ actual: { u: { state: 'started', name: 'u' } } }),
    scripts: [script('u', 'A', { enabled: false })],
    matching: [],
  });
  assert.deepEqual(names(v.groups), ['A: u=STILL_RUNNING']);
});

test('a script removed since the page loaded that still runs gets a group of its own', () => {
  const v = view({
    st: state({ actual: { gone: { state: 'started', name: 'Gone Script' } }, matches: [m('gone')], loadMatchIds: ['gone'] }),
    scripts: [],
    matching: [],
  });
  assert.deepEqual(names(v.groups), ['sm:removed: Gone Script=STILL_RUNNING']);
  assert.equal(v.groups[0].collection.name, 'Removed scripts');
  assert.match(v.groups[0].rows[0].tooltip, /^Removed since this page loaded/);
  assert.equal(v.banner, 'Reload required: Scripts removed');
});

test('a hidden script running in the page is not taken for a removed one', () => {
  const v = view({
    st: state({ actual: { scratch: { state: 'started', name: 'Scratch' } } }),
    scripts: [],
    matching: [],
  });
  assert.equal(v.groups.length, 1);
  const hidden = buildPopupView({
    url: URL_, injectable: true, state: state({ actual: { scratch: { state: 'started', name: 'Scratch' } } }),
    badgeRows: [], rejected: {}, matchingIds: new Set(), scripts: [], collections: COLLS,
    menuCommands: new Map(), hiddenIds: new Set(['scratch']),
  });
  assert.deepEqual(hidden.groups, []);
});

test('a mix of disabled and removed scripts is worded as changed', () => {
  assert.equal(bannerText({ disabled: true, removed: true }), 'Reload required: Scripts changed');
});

// ---- Manual scripts (`@run-at context-menu`) ----

test('a manual script on the page is not run, with a run link', () => {
  const v = view({
    st: state(),
    scripts: [script('man', 'A', { manual: true }), script('man-off', 'A', { manual: true, enabled: false })],
  });
  assert.deepEqual(names(v.groups), ['A: man=NOT_RUN, man-off=null']);
  const [man, manOff] = v.groups[0].rows;
  assert.equal(man.runnable, true);
  // Turned off: nothing to run.
  assert.equal(manOff.runnable, undefined);
  // Nothing expects it to run, so a reload has nothing to fix.
  assert.equal(v.banner, null);
});

test('a manual script that ran shows its outcome, and how many times it ran', () => {
  const v = view({
    st: state({
      actual: { man: { state: 'started', name: 'man' }, bad: { state: 'error', name: 'bad', message: 'Boom' } },
      manualRuns: { man: 2, bad: 1 },
    }),
    scripts: [script('man', 'A', { manual: true }), script('bad', 'A', { manual: true })],
    commands: new Map([['man', [{ commandId: 'c1', name: 'Clear' }]]]),
  });
  assert.deepEqual(names(v.groups), ['A: bad=ERROR, man=OK']);
  const man = v.groups[0].rows.find((r) => r.id === 'man');
  assert.match(man.tooltip, /^Ran 2 times on this page\n/);
  assert.deepEqual(man.commands.map((c) => c.name), ['Clear']);
  assert.equal(man.runnable, true);
  assert.equal(v.banner, null);
});

test('a manual script turned off after it ran is still running', () => {
  const v = view({
    st: state({ actual: { man: { state: 'started', name: 'man' } }, manualRuns: { man: 1 } }),
    scripts: [script('man', 'A', { manual: true, enabled: false })],
  });
  assert.deepEqual(names(v.groups), ['A: man=STILL_RUNNING']);
  assert.equal(v.groups[0].rows[0].runnable, undefined);
});

test('no run link where the worker wouldn\'t run it (an sm-dev tab, or a URL its rules miss)', () => {
  const v = view({
    st: state({ actual: { man: { state: 'started', name: 'man' } }, manualRuns: { man: 1 } }),
    scripts: [script('man', 'A', { manual: true })],
    runnable: [],
  });
  assert.deepEqual(names(v.groups), ['A: man=OK']);
  assert.equal(v.groups[0].rows[0].runnable, undefined);
});

test('in a tab an sm-dev run controls, a manual script it keeps out is Not loaded, with no Run', () => {
  const v = view({
    st: state({ smDevAllow: null, smDevRun: 'r1' }),
    scripts: [script('man', 'A', { manual: true })],
    runnable: [],
  });
  assert.deepEqual(names(v.groups), ['A: man=NOT_LOADED']);
  assert.match(v.groups[0].rows[0].tooltip, /^Not run: the sm-dev run controlling this tab kept it out\n/);
  assert.equal(v.groups[0].rows[0].runnable, undefined);
});

test('a page loaded before the extension started: Reload, with a reload banner', () => {
  const v = view({
    st: state({ matches: [m('a')], loadMatchIds: ['a'], loadedBefore: true }),
    scripts: [script('a', 'A'), script('later', 'A')],
    matching: ['a', 'later'],
  });
  // One enabled since the extension started was never going to run: Reload to run.
  assert.deepEqual(names(v.groups), ['A: a=UNTRACKED, later=PENDING']);
  assert.equal(v.banner, 'Reload required: Page loaded before SourceMonkey started');
  assert.equal(
    v.groups[0].rows[0].tooltip,
    'This page loaded before SourceMonkey started, so its status is unknown. Reload to restart.\nClick to reload the page.',
  );
});

test('a page loaded while user scripts were disabled: Reload, with its own banner', () => {
  const v = view({
    st: state({ matches: [m('a')], loadMatchIds: ['a'], loadedWithoutUserscripts: true }),
    scripts: [script('a', 'A')],
    matching: ['a'],
  });
  assert.deepEqual(names(v.groups), ['A: a=UNTRACKED']);
  assert.equal(v.banner, 'Reload required: Page loaded while user scripts were disabled');
  assert.equal(
    v.groups[0].rows[0].tooltip,
    'This page loaded while user scripts were disabled, so its scripts didn\'t run. Reload to run them.\nClick to reload the page.',
  );
});

test('a page loaded while user scripts are still disabled: Not loaded, and no reload banner', () => {
  const v = view({
    st: state({ matches: [m('a')], loadMatchIds: ['a'], loadedWithoutUserscripts: true }),
    scripts: [script('a', 'A')],
    matching: ['a'],
    userScriptsDisabled: true,
  });
  assert.deepEqual(names(v.groups), ['A: a=NOT_LOADED']);
  assert.equal(v.banner, null);
  assert.equal(v.userScriptsDisabled, true);
  assert.match(v.groups[0].rows[0].tooltip, /^Not run: user scripts are disabled\n/);
});

test('a script that ran in frames says how many, and whether it ran in the page too', () => {
  const v = view({
    st: state({
      matches: [m('top'), m('both'), m('also', 'B')],
      actual: { top: { state: 'started', name: 'top' }, also: { state: 'started', name: 'also' } },
      loadMatchIds: ['top', 'both', 'also'],
      frameRuns: {
        both: { fd1: { state: 'started', name: 'both', frameId: 1, url: 'https://f/' } },
        also: {
          fd1: { state: 'started', name: 'also', frameId: 1, url: 'https://f/' },
          fd2: { state: 'started', name: 'also', frameId: 2, url: 'https://f/' },
        },
        framed: {
          fd1: { state: 'started', name: 'framed', frameId: 1, url: 'https://f/' },
          fd2: { state: 'started', name: 'framed', frameId: 2, url: 'https://f/' },
        },
      },
    }),
    scripts: [script('top', 'A'), script('both', 'A'), script('framed', 'B'), script('also', 'B')],
    matching: ['top', 'both', 'also'],
  });
  assert.deepEqual(names(v.groups), ['A: both=MISSING, top=OK', 'B: also=OK, framed=OK']);
  // `both` matched the top frame but didn't run there: only in frames.
  assert.deepEqual(v.groups.flatMap((g) => g.rows.map((r) => r.lines)), [
    ['Only in an iframe'], [], ['Also in 2 iframes'], ['Only in 2 iframes'],
  ]);
  assert.match(v.groups[1].rows[1].tooltip, /^Running in frames on this page/);
});

test('a frames-only script disabled since the page loaded is Still running', () => {
  const v = view({
    st: state({ frameRuns: { framed: { fd1: { state: 'started', name: 'framed', frameId: 1, url: 'https://f/' } } } }),
    scripts: [script('framed', 'A', { enabled: false })],
    matching: [],
  });
  assert.deepEqual(names(v.groups), ['A: framed=STILL_RUNNING']);
  assert.deepEqual(v.groups[0].rows[0].lines, ['Only in an iframe']);
  assert.equal(v.banner, 'Reload required: Scripts disabled');
});

test('a tab that can\'t message SourceMonkey: flagged for its own banner, in place of the reload one', () => {
  const st = state({ matches: [m('a')], loadMatchIds: ['a'], missingChecked: true });
  const before = view({ st, scripts: [script('a', 'A')] });
  assert.equal(before.noMessaging, undefined);
  assert.equal(before.banner, 'Reload required: Some scripts are missing');
  const v = view({ st: { ...st, noMessaging: true }, scripts: [script('a', 'A')] });
  assert.equal(v.noMessaging, true);
  assert.equal(v.banner, null);
  // The rows keep their own statuses.
  assert.deepEqual(names(v.groups), ['A: a=MISSING']);
});

// The worker marks the collections the global switch holds back.
const SWITCHED_OFF = COLLS.map((c) => ({ ...c, switchedOff: true }));

test('with script injection off, the scripts that are on show Not loaded, still ticked', () => {
  const v = view({
    st: state(),
    collections: SWITCHED_OFF,
    scripts: [script('a', 'A'), script('off', 'A', { enabled: false })],
  });
  assert.deepEqual(names(v.groups), ['A: a=NOT_LOADED, off=null']);
  const a = v.groups[0].rows.find((r) => r.id === 'a');
  assert.equal(a.checked, true);
  assert.equal(a.active, false);
  assert.match(a.tooltip, /^Not run: script injection is off\n/);
  assert.equal(v.banner, null);
});

test('with all scripts off, one still running from before says so, with the banner', () => {
  const v = view({
    st: state({ matches: [m('a')], actual: { a: { state: 'started', name: 'a' } }, loadMatchIds: ['a'] }),
    collections: SWITCHED_OFF,
    scripts: [script('a', 'A')],
  });
  assert.deepEqual(names(v.groups), ['A: a=STILL_RUNNING']);
  assert.match(v.groups[0].rows[0].tooltip, /^Script injection was turned off since this page loaded/);
  assert.equal(v.banner, 'Reload required: Scripts disabled');
});

test('with all scripts off, a manual script can still be run', () => {
  const v = view({
    st: state(),
    collections: SWITCHED_OFF,
    scripts: [script('man', 'A', { manual: true })],
  });
  assert.deepEqual(names(v.groups), ['A: man=NOT_RUN']);
  assert.equal(v.groups[0].rows[0].runnable, true);
});
