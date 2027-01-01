// Tests for src/script-display.ts (compiled to dist/script-display.js).
//
// Pure display helpers shared by the collections page + userscript viewer.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  decodeForDisplay,
  displayLocation,
  effectiveScriptStatus,
  formatBytes,
  formatQuota,
  formatStorageUsage,
  formatScriptSize,
  formatScriptStatusLabel,
  scriptStatusView,
  leafName,
  logIdScriptNumber,
  logIdSuffix,
  pendingGoneMessage,
  pendingUpdateHint,
  requireBasename,
  scriptBasename,
  scriptDisplayName,
  scriptOutdatedProbe,
  stripSriFragment,
  updateChip,
} from '../../dist/script-display.js';

// ---------- formatBytes ----------

test('formatBytes: bytes under 1 KB', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1), '1 B');
  assert.equal(formatBytes(1023), '1023 B');
});

test('formatBytes: kilobytes 1 KB through < 1 MB, whole KB', () => {
  assert.equal(formatBytes(1024), '1 KB');
  assert.equal(formatBytes(1536), '2 KB');
  assert.equal(formatBytes(1024 * 1023), '1023 KB');
  // Rounds up to 1024 KB, so it reads as MB instead.
  assert.equal(formatBytes(1024 * 1024 - 1), '1.0 MB');
});

test('formatBytes: megabytes >= 1 MB, one decimal', () => {
  assert.equal(formatBytes(1024 * 1024), '1.0 MB');
  assert.equal(formatBytes(2 * 1024 * 1024 + 512 * 1024), '2.5 MB');
});

test('formatStorageUsage: MB on both sides, rounded down', () => {
  const MB = 1024 * 1024;
  assert.equal(formatStorageUsage(2 * MB, 10 * MB), '2.0 MB of 10 MB (20%)');
  // Near the limit, never claims full while there is room.
  assert.equal(formatStorageUsage(9.96 * MB, 10 * MB), '9.9 MB of 10 MB (99%)');
  assert.equal(formatQuota(10.5 * MB), '10.5 MB');
});

// ---------- formatScriptSize ----------

test('formatScriptSize: null size → "—" (unknown)', () => {
  // Only buildInitialErrorEntry produces size=null — the first fetch
  // failed with no prior content to fall back on. Render an em dash
  // rather than "0 B" (wrong).
  assert.equal(formatScriptSize({ status: 'invalid', size: null }), '—');
});

test('formatScriptSize: ok status renders the byte count', () => {
  assert.equal(formatScriptSize({ status: 'ok', size: 1234 }), '1 KB');
});

test('formatScriptSize: zero-byte file renders "0 B", not MISSING', () => {
  // An empty file is a real (if degenerate) file — it parses to a
  // header-less error, but the size cell should show "0 B" so the
  // user can see it's not missing.
  assert.equal(formatScriptSize({ status: 'invalid', size: 0 }), '0 B');
  assert.equal(formatScriptSize({ status: 'ok', size: 0 }), '0 B');
});

test('formatScriptSize: error with known size still renders the bytes', () => {
  // Errored fetches preserve the prior size; show it so the user can
  // see the row didn't vanish.
  assert.equal(formatScriptSize({ status: 'invalid', size: 500 }), '500 B');
});

// ---------- formatScriptStatusLabel ----------

test('formatScriptStatusLabel: distinct labels per display status', () => {
  // OK is the calm state; INVALID is the persisted load failure;
  // UPDATE FAILED means the script still runs from its cached
  // copy but the last update attempt failed; WARNING and ERROR come from
  // the per-script Log carrying entries at that level.
  assert.equal(formatScriptStatusLabel('ok'), 'OK');
  assert.equal(formatScriptStatusLabel('invalid'), 'INVALID');
  assert.equal(formatScriptStatusLabel('refresh-failed'), 'UPDATE FAILED');
  assert.equal(formatScriptStatusLabel('warning'), 'WARNING');
  assert.equal(formatScriptStatusLabel('error'), 'ERROR');
});

// ---------- effectiveScriptStatus ----------

test('effectiveScriptStatus: invalid always wins', () => {
  // INVALID is the most-actionable surface: the script literally
  // can't run, so we don't surface log-derived levels alongside it.
  assert.equal(effectiveScriptStatus({ status: 'invalid' }, undefined), 'invalid');
  assert.equal(effectiveScriptStatus({ status: 'invalid' }, 'info'), 'invalid');
  assert.equal(effectiveScriptStatus({ status: 'invalid' }, 'warning'), 'invalid');
  assert.equal(effectiveScriptStatus({ status: 'invalid' }, 'error'), 'invalid');
});

test('effectiveScriptStatus: ok script reflects highest log level', () => {
  assert.equal(effectiveScriptStatus({ status: 'ok' }, undefined), 'ok');
  // info collapses to OK (we still track it internally, but the Status
  // column only ramps when there's something actionable).
  assert.equal(effectiveScriptStatus({ status: 'ok' }, 'info'), 'ok');
  assert.equal(effectiveScriptStatus({ status: 'ok' }, 'warning'), 'warning');
  assert.equal(effectiveScriptStatus({ status: 'ok' }, 'error'), 'error');
});

test('effectiveScriptStatus: refreshError surfaces as refresh-failed', () => {
  // A row that's still `ok` (running from its cached copy) but carries a
  // refreshError shows UPDATE FAILED. It ranks above the log-derived
  // levels — the staleness is a distinct, specific signal — but below
  // invalid/missing, which mean the script can't run at all.
  assert.equal(
    effectiveScriptStatus({ status: 'ok', refreshError: 'permission denied' }, undefined),
    'refresh-failed',
  );
  assert.equal(
    effectiveScriptStatus({ status: 'ok', refreshError: 'permission denied' }, 'error'),
    'refresh-failed',
  );
  // invalid still wins — the script genuinely can't run.
  assert.equal(
    effectiveScriptStatus({ status: 'invalid', refreshError: 'x' }, undefined),
    'invalid',
  );
});

test('pendingUpdateHint names the version found and the current one', () => {
  const rest = " is available at the script's URL. Use Update to load it.";
  assert.equal(pendingUpdateHint({ version: '2' }, '1'), `Version 2 (current is 1)${rest}`);
  assert.equal(pendingUpdateHint({ version: '2' }, undefined), `Version 2 (current has no version number)${rest}`);
  assert.equal(pendingUpdateHint({ version: '1' }, '1'), `Updated script (with same version 1)${rest}`);
  assert.equal(pendingUpdateHint({}, '1'), `Updated script (without a version number, current is 1)${rest}`);
  assert.equal(pendingUpdateHint({}, undefined), `Updated script (without a version number)${rest}`);
});

test('pendingGoneMessage says what the URL had and what it has now', () => {
  assert.equal(pendingGoneMessage({ version: '2' }, '1'),
    "The updated script (version 2) is no longer at the script's URL. The URL now has the current script (version 1).");
  assert.equal(pendingGoneMessage({ version: '1' }, '1'),
    "The updated script (with same version 1) is no longer at the script's URL. The URL now has the current script.");
  assert.equal(pendingGoneMessage({}, undefined),
    "The updated script (without a version number) is no longer at the script's URL. "
    + 'The URL now has the current script (without a version number).');
});

test('effectiveScriptStatus: a rejected registration ranks just under invalid', () => {
  // REJECTED means the script loaded fine but Chrome refused to
  // register it, so it never runs — a can't-run state like INVALID.
  assert.equal(effectiveScriptStatus({ status: 'ok' }, undefined, true), 'rejected');
  assert.equal(effectiveScriptStatus({ status: 'ok' }, 'error', true), 'rejected');
  assert.equal(
    effectiveScriptStatus({ status: 'ok', refreshError: 'x' }, undefined, true),
    'rejected',
  );
  // INVALID still wins. The two can't co-occur in practice — an invalid
  // script is never offered to Chrome — but the order is defined.
  assert.equal(effectiveScriptStatus({ status: 'invalid' }, undefined, true), 'invalid');
  // Defaults to false.
  assert.equal(effectiveScriptStatus({ status: 'ok' }, undefined), 'ok');
});

test('formatScriptStatusLabel: every display status has a label', () => {
  assert.equal(formatScriptStatusLabel('rejected'), 'REJECTED');
  assert.equal(formatScriptStatusLabel('invalid'), 'INVALID');
  assert.equal(formatScriptStatusLabel('refresh-failed'), 'UPDATE FAILED');
});

// ---------- scriptOutdatedProbe ----------

const UPSTREAM = 'https://a.example/x.user.js';

function headerWithVersion(version, downloadURL = UPSTREAM) {
  return { tags: [{ tag: 'version', value: version }, { tag: 'downloadurl', value: downloadURL }] };
}

const upstream = (version, url = UPSTREAM) => ({ kind: 'download', url, version, checkedAt: 0 });

test('scriptOutdatedProbe: only a strictly newer version at the download URL', () => {
  const fileUrl = 'file:///home/me/x.user.js';
  const found = (ours, probe) => scriptOutdatedProbe(
    { header: headerWithVersion(ours), fileUrl, versionProbes: probe && [probe] })?.version;
  assert.equal(found('1.0', upstream('2.0')), '2.0');
  assert.equal(found('2.0', upstream('2.0')), undefined);
  assert.equal(found('2.0', upstream('1.0')), undefined);
  assert.equal(found('', upstream('2.0')), undefined);
  assert.equal(found('1.0', upstream(undefined)), undefined);
  assert.equal(found('1.0', undefined), undefined);
  assert.equal(scriptOutdatedProbe({ header: null, fileUrl, versionProbes: [upstream('2.0')] }), null);
});

test('scriptOutdatedProbe: a script loaded from its download URL is never outdated', () => {
  assert.equal(scriptOutdatedProbe({
    header: headerWithVersion('1.0'), fileUrl: UPSTREAM,
    // Stored when its update URL was checked separately.
    versionProbes: [{ kinds: ['update'], url: 'https://a.example/x.meta.js', version: '2.0', checkedAt: 0 }],
  }), null);
});

test('updateChip: UPDATE AVAILABLE over OUTDATED, and only on a running script', () => {
  const outdated = {
    status: 'ok', header: headerWithVersion('1.0', 'https://a.example/my%20x.user.js'), versionProbes: [upstream('2.0', 'https://a.example/my%20x.user.js')],
    fileUrl: 'file:///home/me/my%20scripts/x.user.js',
  };
  assert.deepEqual(updateChip(outdated), {
    kind: 'outdated',
    hint: [
      "This script's @downloadURL has a newer version.",
      'Scripts update only from their install location, not from their @downloadURL.',
      '',
      'Installed version: 1.0 from /home/me/my scripts/x.user.js',
      'Download URL version: 2.0 at https://a.example/my x.user.js',
    ].join('\n'),
  });
  // A pending copy may be the newer version, so it wins.
  const pendingUpdate = { hash: 'h', version: '2.0', foundAt: 1 };
  assert.equal(updateChip({ ...outdated, pendingUpdate })?.kind, 'pending');
  assert.equal(updateChip({ ...outdated, status: 'invalid' }), null);
  assert.equal(updateChip({ status: 'ok', header: headerWithVersion('2.0'), fileUrl: 'https://a.example/x.user.js' }), null);
});

// ---------- names and paths ----------

test('decodeForDisplay: percent escapes become the characters they encode', () => {
  assert.equal(decodeForDisplay('My%20Script.user.js'), 'My Script.user.js');
  assert.equal(decodeForDisplay('YouTube%E2%84%A2'), 'YouTube™');
});

test('decodeForDisplay: a malformed escape leaves the string intact', () => {
  // A literal `%` in a name makes decodeURIComponent throw. Showing
  // `100% free.user.js` with one stray escape beats showing nothing.
  assert.equal(decodeForDisplay('100% free.user.js'), '100% free.user.js');
  assert.equal(decodeForDisplay('%'), '%');
});

test('leafName: last slash-separated segment', () => {
  assert.equal(leafName('sites/example.com/foo.user.js'), 'foo.user.js');
  assert.equal(leafName('foo.user.js'), 'foo.user.js');
  assert.equal(leafName('a/b/.foo.user.js'), '.foo.user.js');
});

test('displayLocation: decodes URLs', () => {
  assert.equal(
    displayLocation('https://update.greasyfork.org/scripts/1/My%20Script.user.js'),
    'https://update.greasyfork.org/scripts/1/My Script.user.js',
  );
  assert.equal(displayLocation('file:///home/me/a%20b.user.js'), 'file:///home/me/a b.user.js');
});

test('displayLocation: leaves non-URL paths alone', () => {
  // An on-disk name is literal — a directory really called `a%20b`
  // must not be shown (or later searched for) as `a b`.
  assert.equal(displayLocation('a%20b/foo.user.js'), 'a%20b/foo.user.js');
  assert.equal(displayLocation('/home/me/100%25.user.js'), '/home/me/100%25.user.js');
});

test('scriptBasename: URL filename, decoded, without the query string', () => {
  assert.equal(
    scriptBasename('https://update.greasyfork.org/scripts/1/My%20Script.user.js?version=9'),
    'My Script.user.js',
  );
});

test('scriptBasename: on-disk relative path keeps its literal segment', () => {
  assert.equal(scriptBasename('sites/example.com/foo.user.js'), 'foo.user.js');
  assert.equal(scriptBasename('a%20b.user.js'), 'a%20b.user.js');
});

test('scriptBasename: falls back to the whole input when there is no filename', () => {
  assert.equal(scriptBasename('https://example.com/'), 'https://example.com/');
  assert.equal(scriptBasename('https://example.com'), 'https://example.com');
});

test('scriptDisplayName: prefers @name, falls back to the readable location', () => {
  const header = { tags: [{ tag: 'name', value: 'Nice Name' }] };
  assert.equal(
    scriptDisplayName({ header, relativePath: 'https://x/y%20z.user.js' }),
    'Nice Name',
  );
  assert.equal(
    scriptDisplayName({ relativePath: 'https://x/y%20z.user.js' }),
    'https://x/y z.user.js',
  );
});

test('scriptDisplayName: a blank @name is no name', () => {
  // A header that parsed but declared `// @name    ` must not paint a
  // blank row where a name belongs.
  const header = { tags: [{ tag: 'name', value: '   ' }] };
  assert.equal(
    scriptDisplayName({ header, relativePath: 'https://x/y%20z.user.js' }),
    'https://x/y z.user.js',
  );
});

test('scriptDisplayName: the caller can supply its own location fallback', () => {
  // The collections page shortens a container script's URL to its
  // basename before handing it over as the fallback.
  assert.equal(
    scriptDisplayName({ relativePath: 'https://x/deep/y%20z.user.js' }, 'y z.user.js'),
    'y z.user.js',
  );
  // A usable @name still wins over the fallback.
  const header = { tags: [{ tag: 'name', value: 'Nice Name' }] };
  assert.equal(
    scriptDisplayName({ header, relativePath: 'https://x/deep/y.user.js' }, 'y.user.js'),
    'Nice Name',
  );
});

test('scriptBasename: an escaped slash cannot smuggle a path separator in', () => {
  // `%2F` decodes to a real `/`. This value becomes a log ID, so a
  // "basename" carrying a separator would read as a directory in every
  // log line.
  assert.equal(scriptBasename('https://x.com/a%2Fb.user.js'), 'b.user.js');
});

test('logIdSuffix: only a trailing #E<digits> or #<digits> counts', () => {
  assert.equal(logIdSuffix('foo.user.js#E4'), '#E4');
  assert.equal(logIdSuffix('foo.user.js#2'), '#2');
  assert.equal(logIdSuffix('foo.user.js#12'), '#12');
  assert.equal(logIdSuffix('foo.user.js'), '');
  assert.equal(logIdSuffix(''), '');
  // A literal `#` in the name (a decoded `%23`) is not a dupe suffix —
  // splitting on the first `#` would render half the name as one.
  assert.equal(logIdSuffix('Chapter #2 notes.user.js'), '');
  assert.equal(logIdSuffix('Chapter #2 notes.user.js#3'), '#3');
});

// ---------- stripSriFragment ----------
//
// Display-only: a 64-hex-digit tail is most of the width of a tooltip
// or a details row and tells the reader nothing they can act on. The
// fetch / dedup / error-message paths keep the verbatim ref.

test('stripSriFragment: drops a single hash fragment', () => {
  assert.equal(
    stripSriFragment('https://example.com/lib.js#md5=c45f9b0d19ba69bb2d44918746c4d7ae'),
    'https://example.com/lib.js',
  );
  assert.equal(
    stripSriFragment('https://example.com/lib.js#sha256=e3b0c44298fc1c14'),
    'https://example.com/lib.js',
  );
});

// TM accepts a comma-separated list and uses the last supported one.
test('stripSriFragment: drops a multi-hash fragment', () => {
  assert.equal(
    stripSriFragment('https://example.com/lib.js#md5=abc,sha256=def'),
    'https://example.com/lib.js',
  );
});

// The base64 spelling uses `-` where the hex spelling uses `=`.
test('stripSriFragment: handles the base64 spelling', () => {
  assert.equal(
    stripSriFragment('https://example.com/lib.js#sha256-47DEQpj8HBSa+/TImW'),
    'https://example.com/lib.js',
  );
});

test('stripSriFragment: every supported algorithm', () => {
  for (const algo of ['md5', 'sha1', 'sha256', 'sha384', 'sha512']) {
    assert.equal(stripSriFragment(`https://example.com/lib.js#${algo}=abc`), 'https://example.com/lib.js');
  }
  // Case-insensitive: TM's docs lowercase these but nothing enforces it.
  assert.equal(stripSriFragment('https://example.com/lib.js#SHA256=abc'), 'https://example.com/lib.js');
});

// An ordinary fragment is content the author meant, so it survives —
// this is why the rule matches hash SHAPES rather than just cutting at
// the first `#`.
test('stripSriFragment: leaves a non-hash fragment alone', () => {
  for (const url of [
    'https://example.com/lib.js#section',
    'https://example.com/lib.js#',
    'https://example.com/lib.js#md5',
    'https://example.com/lib.js#sha256=abc,notahash',
    'https://example.com/lib.js#crc32=abc',
    'https://example.com/lib.js',
  ]) {
    assert.equal(stripSriFragment(url), url);
  }
});

// A malformed hash tail surviving is the right way round: a reader
// wondering why validation didn't happen needs to see what they typed.
test('stripSriFragment: leaves a hash with no value alone', () => {
  assert.equal(stripSriFragment('https://example.com/lib.js#md5='), 'https://example.com/lib.js#md5=');
});

test('logIdScriptNumber: the number after #E, or null', () => {
  assert.equal(logIdScriptNumber('foo.user.js#E4'), 4);
  assert.equal(logIdScriptNumber('foo.user.js#2'), null);
  assert.equal(logIdScriptNumber('foo.user.js'), null);
});

test('requireBasename: a file URL gives its leaf, a data: URL its MIME type', () => {
  assert.equal(requireBasename('https://cdn.example.com/lib/jquery.min.js', 'x'), 'jquery.min.js');
  assert.equal(
    requireBasename('data:application/javascript;base64,O3dpbmRvdy5WdWU9VnVlOw==', 'x'),
    'data:application/javascript',
  );
  assert.equal(requireBasename('data:,alert(1)', 'x'), 'data:');
});

test('scriptStatusView: WARNING and ERROR carry the logged message', () => {
  const ok = { status: 'ok' };
  const logged = { message: 'TypeError: boom\n    at f (app.user.js:3:1)' };
  const view = scriptStatusView(ok, 'error', undefined, logged);
  assert.equal(view.label, 'ERROR');
  assert.equal(view.detail, 'TypeError: boom');
  assert.equal(view.title, undefined);

  const long = scriptStatusView(ok, 'warning', undefined, { message: 'x'.repeat(1000) });
  assert.equal(long.detail, `${'x'.repeat(200)}…`);
  assert.equal(scriptStatusView(ok, 'warning', undefined).detail, undefined);
});

test('scriptStatusView: a failure that outranks the log keeps its own reason', () => {
  const view = scriptStatusView({ status: 'ok' }, 'error', 'Invalid port', { message: 'boom' });
  assert.equal(view.label, 'REJECTED');
  assert.equal(view.title, 'Invalid port');
  assert.equal(view.detail, 'Invalid port');
  const invalid = scriptStatusView(
    { status: 'invalid', errorMessage: 'Bad header', errorLocation: { file: 'a.user.js', line: 2 } }, 'error', undefined, { message: 'boom' });
  assert.equal(invalid.detail, 'Bad header');
  assert.deepEqual(invalid.detailLocation, { file: 'a.user.js', line: 2 });
  assert.equal(invalid.title, 'Bad header (in a.user.js, line 2)');
  assert.equal(scriptStatusView({ status: 'ok', refreshError: 'HTTP 404' }, undefined, undefined).detail, 'HTTP 404');
  assert.equal(scriptStatusView({ status: 'ok' }, 'info', undefined, { message: 'started' }).detail, undefined);
});
