// Unit tests for a script's connect permissions: which choice decides a
// host, what an update does to them, and what the install page starts with.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allSitesState, connectFromBackup, connectState, connectToBackup, declaredSites, declaredState, formerDenials, grantsAfterUpdate, grantsForUntrusted, grantsFromChoices,
  initialChoices, withAllSitesAllowed, withBackupGrants, withChoices, withSiteState,
} from '../../dist/extension/connect-permissions.js';
import { parseHeader } from '../../dist/userscript-header.js';

const header = (...connect) => parseHeader(`// ==UserScript==
// @name X
// @match https://site.org/*
${connect.map((c) => `// @connect ${c}`).join('\n')}
// ==/UserScript==`);
const NONE = { hosts: [] };

test('declaredSites: one entry per site, without *', () => {
  assert.deepEqual(
    declaredSites(header('Example.com', '*.example.com', '*', 'self', 'https://a.net/x', '*.com', 'com')),
    [
      { key: 'example.com', value: 'Example.com' }, { key: 'self', value: 'self' },
      { key: 'a.net', value: 'https://a.net/x' }, { key: '*.com', value: '*.com' }, { key: 'com', value: 'com' },
    ]);
});

test('connectState: with nothing stored, declared sites are allowed and others asked about', () => {
  const h = header('example.com', 'self', '*');
  assert.equal(connectState(NONE, h, 'api.example.com'), 'allow');
  assert.equal(connectState(NONE, h, 'site.org'), 'allow');
  assert.equal(connectState(NONE, h, 'page.net', 'page.net'), 'allow');
  assert.equal(connectState(NONE, h, 'other.com'), 'ask');
});

test('connectState: a site the stored states do not list is asked about', () => {
  const grants = { hosts: [], declared: { 'example.com': 'allow' } };
  assert.equal(connectState(grants, header('example.com', 'new.net'), 'new.net'), 'ask');
  // Including one named like an object's own property.
  assert.equal(connectState(grants, header('constructor'), 'constructor'), 'ask');
});

test('connectState: the most specific choice wins', () => {
  const h = header('example.com', 'api.example.com');
  const grants = { hosts: ['x.api.example.com'], denyOthers: true, declared: { 'example.com': 'allow', 'api.example.com': 'deny' } };
  assert.equal(connectState(grants, h, 'www.example.com'), 'allow');
  assert.equal(connectState(grants, h, 'api.example.com'), 'deny');
  assert.equal(connectState(grants, h, 'y.api.example.com'), 'deny');
  assert.equal(connectState(grants, h, 'x.api.example.com'), 'allow');
  assert.equal(connectState(grants, h, 'other.com'), 'deny');
  // Ask for a declared site holds even when all other sites are allowed.
  assert.equal(connectState({ hosts: [], allHosts: true, declared: { 'example.com': 'ask' } }, header('example.com'), 'example.com'), 'ask');
});

test('grantsAfterUpdate: a site an update adds starts as Ask', () => {
  const next = grantsAfterUpdate(NONE, header('a.com'), header('a.com', 'b.com'));
  assert.deepEqual(next, { hosts: [], declared: { 'a.com': 'allow', 'b.com': 'ask' } });
  // And stays so through the next update.
  const later = grantsAfterUpdate(next, header('a.com', 'b.com'), header('b.com', 'c.com'));
  assert.deepEqual(later.declared, { 'b.com': 'ask', 'c.com': 'ask' });
});

test('grantsAfterUpdate: a script that declared nothing gets no new site either', () => {
  assert.deepEqual(grantsAfterUpdate(NONE, header(), header('a.com')).declared, { 'a.com': 'ask' });
});

test('grantsAfterUpdate: a removed site is asked about when it comes back, and a denied one stays denied', () => {
  const grants = { hosts: [], declared: { 'a.com': 'allow', 'b.com': 'deny' } };
  const gone = grantsAfterUpdate(grants, header('a.com', 'b.com'), header('c.com'));
  assert.deepEqual(gone.declared, { 'c.com': 'ask', 'b.com': 'deny' });
  assert.deepEqual(formerDenials(gone, header('c.com')), ['b.com']);
  assert.equal(connectState(gone, header('c.com'), 'x.b.com'), 'deny');
  assert.deepEqual(
    grantsAfterUpdate(gone, header('c.com'), header('a.com', 'b.com')).declared, { 'a.com': 'ask', 'b.com': 'deny' });
});

test('grantsAfterUpdate: a broken version in between adds nothing', () => {
  const broken = grantsAfterUpdate(NONE, header('a.com'), null);
  assert.deepEqual(broken.declared, { 'a.com': 'allow' });
  assert.equal(grantsAfterUpdate(broken, null, null), null);
  assert.deepEqual(grantsAfterUpdate(broken, null, header('a.com', 'b.com')).declared, { 'a.com': 'allow', 'b.com': 'ask' });
  assert.deepEqual(grantsAfterUpdate(broken, null, header('a.com')), NONE);
});

test('grantsAfterUpdate: a new script, self, trusted edits and covered sites', () => {
  assert.equal(grantsAfterUpdate(NONE, null, header('a.com')), null);
  assert.deepEqual(grantsAfterUpdate(NONE, header(), header('self')), NONE);
  assert.deepEqual(grantsAfterUpdate(NONE, header(), header('a.com'), true), NONE);
  // An earlier choice for the parent domain or all other sites.
  assert.deepEqual(grantsAfterUpdate(NONE, header('a.com'), header('a.com', 'x.a.com')), NONE);
  assert.equal(grantsAfterUpdate(
    { hosts: [], declared: { 'a.com': 'deny' } }, header('a.com'), header('a.com', 'x.a.com')).declared['x.a.com'], 'deny');
  assert.deepEqual(grantsAfterUpdate({ hosts: [], allHosts: true }, header(), header('b.com')), { hosts: [], allHosts: true });
  // `*.com` is wider than the `com` it had.
  assert.equal(grantsAfterUpdate(NONE, header('com'), header('com', '*.com')).declared['*.com'], 'ask');
});

test('an answer for one host does not cover the wider site an update declares', () => {
  const h = header('a.com');
  const next = grantsAfterUpdate({ hosts: ['a.com'] }, header(), h);
  assert.equal(connectState(next, h, 'a.com'), 'allow');
  assert.equal(connectState(next, h, 'x.a.com'), 'ask');
  assert.equal(declaredState(next, h, 'a.com'), 'allow');
});

test('withSiteState: a declared site, and back to the defaults', () => {
  const h = header('a.com', 'b.com');
  const denied = withSiteState({ hosts: ['a.com'] }, h, 'a.com', 'deny');
  assert.deepEqual(denied, { hosts: [], declared: { 'a.com': 'deny', 'b.com': 'allow' } });
  assert.equal(connectState(denied, h, 'x.a.com'), 'deny');
  assert.deepEqual(withSiteState(denied, h, 'a.com', 'allow'), NONE);
});

test('withSiteState: other hosts and all other sites', () => {
  const h = header();
  const allowed = withSiteState(NONE, h, 'c.com', 'allow');
  assert.deepEqual(allowed, { hosts: ['c.com'] });
  assert.deepEqual(withSiteState(allowed, h, 'c.com', 'deny'), { hosts: [], denied: ['c.com'] });
  assert.deepEqual(withSiteState(allowed, h, 'c.com', 'ask'), NONE);
  const all = withSiteState(allowed, h, null, 'allow');
  assert.equal(allSitesState(all), 'allow');
  assert.equal(allSitesState(withSiteState(all, h, null, 'deny')), 'deny');
  assert.deepEqual(withSiteState(all, h, null, 'ask'), allowed);
});

test('withSiteState: a denial kept from an older version can be cleared or allowed', () => {
  const h = header('c.com');
  const grants = { hosts: [], declared: { 'c.com': 'allow', 'b.com': 'deny' } };
  assert.equal(connectState(withSiteState(grants, h, 'b.com', 'ask'), h, 'b.com'), 'ask');
  assert.equal(connectState(withSiteState(grants, h, 'b.com', 'allow'), h, 'b.com'), 'allow');
});

test('withAllSitesAllowed keeps the settings of single sites', () => {
  const h = header('a.com', 'b.com');
  const before = { hosts: ['c.com'], denied: ['d.com'], declared: { 'a.com': 'ask', 'b.com': 'deny' } };
  assert.deepEqual(withAllSitesAllowed({ ...before, denyOthers: true }, h, 'e.com'), { ...before, allHosts: true });
  // Asked about a site set to Ask: that host is allowed, and no more of it.
  const asked = withAllSitesAllowed(before, h, 'x.a.com');
  assert.deepEqual(asked, { ...before, hosts: ['c.com', 'x.a.com'], allHosts: true });
  assert.equal(connectState(asked, h, 'x.a.com'), 'allow');
  assert.equal(connectState(asked, h, 'a.com'), 'ask');
  // The page's own host, with `self` set to Ask.
  const self = withAllSitesAllowed({ hosts: [], declared: { self: 'ask' } }, header('self'), 'page.net', 'page.net');
  assert.equal(connectState(self, header('self'), 'page.net', 'page.net'), 'allow');
  // Another host, which `self` doesn't cover, needs no entry of its own.
  assert.deepEqual(withAllSitesAllowed({ hosts: [], declared: { self: 'ask' } }, header('self'), 'e.com', 'page.net'),
    { hosts: [], declared: { self: 'ask' }, allHosts: true });
});

test('initialChoices: a script with no installed version has its sites allowed', () => {
  assert.deepEqual(initialChoices(header('a.com', 'self', '*'), []), { sites: [['a.com', 'allow'], ['self', 'allow']], allSites: 'ask' });
});

test('initialChoices: the setting all installed versions agree on, leaving out Ask', () => {
  const one = { header: header('a.com', 'b.com'), grants: { hosts: ['x.net', 'y.net'], allHosts: true } };
  const two = { header: header('a.com', 'b.com'), grants: { hosts: [], denied: ['y.net'], declared: { 'a.com': 'ask', 'b.com': 'deny' } } };
  const choices = initialChoices(header('a.com', 'b.com', 'new.com', 'self'), [two]);
  assert.deepEqual(choices, { sites: [['a.com', 'ask'], ['b.com', 'deny'], ['new.com', 'ask'], ['self', 'allow'], ['y.net', 'deny']], allSites: 'ask' });
  assert.deepEqual(initialChoices(header('a.com', 'b.com'), [one, two]), {
    // They disagree about the undeclared y.net, so all other sites can't be Allow.
    sites: [['a.com', 'allow'], ['b.com', 'ask'], ['x.net', 'allow']], allSites: 'ask',
  });
});

test('initialChoices: a new copy never reaches what an installed version denies', () => {
  const pick = (h, ...versions) => grantsFromChoices(h, initialChoices(h, versions));
  const h = header('a.com');
  // An undeclared host, beside Allow for all other sites.
  const open = { header: h, grants: { hosts: [], denied: ['bad.com'], allHosts: true } };
  assert.deepEqual(pick(h, open), { hosts: [], denied: ['bad.com'], allHosts: true, declared: { 'a.com': 'allow' } });
  // A denied site the file dropped, with its subdomains.
  const dropped = pick(h, { header: header('a.com', 'old.com'), grants: { hosts: [], allHosts: true, declared: { 'a.com': 'allow', 'old.com': 'deny' } } });
  assert.equal(connectState(dropped, h, 'x.old.com'), 'deny');
  // Versions that disagree about a host a declared site covers.
  const split = pick(h, { header: h, grants: { hosts: ['x.a.com'] } }, { header: h, grants: { hosts: [], denied: ['x.a.com'] } });
  assert.equal(connectState(split, h, 'x.a.com'), 'ask');
  assert.equal(allSitesState(pick(h, { header: h, grants: { hosts: [], denyOthers: true } })), 'deny');
});

test('initialChoices: a broken installed version keeps its say', () => {
  const h = header('a.com', 'evil.com', 'new.com');
  const broken = { header: null, grants: { hosts: [], declared: { 'a.com': 'allow', 'evil.com': 'deny' } } };
  assert.deepEqual(initialChoices(h, [broken]).sites, [['a.com', 'allow'], ['evil.com', 'deny'], ['new.com', 'ask']]);
  assert.deepEqual(initialChoices(h, [{ header: null, grants: NONE }]).sites.map(([, s]) => s), ['ask', 'ask', 'ask']);
});

test('a denied self stays denied when an update drops it and another brings it back', () => {
  const both = header('self', 'a.com');
  const without = header('a.com');
  const denied = withSiteState(NONE, both, 'self', 'deny');
  let row = grantsAfterUpdate(denied, both, without);
  assert.deepEqual(formerDenials(row, without), []);
  // Unused while undeclared, and kept by other changes and a backup.
  assert.equal(connectState(row, without, 'site.org'), 'ask');
  row = withSiteState(row, without, 'a.com', 'allow');
  row = withBackupGrants(connectFromBackup(connectToBackup(row, without)), null, without);
  assert.equal(declaredState(grantsAfterUpdate(row, without, both), both, 'self'), 'deny');
});

test('grantsFromChoices: a new install, with a site the file gained since', () => {
  const page = header('a.com', 'b.com');
  const grants = grantsFromChoices(page, { sites: [['a.com', 'allow'], ['b.com', 'deny'], ['c.net', 'allow'], ['d.net', 'ask']], allSites: 'deny' });
  assert.deepEqual(grants, { hosts: ['c.net'], denyOthers: true, declared: { 'a.com': 'allow', 'b.com': 'deny' } });
  const open = grantsFromChoices(page, { sites: [['a.com', 'allow'], ['b.com', 'allow']], allSites: 'ask' });
  assert.deepEqual(grantsAfterUpdate(open, null, page), NONE);
  assert.equal(grantsAfterUpdate(open, null, header('a.com', 'b.com', 'late.com')).declared['late.com'], 'ask');
});

test('withChoices: Allow and Deny replace what a version had, and Ask leaves it', () => {
  const h = header('a.com', 'b.com', 'c.com', 'd.com');
  const had = { hosts: [], denyOthers: true, declared: { 'a.com': 'ask', 'b.com': 'deny', 'c.com': 'allow', 'd.com': 'ask' } };
  const next = withChoices(had, h, {
    sites: [['a.com', 'allow'], ['b.com', 'ask'], ['c.com', 'deny'], ['d.com', 'ask']], allSites: 'ask',
  });
  assert.deepEqual(next, { hosts: [], denyOthers: true, declared: { 'a.com': 'allow', 'b.com': 'deny', 'c.com': 'deny', 'd.com': 'ask' } });
});

test('a trusted collection allows a new site, unless an earlier choice covers it', () => {
  const update = (grants, before, after) => grantsAfterUpdate(grants, header(...before), header(...after), true);
  assert.deepEqual(update(NONE, [], ['a.com']), NONE);
  assert.equal(update({ hosts: [], denyOthers: true }, [], ['a.com']).declared['a.com'], 'deny');
  assert.equal(update({ hosts: [], declared: { 'a.com': 'deny' } }, ['a.com'], ['a.com', 'x.a.com']).declared['x.a.com'], 'deny');
});

test('a trusted collection never allows all sites for @connect *', () => {
  const h = header('a.com', '*');
  const next = grantsAfterUpdate(NONE, header('a.com'), h, true) ?? NONE;
  assert.equal(allSitesState(next), 'ask');
  assert.equal(connectState(next, h, 'other.com'), 'ask');
});

test('a script new to a collection that is not trusted starts with Ask', () => {
  assert.deepEqual(grantsForUntrusted(NONE, header('a.com', 'self')).declared, { 'a.com': 'ask', self: 'allow' });
  assert.deepEqual(grantsForUntrusted(NONE, header()), NONE);
  assert.equal(grantsForUntrusted(NONE, null), null);
});

test('withChoices: a site new to the version stays Ask when the page has it as Ask', () => {
  const h = header('a.com', 'b.com');
  const choices = { sites: [['a.com', 'ask'], ['b.com', 'ask']], allSites: 'ask' };
  assert.deepEqual(withChoices(NONE, h, choices, ['a.com']).declared, { 'a.com': 'allow', 'b.com': 'ask' });
});

test('a backup keeps all permissions', () => {
  const h = header('a.com', 'b.com');
  for (const grants of [
    NONE, { hosts: [], allHosts: true }, { hosts: ['x.net'], denied: ['y.net'], denyOthers: true, declared: { 'a.com': 'ask', 'b.com': 'deny' } },
    { hosts: [], declared: { 'a.com': 'allow', 'b.com': 'allow', 'old.com': 'deny' } },
  ]) {
    const saved = connectFromBackup(JSON.parse(JSON.stringify(connectToBackup(grants, h))));
    assert.deepEqual(withBackupGrants(saved, null, h), grants);
  }
  assert.equal(connectToBackup(NONE, header()), undefined);
  assert.equal(connectFromBackup(undefined), undefined);
  // Anything that isn't a state is left out, and so asks.
  const odd = connectFromBackup({ declared: { 'a.com': 'yes', 'B.com': 'allow' }, hosts: ['x'], other_sites: true });
  assert.deepEqual(withBackupGrants(odd, null, h), { hosts: [], declared: { 'a.com': 'ask', 'b.com': 'allow' } });
  // A site only the installed version has keeps its state.
  assert.equal(withBackupGrants(odd, { hosts: [], declared: { 'c.com': 'deny' } }, header('b.com', 'c.com')).declared['c.com'], 'deny');
});

test('a choice about the x. subdomain does not cover the whole site an update adds', () => {
  for (const [had, added] of [['x.com', '*.com'], ['x.google.com', 'google.com'], ['x.a.com', '*.a.com']]) {
    const next = grantsAfterUpdate(NONE, header(had), header(had, added));
    assert.equal(declaredState(next, header(had, added), declaredSites(header(added))[0].key), 'ask', `${had} then ${added}`);
  }
  // The install page starts from the same rule.
  assert.deepEqual(initialChoices(header('*.com'), [{ header: header('x.com'), grants: NONE }]).sites, [['*.com', 'ask']]);
  // A parent domain does cover it.
  const h = header('*.com', 'a.com');
  assert.equal(grantsAfterUpdate({ hosts: [], declared: { '*.com': 'deny' } }, header('*.com'), h).declared['a.com'], 'deny');
});

test('a host denied in a prompt is denied with its subdomains once an update declares it', () => {
  const h = header('a.com');
  for (const trusted of [true, false]) {
    const next = grantsAfterUpdate({ hosts: [], denied: ['a.com'] }, header(), h, trusted);
    assert.equal(declaredState(next, h, 'a.com'), 'deny');
    assert.equal(connectState(next, h, 'x.a.com'), 'deny');
  }
});

test('a backup keeps answers it does not list, and does not widen them', () => {
  const h = header('a.com');
  // Allowed in a prompt: just that host, before and after.
  const current = { hosts: ['a.com', 'ok.net'], denied: ['bad.com'], declared: { 'a.com': 'ask' } };
  const next = withBackupGrants({ hosts: [], allHosts: true, declared: {} }, current, h);
  assert.equal(connectState(next, h, 'a.com'), 'allow');
  assert.equal(connectState(next, h, 'x.a.com'), 'ask');
  assert.equal(connectState(next, h, 'bad.com'), 'deny');
  assert.equal(connectState(next, h, 'ok.net'), 'allow');
  // What the backup lists replaces them.
  const listed = withBackupGrants({ hosts: ['bad.com'], denied: ['ok.net'], declared: { 'a.com': 'deny' } }, current, h);
  assert.deepEqual(listed, { hosts: ['bad.com'], denied: ['ok.net'], declared: { 'a.com': 'deny' } });
  // A denied site the script no longer declares stays denied.
  const former = withBackupGrants({ hosts: [], allHosts: true, declared: {} }, { hosts: [], declared: { 'old.com': 'deny' } }, h);
  assert.equal(connectState(former, h, 'old.com'), 'deny');
});
