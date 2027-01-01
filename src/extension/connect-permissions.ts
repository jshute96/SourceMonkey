// What a script may connect to, as the user sees and sets it: each
// `@connect` site, each other site the user answered about, and all
// other sites are in one of three states, Allow, Ask or Deny.
//
// Pure functions over a script's header and its stored row
// (`connect-grants.ts`), shared by the worker, which decides requests,
// and the script pages, which show the states. The rules are in
// docs/connect-permissions.md.

import {
  extractSelfHosts, hostMatchesRule, isConnectAll, isExactOnlyHost, parseConnectEntry, type ConnectRule, type ConnectState,
} from '../gm-connect.js';
import { getValues, type ParsedHeader } from '../userscript-header.js';

export type { ConnectState } from '../gm-connect.js';

// The stored row.
export interface ConnectGrants {
  // Single hosts allowed, in the order they were.
  hosts: string[];
  // Single hosts denied, in the order they were.
  denied?: string[];
  // All other sites: allowed or denied. With neither, SourceMonkey asks.
  allHosts?: boolean;
  denyOthers?: boolean;
  // The states of the script's `@connect` sites, by `connectKey`.
  //   - Absent: all of them are allowed, the default for an installed
  //     script. That is also what every row from before this field means.
  //   - Present: a site it doesn't list is new to the user, so it's Ask.
  // It can also list denied sites the script no longer declares, which
  // stay denied.
  declared?: Record<string, ConnectState>;
}

// `self` is a key of its own: the script's own sites.
export const SELF_KEY = 'self';

// The name a `@connect` rule's state is kept under. `example.com` and
// `*.example.com` cover the same hosts, so they share one. Null for `*`,
// which names no site.
export function connectKey(rule: ConnectRule): string | null {
  switch (rule.kind) {
    case 'wildcard': return null;
    case 'self': return SELF_KEY;
    case 'host': return rule.host || null;
    // A bare `com` or `0.0.1` covers only itself, so its `*.` form is a
    // wider rule, which mustn't take over the narrow one's state.
    case 'subdomain':
      if (!rule.host) return null;
      return isExactOnlyHost(rule.host) ? `*.${rule.host}` : rule.host;
  }
}

export interface DeclaredSite {
  key: string;
  // As the header has it, the first time it appears.
  value: string;
}

// A header's `@connect` sites, each once, without `*`.
export function declaredSites(header: ParsedHeader | null): DeclaredSite[] {
  const out = new Map<string, DeclaredSite>();
  for (const value of header ? getValues(header, 'connect') : []) {
    const rule = parseConnectEntry(value);
    const key = rule ? connectKey(rule) : null;
    if (key && !out.has(key)) out.set(key, { key, value });
  }
  return [...out.values()];
}

export function declaresAllSites(header: ParsedHeader | null): boolean {
  return header !== null && getValues(header, 'connect').some(isConnectAll);
}

function storedState(grants: ConnectGrants, key: string): ConnectState | undefined {
  return grants.declared && Object.hasOwn(grants.declared, key) ? grants.declared[key] : undefined;
}

// The states of the sites named by `@connect`: the header's, then any
// denied ones it no longer has.
function namedStates(grants: ConnectGrants, header: ParsedHeader | null): Map<string, ConnectState> {
  const out = new Map<string, ConnectState>();
  for (const { key } of declaredSites(header)) {
    out.set(key, storedState(grants, key) ?? (grants.declared ? 'ask' : 'allow'));
  }
  for (const key of formerDenials(grants, header)) out.set(key, 'deny');
  return out;
}

// Denied sites the script used to declare and no longer does. Without
// `self`, which means nothing unless it's declared (`withKeptSelf`).
export function formerDenials(grants: ConnectGrants, header: ParsedHeader | null): string[] {
  const current = new Set(declaredSites(header).map((s) => s.key));
  return Object.keys(grants.declared ?? {})
    .filter((key) => key !== SELF_KEY && !current.has(key) && storedState(grants, key) === 'deny');
}

// States to store, with a denied `self` the script no longer declares, so
// it is still denied if an update brings it back.
function withKeptSelf(
  declared: Record<string, ConnectState>, from: ConnectGrants, header: ParsedHeader | null,
): Record<string, ConnectState> {
  const kept = storedState(from, SELF_KEY) === 'deny' && !declaredSites(header).some((s) => s.key === SELF_KEY);
  return kept ? { ...declared, [SELF_KEY]: 'deny' } : declared;
}

export function allSitesState(grants: ConnectGrants): ConnectState {
  return grants.denyOthers ? 'deny' : grants.allHosts ? 'allow' : 'ask';
}

// The user's answer about this one host.
function answerFor(grants: ConnectGrants, host: string): ConnectState | undefined {
  if (grants.denied?.includes(host)) return 'deny';
  return grants.hosts.includes(host) ? 'allow' : undefined;
}

// The state shown for a declared site. An answer about the very host it
// names is the newer choice, so it shows here rather than as a second
// entry for the same name.
export function declaredState(grants: ConnectGrants, header: ParsedHeader | null, key: string): ConnectState {
  return answerFor(grants, key) ?? namedStates(grants, header).get(key) ?? 'ask';
}

// Of the named sites covering `host`, the most specific.
function closestKey(keys: Iterable<string>, host: string): string | undefined {
  let best: string | undefined;
  for (const key of keys) {
    const rule = key === SELF_KEY ? null : parseConnectEntry(key);
    if (!rule || !hostMatchesRule(host, rule, NO_HOSTS)) continue;
    if (best === undefined || key.length > best.length) best = key;
  }
  return best;
}
function namedStateFor(named: ReadonlyMap<string, ConnectState>, host: string): ConnectState | undefined {
  const key = closestKey(named.keys(), host);
  return key === undefined ? undefined : named.get(key);
}
const NO_HOSTS: ReadonlySet<string> = new Set();

// Whether a request to `host` may go. The most specific choice wins:
// an answer about the host itself, the closest `@connect` site covering
// it, `self`, then all other sites. `pageHost` is the host of the page
// the request comes from, which `self` covers too.
export function connectState(
  grants: ConnectGrants, header: ParsedHeader, host: string, pageHost?: string,
): ConnectState {
  const answered = answerFor(grants, host);
  if (answered) return answered;
  const named = namedStates(grants, header);
  const byName = namedStateFor(named, host);
  if (byName) return byName;
  const self = named.get(SELF_KEY);
  if (self && (host === pageHost || extractSelfHosts(header).has(host))) return self;
  return allSitesState(grants);
}

// The stored row for a script whose header changed, or null to leave it
// as it is. A site the script didn't declare before starts as Ask, so an
// update can't give itself access to it. The exceptions:
//   - `self`, the sites the script runs on.
//   - A site the user's earlier choices already cover (a parent domain,
//     or all other sites), which keeps that choice.
//   - A site whose own host the user denied when asked, which is denied.
//   - `trustNew`: the script's collection is trusted (`trustsNewSites`),
//     so it is allowed, unless an earlier choice says otherwise.
//
// `prev` is null when the script had no header to go by: it is new, or
// was broken, in which case the row kept its last known sites.
export function grantsAfterUpdate(
  grants: ConnectGrants, prev: ParsedHeader | null, next: ParsedHeader | null, trustNew = false,
): ConnectGrants | null {
  const known = grants.declared
    ?? (prev ? Object.fromEntries(declaredSites(prev).map((s) => [s.key, 'allow' as const])) : null);
  if (!known) return null;
  // Broken for now: keep what it had, to compare against once it's fixed.
  if (!next) return grants.declared ? null : { ...grants, declared: known };
  const before: ConnectGrants = { ...grants, declared: known };
  const named = new Map(Object.entries(known));
  const others = allSitesState(grants);
  const fallback = trustNew && others === 'ask' ? 'allow' : others;
  const declared: Record<string, ConnectState> = {};
  for (const { key } of declaredSites(next)) {
    declared[key] = storedState(before, key)
      ?? (key === SELF_KEY ? 'allow'
        : answerFor(grants, key) === 'deny' ? 'deny'
          : namedStateFor(named, exampleHost(key)) ?? fallback);
  }
  for (const key of formerDenials(before, next)) declared[key] = 'deny';
  return withDeclared(grants, withKeptSelf(declared, before, next));
}

// The row for a script new to a collection that isn't trusted: its
// `@connect` sites are as new to the user as ones an update adds. Null
// when it declares none, or has no header to go by yet.
export function grantsForUntrusted(grants: ConnectGrants, header: ParsedHeader | null): ConnectGrants | null {
  return header ? grantsAfterUpdate({ ...grants, declared: {} }, null, header) : null;
}

// A host the site `key` covers, to ask whether some other choice covers
// all of it: a subdomain, when it has those. Its `*` label is one no real
// host has, so a choice about one subdomain never matches it. (`x` would
// be wrong: `x.com` doesn't cover `*.com`.)
function exampleHost(key: string): string {
  return isExactOnlyHost(key) || key.startsWith('*.') ? key : `*.${key}`;
}

// All allowed is what no `declared` means.
function withDeclared(grants: ConnectGrants, declared: Record<string, ConnectState>): ConnectGrants {
  const { declared: _, ...rest } = grants;
  return Object.values(declared).every((s) => s === 'allow') ? rest : { ...rest, declared };
}

// Set one site's state: a declared one by its key, any other host by its
// name, or with `site` null, all other sites. Ask for a host the script
// doesn't declare forgets it.
export function withSiteState(
  grants: ConnectGrants, header: ParsedHeader | null, site: string | null, state: ConnectState,
): ConnectGrants {
  const { allHosts, denyOthers, denied, ...rest } = grants;
  if (site === null) {
    return {
      ...rest, ...(denied ? { denied } : {}),
      ...(state === 'allow' ? { allHosts: true } : {}), ...(state === 'deny' ? { denyOthers: true } : {}),
    };
  }
  const next: ConnectGrants = {
    ...rest, ...(allHosts ? { allHosts } : {}), ...(denyOthers ? { denyOthers } : {}),
    hosts: grants.hosts.filter((h) => h !== site),
  };
  const others = denied?.filter((h) => h !== site) ?? [];
  if (others.length > 0) next.denied = others;
  const isDeclared = declaredSites(header).some((s) => s.key === site);
  if (isDeclared) {
    return withDeclared(next, { ...withKeptSelf(Object.fromEntries(namedStates(grants, header)), grants, header), [site]: state });
  }
  if (formerDenials(grants, header).includes(site)) {
    if (state === 'deny') return next;
    const { [site]: _, ...kept } = grants.declared ?? {};
    next.declared = kept;
  }
  if (state === 'allow') next.hosts.push(site);
  if (state === 'deny') next.denied = [...others, site];
  return next;
}

// The prompt's "Allow all sites", for a prompt about `host`: all other
// sites, so one with its own setting keeps it. A prompt can be about a
// site set to Ask, and then `host` is allowed as well, or the prompt
// would come right back. `pageHost` is as in `connectState`.
export function withAllSitesAllowed(
  grants: ConnectGrants, header: ParsedHeader | null, host: string, pageHost?: string,
): ConnectGrants {
  const next = withSiteState(grants, header, null, 'allow');
  if (header && connectState(next, header, host, pageHost) === 'allow') return next;
  return withSiteState(next, null, host, 'allow');
}

// ---------- The install page's choices ----------

// What the install page shows and the user can change, before there is a
// script to keep it for.
export interface ConnectChoices {
  // By `connectKey` for declared sites, by host for others.
  sites: [string, ConnectState][];
  allSites: ConnectState;
  // Denied sites in `sites` that an installed version declares and the
  // file doesn't. Unlike an answer about one host, they cover subdomains.
  former?: string[];
}

// An installed version of the script the install page shows. The header
// is null for one that is broken, whose row still has its known sites.
export interface InstalledVersion {
  header: ParsedHeader | null;
  grants: ConnectGrants;
}

// The one state all these agree on, apart from Ask, or else Ask.
function agreedState(states: readonly (ConnectState | undefined)[]): ConnectState {
  const set = new Set(states.filter((s) => s === 'allow' || s === 'deny'));
  return set.size === 1 ? [...set][0]! : 'ask';
}

// The states an install page starts with. With no other version of the
// script installed, its `@connect` sites are allowed. Otherwise each site,
// declared or not, gets what the installed versions have set for it:
// Allow or Deny if all that aren't Ask agree, and Ask if they don't.
export function initialChoices(header: ParsedHeader | null, versions: readonly InstalledVersion[]): ConnectChoices {
  const declared = declaredSites(header).map((s) => s.key);
  if (versions.length === 0) return { sites: declared.map((key) => [key, 'allow']), allSites: 'ask' };
  const known = versions.map(({ header: own, grants }) => ({
    grants,
    named: own ? namedStates(grants, own) : new Map(Object.entries(grants.declared ?? {})),
    selfHosts: own ? extractSelfHosts(own) : NO_HOSTS,
  }));
  type Known = (typeof known)[number];
  const setFor = (v: Known, site: string): ConnectState | undefined => (
    answerFor(v.grants, site) ?? v.named.get(site) ?? namedStateFor(v.named, site));
  const declaredIn = (key: string): ConnectState => {
    if (key !== SELF_KEY) {
      return agreedState(known.map((v) => setFor(v, key)
        ?? (v.selfHosts.has(key) ? v.named.get(SELF_KEY) : undefined) ?? allSitesState(v.grants)));
    }
    const states = known.map((v) => v.named.get(key) ?? storedState(v.grants, key)).filter((s) => s !== undefined);
    // The sites the script runs on, so nothing new.
    return states.length === 0 ? 'allow' : agreedState(states);
  };
  const states = new Map(declared.map((key) => [key, declaredIn(key)]));
  let allSites = agreedState(known.map((v) => allSitesState(v.grants)));

  // The sites only the installed versions have: answers about one host,
  // and denied sites they declare. One they allow goes with the
  // declaration, as in an update.
  const former = new Set(known.flatMap((v) => [...v.named].filter(([key, s]) => s === 'deny' && key !== SELF_KEY).map(([key]) => key)));
  const others = new Set([...known.flatMap((v) => [...v.grants.hosts, ...v.grants.denied ?? []]), ...former]);
  const extra: [string, ConnectState][] = [];
  for (const site of others) {
    if (states.has(site)) continue;
    const state = agreedState(known.map((v) => setFor(v, site) ?? (v.grants.denyOthers ? 'deny' : undefined)));
    if (state !== 'ask') {
      extra.push([site, state]);
      continue;
    }
    // They disagree, and Ask for a site that isn't declared is the same
    // as not listing it. So whatever covers it mustn't allow it.
    const cover = closestKey(declared, site);
    if (cover === undefined) allSites = allSites === 'allow' ? 'ask' : allSites;
    else if (states.get(cover) === 'allow') states.set(cover, 'ask');
  }
  const formerDenied = extra.filter(([site, state]) => state === 'deny' && former.has(site)).map(([site]) => site);
  return { sites: [...states, ...extra], allSites, ...(formerDenied.length > 0 ? { former: formerDenied } : {}) };
}

// The row for a newly installed script. It lists every declared site,
// so one the file gained since the page read it starts as Ask.
export function grantsFromChoices(header: ParsedHeader | null, choices: ConnectChoices): ConnectGrants {
  const keys = new Set(declaredSites(header).map((s) => s.key));
  const state = (want: ConnectState) => choices.sites.filter(([k, s]) => !keys.has(k) && s === want).map(([k]) => k);
  const former = state('deny').filter((k) => choices.former?.includes(k));
  const denied = state('deny').filter((k) => !former.includes(k));
  return {
    hosts: state('allow'),
    ...(denied.length > 0 ? { denied } : {}),
    ...(choices.allSites === 'allow' ? { allHosts: true } : {}),
    ...(choices.allSites === 'deny' ? { denyOthers: true } : {}),
    declared: Object.fromEntries(choices.sites.filter(([k]) => keys.has(k) || former.includes(k))),
  };
}

// The row for an installed version updated from the install page: Allow
// and Deny replace what it had, and Ask leaves it alone. `had` is the
// sites it declared before the update: one it didn't, set to Ask on the
// page, isn't allowed just because its collection is trusted.
export function withChoices(
  grants: ConnectGrants, header: ParsedHeader | null, choices: ConnectChoices, had?: readonly string[],
): ConnectGrants {
  let out = grants;
  const isNew = (site: string): boolean => had !== undefined && !had.includes(site)
    && declaredSites(header).some((s) => s.key === site);
  const keys = new Set(declaredSites(header).map((s) => s.key));
  for (const [site, state] of choices.sites) {
    if (!keys.has(site)) {
      // Each version is read from its own location, so it may not declare
      // all the sites the page lists.
      if (site === SELF_KEY) continue;
      if (state === 'deny' && choices.former?.includes(site)) {
        out = withSiteState(out, header, site, 'ask');
        const named = Object.fromEntries(namedStates(out, header));
        out = { ...out, declared: { ...withKeptSelf(named, out, header), [site]: 'deny' } };
        continue;
      }
    }
    if (state !== 'ask' || (isNew(site) && declaredState(out, header, site) === 'allow')) {
      out = withSiteState(out, header, site, state);
    }
  }
  return choices.allSites === 'ask' ? out : withSiteState(out, header, null, choices.allSites);
}

// ---------- Backups ----------

// A script's permissions in a backup (docs/export-format.md). Every
// `@connect` site is listed, the allowed ones too, so an import never
// has to guess at one.
export interface BackupConnect {
  // By `connectKey`.
  declared: Record<string, ConnectState>;
  // Other hosts, each allowed or denied.
  hosts?: Record<string, ConnectState>;
  // All other sites. Absent for Ask.
  other_sites?: ConnectState;
}

// Undefined when the script has nothing to record: no `@connect` site,
// and nothing set.
export function connectToBackup(grants: ConnectGrants, header: ParsedHeader | null): BackupConnect | undefined {
  // A broken script has no sites to list now, but its row keeps them.
  const declared = header ? withKeptSelf(Object.fromEntries(namedStates(grants, header)), grants, header) : { ...grants.declared };
  const hosts: Record<string, ConnectState> = {};
  for (const host of grants.hosts) hosts[host] = 'allow';
  for (const host of grants.denied ?? []) hosts[host] = 'deny';
  const others = allSitesState(grants);
  if (Object.keys(declared).length === 0 && Object.keys(hosts).length === 0 && others === 'ask') return undefined;
  return {
    declared,
    ...(Object.keys(hosts).length > 0 ? { hosts } : {}),
    ...(others === 'ask' ? {} : { other_sites: others }),
  };
}

// The permissions in a backup's `connect` entry, which may be anything:
// what isn't a state is left out. Undefined when there are none.
export function connectFromBackup(raw: unknown): ConnectGrants | undefined {
  if (!isRecord(raw)) return undefined;
  const states = (from: unknown): [string, ConnectState][] => (isRecord(from)
    ? Object.entries(from).filter((e): e is [string, ConnectState] => e[0] !== '' && isState(e[1]))
      .map(([site, state]) => [site.toLowerCase(), state])
    : []);
  const hosts = states(raw.hosts);
  const denied = hosts.filter(([, s]) => s === 'deny').map(([h]) => h);
  return {
    hosts: hosts.filter(([, s]) => s === 'allow').map(([h]) => h),
    ...(denied.length > 0 ? { denied } : {}),
    ...(raw.other_sites === 'allow' ? { allHosts: true } : {}),
    ...(raw.other_sites === 'deny' ? { denyOthers: true } : {}),
    declared: Object.fromEntries(states(raw.declared)),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isState(value: unknown): value is ConnectState {
  return value === 'allow' || value === 'ask' || value === 'deny';
}

// The row for a script given a backup's permissions. The backup may be
// of another version, so a site it doesn't list, declared or not, keeps
// the state it has in `current`, or is Ask for a script with none yet.
export function withBackupGrants(
  saved: ConnectGrants, current: ConnectGrants | null, header: ParsedHeader | null,
): ConnectGrants {
  const keys = new Set(declaredSites(header).map((s) => s.key));
  // A declared site's state and an answer about its own host are kept
  // apart: the answer doesn't cover the site's subdomains.
  const unlisted = (host: string): boolean => answerFor(saved, host) === undefined
    && !(keys.has(host) && storedState(saved, host) !== undefined);
  const denied = [...saved.denied ?? [], ...(current?.denied ?? []).filter(unlisted)];
  const merged: ConnectGrants = {
    ...saved,
    hosts: [...saved.hosts, ...(current?.hosts ?? []).filter((h) => unlisted(h) && storedState(saved, h) !== 'deny')],
    ...(denied.length > 0 ? { denied } : {}),
  };
  // Broken for now: keep all the known sites, for once it's fixed.
  if (!header) return { ...merged, declared: { ...current?.declared, ...saved.declared } };
  const had = current && namedStates(current, header);
  const declared: Record<string, ConnectState> = {};
  for (const key of keys) declared[key] = storedState(saved, key) ?? had?.get(key) ?? 'ask';
  for (const key of formerDenials(saved, header)) declared[key] = 'deny';
  for (const key of current ? formerDenials(current, header) : []) {
    if (answerFor(saved, key) === undefined) declared[key] = 'deny';
  }
  const kept = current && storedState(saved, SELF_KEY) === undefined ? withKeptSelf(declared, current, header) : declared;
  return withDeclared(merged, withKeptSelf(kept, saved, header));
}

// Whether two rows give a script the same permissions.
export function sameConnect(a: ConnectGrants, b: ConnectGrants, header: ParsedHeader | null): boolean {
  const list = (g: ConnectGrants): string => {
    const named = namedStates(g, header);
    return JSON.stringify([
      allSitesState(g),
      [...new Set([...named.keys(), ...g.hosts, ...(g.denied ?? [])])].sort()
        .map((site) => [site, named.get(site) ?? null, answerFor(g, site) ?? null]),
    ]);
  };
  return list(a) === list(b);
}
