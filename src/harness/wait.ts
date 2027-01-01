// Waiting: the `wait` command, and the settling that it and the waits
// after `start`, loads and actions share.
//
// A tab has settled when nothing sm-dev can see is still
// happening in it. A browser has no signal for "the scripts are done":
// JavaScript runs on events, and a page can keep timers, intervals and
// sockets going for good. So settled is a set of signals all quiet
// together for a short window, counted from when the wait began:
//   - the document has loaded;
//   - each script the document runs whose rules cover the page has
//     reported (started, skipped or thrown);
//   - no `GM_xmlhttpRequest` of its scripts is in flight;
//   - no request of the page's is in flight;
//   - its DOM hasn't changed;
//   - and then its main thread has a moment with nothing to do.
// Requests open over a few seconds are taken for long-lived ones (a
// socket, a stream, a long poll), which would keep a page from ever
// settling. Timers are not waited for: they are set up to run later. A
// short one that matters changes the DOM when it fires, which the
// window catches, since it starts no earlier than the wait.

import { AsyncLocalStorage } from 'node:async_hooks';

import type { Frame, Page } from '@playwright/test';

import type { ConsoleContext, ControlledTab } from './console-commands.js';
import type { HarnessHost } from './host.js';
import type { ParsedArgs } from './command-args.js';
import { MAX_TIMER_SECONDS, TIMEOUT_NEEDS_SECONDS, timeoutSecondsMs } from './command-list.js';
import { MISTAKE_PREFIX, quoted, WAIT_FAILED } from './output-style.js';
import { countOf, pickFrame, refFrameProblem } from './page-commands.js';
import { explainMatch, preparedScriptName } from './prepare.js';
import { ALL_LOG_SOURCES, foundAt, inSources, linesLost, matchedText, parseLogSources, parsePosition, searchedUpTo, streamText, textMatcher, type LogRecord } from './run-logs.js';
import { refProblem } from './snapshot.js';
import { currentTab, dialogWaitingMessage, NO_TABS, pickTab, tabName } from './tab-refs.js';
import * as S from './output-style.js';

// A wait that gave up on a tab stopped on a dialog. Marked up whole, in
// error color, since the dialog's own text goes in as text.
function waitFailedOnDialog(ctx: ConsoleContext, tab: ControlledTab): string {
  return S.SM_DEV_PREFIX + S.asError(S.ui`${WAIT_FAILED.slice(S.SM_DEV_PREFIX.length)}${dialogWaitingMessage(ctx, tab)}`);
}

/** How long every signal must stay quiet. */
const QUIET_MS = 200;
// How long something must keep a page busy, up to the end of a wait
// that times out, to count as what the page does in the background. A
// wait shorter than this learns nothing.
const BACKGROUND_MS = 1000;
// How many paths in one folder make a stream of requests to the folder
// (a live stream's segments) rather than to one path (a poll).
const FOLDER_PATHS = 3;

/** How long a wait lasts before it says what is still busy. */
export const SETTLE_TIMEOUT_MS = 5000;

// A request open this long counts as long-lived.
const LONG_REQUEST_MS = 3000;

// The longest one look into the page may take: a page busy in a long
// script doesn't answer, which counts as busy.
const LOOK_MS = 1000;

const POLL_MS = 50;

// How often `wait selector` looks again, and the longest one look may
// take: a page busy in a long script, or stopped on a dialog, doesn't
// answer.
const SELECTOR_POLL_MS = 100;
const SELECTOR_LOOK_MS = 1000;

// How the replies of the waits with something to match start, so each
// says plainly whether it got it.
const WAIT_DONE = '[sm-dev] Wait done: ';
const LOG_MATCHED = '[sm-dev] Wait matched log line: ';

// ---------- The command's time budget ----------

/**
 * When the running command must be done by, from its
 * `--timeout-seconds`: the limit on the whole command, so each wait in
 * it keeps to what's left (see `budgeted`). Unset without the flag:
 * each wait then takes its own default. A store of its own, as commands
 * can run at once.
 */
const commandDeadline = new AsyncLocalStorage<CommandDeadline>();

/**
 * When a command must be done by, and its `--timeout-seconds` (`ms`),
 * unset for a load's own limit within a command given none.
 */
export interface CommandDeadline {
  at: number;
  ms?: number;
}

/** A deadline `ms` from now, for `inBudget`, or none for no `ms`. */
export function deadlineIn(ms: number | undefined): CommandDeadline | undefined {
  return ms === undefined ? undefined : { at: Date.now() + ms, ms };
}

/** Runs `work` with each wait in it keeping to `deadline` (see `budgeted`). */
export function inBudget<T>(deadline: CommandDeadline | undefined, work: () => T): T {
  return deadline ? commandDeadline.run(deadline, work) : work();
}

/** A wait's limit `ms`, cut to what's left of the command's time. */
export function budgeted(ms: number): number {
  const deadline = commandDeadline.getStore();
  return deadline ? Math.max(1, Math.min(ms, deadline.at - Date.now())) : ms;
}

/**
 * Runs `work` with its waits keeping to `ms` from now, or to the
 * command's own deadline when that is sooner: a page load within a
 * command, whose waits share the load's limit.
 */
export function inLimit<T>(ms: number, work: () => T): T {
  const outer = commandDeadline.getStore();
  const at = Math.min(Date.now() + ms, outer?.at ?? Infinity);
  // Only the command's own `--timeout-seconds` is named in messages:
  // a wait cut short by the load's limit names its own.
  return commandDeadline.run({ at, ms: outer?.ms }, work);
}

/**
 * The limit to name when a wait of `ms` gives up: the command's own
 * `--timeout-seconds` when it was given one, which is what ran out,
 * rather than the part of it the wait had left.
 */
export function shownMs(ms: number): number {
  return commandDeadline.getStore()?.ms ?? ms;
}

// ---------- Settling ----------

const STILL_LOADING = 'the page is still loading';
const JS_BUSY = 'the page\'s JavaScript is busy';

export type SettleOutcome =
  | { settled: true }
  /**
   * Still busy at the deadline: what with, as the message lists it,
   * and what later waits on the page now ignore (see `Background`).
   */
  | { settled: false; busy: string[]; learned?: string[] }
  /** A dialog opened, which stops the page until it is answered. */
  | { settled: false; dialog: true }
  /** The tab closed. */
  | { settled: false; closed: true };

/**
 * What a page does without pause, learned when a wait on it times out:
 * the requests and elements that kept it busy for the wait's last
 * second (`settleTab`). Later waits on the same document don't count
 * those, so a live stream's next segment or a ticking counter doesn't
 * hold up every command. A request to another path, or a change to
 * another element, is still waited for. A new document starts afresh.
 *
 * - `requests` holds paths (`host/v1/poll`) and folders
 *   (`host/v1/segment/`, from `requestPlace`). A folder is learned only
 *   when FOLDER_PATHS of its paths kept the page busy, as a stream's
 *   segments do; a poll learns just its own path.
 * - `<html>`, `<head>` and `<body>` are never learned: a modal or toast
 *   a click appends to `<body>` would go unwaited.
 */
interface Background {
  document: number;
  requests: Set<string>;
  elements: Set<string>;
}
const backgrounds = new WeakMap<object, Background>();

function backgroundOf(tab: ControlledTab): Background {
  const document = tab.link.documentFirstStart();
  let known = backgrounds.get(tab.link);
  if (!known || known.document !== document) {
    known = { document, requests: new Set(), elements: new Set() };
    backgrounds.set(tab.link, known);
  }
  return known;
}

/**
 * Where a request goes, for telling one stream of them apart: its
 * path, as the host and path (`host/v1/segment/abc`), and its folder,
 * the path without its last part (`host/v1/segment/`). Other schemes
 * go by their origin, for both (`blob:https://host`).
 */
export function requestPlace(url: string): { path: string; folder: string } {
  try {
    const u = new URL(url);
    if (!u.protocol.startsWith('http')) {
      const origin = `${u.protocol}${u.origin === 'null' ? '' : u.origin}`;
      return { path: origin, folder: origin };
    }
    const path = `${u.host}${u.pathname}`;
    return { path, folder: path.slice(0, path.lastIndexOf('/') + 1) };
  } catch {
    return { path: url.slice(0, 80), folder: url.slice(0, 80) };
  }
}

// Whether a request is one `known` counts as the page's background.
function inBackground(known: Background | undefined, url: string): boolean {
  if (!known) return false;
  const { path, folder } = requestPlace(url);
  return known.requests.has(path) || known.requests.has(folder);
}

// Elements never learned: `describe` (page-watch.ts) names these
// alone, `body#app` included.
const NEVER_LEARNED = /^(?:html|head|body)(?:[#.][^ ]*)?$/;

/** Waits for `tab` to settle, up to `timeoutMs`. */
export async function settleTab(tab: ControlledTab, host: HarnessHost, timeoutMs = SETTLE_TIMEOUT_MS): Promise<SettleOutcome> {
  timeoutMs = budgeted(timeoutMs);
  const started = Date.now();
  const deadline = started + timeoutMs;
  // Each look bounded by the time left too, so a short timeout holds.
  const look = (): number => Math.max(POLL_MS, Math.min(LOOK_MS, deadline - Date.now()));
  // What the last look found that either got an answer or had its full
  // time. A look the deadline cut short can miss an answer that is only
  // slow, as on a loaded machine, so when it gets none, the look before
  // it says what kept the page busy.
  let lastFull: Busy = { busy: [], requests: [], elements: [] };
  // What kept the page busy during this wait, for a timeout to learn
  // from: when each request folder and element first and last did, and
  // the paths seen in each folder. Started again if the document
  // changes mid-wait.
  const seen = new Map<string, { first: number; last: number }>();
  const paths = new Map<string, Set<string>>();
  let document = tab.link.documentFirstStart();
  const note = (key: string, now: number): void => {
    const was = seen.get(key);
    if (was) was.last = now;
    else seen.set(key, { first: now, last: now });
  };
  const lookInto = async (): Promise<Busy> => {
    const lookMs = look();
    const found = await busyWith(tab, host, lookMs, started, backgroundOf(tab));
    const now = Date.now();
    if (tab.link.documentFirstStart() !== document) {
      document = tab.link.documentFirstStart();
      seen.clear();
      paths.clear();
    }
    for (const url of found.requests) {
      const { path, folder } = requestPlace(url);
      note(`r ${folder}`, now);
      if (!paths.has(folder)) paths.set(folder, new Set());
      paths.get(folder)!.add(path);
    }
    for (const element of found.elements) note(`e ${element}`, now);
    if (found.busy[0] !== JS_BUSY || lookMs >= LOOK_MS) lastFull = found;
    else if (lastFull.busy.length > 0) return lastFull;
    return found;
  };
  for (;;) {
    if (tab.page.isClosed()) return { settled: false, closed: true };
    if (tab.dialogs?.current) return { settled: false, dialog: true };
    let found = await lookInto();
    if (found.busy.length === 0) {
      // Last, once the rest is quiet: the main thread free, and nothing
      // changed while it got there. A document that went away meanwhile
      // just makes the next look busy.
      await within(tab.link.idle(look()).catch(() => undefined), look());
      found = await lookInto();
      if (found.busy.length === 0) return { settled: true };
    }
    if (Date.now() >= deadline) {
      if (tab.page.isClosed()) return { settled: false, closed: true };
      // Nothing is learned from a short wait, or a page still loading,
      // whose own load keeps it busy.
      const learning = timeoutMs >= BACKGROUND_MS && !found.busy.includes(STILL_LOADING);
      return { settled: false, busy: found.busy, learned: learning ? learn(tab, seen, paths) : undefined };
    }
    await sleep(Math.min(POLL_MS, Math.max(0, deadline - Date.now())));
  }
}

// Adds what kept `tab` busy for the wait's last second to what its
// document does in the background, and says what that is, for the
// message: kept busy since BACKGROUND_MS before the end, and still
// within half of that.
function learn(tab: ControlledTab, seen: Map<string, { first: number; last: number }>, paths: Map<string, Set<string>>): string[] | undefined {
  const known = backgroundOf(tab);
  const now = Date.now();
  const requests: string[] = [];
  const elements: string[] = [];
  for (const [key, { first, last }] of seen) {
    if (first > now - BACKGROUND_MS || last < now - BACKGROUND_MS / 2) continue;
    const name = key.slice(2);
    if (key.startsWith('e ')) {
      if (!NEVER_LEARNED.test(name) && !known.elements.has(name)) elements.push(name);
      continue;
    }
    const inFolder = [...paths.get(name) ?? []];
    for (const place of inFolder.length >= FOLDER_PATHS ? [name] : inFolder) {
      if (!known.requests.has(place)) requests.push(place);
    }
  }
  for (const r of requests) known.requests.add(r);
  for (const e of elements) known.elements.add(e);
  const said: string[] = [];
  if (requests.length) said.push(`requests to ${listed(requests)}`);
  if (elements.length) said.push(`changes to ${listed(elements)}`);
  return said.length ? said : undefined;
}

// A few items, and a count of the rest.
function listed(items: string[]): string {
  return items.length > 3 ? `${items.slice(0, 3).join(', ')} (and ${items.length - 3} more)` : items.join(', ');
}

// What a look found: the messages, and the URLs of the requests and the
// elements behind them, which a timeout can learn.
interface Busy {
  busy: string[];
  requests: string[];
  elements: string[];
}

/**
 * What still keeps `tab` from counting as settled, each starting with
 * words of ours, lowercase, as the message lists them; empty when
 * nothing does. `started`: when the wait began, which the quiet window
 * can't start before, so what an action sets off a moment later is
 * waited for even on a page that was quiet.
 */
async function busyWith(tab: ControlledTab, host: HarnessHost, lookMs: number, started: number, background?: Background): Promise<Busy> {
  const busy: string[] = [];
  const found: Busy = { busy, requests: [], elements: [] };
  const { link } = tab;
  const activity = await within(link.activity(QUIET_MS).catch(() => null), lookMs);
  if (activity === 'timeout') return { ...found, busy: [JS_BUSY] };
  if (activity === null) return { ...found, busy: tab.page.isClosed() ? [] : ['the page has no document yet'] };
  if (activity.readyState !== 'complete') busy.push(STILL_LOADING);
  // The scripts the document runs report once there; one whose rules
  // don't cover the page may say nothing (as on about:blank), and has
  // nothing to wait for anyway. Reports from the document's first
  // span count, so one the back/forward cache restored, where the
  // scripts don't run again, isn't waited on.
  const url = tab.page.url();
  const scripts = link.scriptsInDocument().filter((s) => s.id && explainMatch(s.matching, url).matches);
  const waiting = host.unreported(link, scripts.map((s) => s.id!), link.documentFirstStart());
  if (waiting.length > 0) {
    busy.push(`scripts not started yet: ${scripts.filter((s) => waiting.includes(s.id!)).map(preparedScriptName).join(', ')}`);
  }
  const now = Date.now();
  const xhrs = host.reports.requests.filter((r) => !r.outcome && host.pageOf(r) === link
    && r.at >= link.documentFirstStart() && now - r.at < LONG_REQUEST_MS);
  if (xhrs.length > 0) busy.push(`${count(xhrs.length, 'GM_xmlhttpRequest')} pending (${urls(xhrs.map((r) => r.url))})`);
  const network = link.network();
  // Requests and changes the page makes in the background don't count.
  const foreground = (url: string): boolean => !inBackground(background, url);
  const pending = network.pending.filter((r) => r.ms < LONG_REQUEST_MS && foreground(r.url));
  const ended = network.ended.filter((r) => r.ms < QUIET_MS && foreground(r.url));
  if (pending.length > 0) busy.push(`${count(pending.length, 'request')} pending (${urls(pending.map((r) => r.url))})`);
  else if (ended.length > 0) busy.push('a request just finished');
  found.requests = [...pending, ...ended].map((r) => r.url);
  if (activity.sinceDom < QUIET_MS) {
    const changed = activity.changed.filter(([element]) => !background?.elements.has(element));
    // A change with no element named (the document's own) counts, as
    // any change did.
    if (changed.length > 0 || activity.changed.length === 0) {
      const shown = changed.length > 0 ? ` (${changed[changed.length - 1][0]})` : '';
      busy.push(`the DOM is still changing${shown}`);
    }
    found.elements = changed.map(([element]) => element);
  }
  // Nothing else to say, but the window hasn't passed since the wait
  // began (only a timeout shorter than the window shows it).
  if (busy.length === 0 && now - started < QUIET_MS) busy.push('the quiet moment it waits for hasn\'t passed yet');
  return found;
}

/** How long a load (`open`, `reload`, the tabs `start` opens) may take, settling included. */
export const LOAD_TIMEOUT_MS = 30_000;

/**
 * A command's `--timeout-seconds` in ms, for each wait it does in place
 * of that wait's default: undefined when not given, null (said why)
 * when not a number of seconds.
 */
export function timeoutFlagMs(flags: Record<string, string | true>, out: (line: string) => void): number | undefined | null {
  const timeout = flags['--timeout-seconds'];
  if (timeout === undefined) return undefined;
  const ms = timeoutSecondsMs(timeout);
  if (ms === null) out(`${MISTAKE_PREFIX}${TIMEOUT_NEEDS_SECONDS}`);
  return ms;
}

// How often a load looks for a page that stopped itself.
const STOPPED_POLL_MS = 100;

/** A navigation whose page didn't start loading in time. */
export class PageNotLoaded extends Error {}

/**
 * Runs a navigation (`page.goto`, `page.reload`), keeping to the
 * command's time (see `budgeted`). Rejects when the page doesn't
 * start loading in time (`PageNotLoaded`), or with the navigation's
 * own error. Then resolves to whether it finished loading in the time
 * left: a page that never fires `load` (an ad that never finishes)
 * still works, so that is for the caller to warn about. A page that
 * stops its own load with `window.stop()` counts as loaded: its
 * readyState goes to complete, but it never fires `load`.
 */
export async function loadPage(
  page: Page, navigate: (opts: { waitUntil: 'commit'; timeout: number }) => Promise<unknown>, timeoutMs = LOAD_TIMEOUT_MS,
): Promise<boolean> {
  timeoutMs = budgeted(timeoutMs);
  const deadline = Date.now() + timeoutMs;
  try {
    await navigate({ waitUntil: 'commit', timeout: timeoutMs });
  } catch (err) {
    if ((err as Error).name === 'TimeoutError') throw new PageNotLoaded(`The page did not start loading within ${seconds(shownMs(timeoutMs))}`);
    throw err;
  }
  let ended = false;
  const load = page.waitForLoadState('load', { timeout: Math.max(1, deadline - Date.now()) }).then(
    () => true,
    (err: Error) => {
      if (err.name === 'TimeoutError') return false;
      throw err;
    },
  ).finally(() => { ended = true; });
  // Reads readyState in a later task than the one that set it, so a
  // load that did fire has run its listeners by then too.
  const stopped = (async () => {
    while (!ended && Date.now() < deadline) {
      if (await page.evaluate(() => document.readyState).catch(() => null) === 'complete') return true;
      await sleep(STOPPED_POLL_MS);
    }
    return false;
  })();
  try {
    return await Promise.race([load, stopped]);
  } finally {
    ended = true;
    load.catch(() => undefined);
  }
}

/**
 * The message when `tab`'s page started loading but didn't finish in
 * time: what it was still waiting on, as `busy` lists it.
 */
export async function notLoadedMessage(tab: ControlledTab, host: HarnessHost, timeoutMs: number): Promise<string> {
  const busy = (await busyWith(tab, host, LOOK_MS, 0)).busy.filter((b) => b !== STILL_LOADING);
  const list = busy.join('; ');
  return `${tabName(tab)} did not finish loading within ${seconds(shownMs(timeoutMs))}${list ? `: ${list.charAt(0).toUpperCase()}${list.slice(1)}` : ''}`;
}

/**
 * The message when `tab` didn't settle in time, as every wait says it,
 * with what later waits on its page now ignore.
 */
export function notSettledMessage(tab: { n: number }, timeoutMs: number, busy: string[], learned?: string[]): string {
  const list = busy.join('; ');
  const ignored = learned?.length ? ` Later waits on this page ignore ${learned.join(' and ')}, since it keeps making them.` : '';
  return `T${tab.n} did not settle within ${seconds(shownMs(timeoutMs))}: ${list.charAt(0).toUpperCase()}${list.slice(1)}${ignored ? `.${ignored}` : ''}`;
}

// ---------- The wait command ----------

/**
 * `wait`: until a tab settles, an element appears or goes, or an output
 * line shows up; or a plain delay. `parsed`: its words, as its syntax
 * reads them (command-args.ts). False when it gave up or was invalid,
 * so a line of several commands stops there.
 */
export async function waitFor(ctx: ConsoleContext, parsed: ParsedArgs): Promise<boolean> {
  const mistake = (text: string): false => {
    ctx.out(`${MISTAKE_PREFIX}${text}`);
    return false;
  };
  const timeout = parsed.flags['--timeout-seconds'];
  const given = timeoutFlagMs(parsed.flags, ctx.out);
  if (given === null) return false;
  const timeoutMs = budgeted(given ?? SETTLE_TIMEOUT_MS);

  if (parsed.form === 'log') return waitForLog(ctx, parsed, timeoutMs);

  // A plain delay. A tab or `all` before it (`wait T2 3s`) is allowed
  // and has no effect: a delay waits the same whichever tab is named.
  // So is --timeout-seconds, which a long delay gets out of habit, as
  // long as it doesn't cut the delay short.
  // A named tab must still exist, so a mistyped one is said.
  const delayWord = parsed.words.length === 2 && parsed.words[0] === 'all' && parsed.tab === undefined
    ? parsed.words[1] : parsed.words.length === 1 ? parsed.words[0] : undefined;
  const delay = delayWord !== undefined ? parseDelay(delayWord) : null;
  if (delay !== null) {
    if (delay > MAX_TIMER_SECONDS * 1000) return mistake(`A delay can be at most ${MAX_TIMER_SECONDS}s`);
    if (given !== undefined && delay > given) return mistake(`The delay ${delayWord} is longer than --timeout-seconds ${timeout}. Give a timeout at least as long, or none.`);
    if (parsed.tab !== undefined && !pickTab(ctx, parsed.tab)) return false;
    await new Promise((resolve) => setTimeout(resolve, delay));
    return true;
  }

  const [word, ...more] = parsed.words;
  if (more.length > 0) {
    // `wait all selector .x`: `all` isn't a tab, so the form wasn't taken.
    if (word === 'all' && (more[0] === 'selector' || more[0] === 'selector-gone')) {
      return mistake(`The wait ${more[0]} command looks in one tab. Name it with ${quoted('--tab T2')}, or leave it out for the current one.`);
    }
    const unitless = word === 'all' && more.length === 1 ? delayWithoutUnit(more[0]) : null;
    if (unitless) return mistake(unitless);
    const valid = word === 'all' || parseDelay(word) !== null;
    return mistake(`The ${quoted('wait')} command takes a tab, ${quoted('all')}, ${quoted('selector')}, ${quoted('selector-gone')}, ${quoted('log')}, or a delay such as ${quoted('500ms')} or ${quoted('2s')}, not ${quoted(valid ? more.join(' ') : word)}`);
  }

  // The tab, or all of them.
  let tabs: ControlledTab[];
  if (parsed.tab !== undefined) {
    const picked = pickTab(ctx, parsed.tab);
    if (!picked) return false;
    tabs = [picked];
  } else if (word === 'all') {
    tabs = ctx.tabs();
  } else {
    const current = currentTab(ctx);
    tabs = current ? [current] : [];
  }
  if (tabs.length === 0) {
    ctx.out(NO_TABS);
    return false;
  }

  const kind = parsed.form;
  if (kind === 'selector' || kind === 'selector-gone') {
    const selector = parsed.text ?? '';
    if (!selector) return mistake(`The ${quoted(`wait ${kind}`)} command needs a selector, e.g. ${quoted(`wait ${kind} '#results'`)}`);
    const frame = await pickFrame(parsed.flags['--frame'], tabs[0], (line) => ctx.out(`[sm-dev] ${line}`));
    if (frame === null) return false;
    return waitForSelector(ctx, tabs[0], selector, kind === 'selector', timeoutMs, frame);
  }
  if (word === undefined || word === 'all') return waitToSettle(ctx, tabs, timeoutMs);
  const unitless = delayWithoutUnit(word);
  if (unitless) return mistake(unitless);
  return mistake(`The ${quoted('wait')} command takes a tab, ${quoted('all')}, ${quoted('selector')}, ${quoted('selector-gone')}, ${quoted('log')}, or a delay such as ${quoted('500ms')} or ${quoted('2s')}, not ${quoted(word)}`);
}

// `wait [T<n>|all]`: each tab settling, all at once.
async function waitToSettle(ctx: ConsoleContext, tabs: ControlledTab[], timeoutMs: number): Promise<boolean> {
  const started = Date.now();
  const outcomes = await Promise.all(tabs.map((t) => settleTab(t, ctx.host, timeoutMs)));
  let ok = true;
  outcomes.forEach((outcome, i) => {
    if (outcome.settled) return;
    ok = false;
    const t = tabs[i];
    ctx.out('dialog' in outcome ? waitFailedOnDialog(ctx, t)
      : 'closed' in outcome ? `${WAIT_FAILED}${tabName(t)} closed`
        : `[sm-dev] ${notSettledMessage(t, timeoutMs, outcome.busy, outcome.learned)}`);
  });
  if (ok) {
    const took = seconds(Date.now() - started);
    ctx.out(`[sm-dev] ${tabs.length === 1 ? `${tabName(tabs[0])} settled` : 'All tabs settled'} in ${took}`);
  }
  return ok;
}

// `wait selector` / `wait selector-gone`: looks again until it holds.
// Each look is bounded, so the timeout holds, and a dialog that opens
// meanwhile ends the wait rather than stopping it for good.
async function waitForSelector(
  ctx: ConsoleContext, tab: ControlledTab, selector: string, present: boolean, timeoutMs: number, frame?: Frame,
): Promise<boolean> {
  // In an iframe, the frame on its tab: `T1.F3`.
  const name = `${tabName(tab)}${frame ? `.F${tab.link.host.frameIds.number(frame)}` : ''}`;
  // A ref from a snapshot of another page matches nothing, which would
  // pass for gone.
  const problem = await within((async () => await refProblem(tab.page, selector)
    ?? await refFrameProblem(tab.page, selector, frame, tab.link.host.frameIds))().catch(() => null), SELECTOR_LOOK_MS);
  if (typeof problem === 'string' && problem !== 'timeout') {
    ctx.out(`${WAIT_FAILED}${problem}`);
    return false;
  }
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (tab.page.isClosed()) {
      ctx.out(`${WAIT_FAILED}${tabName(tab)} closed`);
      return false;
    }
    if (frame?.isDetached()) {
      ctx.out(`${WAIT_FAILED}${name} has gone from the page`);
      return false;
    }
    if (tab.dialogs?.current) {
      ctx.out(waitFailedOnDialog(ctx, tab));
      return false;
    }
    const count = await within(countOf(tab.page, selector, frame), Math.max(1, Math.min(SELECTOR_LOOK_MS, deadline - Date.now())));
    if (typeof count === 'string' && count !== 'timeout') {
      ctx.out(`${WAIT_FAILED}The selector ${selector} can't be used: ${count}`);
      return false;
    }
    if (typeof count === 'number' && (present ? count > 0 : count === 0)) {
      ctx.out(`${WAIT_DONE}The selector ${selector} ${present ? 'matches' : 'matches nothing'} on ${name}`);
      return true;
    }
    if (Date.now() >= deadline) {
      const limit = seconds(shownMs(timeoutMs));
      ctx.out(`${WAIT_FAILED}The selector ${selector} ${present ? `matched nothing on ${name} within` : `still matched on ${name} after`} ${limit}`);
      return false;
    }
    await sleep(SELECTOR_POLL_MS);
  }
}

// `wait log`: a log line (see run-logs.ts) of the sources asked for (by
// default all of them), with the text or matching the /regex/, logged
// since the previous command began (or since `--since`) or from now on.
// Matched in the form the stream prints it, whole, but for the command
// a dialog opened during (`matchedText`).
async function waitForLog(ctx: ConsoleContext, parsed: ParsedArgs, timeoutMs: number): Promise<boolean> {
  const mistake = (text: string): false => {
    ctx.out(`${MISTAKE_PREFIX}${text}`);
    return false;
  };
  const { flags } = parsed;
  const typed = parsed.text ?? '';
  const flag = flags['--find'];
  if (typed && typeof flag === 'string') return mistake('The `wait log` command takes its text either after `log` or with `--find`, not both');
  const text = typeof flag === 'string' ? flag : typed;
  if (!text) return mistake('The `wait log` command needs the text to look for, e.g. `wait log ready`');
  const logs = ctx.logs;
  if (!logs) {
    ctx.out(`${WAIT_FAILED}This run cannot watch its log`);
    return false;
  }
  const matcher = textMatcher(text, '');
  if ('error' in matcher) return mistake(matcher.error);
  const sources = typeof flags['--log-source'] === 'string' ? parseLogSources(flags['--log-source']) : ALL_LOG_SOURCES;
  if ('error' in sources) return mistake(sources.error as string);
  const given = typeof flags['--since'] === 'string' ? parsePosition(flags['--since']) : undefined;
  if (typeof given === 'object') return mistake(given.error);
  const since = given ?? ctx.previousStart ?? 0;
  // `--tab T2`: only that tab's lines, its frames' included. All tabs'
  // by default, or with `--tab all`.
  const named = parsed.tab !== undefined && parsed.tab.toLowerCase() !== 'all' ? pickTab(ctx, parsed.tab) : undefined;
  if (named === null) return false;
  const fits = (record: LogRecord): boolean => (!named || record.tab === named.n) && inSources(record, sources) && matcher.matches(matchedText(record));
  const found = (record: LogRecord): true => {
    ctx.out(`${LOG_MATCHED}${streamText(record, true)}`);
    ctx.out(foundAt(record.id));
    return true;
  };
  if (given !== undefined) {
    const lost = logs.lostAfter(given);
    if (lost !== undefined) ctx.out(linesLost(lost));
  }
  const earlier = logs.since(since).find(fits);
  if (earlier) return found(earlier);
  const later = await new Promise<LogRecord | null>((resolve) => {
    const timer = setTimeout(() => {
      stop();
      resolve(null);
    }, timeoutMs);
    const stop = logs.watch((record) => {
      if (!fits(record)) return;
      clearTimeout(timer);
      stop();
      resolve(record);
    });
  });
  // Seen as it streamed, if its source streams; said again, so the
  // reply says it was found.
  if (later) return found(later);
  ctx.out(`${WAIT_FAILED}No log line${named ? ` from ${tabName(named)}` : ''} matched ${matcher.shown} within ${seconds(shownMs(timeoutMs))}`);
  ctx.out(searchedUpTo(logs.position()));
  return false;
}

// ---------- Helpers ----------

/**
 * A plain delay as typed, `100ms` or `5s` (`1.5s` too), in milliseconds;
 * null for anything else.
 */
export function parseDelay(text: string): number | null {
  const m = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(text);
  if (!m) return null;
  return Math.round(Number(m[1]) * (m[2] === 's' ? 1000 : 1));
}

// The mistake in a delay given as a bare number (`wait 8000`), or null
// for anything else. Refused rather than read as milliseconds, since
// `wait 5` more likely means seconds.
function delayWithoutUnit(text: string): string | null {
  return /^\d+(?:\.\d+)?$/.test(text) ? `The delay ${quoted(text)} needs a unit: ${quoted(`${text}ms`)} or ${quoted(`${text}s`)}` : null;
}

/** A duration as the messages say it: `5s`, `0.3s`. */
export function seconds(ms: number): string {
  return `${Number((ms / 1000).toFixed(1))}s`;
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

// A few URLs, each shortened to its path, and a count of the rest.
function urls(list: string[]): string {
  const shown = list.slice(0, 3).map((url) => {
    try {
      const u = new URL(url);
      return u.protocol.startsWith('http') ? `${u.pathname}${u.search}`.slice(0, 80) : url.slice(0, 80);
    } catch {
      return url.slice(0, 80);
    }
  });
  return list.length > 3 ? `${shown.join(', ')}, and ${list.length - 3} more` : shown.join(', ');
}

/** `work`'s result, or `timeout` once `ms` has passed. */
export async function within<T>(work: Promise<T>, ms: number): Promise<T | 'timeout'> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
