// `@connect` URL gating for `GM_xmlhttpRequest`.
//
// @connect grammar (following Tampermonkey's docs):
//   - `*` — ignored: it covers no host, so the extension asks about
//     each one. Reach to every site comes from the user ("Allow all
//     sites"), not from a line an update could add.
//   - `self` — allow same-origin requests (matched against the
//     script's @match / @include hosts).
//   - `example.com` — that host OR any subdomain of it
//     (`api.example.com`), as Tampermonkey documents. A label-boundary
//     match: `evilexample.com` does not match. IP addresses and
//     single-label names (`127.0.0.1`, `localhost`, `com`) match only
//     exactly, so a bare rule can't stand for a whole TLD or IP range.
//     Multi-label public suffixes (`co.uk`) are not special-cased.
//   - `*.example.com` — `example.com` itself OR any subdomain.
//
// Each `@connect` site is allowed, asked about or denied, as the user
// has it set for the script, and the user is asked about a host no rule
// covers (`src/extension/connect-permissions.ts`,
// docs/connect-permissions.md). The worker checks each
// `GM_xmlhttpRequest` against that. Violentmonkey doesn't enforce
// @connect at all.

import { getValues, type ParsedHeader } from './userscript-header.js';

/**
 * The connection prompt window's buttons, in its order: each answer,
 * the label and tooltip the window shows, and what it does, for
 * sm-dev's `dialog show`. The window takes its labels from here, so
 * the two can't drift apart.
 */
export const CONNECT_BUTTONS = [
  { choice: 'once', label: 'Allow once', title: 'Allow this request one time', does: 'Lets this request through' },
  { choice: 'cancel', label: 'Cancel', title: 'Deny this request one time', does: 'Fails this request' },
  { choice: 'allow', label: 'Allow', title: 'Allow access to this site every time', does: 'Allows the host for this script from now on' },
  { choice: 'deny', label: 'Deny', title: 'Deny access to this site every time', does: 'Fails the script\'s requests to the host from now on' },
  { choice: 'allow-all', label: 'Allow all sites', title: 'Allow this script all access to ALL sites, except for individual sites with their own setting', does: 'Allows all hosts without their own setting from now on' },
] as const;

// Each entry is one parsed @connect line.
export interface ConnectRule {
  // `host` is a bare host (`example.com`) and `subdomain` a
  // `*.example.com` form. Both match the host and its subdomains,
  // except that a bare IP or single-label `host` matches only exactly.
  // `wildcard` (`*`) matches nothing: see the top of this file.
  kind: 'wildcard' | 'self' | 'host' | 'subdomain';
  // For `host` and `subdomain`, the host (lowercased). Missing
  // otherwise.
  host?: string;
}

// Lower-case, normalize, classify a single raw @connect value.
// Returns null for empty / malformed entries.
export function parseConnectEntry(raw: string): ConnectRule | null {
  const t = raw.trim().toLowerCase();
  if (t === '') return null;
  if (t === '*') return { kind: 'wildcard' };
  if (t === 'self') return { kind: 'self' };
  if (t.startsWith('*.')) {
    const host = withoutRootDot(t.slice(2));
    if (!host) return null;
    return { kind: 'subdomain', host };
  }
  // Strip a leading scheme if the user pasted a URL by mistake — TM
  // accepts both `example.com` and `https://example.com` in @connect
  // lines; we normalize to the host.
  try {
    if (/^[a-z]+:\/\//.test(t)) {
      const u = new URL(t);
      return { kind: 'host', host: withoutRootDot(u.hostname) };
    }
  } catch {
    // Fall through — treat the raw value as a host.
  }
  return { kind: 'host', host: withoutRootDot(t) };
}

// Parse every `@connect` line from a header, dropping empties.
export function parseConnectRules(header: ParsedHeader): ConnectRule[] {
  const out: ConnectRule[] = [];
  for (const raw of getValues(header, 'connect')) {
    const rule = parseConnectEntry(raw);
    if (rule) out.push(rule);
  }
  return out;
}

// Match `host` (lowercased; no port) against one rule. The `self`
// rule is matched against the union of `selfHosts` — the set of
// hostnames the script declared via @match / @include.
export function hostMatchesRule(
  host: string,
  rule: ConnectRule,
  selfHosts: ReadonlySet<string>,
): boolean {
  const h = host.toLowerCase();
  switch (rule.kind) {
    case 'wildcard':
      return false;
    case 'self':
      // TM/VM both treat `self` as "the script's own origins or
      // their subdomains". We're conservative: exact match only.
      // See TODO.md "@connect self subdomain handling" — known
      // cross-manager divergence pending a real compat report.
      return selfHosts.has(h);
    case 'host':
      // A bare `example.com` covers its subdomains too, as Tampermonkey
      // documents. But not a bare IP or single label: `@connect 0.0.1`
      // must not reach `127.0.0.1`, nor `@connect com` all of `.com`.
      if (!rule.host) return false;
      if (h === rule.host) return true;
      return !isExactOnlyHost(rule.host) && h.endsWith('.' + rule.host);
    case 'subdomain':
      // The `.` prefix keeps it to whole labels, so `evilexample.com`
      // doesn't match `*.example.com`.
      if (!rule.host) return false;
      return h === rule.host || h.endsWith('.' + rule.host);
    default:
      return false;
  }
}

// A bare `@connect` host that has no subdomains to cover: an IP
// address (all-numeric dotted, or IPv6 with `:`), or a single label
// (`localhost`, `com`).
export function isExactOnlyHost(host: string): boolean {
  return /^[\d.]+$/.test(host) || host.includes(':') || !host.includes('.');
}

// True for the `*` value, which declares every site and grants none.
export function isConnectAll(raw: string): boolean {
  return parseConnectEntry(raw)?.kind === 'wildcard';
}

// Why all of a header's `GM_xmlhttpRequest` calls to other sites need
// the user's say-so: it has no usable `@connect` rule (`none`), or only
// `@connect *`, which is ignored (`only-all`). Null when a rule covers
// some host. The same parse enforcement uses, so a header whose
// `@connect` lines are all malformed is `none`.
export function missingConnectRules(header: ParsedHeader): 'none' | 'only-all' | null {
  const rules = parseConnectRules(header);
  if (rules.length === 0) return 'none';
  return rules.every((r) => r.kind === 'wildcard') ? 'only-all' : null;
}

// Extract the set of "self" hosts from a script header's match/
// include lines. Used to resolve the `self` @connect token.
// Patterns we don't understand (regex includes, malformed globs)
// are skipped — they don't contribute to "self".
export function extractSelfHosts(header: ParsedHeader): Set<string> {
  const out = new Set<string>();
  const all = [...getValues(header, 'match'), ...getValues(header, 'include')];
  for (const pat of all) {
    const host = extractHostFromPattern(pat);
    if (host) out.add(host.toLowerCase());
  }
  return out;
}

// Pull a hostname out of a `@match` / `@include` glob if it has one.
// `<all_urls>`, regex literals, and host-less patterns return null.
function extractHostFromPattern(pat: string): string | null {
  if (pat === '<all_urls>') return null;
  if (pat.startsWith('/') && pat.endsWith('/')) return null; // regex literal
  // Match an URL-like glob: <scheme>://<host>/...
  const m = /^[\w*]+:\/\/([^/]+)\//.exec(pat);
  if (!m) return null;
  const host = m[1];
  // A pure `*` host doesn't tell us anything useful for "self".
  if (host === '*') return null;
  // `*.example.com` → use `example.com` as the self host.
  if (host.startsWith('*.')) return host.slice(2);
  return host;
}

// Whether a script may connect to a site: it may, the user is asked
// each time, or it may not.
export type ConnectState = 'allow' | 'ask' | 'deny';

// What to do with a request to `url`:
//   - `allow`: the user's permissions for the script allow the host, the
//     request goes to the requesting page's own origin, or it is a
//     `data:` URL, which holds its own content and contacts no site.
//   - `ask` or `deny`: an http(s) host they don't.
//   - `unsupported`: any other kind of URL (`ws:`, `ftp:`, `blob:`),
//     refused whatever the permissions.
//   - `local-file`: a `file:` URL, refused whatever the permissions.
//     With file access on, the extension can read the whole disk. See
//     "Local files" in docs/connect-permissions.md, which also compares
//     TM and VM.
//   - `invalid`: the URL didn't parse.
//
// `stateOf` gives the script's permission for a host
// (`connectState` in connect-permissions.ts). It is also given the host
// of the page the script runs on, which `@connect self` covers.
//
// The page's own origin is allowed whatever the permissions, as
// Tampermonkey 4 does: the page could already `fetch` it, so refusing
// it protects nothing and breaks ordinary scripts. It is exact origin
// equality (scheme, host and port), and http(s) only: a `file:`
// page's requests to local files are refused as `local-file`.
export type ConnectDecision =
  | { verdict: 'allow' }
  | { verdict: 'ask' | 'deny'; host: string }
  | { verdict: 'unsupported'; scheme: string }
  | { verdict: 'local-file' }
  | { verdict: 'invalid'; reason: string };

export function decideConnect(
  url: string,
  stateOf: (host: string) => ConnectState,
  pageOrigin?: string,
): ConnectDecision {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { verdict: 'invalid', reason: `${url} is not a valid URL` };
  }
  // The kind of URL comes before the permissions, so one for a host
  // can't cover `file://server/x` or `ws://example.com/`, which have
  // hosts.
  if (parsed.protocol === 'file:') return { verdict: 'local-file' };
  if (parsed.protocol === 'data:') return { verdict: 'allow' };
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { verdict: 'unsupported', scheme: parsed.protocol };
  }
  const page = webOrigin(pageOrigin);
  if (page && parsed.origin === page.origin) return { verdict: 'allow' };
  // `example.com.` is the same site as `example.com`, so a choice about
  // one has to cover the other.
  const host = withoutRootDot(parsed.hostname.toLowerCase());
  const state = stateOf(host);
  return state === 'allow' ? { verdict: 'allow' } : { verdict: state, host };
}

// The host of the page a request comes from, which `self` covers.
export function pageHostOf(pageOrigin: string | undefined): string | undefined {
  const page = webOrigin(pageOrigin);
  return page ? withoutRootDot(page.hostname) : undefined;
}

function withoutRootDot(host: string): string {
  return host.endsWith('.') ? host.slice(0, -1) : host;
}

// The page's origin when it is an http(s) one, else null.
function webOrigin(origin: string | undefined): URL | null {
  if (!origin) return null;
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
}

// Every error `GM_xmlhttpRequest` hands back to a userscript starts
// here, so the three paths that can fail it — the pre-flight check, the
// post-redirect re-check (`gm-xhr.ts`), and a policy we couldn't even
// load (`background.ts`) — read the same way.
export function gmXhrError(problem: string): string {
  return `[SourceMonkey] GM_xmlhttpRequest: ${problem}`;
}

// The one phrasing for "we could not set the headers you asked for".
// Says the request was not sent, because the alternative a reader would
// assume — sent without them — is exactly what we refuse to do: the
// headers here are the ones the browser won't let a script set, and
// dropping a `Cookie` override would send the user's own session
// instead.
export function headerRuleFailedMessage(): string {
  return gmXhrError(
    'The headers this request asked for could not be applied, so it was not sent',
  );
}

// The one phrasing for a request the server never started answering.
// Says "no response headers" rather than "timed out" because the script
// may have set no timeout at all — this is the worker's own backstop,
// and a request left waiting forever would hold its header rule and
// block later requests to the same URL.
export function headerStallMessage(stallMs: number): string {
  const minutes = Math.round(stallMs / 60000);
  const howLong = minutes === 1 ? '1 minute' : `${minutes} minutes`;
  return gmXhrError(
    `The server sent no response headers within ${howLong}, so this request was given up on`,
  );
}

// For a request the script asked to fail on a redirect
// (`redirect: 'error'`), which got one.
export function redirectRefusedMessage(): string {
  return gmXhrError('The server redirected the request, and the script asked to fail on a redirect (redirect: "error")');
}

// For a `redirect: 'manual'` request that stopped at a redirect, when
// Chrome didn't report the redirect's status and headers.
export function redirectUnreadMessage(): string {
  return gmXhrError('Internal error: The server redirected the request, but its redirect response could not be read');
}

// For a request that never got a response: Chrome's `fetch` rejects
// with a bare "Failed to fetch" for a name that doesn't resolve, a
// refused or dropped connection, a failed TLS handshake, and a request
// another extension blocked alike, so the causes are listed rather than
// one guessed (see TODO.md for telling them apart). The host is the
// request's own; a redirect `fetch` followed to a dead host lands here
// too, with nothing to tell us which hop failed, so the message covers
// a site the host redirected to.
export function unreachableMessage(host: string): string {
  return gmXhrError(
    `Could not reach ${host} or a site it redirected to. The name may not resolve, or the connection was refused, failed or blocked.`,
  );
}

// The one phrasing for a URL of a kind we don't request (`ws:`).
// Doesn't mention the `@connect` rules, since no rule would allow it.
// `scheme` includes its colon.
export function unsupportedUrlMessage(scheme: string): string {
  return gmXhrError(`Requests to ${scheme} URLs are not supported. Use an http:, https: or data: URL.`);
}

// The one phrasing for a request to a `file:` URL. Doesn't mention the
// `@connect` rules, since no rule would allow it.
export function localFileRefusedMessage(): string {
  return gmXhrError('Scripts are not allowed to read local files, so this request to a file: URL was blocked');
}

// The one phrasing for a host the user refused this script in the
// prompt. Says where the refusal can be undone, since it lasts until
// reset.
export function connectDeniedMessage(host: string): string {
  return gmXhrError(
    `Connecting to ${host} was denied for this script. `
    + 'Manage connect permissions on the script\'s page in SourceMonkey.',
  );
}

// The one phrasing for a request whose prompt the user canceled (or
// closed). Nothing is kept, so the next request asks again, which goes
// without saying.
export function connectCanceledMessage(host: string): string {
  return gmXhrError(`SourceMonkey's permission prompt for connecting to ${host} was canceled, so this request was blocked`);
}

// The one phrasing for a prompt that couldn't be shown. `cause` is
// Chrome's reason.
export function connectPromptFailedMessage(host: string, cause: string): string {
  // Chrome's reason, capitalized as a tail after `: ` is.
  const tail = cause.charAt(0).toUpperCase() + cause.slice(1);
  return gmXhrError(`SourceMonkey could not open its permission prompt for connecting to ${host}: ${tail}`);
}

// The one phrasing for a request refused because the script already has
// as many prompts open as it may (`MAX_PROMPTS_PER_SCRIPT`).
export function connectTooManyPromptsMessage(host: string, open: number): string {
  return gmXhrError(
    `SourceMonkey is already asking about ${open} other sites for this script, so this request to ${host} was blocked. `
    + 'Answer those permission prompts, then try again.',
  );
}

// The one phrasing for a request whose prompt went unanswered too long.
// The prompt closes with it, so the next request asks again.
export function connectUnansweredMessage(host: string, waitMs: number): string {
  const minutes = Math.round(waitMs / 60000);
  const howLong = minutes === 1 ? '1 minute' : `${minutes} minutes`;
  return gmXhrError(
    `SourceMonkey's permission prompt for connecting to ${host} had no answer within ${howLong}, `
    + 'so this request was stopped',
  );
}
