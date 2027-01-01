// Update probes: "what `@version` does the script's upstream claim?"
//
// A probe is deliberately NOT a refresh. A refresh fetches the bytes we
// actually run, from the URL the user installed from, and can change a
// script's status. A probe fetches somebody else's copy, reads one
// header line out of it, and changes nothing but a display annotation.
// Keeping them apart is the whole design: a `@downloadURL` pointing at
// an origin the user never approved must never become an update
// channel, and an unreachable probe host must never disable a working
// script.
//
// What gets probed: the script's download URL, when that isn't the URL
// we load the script from. We already auto-update from our own
// location (local files via the scan's size+mtime check, http(s) via a
// conditional GET), so probing it would be a slower way to learn what
// the refresh that just ran already established.
//
// That leaves exactly the interesting case: a copy whose official home
// is somewhere we don't fetch from. We can't update it automatically,
// so all we can do is say so. See [docs/updates.md].

import { getValue, type ParsedHeader } from './userscript-header.js';

// Which header named the download URL. `update` only when the script
// has no `@downloadURL`, so its `@updateURL` stands in for one.
export type ProbeKind = 'update' | 'download';

export interface ProbeTarget {
  // The script's download URL: the copy we compare ours with.
  url: string;
  kind: ProbeKind;
  // The `@updateURL`, when it is another URL: usually a small `.meta.js`
  // with the same `@version`, read in place of the whole script. The two
  // are assumed to describe one script, so their versions aren't
  // compared.
  checkUrl?: string;
}

// The `error` for a script that was read but declares no `@version`. The
// other errors mean there was no script to read.
export const NO_PROBED_VERSION = 'Script at URL has no @version';

export interface VersionProbe extends ProbeTarget {
  // The `@version` the probed copy last declared. Survives a later
  // failed attempt (see `error`), so an upstream that goes down for an
  // afternoon doesn't retract a verdict we already established.
  version?: string;
  // Set when `version` was read from the `@updateURL` rather than from
  // `url`. With a `checkUrl` and no `versionUrl`, the `@updateURL` gave
  // no version and `url` was read instead.
  versionUrl?: string;
  // Why the most recent attempt produced nothing new: the URL isn't a
  // `.user.js`, the fetch failed, the response had no metadata block, or
  // it had one with no `@version` line. Can coexist with `version`, which then refers to
  // an earlier successful attempt.
  error?: string;
  // Why the `@updateURL` gave nothing in that attempt. With no `error`,
  // `url` was read instead.
  checkError?: string;
  // When the most recent attempt ran, successful or not. Drives the
  // staleness gate.
  checkedAt: number;
}

// How hard to try. `if-stale` respects `PROBE_MIN_INTERVAL_MS`;
// `force` ignores it. Deliberately NOT derived from the refresh's
// `manual` / `opportunistic` mode: `manual` also covers the reload
// fast path, which fires on every explicit tab reload, so keying off
// it would probe third-party hosts once per reload.
export type ProbePolicy = 'force' | 'if-stale';

// How long a recorded probe stays fresh. Probes hit third-party hosts
// on somebody else's page load, and an upstream release is a
// once-in-weeks event, so this is deliberately hours rather than the
// seconds the collection-refresh gate uses.
export const PROBE_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

// Canonical form for comparing a probe URL against the script's own
// location. Returns null for anything that isn't an absolute http(s)
// URL: a relative `@updateURL` has no meaning (updates come from a
// fixed home, not from wherever this copy happens to sit), and a
// `file://` one would turn a header line into a host-file read.
function canonicalProbeUrl(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

// The download URL to check, or null when the script names none, or
// names the location we load it from: the refresh covers that one, and
// a new copy there is an update rather than an outdated script.
//
// A script with only one of the two headers uses it as both. The check
// rejects one that isn't a `.user.js`.
export function probeTarget(header: ParsedHeader | null, fileUrl: string): ProbeTarget | null {
  if (!header) return null;
  const update = canonicalProbeUrl(getValue(header, 'updateURL'));
  const download = canonicalProbeUrl(getValue(header, 'downloadURL'));
  const url = download ?? update;
  // A `file://` script canonicalizes to null and simply never matches
  // an http(s) target, which is the right answer.
  const own = canonicalProbeUrl(fileUrl);
  if (!url || url === own) return null;
  return {
    url,
    kind: download ? 'download' : 'update',
    // Our own location can only repeat the version we have.
    ...(update && update !== url && update !== own ? { checkUrl: update } : {}),
  };
}

// The stored result for `target`, or null when there is none. A row for
// any other URL is left from a header or location the script no longer
// has, until the next check replaces it. So is one with no `kind`, from
// before each script had one URL to check: it may be for a URL that is
// now rejected.
export function storedProbe(
  probes: readonly VersionProbe[] | undefined,
  target: ProbeTarget | null,
): VersionProbe | null {
  const stored = target && probes?.find((p) => p.kind && p.url === target.url);
  return stored ? { ...stored, kind: target.kind } : null;
}

// Whether the stored result still stands in for a fresh check. A script
// with a new download URL or `@updateURL` is checked on the next pass,
// whatever the row's age.
export function probeIsFresh(
  probes: readonly VersionProbe[] | undefined,
  target: ProbeTarget,
  now: number,
): boolean {
  const stored = storedProbe(probes, target);
  return stored !== null && stored.checkUrl === target.checkUrl
    && now - stored.checkedAt < PROBE_MIN_INTERVAL_MS;
}

// Label for a probe's URL, by the header that named it.
export function probeLabel(kind: ProbeKind): string {
  return kind === 'update' ? 'update URL' : 'download URL';
}

// The Log message for a check that found no version, with each URL read
// and what went wrong there.
export function probeFailureText(probe: VersionProbe): string {
  const main = `${probeLabel(probe.kind)}: ${probe.url} (${probe.error})`;
  return probe.checkUrl && probe.checkError
    ? `Could not check the version at update URL: ${probe.checkUrl} (${probe.checkError}), or at ${main}`
    : `Could not check the version at ${main}`;
}

// A probe's URL for the Log, with the `@updateURL` when the script has
// one too: a version that looks wrong may be one of them being out of
// date.
export function probeSourceText(probe: VersionProbe): string {
  if (probe.versionUrl) return `${probe.url} (version read from update URL: ${probe.versionUrl})`;
  if (probe.checkUrl) return `${probe.url} (version read from download URL, since update URL gave none: ${probe.checkUrl})`;
  return probe.url;
}
