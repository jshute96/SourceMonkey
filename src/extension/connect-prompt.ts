// The connection prompt, worker side: what happens when a script's
// `GM_xmlhttpRequest` goes to a host its permissions say to ask about
// (`connect-permissions.ts`).
//
// - A small popup window (`connect-prompt.html`) asks: allow this host,
//   allow all sites, or deny. A window of the extension's own, rather
//   than something drawn in the page, so the page can neither fake nor
//   click it.
// - One window per (script, host). Requests that arrive while it is up
//   wait on the same answer, rather than each opening another.
// - A request sent just after a click or Enter reopens a window
//   that has been up a while and isn't focused: it may be hidden, or on
//   another desktop, and the click would seem to do nothing
//   (`reshowPrompt`). A newer window is raised instead.
// - Each request waits `CONNECT_PROMPT_WAIT_MS` at most, then fails.
//   The limit sits under the page's own 5-minute give-up
//   (`XHR_PAGE_SIDE_TTL_MS`), so the request fails with a message that
//   says why rather than as silence.
// - A prompt with no request left waiting on it (timed out, aborted, or
//   its tab closed) closes. Otherwise it would stay up asking about
//   nothing, and its pings would keep the worker running.
// - At most `MAX_PROMPTS_PER_SCRIPT` windows are open for one script; a
//   request for another site fails at once. A script looping over many
//   hosts would otherwise bury the user in windows.
// - Cancel, or closing the window, refuses just the requests waiting
//   on it and keeps nothing, so the next request asks again.
// - The answer travels with the script id and host, so it is saved even
//   when the worker restarted in between and lost track of the window.
//
// sm-dev sees each prompt (`connect-prompt` events) and can answer it
// (`answerConnectPrompt`), since an agent can't click the window.

import {
  allowAllConnectSites, CONNECT_PROMPT_PAGE, getConnectGrants, setConnectHost, type ConnectChoice,
} from './connect-grants.js';
import { connectState } from './connect-permissions.js';
import { getScriptMeta, type ScriptMeta } from './script-store.js';
import { appendScriptLog } from './script-log.js';
import { emitSmDevEvent } from './sm-dev-link.js';

export const CONNECT_PROMPT_WAIT_MS = 4 * 60 * 1000;

// How long a prompt window stays put before a request sent just after a
// click or Enter may reopen it. Keeps a click that sends many requests,
// or a loop on a page in use, from opening window after window.
const RESHOW_AFTER_MS = 5000;

export interface ConnectRequestInfo {
  scriptId: string;
  scriptName: string;
  host: string;
  // The host of the page that made the request, which `self` covers.
  pageHost?: string;
  // The request's URL and method, shown in the prompt's tooltip.
  url: string;
  method: string;
  // The tab of the page that made the request, and its document: a
  // request a standing denial refuses is logged once per site for each
  // page the script runs on.
  tabId: number;
  documentId?: string;
  // The user had just clicked, pressed Enter or used a menu command when
  // the script sent this. Only the page's word for it, which is fine for
  // what it decides: whether a waiting prompt is reopened.
  userAction?: boolean;
  // The request's abort: the script's `abort()`, or its tab closing.
  signal?: AbortSignal;
}

interface Pending {
  promptId: string;
  scriptId: string;
  host: string;
  tabId: number;
  windowId: number | null;
  // When its window was last opened.
  openedAt: number;
  // It is being brought back (`reshowPrompt`).
  reshowing: boolean;
  // The request the window shows.
  info: ConnectRequestInfo;
  waiters: Set<(outcome: ConnectOutcome) => void>;
}

// `unanswered`: the prompt got no answer in time. `failed`: it couldn't
// be shown, with Chrome's reason.
// `canceled`: the user canceled the prompt (or closed it).
// `aborted`: the request was aborted while it waited.
// `too-many`: the script already has `MAX_PROMPTS_PER_SCRIPT` open.
export type ConnectOutcome = 'allow' | 'deny' | 'canceled' | 'unanswered' | 'aborted' | 'too-many' | { failed: string };

export const MAX_PROMPTS_PER_SCRIPT = 3;

const pending = new Map<string, Pending>();
let nextPromptId = 1;

function pendingKey(scriptId: string, host: string): string {
  return `${scriptId}\n${host}`;
}

// Whether a request the script's permissions ask about may go: the
// answer the user gives the prompt this opens (or one already open for
// this host).
export async function askConnect(info: ConnectRequestInfo): Promise<ConnectOutcome> {
  if (info.signal?.aborted) return 'aborted';
  const key = pendingKey(info.scriptId, info.host);
  let entry = pending.get(key);
  if (!entry) {
    const open = [...pending.values()].filter((p) => p.scriptId === info.scriptId);
    if (open.length >= MAX_PROMPTS_PER_SCRIPT) {
      // This request fails, but if the open prompts are all hidden, the
      // user needs to see one to get any further.
      if (info.userAction) {
        const newest = open.reduce((a, b) => (b.openedAt > a.openedAt ? b : a));
        void reshowPrompt(newest, newest.info, info.tabId);
      }
      return 'too-many';
    }
    entry = {
      promptId: `cp${nextPromptId++}-${Math.random().toString(36).slice(2, 8)}`,
      scriptId: info.scriptId,
      host: info.host,
      tabId: info.tabId,
      windowId: null,
      openedAt: Date.now(),
      reshowing: false,
      info,
      waiters: new Set(),
    };
    pending.set(key, entry);
    const opened = entry;
    void openPromptWindow(opened, info, info.tabId).then((windowId) => {
      // Answered (by sm-dev) before the window was even up.
      if (pending.get(key) !== opened) closeWindow(windowId);
      else opened.windowId = windowId;
    }, (err) => {
      // No window means no answer can come: fail the requests waiting,
      // and leave nothing behind for the next one to join.
      dropPrompt(opened);
      const failed = err instanceof Error ? err.message : String(err);
      for (const waiter of [...opened.waiters]) waiter({ failed });
    });
    emitSmDevEvent({
      kind: 'connect-prompt', op: 'shown', promptId: entry.promptId, scriptId: info.scriptId,
      tabId: info.tabId, host: info.host, url: info.url, method: info.method,
    });
    void appendScriptLog(info.scriptId, {
      level: 'info',
      source: 'gm-xhr',
      tabId: info.tabId,
      message: `Opened permission request window for connection to ${info.host} (${info.method} ${withoutQuery(info.url)})`,
      // sm-dev prints its own line for the prompt, which also says how
      // to answer it.
      fromReport: true,
    }).catch(() => undefined);
  } else if (info.userAction) {
    void reshowPrompt(entry, info, info.tabId);
  }
  const waiting = entry;
  return new Promise((resolve) => {
    const done = (outcome: ConnectOutcome): void => {
      clearTimeout(timer);
      info.signal?.removeEventListener('abort', onAbort);
      waiting.waiters.delete(done);
      resolve(outcome);
      // Given up on rather than answered: the last one out closes it.
      if ((outcome === 'unanswered' || outcome === 'aborted') && waiting.waiters.size === 0) dropPrompt(waiting);
    };
    const onAbort = (): void => done('aborted');
    info.signal?.addEventListener('abort', onAbort);
    const timer = setTimeout(() => done('unanswered'), CONNECT_PROMPT_WAIT_MS);
    waiting.waiters.add(done);
  });
}

// Show a waiting prompt again, by opening a new window for it over
// `tabId`'s and closing the old one. That is surer than raising it: a
// window manager may only flash a window that asks for focus, or leave
// it on another desktop. A window opened too recently for that is
// raised. The requests waiting stay, and to sm-dev it is the same
// prompt.
async function reshowPrompt(entry: Pending, info: ConnectRequestInfo, tabId: number): Promise<void> {
  // Still opening, or another request (from the same click, say) is
  // bringing it back already.
  if (entry.windowId === null || entry.reshowing) return;
  entry.reshowing = true;
  try {
    const old = entry.windowId;
    const window = await chrome.windows.get(old).catch(() => null);
    const stillPending = (): boolean => pending.get(pendingKey(entry.scriptId, entry.host)) === entry;
    if (window?.focused || !stillPending()) return;
    let opened: number | null = null;
    if (Date.now() - entry.openedAt >= RESHOW_AFTER_MS) {
      // Opening it can fail, which leaves the old window to answer.
      opened = await openPromptWindow(entry, info, tabId).catch(() => null);
      // Answered or given up on meanwhile, which closed the old window.
      if (!stillPending()) {
        closeWindow(opened);
        return;
      }
    }
    if (opened === null) {
      await raiseWindow(old, window?.state);
      return;
    }
    // Swapped before the old one closes, so its closing doesn't count as
    // Cancel (`onConnectPromptWindowRemoved`).
    entry.windowId = opened;
    entry.openedAt = Date.now();
    entry.info = info;
    closeWindow(old);
  } finally {
    entry.reshowing = false;
  }
}

// Focusing a minimized window doesn't restore it, so ask for that too.
async function raiseWindow(windowId: number, state: chrome.windows.Window['state']): Promise<void> {
  await chrome.windows.update(windowId, {
    focused: true,
    ...(state === 'minimized' ? { state: 'normal' as const } : {}),
  }).catch(() => undefined);
}

function closeWindow(windowId: number | null): void {
  if (windowId !== null) void chrome.windows.remove(windowId).catch(() => undefined);
}

// Script, document and host of each request a standing denial has
// refused and logged, so a script that retries logs once per site for
// each page it runs on. Kept for the worker's lifetime, and cleared when
// it grows past `LOGGED_DENIALS_MAX`, which at worst logs a repeat.
const loggedDenials = new Set<string>();
const LOGGED_DENIALS_MAX = 1000;

export function logStandingDenial(info: ConnectRequestInfo): void {
  const key = `${info.scriptId}\n${info.documentId ?? `tab ${info.tabId}`}\n${info.host}`;
  if (loggedDenials.has(key)) return;
  if (loggedDenials.size >= LOGGED_DENIALS_MAX) loggedDenials.clear();
  loggedDenials.add(key);
  void appendScriptLog(info.scriptId, {
    level: 'warning',
    source: 'gm-xhr',
    tabId: info.tabId,
    message: `Blocked a request to ${info.host}, which was denied for this script. `
      + "Manage connect permissions on the script's page. Later requests to it from the same page are blocked without a log entry.",
  }).catch(() => undefined);
}

// A URL without its query string or fragment, for the log: those often
// hold keys or session tokens.
function withoutQuery(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url;
  }
}

// Close a prompt nobody is waiting on any more, without an answer.
function dropPrompt(entry: Pending): void {
  const key = pendingKey(entry.scriptId, entry.host);
  if (pending.get(key) !== entry) return;
  pending.delete(key);
  closeWindow(entry.windowId);
  emitSmDevEvent({
    kind: 'connect-prompt', op: 'closed', promptId: entry.promptId, scriptId: entry.scriptId,
    tabId: entry.tabId, host: entry.host,
  });
}

// For tests: close all prompts, and forget which denials were logged.
export function resetConnectPromptsForTests(): void {
  for (const entry of [...pending.values()]) dropPrompt(entry);
  loggedDenials.clear();
}

// For tests: make the prompts waiting look `ms` older, rather than wait
// out `RESHOW_AFTER_MS`.
export function ageConnectPromptsForTests(ms: number): void {
  for (const entry of pending.values()) entry.openedAt -= ms;
}

// Open a window for a prompt, over the window `tabId` is in. Rejects
// when Chrome can't.
async function openPromptWindow(entry: Pending, info: ConnectRequestInfo, tabId: number): Promise<number | null> {
  const params = new URLSearchParams({
    prompt: entry.promptId,
    script: info.scriptId,
    name: info.scriptName,
    host: info.host,
    url: info.url,
    method: info.method,
  });
  const width = 520;
  const height = 350;
  let place: { left?: number; top?: number } = {};
  try {
    const tab = await chrome.tabs.get(tabId);
    const win = await chrome.windows.get(tab.windowId);
    if (win.left !== undefined && win.top !== undefined && win.width !== undefined) {
      // Not clamped at 0: a screen left of the primary one has negative
      // coordinates.
      place = { left: win.left + Math.round((win.width - width) / 2), top: win.top + 80 };
    }
  } catch {
    // Placed where Chrome likes.
  }
  const win = await chrome.windows.create({
    url: chrome.runtime.getURL(`${CONNECT_PROMPT_PAGE}?${params}`),
    type: 'popup',
    width,
    height,
    focused: true,
    ...place,
  });
  return win?.id ?? null;
}

// Give the requests waiting on a prompt their answer, and close it.
function settle(entry: Pending, outcome: ConnectOutcome, answer: ConnectChoice, close = true): void {
  pending.delete(pendingKey(entry.scriptId, entry.host));
  for (const waiter of [...entry.waiters]) waiter(outcome);
  if (close) closeWindow(entry.windowId);
  emitSmDevEvent({
    kind: 'connect-prompt', op: 'answered', promptId: entry.promptId, scriptId: entry.scriptId,
    tabId: entry.tabId, host: entry.host, answer,
  });
}

// Record the user's answer and let the waiting requests go (or fail).
// `promptId` names the prompt answered; the answer is saved by script
// and host whether or not the worker still knows that prompt.
export async function answerConnect(
  scriptId: string,
  host: string,
  choice: ConnectChoice,
  how: 'prompt' | 'closed' | 'sm-dev',
): Promise<void> {
  // By the host's own name, whichever `@connect` site covers it: the
  // prompt asked about this host only.
  const readHeader = async () => (await getScriptMeta(scriptId))?.header;
  const key = pendingKey(scriptId, host);
  if (choice === 'deny' || choice === 'allow') await setConnectHost(scriptId, readHeader, host, choice);
  else if (choice === 'allow-all') {
    // With the prompt gone, its host may be the page's own.
    const asked = pending.get(key);
    await allowAllConnectSites(scriptId, readHeader, host, asked ? asked.info.pageHost : host);
  }
  const entry = pending.get(key);
  if (entry) settle(entry, choice === 'deny' ? 'deny' : choice === 'cancel' ? 'canceled' : 'allow', choice, how !== 'closed');
  if (choice === 'allow-all') {
    // It settles this script's other prompts too, except one about a
    // site that is itself set to Ask.
    const header = await readHeader();
    const grants = await getConnectGrants(scriptId);
    for (const other of [...pending.values()]) {
      if (other.scriptId !== scriptId || !header) continue;
      if (connectState(grants, header, other.host, other.info.pageHost) === 'allow') settle(other, 'allow', choice);
    }
  }
  const where = how === 'sm-dev' ? ' (answered from sm-dev)' : '';
  const message = choice === 'allow-all' ? `Allowed this script to connect to all sites${where}`
    : choice === 'allow' ? `Allowed this script to connect to ${host}${where}`
      : choice === 'once' ? `Allowed this script to connect to ${host} once${where}. The requests waiting on the permission prompt were sent, and the next one asks again.`
        : choice === 'deny' ? `Blocked this script from connecting to ${host}${where}. Manage connect permissions on the script's page.`
          : how === 'closed' ? `The permission prompt about connecting to ${host} was closed, which cancels it. The requests waiting on it were blocked, and the next one asks again.`
            : `Canceled the permission prompt about connecting to ${host}${where}. The requests waiting on it were blocked, and the next one asks again.`;
  await appendScriptLog(scriptId, {
    level: choice === 'deny' || choice === 'cancel' ? 'warning' : 'info',
    source: 'gm-xhr',
    ...(entry ? { tabId: entry.tabId } : {}),
    message,
  }).catch(() => undefined);
}

// The user changed a script's permissions on its page: settle the
// prompts that now have an answer.
export async function settleConnectPrompts(script: ScriptMeta): Promise<void> {
  if (!script.header) return;
  const grants = await getConnectGrants(script.id);
  for (const entry of [...pending.values()]) {
    if (entry.scriptId !== script.id) continue;
    const state = connectState(grants, script.header, entry.host, entry.info.pageHost);
    if (state !== 'ask') settle(entry, state, state);
  }
}

// A prompt window closed. Without an answer first, that cancels it.
export function onConnectPromptWindowRemoved(windowId: number): void {
  for (const entry of pending.values()) {
    if (entry.windowId === windowId) {
      void answerConnect(entry.scriptId, entry.host, 'cancel', 'closed');
      return;
    }
  }
}

// sm-dev's answer to a prompt it was told about. False when no such
// prompt is waiting.
export async function answerConnectPrompt(promptId: string, choice: ConnectChoice): Promise<boolean> {
  for (const entry of pending.values()) {
    if (entry.promptId === promptId) {
      await answerConnect(entry.scriptId, entry.host, choice, 'sm-dev');
      return true;
    }
  }
  return false;
}

// The prompts waiting, for sm-dev to list.
export function pendingConnectPrompts(): { promptId: string; scriptId: string; tabId: number; host: string }[] {
  return [...pending.values()].map(({ promptId, scriptId, tabId, host }) => ({ promptId, scriptId, tabId, host }));
}
