// Unit tests for the `@connect` URL gating module.

import { test } from 'node:test';
import { strict as assert } from 'node:assert';

import {
  parseConnectEntry,
  parseConnectRules,
  hostMatchesRule,
  extractSelfHosts,
  decideConnect as decideWith,
  pageHostOf,
} from '../../dist/gm-connect.js';

// With all of a script's `@connect` rules allowed, and other sites asked
// about. The permissions themselves are in connect-permissions.test.mjs.
function decideConnect(url, rules, selfHosts, pageOrigin) {
  const own = new Set([...selfHosts, pageHostOf(pageOrigin)]);
  return decideWith(url, (host) => (rules.some((r) => hostMatchesRule(host, r, own)) ? 'allow' : 'ask'), pageOrigin);
}

test('parseConnectEntry: lowercases + classifies wildcards / self', () => {
  assert.deepEqual(parseConnectEntry('*'), { kind: 'wildcard' });
  assert.deepEqual(parseConnectEntry('SELF'), { kind: 'self' });
  assert.deepEqual(parseConnectEntry('  *  '), { kind: 'wildcard' });
});

test('parseConnectEntry: bare host', () => {
  assert.deepEqual(parseConnectEntry('Example.COM'), { kind: 'host', host: 'example.com' });
});

test('parseConnectEntry: *.domain subdomain', () => {
  assert.deepEqual(parseConnectEntry('*.example.com'), { kind: 'subdomain', host: 'example.com' });
});

test('parseConnectEntry: scheme-prefixed URL normalizes to host', () => {
  // TM accepts `https://example.com` in @connect; we strip to host.
  assert.deepEqual(parseConnectEntry('https://example.com'), { kind: 'host', host: 'example.com' });
});

test('parseConnectEntry: empty / malformed → null', () => {
  assert.equal(parseConnectEntry(''), null);
  assert.equal(parseConnectEntry('  '), null);
  assert.equal(parseConnectEntry('*.'), null); // empty subdomain
});

test('parseConnectRules: parses every @connect from header, drops empties', () => {
  const header = {
    tags: [
      { tag: 'connect', value: 'example.com' },
      { tag: 'connect', value: '*' },
      { tag: 'connect', value: '' },
      { tag: 'connect', value: '*.api.example.com' },
      { tag: 'match', value: 'https://x/*' },  // not a @connect — skipped
    ],
  };
  const rules = parseConnectRules(header);
  assert.equal(rules.length, 3);
  assert.equal(rules[0].kind, 'host');
  assert.equal(rules[1].kind, 'wildcard');
  assert.equal(rules[2].kind, 'subdomain');
});

test('hostMatchesRule: wildcard matches nothing', () => {
  assert.equal(hostMatchesRule('foo.com', { kind: 'wildcard' }, new Set()), false);
});

test('hostMatchesRule: self matches the script\'s own hosts only', () => {
  const selfHosts = new Set(['example.com']);
  assert.equal(hostMatchesRule('example.com', { kind: 'self' }, selfHosts), true);
  assert.equal(hostMatchesRule('other.com', { kind: 'self' }, selfHosts), false);
});

test('hostMatchesRule: a bare host matches the host AND its subdomains', () => {
  // Tampermonkey documents `@connect example.com` as covering
  // subdomains too.
  const rule = { kind: 'host', host: 'example.com' };
  assert.equal(hostMatchesRule('example.com', rule, new Set()), true);
  assert.equal(hostMatchesRule('api.example.com', rule, new Set()), true);
  assert.equal(hostMatchesRule('a.b.example.com', rule, new Set()), true);
  assert.equal(hostMatchesRule('API.Example.com', rule, new Set()), true);
  assert.equal(hostMatchesRule('other.com', rule, new Set()), false);
  // Whole labels only.
  assert.equal(hostMatchesRule('evilexample.com', rule, new Set()), false);
  assert.equal(hostMatchesRule('example.com.evil.net', rule, new Set()), false);
  // A subdomain rule doesn't cover its parent.
  const sub = { kind: 'host', host: 'api.example.com' };
  assert.equal(hostMatchesRule('example.com', sub, new Set()), false);
  assert.equal(hostMatchesRule('v2.api.example.com', sub, new Set()), true);
});

test('hostMatchesRule: a bare IP or single-label host matches only exactly', () => {
  const none = new Set();
  const ip = { kind: 'host', host: '127.0.0.1' };
  assert.equal(hostMatchesRule('127.0.0.1', ip, none), true);
  assert.equal(hostMatchesRule('1.127.0.0.1', ip, none), false);
  // A partial IP isn't a range.
  assert.equal(hostMatchesRule('127.0.0.1', { kind: 'host', host: '0.0.1' }, none), false);
  assert.equal(hostMatchesRule('[::1]', { kind: 'host', host: '[::1]' }, none), true);
  const local = { kind: 'host', host: 'localhost' };
  assert.equal(hostMatchesRule('localhost', local, none), true);
  assert.equal(hostMatchesRule('a.localhost', local, none), false);
  // A bare TLD isn't a wildcard.
  assert.equal(hostMatchesRule('example.com', { kind: 'host', host: 'com' }, none), false);
});

test('hostMatchesRule: subdomain matches the host AND any subdomain', () => {
  const rule = { kind: 'subdomain', host: 'example.com' };
  assert.equal(hostMatchesRule('example.com', rule, new Set()), true);
  assert.equal(hostMatchesRule('api.example.com', rule, new Set()), true);
  assert.equal(hostMatchesRule('foo.bar.example.com', rule, new Set()), true);
  // The host BEFORE the dot must actually be a subdomain — `notexample.com`
  // shouldn't match `*.example.com`.
  assert.equal(hostMatchesRule('notexample.com', rule, new Set()), false);
});

test('extractSelfHosts: pulls hostnames from @match and @include globs', () => {
  const header = {
    tags: [
      { tag: 'match', value: 'https://example.com/*' },
      { tag: 'match', value: 'https://*.foo.com/*' },
      { tag: 'include', value: '*://bar.com/path/*' },
      { tag: 'match', value: '<all_urls>' },  // skipped
      { tag: 'include', value: '/regex/' },   // skipped (regex literal)
    ],
  };
  const hosts = extractSelfHosts(header);
  // `*.foo.com` contributes `foo.com` as the self-host.
  assert.deepEqual([...hosts].sort(), ['bar.com', 'example.com', 'foo.com']);
});

const ALLOW = { verdict: 'allow' };
const ask = (host) => ({ verdict: 'ask', host });

test('decideConnect: no @connect asks about any http(s) host', () => {
  assert.deepEqual(decideConnect('https://example.com/x', [], new Set()), ask('example.com'));
  assert.deepEqual(decideConnect('http://API.Example.com:8080/x', [], new Set()), ask('api.example.com'));
});

test('decideConnect: wildcard is ignored, and the rules beside it still apply', () => {
  const rules = [{ kind: 'wildcard' }, { kind: 'host', host: 'example.com' }];
  assert.deepEqual(decideConnect('https://anything.com/x', rules, new Set()), ask('anything.com'));
  assert.deepEqual(decideConnect('https://example.com/x', rules, new Set()), ALLOW);
});

test('decideConnect: a data: URL is allowed whatever the rules', () => {
  assert.deepEqual(decideConnect('data:text/plain,hi', [], new Set()), ALLOW);
  assert.deepEqual(decideConnect('DATA:text/plain,hi', [{ kind: 'host', host: 'example.com' }], new Set()), ALLOW);
});

test('decideConnect: bare host matches it and its subdomains, and asks about others', () => {
  const rules = [{ kind: 'host', host: 'example.com' }];
  assert.deepEqual(decideConnect('https://example.com/x', rules, new Set()), ALLOW);
  assert.deepEqual(decideConnect('https://api.example.com/x', rules, new Set()), ALLOW);
  assert.deepEqual(decideConnect('https://evilexample.com/x', rules, new Set()), ask('evilexample.com'));
});

test('decideConnect: an unparseable URL is invalid, not a denial', () => {
  const r = decideConnect('not-a-url', [{ kind: 'wildcard' }], new Set());
  assert.equal(r.verdict, 'invalid');
  assert.match(r.reason, /not a valid URL/);
});

test('decideConnect: a file: URL is refused whatever the rules', () => {
  const refused = { verdict: 'local-file' };
  const wildcard = [{ kind: 'wildcard' }];
  assert.deepEqual(decideConnect('file:///etc/passwd', [], new Set()), refused);
  assert.deepEqual(decideConnect('file:///etc/passwd', wildcard, new Set()), refused);
  assert.deepEqual(decideConnect('FILE:///etc/passwd', wildcard, new Set()), refused);
  // One with a host, which a host rule would otherwise match.
  assert.deepEqual(decideConnect('file://server/x', [{ kind: 'host', host: 'server' }], new Set()), refused);
  // From a file: page too: Chrome gives every local file the bare
  // `file://` origin, so "own origin" would be the whole disk.
  assert.deepEqual(decideConnect('file:///home/me/secret.txt', wildcard, new Set(), 'file://'), refused);
});

test('decideConnect: another kind of URL is unsupported, whatever the rules', () => {
  const rules = [{ kind: 'wildcard' }, { kind: 'host', host: 'example.com' }];
  assert.deepEqual(decideConnect('ws://example.com/socket', rules, new Set()), { verdict: 'unsupported', scheme: 'ws:' });
  assert.deepEqual(
    decideConnect('blob:https://example.com/123', rules, new Set(), 'https://example.com'),
    { verdict: 'unsupported', scheme: 'blob:' });
});

test('decideConnect: self covers the script\'s own hosts and the page\'s host', () => {
  const selfHosts = new Set(['example.com']);
  const self = [{ kind: 'self' }];
  assert.deepEqual(decideConnect('https://example.com/x', self, selfHosts), ALLOW);
  assert.deepEqual(decideConnect('https://other.com/x', self, selfHosts), ask('other.com'));
  // Another port of the page's host: not its origin, but `self`.
  assert.deepEqual(decideConnect('https://page.org:444/x', self, selfHosts, 'https://page.org'), ALLOW);
  assert.deepEqual(decideConnect('https://page.org:444/x', [], selfHosts, 'https://page.org'), ask('page.org'));
});

test('decideConnect: the page\'s own origin is allowed whatever the rules', () => {
  const rules = [{ kind: 'host', host: 'api.example.com' }];
  assert.deepEqual(decideConnect('https://site.org/data', rules, new Set(), 'https://site.org'), ALLOW);
  assert.deepEqual(decideConnect('https://site.org/data', [], new Set(), 'https://site.org'), ALLOW);
  // Exact origin: another scheme or port is cross-origin.
  assert.deepEqual(decideConnect('http://site.org/data', [], new Set(), 'https://site.org'), ask('site.org'));
  assert.deepEqual(decideConnect('https://site.org:8443/data', [], new Set(), 'https://site.org'), ask('site.org'));
});

test('decideConnect: a denied host is refused, except as the page\'s own origin', () => {
  const deny = () => 'deny';
  assert.deepEqual(decideWith('https://example.com/x', deny), { verdict: 'deny', host: 'example.com' });
  assert.deepEqual(decideWith('https://example.com/x', deny, 'https://example.com'), ALLOW);
  assert.deepEqual(decideWith('data:text/plain,hi', deny), ALLOW);
});

test('decideConnect: a trailing dot names the same host', () => {
  const states = (host) => (host === 'bad.com' ? 'deny' : 'allow');
  assert.deepEqual(decideWith('https://bad.com./x', states), { verdict: 'deny', host: 'bad.com' });
  assert.deepEqual(decideConnect('https://example.com./x', [{ kind: 'host', host: 'example.com' }], new Set()), ALLOW);
  assert.deepEqual(parseConnectEntry('example.com.'), { kind: 'host', host: 'example.com' });
});
