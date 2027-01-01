// The fetching half of update probes. Split from `version-probe.ts` so
// the pure half — target selection, the stored result, the staleness
// gate — can be imported by display code (`script-display.ts`,
// `collections.ts`, `script-details.ts`) without dragging the whole fetch
// stack into every extension page. Only `script-updater.ts` needs this
// module. See [docs/updates.md].

import { describeFetchFailure } from '../external-files.js';
import { fetchResourceBytes, isNotModified } from '../file-loader.js';
import { isSingleFileInput, NOT_A_SINGLE_SCRIPT } from '../file-locations.js';
import { looksLikeMarkup, markupResponseMessage } from '../markup-response.js';
import { getValue, parseHeader, splitHeaderBody } from '../userscript-header.js';
import { NO_PROBED_VERSION, type ProbeTarget, type VersionProbe } from '../version-probe.js';

// A `.meta.js` is a couple of KB; a `@downloadURL` is a whole
// userscript. Past 1 MB we're not reading a userscript header, we're
// downloading something else.
const PROBE_MAX_BYTES = 1024 * 1024;
const PROBE_TIMEOUT_MS = 5000;

// Fetch a script's download URL, or its `@updateURL` when it has one
// for this, and read the `@version`. An `@updateURL` that gives none
// falls back to the download URL. A download URL that isn't a `.user.js`
// is an error, without a fetch.
//
// Never throws and never reports anything but a `VersionProbe` — a probe
// failure is a display annotation, not an error the refresh pipeline
// should react to.
//
// `prior` is this target's previous row, when there is one. A failed
// attempt carries its `version` forward: retracting a verdict we
// already established, because the host happened to 500 this
// afternoon, would flap the OUTDATED chip and re-log the transition
// every time the host recovered.
export async function runProbe(
  target: ProbeTarget,
  now: number,
  prior?: VersionProbe | null,
): Promise<VersionProbe> {
  const failed = (error: string): VersionProbe => ({
    ...target,
    checkedAt: now,
    error,
    ...(prior?.version ? { version: prior.version } : {}),
    ...(prior?.version && prior.versionUrl ? { versionUrl: prior.versionUrl } : {}),
  });
  // We couldn't install it, so a version there isn't worth reporting: not
  // from an `@updateURL`, nor one found before.
  if (!isSingleFileInput(target.url)) {
    return { ...target, checkedAt: now, error: `Invalid script: ${NOT_A_SINGLE_SCRIPT}` };
  }
  let checkError: string | undefined;
  if (target.checkUrl) {
    const found = await readVersion(target.checkUrl);
    if ('version' in found) return { ...target, checkedAt: now, version: found.version, versionUrl: target.checkUrl };
    checkError = found.error;
  }
  const found = await readVersion(target.url);
  const viaUpdateUrl = checkError ? { checkError } : {};
  if ('error' in found) return { ...failed(found.error), ...viaUpdateUrl };
  return { ...target, checkedAt: now, version: found.version, ...viaUpdateUrl };
}

async function readVersion(url: string): Promise<{ version: string } | { error: string }> {
  const res = await fetchResourceBytes(url, {
    maxBytes: PROBE_MAX_BYTES,
    timeoutMs: PROBE_TIMEOUT_MS,
  });
  if ('failed' in res) return { error: `Unable to fetch: ${describeFetchFailure(res, PROBE_MAX_BYTES)}` };
  // Never sent a conditional request, so there is no 304 to expect.
  if (isNotModified(res)) return { error: 'Unable to fetch: No response from the server' };
  const text = new TextDecoder().decode(res.body);
  // Before parsing: a page that shows a script has its metadata block.
  if (looksLikeMarkup(text)) return { error: `Unable to fetch: ${markupResponseMessage()}` };
  // Both `.meta.js` (header only) and a full `.user.js` parse the same
  // way — parseHeader reads the metadata block wherever it sits and
  // ignores everything after it. Managers accept either shape at an
  // `@updateURL`, so we do too.
  const header = parseHeader(text);
  if (!header) return { error: `Invalid script: ${splitHeaderBody(text).error}` };
  const version = getValue(header, 'version');
  if (!version?.trim()) return { error: NO_PROBED_VERSION };
  return { version: version.trim() };
}
