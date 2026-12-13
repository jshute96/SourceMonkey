// Watching a page the extension runs scripts in: a run's tab, or the
// spec fixture's page. Adds nothing the page or its scripts can see.
//
// - Tracks the page's documents (when each began), for the waits and
//   for ordering the extension's events against navigations
//   (extension-host.ts).
// - Records which scripts the tab runs, for the host's skip reports and
//   the waits; the extension runs them.
// - Reads what `wait` needs (DOM activity, requests in flight), from a
//   CDP-made world of its own, and evaluates `eval` in the page's world
//   or the scripts' (the extension's user-script world).

import type { CDPSession, Frame, Page, Request } from '@playwright/test';

import { returningLastExpression } from './eval-completion.js';
import { FrameSessions, type ContextInfo } from './frame-sessions.js';
import type { HarnessHost, PageLink } from './host.js';
import type { PreparedScript } from './prepare.js';
import type { InjectionWorld } from '../script-world.js';

// The world the activity tracker runs in, created by CDP: its own, so
// neither the page nor the scripts see it.
const WATCH_WORLD = 'sm-dev-watch';

// When the DOM last changed, and where, for `wait` (see wait.ts): a
// MutationObserver from the document's start, in the watch world.
// `recent` keeps when each element last changed, so a wait can tell a
// page's steady background changes (a progress bar) from others.
// - A burst of records names at most RECORDS_NAMED of its elements.
// - Entries older than RECENT_MS go, and past RECENT_LIMIT the oldest
//   go too, so a page changing thousands of elements stays cheap.
const ACTIVITY_KEY = 'sm-dev-activity';
const RECENT_MS = 1000;
const RECORDS_NAMED = 50;
const RECENT_LIMIT = 500;
const ACTIVITY_TRACKER = `(function(){
  if (self !== top) return;
  var key = Symbol.for(${JSON.stringify(ACTIVITY_KEY)});
  if (globalThis[key]) return;
  var state = globalThis[key] = { last: Date.now(), recent: new Map() };
  // An element as \`div#id\`, or \`div.class\` when it has no id (an id
  // stays put while a ticker toggles its classes). One with neither is
  // named under its nearest ancestor that has one (\`div#hud > div\`),
  // up to a few levels, so a bare \`div\` doesn't stand for every one
  // on the page. Empty for a node with no element, the document's own.
  function describe(node) {
    var el = node.nodeType === 1 ? node : node.parentElement;
    var path = '';
    for (var depth = 0; el && depth < 4; depth++, el = el.parentElement) {
      var classes = !el.id && typeof el.className === 'string' && el.className.trim()
        ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '';
      var name = el.localName + (el.id ? '#' + el.id : '') + classes;
      path = path ? name + ' > ' + path : name;
      if (el.id || classes || el === document.body || el === document.documentElement) break;
    }
    return path;
  }
  new MutationObserver(function(records){
    var now = state.last = Date.now();
    var from = Math.max(0, records.length - ${RECORDS_NAMED});
    for (var i = from; i < records.length; i++) {
      var d = describe(records[i].target);
      if (!d) continue;
      state.recent.delete(d);
      state.recent.set(d, now);
    }
    // Oldest first, since each one is moved to the end when it changes.
    for (var [k, t] of state.recent) {
      if (now - t < ${RECENT_MS} && state.recent.size <= ${RECENT_LIMIT}) break;
      state.recent.delete(k);
    }
  }).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
})()`;

/** What `activity` reads from a page, for `wait`. */
export interface PageActivity {
  readyState: string;
  /** Milliseconds since the DOM last changed. */
  sinceDom: number;
  /** Each element changed within the window asked for, newest last, with milliseconds since. */
  changed: [string, number][];
}

/** A request the page has in flight, and for how long. */
export interface PendingRequest {
  url: string;
  ms: number;
}

// Results JSON can't show, printed as the console describes them.
const DESCRIBED = new Set(['node', 'error', 'map', 'set', 'weakmap', 'weakset', 'nodelist', 'htmlcollection', 'regexp', 'date', 'proxy', 'promise', 'generator', 'iterator']);

/** What an expression `evaluate` ran threw, as opposed to evaluate failing. */
export class ScriptThrew extends Error {}

/**
 * A script's own scope, for `eval` in a script: the world it runs in, and
 * where its eval hook is kept there (see src/eval-hook.ts).
 */
export interface ScriptScope {
  world: InjectionWorld;
  key: string;
  id: string;
}

/** `evaluate` found no eval hook for the script: it hasn't run in this document. */
export class NoEvalHook extends Error {}

/** `evaluate` found no document to run in: the page stayed between documents. */
export class NoDocument extends Error {}

// How long `evaluate` waits for a page that is between documents (a
// reload or navigation under way) to have one again.
const DOCUMENT_WAIT_MS = 5000;
// How long `drain` waits for the page to run a timer.
const DRAIN_WAIT_MS = 500;
const BETWEEN_DOCUMENTS = 'The page is between documents (reloading or navigating), so there is none to evaluate in';

// What an expression threw: an Error's description, else the value
// thrown (`throw 'boom'`).
function threw(details: { text: string; exception?: unknown }): ScriptThrew {
  const exception = details.exception as RemoteObject | undefined;
  const thrown = exception?.description ?? (exception && 'value' in exception ? JSON.stringify(exception.value) : details.text);
  return new ScriptThrew(thrown.split('\n')[0]);
}

// A top-level `return` in `eval`'s code: V8's syntax error for it.
// Only as the code compiled, which has no stack trace. One thrown as it
// ran (by an inner `eval("return")`) had its side effects already.
function isIllegalReturn(details: { exception?: unknown; stackTrace?: unknown }): boolean {
  const exception = details.exception as RemoteObject | undefined;
  return !details.stackTrace && exception?.className === 'SyntaxError' && (exception.description ?? '').startsWith('SyntaxError: Illegal return statement');
}

// Code that's only valid as a function body (a top-level `return`, or
// `await`), from the syntax error compiling it as a script gave.
function needsFunctionBody(details: { text: string; exception?: unknown }): boolean {
  const exception = details.exception as RemoteObject | undefined;
  return /Illegal return statement|await is only valid/.test(exception?.description ?? details.text);
}

// The parts of CDP's `Runtime.RemoteObject` that `evaluate` reads.
interface RemoteObject {
  type: string;
  subtype?: string;
  value?: unknown;
  unserializableValue?: string;
  objectId?: string;
  description?: string;
  className?: string;
}

// Where an evaluation runs: a session, and the page's and the scripts'
// worlds in one frame there (null where not set up).
interface EvalContexts {
  cdp: CDPSession;
  page: number | null;
  scripts: number | null;
}

export interface AttachOptions {
  /**
   * The extension's origin (`chrome-extension://<id>`), which names the
   * world its scripts run in, for `eval` in a script.
   */
  watchOnly: { extensionOrigin: string };
}

export interface InjectOptions {
  /**
   * The script runs in the current document too, not only from the
   * next navigation: one the tab already showed when it was set up.
   */
  immediately?: boolean;
}

interface Recorded {
  script: PreparedScript;
  /** When it was recorded, by the host's clock. */
  at: number;
  /** The document it also ran in at once (`immediately`), if any. */
  into?: PageDocument;
}

// One document the main frame showed, and when: `spans` holds each
// stretch of time it was the current one, more than one when the
// back/forward cache restored it.
interface PageDocument {
  url: string;
  spans: [number, number][];
}

// Pages that already have an attachment.
const attached = new WeakSet<Page>();

/**
 * One page watched for a host. Create with `attachPage`, then record the
 * scripts its tab runs with `inject`.
 */
export class PageAttachment implements PageLink {
  private readonly injected = new Map<string, Recorded>();
  private disposing = false;
  private closed = false;
  private mainFrameId = '';
  // The main frame's recent documents by loader id: one restored from
  // the back/forward cache is the same document again.
  private readonly documents = new Map<string, PageDocument>();
  private currentDocument: PageDocument = { url: '', spans: [[0, Infinity]] };
  // Execution contexts by id, to find a world's context in the main frame.
  private readonly contexts = new Map<number, ContextInfo>();
  // Sessions for evaluating in iframes, opened on the first `eval` in one.
  private frameSessions?: Promise<FrameSessions | null>;
  // Requests in flight, by when each started; see `network`.
  private readonly requests = new Map<Request, number>();
  // Requests that ended in the last RECENT_MS, oldest first.
  private recentEnds: { url: string; at: number }[] = [];
  private readonly onRequest = (request: Request): void => { this.requests.set(request, Date.now()); };
  private readonly onRequestEnd = (request: Request): void => {
    if (!this.requests.delete(request)) return;
    const now = Date.now();
    this.recentEnds = this.recentEnds.filter((e) => now - e.at < RECENT_MS);
    this.recentEnds.push({ url: request.url(), at: now });
  };
  private readonly onClose = (): void => {
    this.closed = true;
    this.host.detachPage(this);
  };

  private constructor(
    readonly page: Page,
    readonly host: HarnessHost,
    private readonly cdp: CDPSession,
    private readonly options: AttachOptions,
  ) {}

  static async create(page: Page, host: HarnessHost, options: AttachOptions): Promise<PageAttachment> {
    if (attached.has(page)) throw new Error('This page already has an attachment');
    // Claimed before the first await, so two concurrent attaches can't
    // both pass the check; released if setup fails, so the page can be
    // attached again.
    attached.add(page);
    let cdp: CDPSession | null = null;
    try {
      cdp = await page.context().newCDPSession(page);
      const attachment = new PageAttachment(page, host, cdp, options);
      await attachment.install();
      return attachment;
    } catch (err) {
      attached.delete(page);
      await cdp?.detach().catch(() => undefined);
      throw err;
    }
  }

  private async install(): Promise<void> {
    // Before `Runtime.enable`, which reports the contexts that already exist.
    this.cdp.on('Runtime.executionContextCreated', ({ context }) => {
      const aux = (context.auxData ?? {}) as { frameId?: string; isDefault?: boolean };
      this.contexts.set(context.id, { frameId: aux.frameId ?? '', name: context.name, isDefault: aux.isDefault === true, origin: context.origin });
    });
    this.cdp.on('Runtime.executionContextDestroyed', (ev) => { this.contexts.delete(ev.executionContextId); });
    this.cdp.on('Runtime.executionContextsCleared', () => { this.contexts.clear(); });
    await this.cdp.send('Page.enable');
    await this.cdp.send('Runtime.enable');
    await this.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: ACTIVITY_TRACKER,
      runImmediately: true,
      worldName: WATCH_WORLD,
    });
    // The page's requests in flight, and when the last one ended, for
    // `wait`. Playwright's events cover every frame of the page.
    this.page.on('request', this.onRequest);
    this.page.on('requestfinished', this.onRequestEnd);
    this.page.on('requestfailed', this.onRequestEnd);
    // New documents only. Playwright's `framenavigated` also fires for
    // `pushState` and hash changes, where the scripts are still running
    // from the earlier document and a "skipped" would be false.
    this.cdp.on('Page.frameNavigated', (ev) => {
      if (ev.frame.parentId) return;
      this.enterDocument(ev.frame.loaderId, ev.frame.url);
      this.host.noteNavigation(this, this.injectedScripts());
    });
    const { frameTree } = await this.cdp.send('Page.getFrameTree');
    this.mainFrameId = frameTree.frame.id;
    this.currentDocument.url = frameTree.frame.url;
    this.documents.set(frameTree.frame.loaderId, this.currentDocument);
    this.page.on('close', this.onClose);
    // Closed during the awaits above, before the listener was on: the
    // event has come and gone.
    if (this.page.isClosed()) this.onClose();
  }

  /**
   * When the main frame entered its current document, by the host's
   * clock, as reports are stamped. Changes only when a new document
   * loads, not on a same-document (hash or `pushState`) navigation.
   */
  documentStart(): number {
    return this.currentDocument.spans[this.currentDocument.spans.length - 1][0];
  }

  /**
   * Resolves once the page has run the tasks it already had queued, and
   * the console lines they printed have arrived. A round trip through
   * Playwright's own session, as those lines are, so none comes after
   * it. Then one through the attachment's session, so the events it
   * was sent meanwhile have arrived too. For a
   * command to end after what it set off in the page, such as a menu
   * handler, or a script body, which runs after its start report.
   */
  async drain(): Promise<void> {
    // Bounded: a page with its own scripting off (a CSP `sandbox`) never
    // runs the timer, and has no console lines of its own to wait for.
    await Promise.race([
      this.page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0))).catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, DRAIN_WAIT_MS)),
    ]);
    await this.caughtUp();
  }

  /**
   * Resolves once the events the attachment's session had already been
   * sent have arrived: a navigation's new document. Playwright's own
   * session can run ahead of it.
   */
  async caughtUp(): Promise<void> {
    if (this.closed) return;
    await this.cdp.send('Runtime.evaluate', { expression: '0' }).catch(() => undefined);
  }

  /**
   * Ends the JavaScript running in the page's main thread, for a page
   * stuck in a script that never yields. Sent over this session, which
   * was attached before the page got stuck: Playwright closes a stuck
   * page when a new session attaches to it.
   */
  async stopScript(): Promise<void> {
    if (this.closed) throw new Error('The tab has closed');
    await this.cdp.send('Runtime.terminateExecution');
    // When the script ends on its own first, the termination could stay
    // pending and end the page's next script instead. This expression
    // takes it, whichever way it went.
    await this.cdp.send('Runtime.evaluate', { expression: '0' }).catch(() => undefined);
  }

  // The main frame moved to the document `loaderId` names.
  private enterDocument(loaderId: string, url: string): void {
    const now = Date.now();
    this.currentDocument.spans[this.currentDocument.spans.length - 1][1] = now;
    let doc = this.documents.get(loaderId);
    if (!doc) {
      doc = { url, spans: [] };
      this.documents.set(loaderId, doc);
      // Only the last few: the back/forward cache holds no more.
      for (const key of this.documents.keys()) {
        if (this.documents.size <= 10) break;
        this.documents.delete(key);
      }
    }
    doc.spans.push([now, Infinity]);
    this.currentDocument = doc;
  }

  /**
   * The page's document state and its DOM's last change, for `wait`.
   * Null when there is no document to ask. Can wait on a page busy in
   * a long script, so the caller bounds it.
   */
  async activity(windowMs = RECENT_MS): Promise<PageActivity | null> {
    const contextId = this.contextFor(WATCH_WORLD);
    if (contextId === null || this.closed) return null;
    const { result, exceptionDetails } = await this.cdp.send('Runtime.evaluate', {
      contextId,
      returnByValue: true,
      expression: `(() => {
        const s = globalThis[Symbol.for(${JSON.stringify(ACTIVITY_KEY)})];
        const now = Date.now();
        const changed = s ? [...s.recent].filter(([, t]) => now - t < ${Math.min(windowMs, RECENT_MS)}).map(([k, t]) => [k, now - t]) : [];
        return { readyState: document.readyState, sinceDom: s ? now - s.last : 0, changed };
      })()`,
    });
    if (exceptionDetails) return null;
    return result.value as PageActivity;
  }

  /**
   * Resolves once the page's main thread has a moment with nothing to
   * do (`requestIdleCallback`), or after `maxMs`.
   */
  async idle(maxMs: number): Promise<void> {
    const contextId = this.contextFor(WATCH_WORLD);
    if (contextId === null || this.closed) return;
    await this.cdp.send('Runtime.evaluate', {
      contextId,
      awaitPromise: true,
      expression: `new Promise((resolve) => requestIdleCallback(() => resolve(true), { timeout: ${maxMs} }))`,
    });
  }

  /** The page's requests in flight, and the requests that ended in the last second. */
  network(): { pending: PendingRequest[]; ended: PendingRequest[] } {
    const now = Date.now();
    return {
      pending: [...this.requests].map(([request, at]) => ({ url: request.url(), ms: now - at })),
      ended: this.recentEnds.filter((e) => now - e.at < RECENT_MS).map((e) => ({ url: e.url, ms: now - e.at })),
    };
  }

  // ---------- PageLink ----------

  url(): string {
    return this.page.url();
  }

  // The top frame's context the isolated scripts (`@inject-into
  // content`, `@sandbox DOM`) run in: the extension's user-script world.
  private scriptsContext(): number | null {
    const origin = this.options.watchOnly.extensionOrigin;
    let found: number | null = null;
    for (const [id, info] of this.contexts) {
      if (info.frameId === this.mainFrameId && !info.isDefault && info.origin === origin) found = id;
    }
    return found;
  }

  // The top frame's context for a world: '' is the page's own (MAIN).
  // The newest match, should a stale one linger beside it (Map order is
  // creation order).
  private contextFor(world: string): number | null {
    let found: number | null = null;
    for (const [id, info] of this.contexts) {
      if (info.frameId !== this.mainFrameId) continue;
      if (world === '' ? info.isDefault : info.name === world) found = id;
    }
    return found;
  }

  /**
   * Evaluates `expression` in the main frame, or in `frame` (one of the
   * page's iframes), in the page's own world or one script's own
   * scope, for `eval`. Resolves to the result as a
   * line to print; rejects with a `ScriptThrew` for what the expression
   * threw, a `NoEvalHook` for a script that hasn't run here, a
   * `NoDocument` for a frame that has gone, or an error of the
   * evaluation's own (the page gone, say).
   */
  async evaluate(expression: string, world: 'page' | ScriptScope, documentWaitMs = DOCUMENT_WAIT_MS, frame?: Frame): Promise<string> {
    const at = frame && frame !== this.page.mainFrame() ? await this.frameContexts(frame, documentWaitMs) : await this.topContexts(documentWaitMs);
    if (typeof world === 'object') return this.evaluateInScript(at, expression, world);
    const contextId = at.page;
    // The page context can go again between the wait and here.
    if (contextId === null) throw new NoDocument(BETWEEN_DOCUMENTS);
    const { cdp } = at;
    let { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
      expression, contextId, awaitPromise: true, replMode: true, userGesture: true,
    });
    // Code written as a function body (`return` at the top level) is a
    // syntax error as console input. Nothing ran, so it's safe to run
    // again as an async function's body, whose `return` is the value.
    // The newline keeps a trailing `// comment` off the closing `})`.
    if (exceptionDetails && isIllegalReturn(exceptionDetails)) {
      ({ result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
        expression: `(async () => {\n${expression}\n})()`, contextId, awaitPromise: true, userGesture: true,
      }));
    }
    return this.evaluated(cdp, result, exceptionDetails);
  }

  // The top frame's page and scripts' worlds, once it has a document.
  private async topContexts(documentWaitMs: number): Promise<EvalContexts> {
    await this.documentReady(documentWaitMs);
    return { cdp: this.cdp, page: this.contextFor(''), scripts: this.scriptsContext() };
  }

  /**
   * The CDP target id of an iframe in a process of its own, for a raw
   * CDP client; undefined for one in its parent's (see frame-sessions.ts).
   */
  async frameTargetId(frame: Frame): Promise<string | undefined> {
    this.frameSessions ??= FrameSessions.attach(this.page);
    return (await this.frameSessions)?.targetIdOf(frame);
  }

  /** An iframe's CDP frame id in the session that covers it, if found. */
  async frameCdpId(frame: Frame): Promise<string | undefined> {
    this.frameSessions ??= FrameSessions.attach(this.page);
    return (await (await this.frameSessions)?.locate(frame))?.frameId;
  }

  // An iframe's page and scripts' worlds, through the session of the
  // process it runs in (see frame-sessions.ts), opened the first time.
  // A frame between documents (loading, or just moved to a process of
  // its own) is looked for again until one comes, as for the top frame.
  private async frameContexts(frame: Frame, waitMs: number): Promise<EvalContexts> {
    this.frameSessions ??= FrameSessions.attach(this.page);
    const sessions = await this.frameSessions;
    const deadline = Date.now() + waitMs;
    for (;;) {
      const located = frame.isDetached() ? null : await sessions?.locate(frame);
      if (located) {
        const { session, frameId } = located;
        let page: number | null = null;
        let scripts: number | null = null;
        for (const [id, info] of session.contexts) {
          if (info.frameId !== frameId) continue;
          if (info.isDefault) page = id;
          else if (info.origin === this.options.watchOnly.extensionOrigin) scripts = id;
        }
        if (page !== null) return { cdp: session.cdp, page, scripts };
      }
      if (frame.isDetached() || Date.now() >= deadline) {
        const name = `F${this.host.frameIds.number(frame)}`;
        throw new NoDocument(frame.isDetached() ? `${name} has gone from the page` : `${name} has no document now. It is between pages.`);
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  // A page that is reloading or navigating has no document for a moment,
  // which a site that reloads itself often makes likely. Waits for the
  // next one, and throws `NoDocument` if none comes. The new document's
  // scripts may not have run yet; a world or hook they set up is looked
  // for after this.
  private async documentReady(waitMs: number): Promise<void> {
    if (this.contextFor('') !== null) return;
    const ready = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => finish(false), waitMs);
      const created = (): void => {
        if (this.contextFor('') !== null) finish(true);
      };
      // The tab closing ends the wait; the caller says it closed.
      const closed = (): void => finish(false);
      const finish = (found: boolean): void => {
        clearTimeout(timer);
        this.cdp.off('Runtime.executionContextCreated', created);
        this.page.off('close', closed);
        resolve(found);
      };
      // After the listener install() added, which records the context.
      this.cdp.on('Runtime.executionContextCreated', created);
      this.page.once('close', closed);
    });
    if (!ready) throw new NoDocument(`${BETWEEN_DOCUMENTS}. No new one loaded within ${Number((waitMs / 1000).toFixed(1))} seconds.`);
  }

  // Through the script's eval hook, a direct `eval` in its scope. That
  // isn't console input: `await` and a top-level `return` are syntax
  // errors there. So the code is compiled first (which runs nothing),
  // and code that needs it runs in an async arrow: as its expression
  // when it is one (`await x` gives x, as in the console), else as its
  // body, whose `return` is the value. A body whose last statement is an
  // expression returns that, as the console prints it
  // (`returningLastExpression`).
  //
  // A page-world script's hook `eval`s under the page's Content Security
  // Policy, but within a CDP evaluation, which Chrome exempts from it.
  //
  // A page-world script runs isolated on a page that turns off script in
  // its own world (docs/injection.md#csp-sandbox-pages), so its hook is
  // looked for in the scripts' world too, after its own.
  private async evaluateInScript(at: EvalContexts, expression: string, scope: ScriptScope): Promise<string> {
    const { cdp } = at;
    const hook = `globalThis[${JSON.stringify(scope.key)}]?.[${JSON.stringify(scope.id)}]`;
    const hasHook = async (id: number | null): Promise<boolean> => {
      if (id === null) return false;
      const { result: found } = await cdp.send('Runtime.evaluate', {
        expression: `typeof ${hook} === 'function'`, contextId: id, returnByValue: true,
      });
      return found.value === true;
    };
    const tried = scope.world === 'MAIN' ? [at.page, at.scripts] : [at.scripts];
    let contextId: number | null = null;
    for (const id of tried) {
      if (await hasHook(id)) { contextId = id; break; }
    }
    if (contextId === null) throw new NoEvalHook();
    const { exceptionDetails: compiled } = await cdp.send('Runtime.compileScript', {
      expression, sourceURL: '', persistScript: false, executionContextId: contextId,
    });
    let code = expression;
    if (compiled && needsFunctionBody(compiled)) {
      const asExpression = `(async () => (\n${expression}\n))()`;
      const { exceptionDetails: notExpression } = await cdp.send('Runtime.compileScript', {
        expression: asExpression, sourceURL: '', persistScript: false, executionContextId: contextId,
      });
      code = notExpression
        ? `(async () => {\n${returningLastExpression(expression) ?? expression}\n})()`
        : asExpression;
    }
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
      // Called detached, so its stack frame isn't named `[as <script id>]`.
      expression: `(0, ${hook})(${JSON.stringify(code)})`, contextId, awaitPromise: true, userGesture: true,
    });
    return this.evaluated(cdp, result, exceptionDetails);
  }

  // An evaluation's result as a line to print, or what it threw.
  private async evaluated(cdp: CDPSession, result: RemoteObject, exceptionDetails: { text: string; exception?: unknown } | undefined): Promise<string> {
    if (exceptionDetails) throw threw(exceptionDetails);
    // A promise, as `eval fetch(url).then(...)` gives: what it settles
    // to, where the console would show the promise itself.
    if (result.subtype === 'promise' && result.objectId) {
      const settled = await cdp.send('Runtime.awaitPromise', { promiseObjectId: result.objectId });
      if (settled.exceptionDetails) throw threw(settled.exceptionDetails);
      return this.describe(cdp, settled.result);
    }
    // A promise that isn't the browser's own, as on a page whose zone.js
    // replaces `Promise`: awaited the same, by an `await` in the page.
    // A `then` that can't be read leaves the object as it is.
    if (result.type === 'object' && !result.subtype && result.objectId) {
      const awaited = await cdp.send('Runtime.callFunctionOn', {
        objectId: result.objectId,
        functionDeclaration: `function () {
          let thenable = false;
          try { thenable = typeof this.then === 'function'; } catch {}
          return thenable ? (async () => await this)() : this;
        }`,
        awaitPromise: true,
      }).finally(() => cdp.send('Runtime.releaseObject', { objectId: result.objectId! }).catch(() => undefined));
      if (awaited.exceptionDetails) throw threw(awaited.exceptionDetails);
      return this.describe(cdp, awaited.result);
    }
    return this.describe(cdp, result);
  }

  // A result as `eval` prints it: JSON where it has one, else what
  // DevTools' console would show (an element, a Map, a function).
  private async describe(cdp: CDPSession, result: RemoteObject): Promise<string> {
    if (result.type === 'undefined') return 'undefined';
    if (!result.objectId) return result.unserializableValue ?? JSON.stringify(result.value);
    try {
      if (result.type !== 'object' || (result.subtype && DESCRIBED.has(result.subtype))) return result.description ?? result.type;
      // Elements inside it as the console names them, not `{}`.
      const { result: json } = await cdp.send('Runtime.callFunctionOn', {
        objectId: result.objectId,
        functionDeclaration: `function () {
          return JSON.stringify(this, (key, value) => {
            if (value instanceof Element) {
              const classes = typeof value.className === 'string' && value.className.trim() ? '.' + value.className.trim().split(/\\s+/).join('.') : '';
              return value.localName + (value.id ? '#' + value.id : '') + classes;
            }
            if (value instanceof Node) return value.nodeName;
            if (value instanceof Map) return Object.fromEntries(value);
            if (value instanceof Set) return [...value];
            return value;
          }, 2);
        }`,
        returnByValue: true,
      });
      const text = typeof json.value === 'string' ? json.value : result.description ?? result.type;
      return text.length > 20_000 ? `${text.slice(0, 20_000)}…` : text;
    } catch {
      // Circular, or a getter that throws: what the console would show.
      return result.description ?? result.type;
    } finally {
      await cdp.send('Runtime.releaseObject', { objectId: result.objectId }).catch(() => undefined);
    }
  }

  // ---------- The tab's scripts ----------

  /**
   * Records a script the tab runs. Re-recording the same script
   * replaces it.
   */
  async inject(prepared: PreparedScript, options: InjectOptions = {}): Promise<void> {
    if (!prepared.id) throw new Error(`Cannot record an invalid script: ${prepared.diagnostic}`);
    const id = prepared.id;
    if (this.injected.has(id)) await this.remove(id);
    this.host.addScript(prepared, this);
    this.injected.set(id, { script: prepared, at: Date.now(), into: options.immediately ? this.currentDocument : undefined });
  }

  /** The tab no longer runs a script, from its next navigation. */
  async remove(scriptId: string): Promise<void> {
    if (!this.injected.delete(scriptId)) return;
    this.host.removeScript(scriptId, this);
  }

  injectedScripts(): PreparedScript[] {
    return [...this.injected.values()].map((e) => e.script);
  }

  /**
   * The scripts the current document runs, and so hears from: recorded
   * before it started, or run in it at once. One added later (a `load`
   * into a tab a dialog kept from reloading) waits for the next load.
   */
  scriptsInDocument(): PreparedScript[] {
    const start = this.documentFirstStart();
    return [...this.injected.values()]
      .filter((e) => e.at <= start || e.into === this.currentDocument)
      .map((e) => e.script);
  }

  /**
   * When the main frame first entered its current document. Unlike
   * `documentStart`, the same after the back/forward cache restores it,
   * when its scripts don't run again.
   */
  documentFirstStart(): number {
    return this.currentDocument.spans[0][0];
  }

  /** Stop watching, and drop the CDP session. */
  async dispose(): Promise<void> {
    if (this.disposing) return;
    this.disposing = true;
    this.page.off('request', this.onRequest);
    this.page.off('requestfinished', this.onRequestEnd);
    this.page.off('requestfailed', this.onRequestEnd);
    this.requests.clear();
    for (const id of [...this.injected.keys()]) await this.remove(id);
    this.closed = true;
    this.page.off('close', this.onClose);
    this.host.detachPage(this);
    attached.delete(this.page);
    // A page stopped on a dialog answers nothing until it is closed, so
    // this is not waited on for long; the session goes with the page.
    const frames = this.frameSessions?.then((f) => f?.dispose());
    await Promise.race([
      Promise.all([this.cdp.detach().catch(() => undefined), frames?.catch(() => undefined)]),
      new Promise((r) => setTimeout(r, 1000).unref()),
    ]);
  }
}

// A page's CDP target id, remembered: a page keeps its id for life.
const targetIds = new WeakMap<Page, string>();

/**
 * The page's CDP target id (the `id` in `/json/list`, and what CDP's
 * `Target.*` calls take), or null when it can't be read, as once the
 * page has closed.
 */
export async function targetIdOf(page: Page): Promise<string | null> {
  const known = targetIds.get(page);
  if (known) return known;
  try {
    const session = await page.context().newCDPSession(page);
    try {
      const { targetInfo } = await session.send('Target.getTargetInfo');
      targetIds.set(page, targetInfo.targetId);
      return targetInfo.targetId;
    } finally {
      await session.detach().catch(() => undefined);
    }
  } catch {
    // Closed while being asked.
    return null;
  }
}

export async function attachPage(page: Page, host: HarnessHost, options: AttachOptions): Promise<PageAttachment> {
  return PageAttachment.create(page, host, options);
}
