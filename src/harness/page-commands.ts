// The typed commands that act on a tab's page directly: drive it
// (click, hover, type, key, eval), look at it (snapshot, screenshot,
// savehtml, probe), and send it raw CDP calls (cdp). console-commands.ts
// picks the tab and hands the rest of the line here.
//
// Built on the run's own Playwright connection to its tabs: real input
// events (scrolled into view, the page sees them as a person's), key
// names as Playwright spells them (`Shift+ArrowRight`), and the
// accessibility tree as text. Actions wait for the page to settle (wait.ts)
// before returning, so the next command sees what the last one did.

import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { CDPSession, ElementHandle, Frame, Locator, Page, PageScreenshotOptions, Request } from '@playwright/test';

import type { ParsedArgs } from './command-args.js';
import { PART_LIMIT, PROBE_MAX } from './command-list.js';
import type { ControlledTab } from './console-commands.js';
import { NoDocument, NoEvalHook, ScriptThrew, type ScriptScope } from './page-watch.js';
import { jsonResult, type ProbeData } from './json-output.js';
import { readInputFile, writeProblem } from './input-file.js';
import { budgeted, shownMs, notSettledMessage, seconds, SETTLE_TIMEOUT_MS, settleTab, timeoutFlagMs } from './wait.js';
import { savePageHtml } from './save-html.js';
import { shownPath } from './prepare.js';
import { findFrame, frameNodes, parseFrameRef, type FrameIds } from './frames.js';
import { asError, cmd, code, ERROR_PREFIX, escapeMarkup, heading, id as idRole, MARKUP, message, name as nameRole, quoted, stripAnsi, ui, url } from './output-style.js';
import { documentOf, locate, named, noteRefs, onScreen, probeMatches, refOf, refProblem, refsOf, tidy, treeParts, withoutDocument } from './snapshot.js';

export const PAGE_COMMANDS = new Set(['click', 'hover', 'type', 'key', 'eval', 'snapshot', 'screenshot', 'savehtml', 'probe', 'cdp']);

// How long an action waits for its element. Settling after it has its
// own limit (wait.ts).
const ACTION_TIMEOUT_MS = 5000;
// How long a whole-page screenshot waits for the browser to capture it.
const SCREENSHOT_TIMEOUT_MS = 5000;
// How long a quick look into the page waits for an answer.
const CHECK_TIMEOUT_MS = 1000;
// How long each `cdp` call waits for its reply.
const CDP_TIMEOUT_MS = 10_000;
// A CDP method name, `Domain.method`, which starts each `cdp` call.
const CDP_METHOD = /^[A-Za-z]+\.[A-Za-z]+$/;

/**
 * A quick yes/no from the page, false when it doesn't answer in time:
 * a page stopped by a dialog or busy in a long script never does.
 */
export function pageSays(page: Page, check: () => boolean): Promise<boolean> {
  const answer = page.evaluate(check).catch(() => false);
  const timeout = new Promise<boolean>((r) => setTimeout(() => r(false), CHECK_TIMEOUT_MS).unref());
  return Promise.race([answer, timeout]);
}

// The keys `click --modifiers` can hold, as Playwright names them.
const MODIFIERS = ['Alt', 'Control', 'ControlOrMeta', 'Meta', 'Shift'] as const;

/**
 * A page command's arguments, read by its syntax (command-args.ts), the
 * tab already taken from them. `userscripts`: the ones running in the
 * tab's page now, as a saved file's header names them
 * (`userscriptLabel`).
 */
export interface PageInput extends ParsedArgs {
  userscripts: string[];
  /** Where `eval` runs, resolved from its flags (see `EvalIn`). */
  evalIn?: EvalIn;
  /** Print the result as JSON (`--json`), for the commands with a JSON form. */
  json?: boolean;
}

/**
 * Where `eval` runs: a script's own scope, with its name for messages
 * and whether a missing scope falls back to the page (a bare `eval`) or
 * is a failure (`--script`); or the page (`--page`, or no run script
 * selected).
 */
export type EvalIn = { scope: ScriptScope | null; name: string; inPageIfMissing: boolean; manager?: string } | 'page';

// Image types `screenshot` can write, by the file's extension.
const IMAGE_FILE = /\.(png|jpe?g)$/i;

// Longer eval results are cut, so one huge value (a `data:` URL, a
// page's HTML) doesn't flood the output. `--out` writes it all.
const EVAL_SHOWN_CHARS = 10_000;

function shortEvalResult(text: string): string {
  if (text.length <= EVAL_SHOWN_CHARS) return text;
  // Not ending on the first half of a surrogate pair, so an emoji isn't
  // cut in half. Sliced, not split into code points, since the text can
  // be megabytes.
  const end = /[\uD800-\uDBFF]/.test(text[EVAL_SHOWN_CHARS - 1]) ? EVAL_SHOWN_CHARS - 1 : EVAL_SHOWN_CHARS;
  return ui`${text.slice(0, end)}... (${text.length} chars; ${cmd('eval --out FILE')} writes it all)`;
}

/**
 * Runs one of `PAGE_COMMANDS` on `tab`. Reports through `out`, and
 * resolves once the command and what it set off are done, or once a
 * dialog it opened is waiting for an answer: the page stops until then,
 * and `dialog accept` can't run while this does. False when it
 * failed (no element, a timeout, an expression that threw), so a line
 * of several commands stops there. A mistake in how it was typed is an
 * `ERROR:` line, which stops the line too.
 */
export async function runPageCommand(
  command: string, input: PageInput, tab: ControlledTab, out: (line: string) => void, cwd = process.cwd(),
): Promise<boolean | void> {
  const say = (line: string): void => out(`[sm-dev] ${line}`);
  // A mistake in the command: `[sm-dev] ERROR: ...`, which ends it with exit code 2.
  const sayMistake = (text: string): void => say(`${ERROR_PREFIX}${text}`);
  const { page } = tab;
  // Each wait's limit: its default, or with `--timeout-seconds`, what's
  // left of the command's time (see `budgeted`).
  const given = timeoutFlagMs(input.flags, out);
  if (given === null) return false;
  const within = (defaultMs: number): number => budgeted(given ?? defaultMs);
  // `--frame F2`: the iframe the selector or expression is for.
  const frame = await pickFrame(input.flags['--frame'], tab, say);
  if (frame === null) return false;
  // After a selector in what a command says it did, marked up.
  const frameShown = frame ? idRole(`F${tab.link.host.frameIds.number(frame)}`) : '';
  const inFrame = frame ? ui` in ${frameShown}` : '';
  // Each action's wait gets what's left when it starts.
  const actionMs = (): number => within(ACTION_TIMEOUT_MS);
  // A file it names, from `cwd`, and as said back.
  const file = (name: string): string => path.resolve(cwd, name);
  const shown = (name: string): string => shownPath(file(name), cwd);
  // `work`, or false as soon as a dialog opens during it. A dialog stops
  // the page, so `work` would wait on it for good. The tracker says
  // what opened; the command just stops waiting.
  // The dialog that just opened, by id: `dialog T1.2`.
  const opened = (): string => {
    const d = tab.dialogs?.newest();
    return d ? `dialog ${d.id}` : 'a dialog';
  };
  const done = async (work: Promise<unknown>): Promise<boolean> => {
    const finished = work.then(() => true);
    // What `work` still does after a dialog is its own affair.
    finished.catch(() => undefined);
    if (!tab.dialogs) return finished;
    return !await tab.dialogs.untilDialog(finished.then(() => false));
  };
  // An action, then the page settling (see wait.ts), each stopping at
  // a dialog. `what` is markup. A page that doesn't settle in time says why, and the
  // action still counts as done.
  const act = async (work: Promise<unknown>, what: string): Promise<void> => {
    if (!await done(work)) {
      say(ui`${what}. It opened ${opened()}, which is waiting for an answer.`);
      return;
    }
    if (input.flags['--nowait']) {
      say(what);
      return;
    }
    const settleMs = within(SETTLE_TIMEOUT_MS);
    const settled = await settleTab(tab, tab.link.host, settleMs);
    if (!settled.settled && 'dialog' in settled) {
      say(ui`${what}. The page opened ${opened()}, which is waiting for an answer.`);
      return;
    }
    say(what);
    if (!settled.settled && 'busy' in settled) say(notSettledMessage(tab, settleMs, settled.busy, settled.learned));
  };
  try {
    switch (command) {
      case 'eval': {
        // Its JavaScript: the rest of the line as typed, its quotes its
        // own unless they wrap all of it (`eval 'document.title'`, quoted
        // as for a shell), or a block's lines, or a file's.
        const evalIn = input.evalIn ?? 'page';
        const from = input.flags['--file'];
        let expression = [input.text, input.block].filter((part) => part).join('\n');
        if (typeof from === 'string') {
          if (expression) {
            sayMistake('The `eval` command takes JavaScript or `--file`, not both');
            return;
          }
          try {
            expression = readInputFile(file(from), shown(from));
          } catch (err) {
            sayMistake(`${(err as Error).message}`);
            return;
          }
        }
        if (!expression) {
          sayMistake('The `eval` command needs an expression, e.g. `eval document.title`');
          return;
        }
        let result = '';
        // Why a script has no scope to reach here: not in the extension
        // at all (it failed to install), or not run in this document.
        // Under another manager (`manager`, its label), which reports
        // nothing, sm-dev can't tell which.
        // Marked up.
        const noScope = typeof evalIn !== 'object' ? ''
          : evalIn.manager && evalIn.scope ? ui`sm-dev couldn't reach the scope of ${nameRole(evalIn.name)} under ${evalIn.manager}`
          : ui`${nameRole(evalIn.name)} ${evalIn.scope ? ui`hasn't run ${frame ? ui`in ${frameShown}` : 'on this page'}` : 'isn\'t installed in the extension'}`;
        // A bare `eval` whose script has no scope runs its code in the
        // page, as said. With `--script` the script was asked for, so
        // that's a failure.
        // With --timeout-seconds, what's left of it: how long to wait for
        // a document, on a page between them.
        const documentMs = (): number | undefined => (given === undefined ? undefined : budgeted(given));
        const evaluate = (): Promise<string> => {
          if (typeof evalIn === 'string') return tab.link.evaluate(expression, evalIn, documentMs(), frame);
          const inScript = evalIn.scope ? tab.link.evaluate(expression, evalIn.scope, documentMs(), frame) : Promise.reject(new NoEvalHook());
          return inScript.catch((err: unknown) => {
            if (!(err instanceof NoEvalHook)) throw err;
            if (!evalIn.inPageIfMissing) throw err;
            say(ui`${noScope}, so this ran in the page`);
            return tab.link.evaluate(expression, 'page', documentMs(), frame);
          });
        };
        const evaluated = evaluate().then((r) => { result = r; });
        try {
          if (!await done(evaluated)) {
            say(`The expression opened ${opened()}, which is waiting for an answer.`);
            return;
          }
        } catch (err) {
          // Navigating or closing may be what the expression was for, so
          // those aren't failures.
          if (page.isClosed()) say('The tab closed before the expression finished');
          else if (CUT_OFF_BY_NAVIGATION.test((err as Error).message)) say('The page navigated away before the expression finished');
          else {
            if (err instanceof NoEvalHook && typeof evalIn === 'object') {
              // Under another manager, the cause isn't known, so no fix is offered.
              say(evalIn.manager && evalIn.scope ? noScope
                : evalIn.scope ? ui`${noScope}, so its scope can't be reached. Load a page it matches, or reload this one.`
                : ui`${noScope}, so its scope can't be reached`);
            } else if (err instanceof ScriptThrew) say(asError(`The expression threw: ${err.message}`));
            else if (err instanceof NoDocument) say(err.message);
            else say(`Internal error: ${(err as Error).message}`);
            return false;
          }
          return;
        }
        // Its console lines come through another session than its result.
        await done(tab.link.drain());
        const outFile = input.flags['--out'];
        if (typeof outFile === 'string') {
          await write(outFile, () => writeFile(file(outFile), result + '\n'));
          say(ui`Wrote ${url(shown(outFile))} (${result.length} chars)`);
          return;
        }
        out(shortEvalResult(result));
        return;
      }
      case 'click':
      case 'hover': {
        const options = clickOptions(input.flags, input.text ?? '');
        if (typeof options === 'string') {
          sayMistake(`${options}`);
          return;
        }
        const { selector } = options;
        // No element: `--at` is a point in the window, for what no
        // selector reaches (a closed shadow root) or a page whose
        // `<html>` has no size.
        if (!selector && options.click.position) {
          if (input.flags['--frame'] !== undefined) {
            sayMistake(`With no selector, ${quoted('--at')} is a point in the window, so ${quoted('--frame')} doesn't apply. Give a selector to click in a frame.`);
            return;
          }
          const { x, y } = options.click.position;
          const modifiers = options.click.modifiers ?? [];
          const pointer = async (): Promise<void> => {
            for (const key of modifiers) await page.keyboard.down(key);
            try {
              if (command === 'click') await page.mouse.click(x, y, { button: options.click.button, clickCount: options.click.clickCount });
              else await page.mouse.move(x, y);
            } finally {
              for (const key of [...modifiers].reverse()) await page.keyboard.up(key);
            }
          };
          const how = options.how.filter((h) => !h.startsWith('the mouse at '));
          await act(pointer(), `${command === 'click' ? 'Clicked' : 'Hovered over'} the point ${x},${y} in the window${how.length > 0 ? ` with ${how.join(', ')}` : ''}`);
          return;
        }
        if (!selector) {
          sayMistake(`The ${quoted(command)} command needs a selector, e.g. ${quoted(`${command} '#submit'`)}, or ${quoted('--at x,y')} for a point in the window`);
          return;
        }
        const count = await matches(page, selector, say, frame, tab.link.host.frameIds);
        if (count === null) return false;
        const { target, which } = await firstVisible(page, selector, frame, count);
        const action = (command === 'click'
          ? target.click({ ...options.click, timeout: actionMs() })
          : target.hover({ modifiers: options.click.modifiers, position: options.click.position, timeout: actionMs() }))
          // A point it can't reach says so, rather than that the element
          // was covered (by whatever is at that point) or not ready.
          .catch(async (err: Error) => {
            if (!/Timeout \d+ms exceeded/.test(err.message)) throw err;
            const why = plain(err);
            // The call log's own reasons (hidden, disabled, moving) stand.
            if (why !== notReadyGeneral(shownMs(actionMs()) / 1000) && !why.startsWith(COVERED)) throw err;
            const place = await placeProblem(page, target, options.click.position);
            if (place) throw new Error(place);
            // A headed browser's background tab can stall, which reads as
            // an element that never got ready.
            if (why === notReadyGeneral(shownMs(actionMs()) / 1000) && await inBackground(page)) {
              // One sentence: plain() drops a final period.
              throw new Error(`${why}, and the tab is in the background, where the browser may pause it; use ${quoted('focus')} to bring it to the front, then try again`);
            }
            throw new Error(err.message);
          });
        const how = options.how.length > 0 ? ` with ${options.how.join(', ')}` : '';
        await act(action, ui`${command === 'click' ? 'Clicked' : 'Hovered over'} ${namedMarked(page, selector)}${inFrame}${which && ` (${which})`}${how}`);
        return;
      }
      case 'type': {
        // `type <selector> <text>`, or the text as a `{{` block's lines
        // (exactly, each line break an Enter), or `--file <path>` (the
        // flag first works too). Typed, the selector and flag are on
        // the command's own line.
        const [selector] = input.words;
        const from = input.flags['--file'];
        let text: string;
        if (typeof from === 'string') {
          if (input.text || input.block !== undefined) {
            sayMistake('The `type` command takes text or `--file`, not both');
            return;
          }
          if (!selector) {
            sayMistake('The `type` command takes a selector and one file, e.g. `type \'#notes\' --file notes.txt`');
            return;
          }
          try {
            // The file's text as it is, a last line break included.
            // Windows line breaks as one Enter each, not two.
            text = readInputFile(file(from), shown(from), { blankOk: true }).replace(/\r\n?/g, '\n');
          } catch (err) {
            sayMistake(`${(err as Error).message}`);
            return;
          }
        } else if (input.block !== undefined) {
          if (input.text || !selector) {
            sayMistake('The `type` command takes one selector before `{{`. Quote a selector that has spaces.');
            return;
          }
          text = input.block;
        } else {
          text = input.text ?? '';
        }
        // `--clear`: emptied first, so the text is optional.
        const clear = input.flags['--clear'] === true;
        if (!selector || (!text && !clear)) {
          sayMistake('The `type` command needs a selector and the text (or `--clear`), e.g. `type \'input[name=q]\' \'hello world\'`');
          return;
        }
        const count = await matches(page, selector, say, frame, tab.link.host.frameIds);
        if (count === null) return false;
        const { target: element, which } = await firstVisible(page, selector, frame, count);
        const typing = (async () => {
          if (clear) await element.clear({ timeout: actionMs() });
          if (text) await element.pressSequentially(text, { timeout: actionMs() });
        })();
        const done = !text ? 'Cleared' : clear ? 'Cleared and typed into' : 'Typed into';
        await act(typing, ui`${done} ${namedMarked(page, selector)}${inFrame}${which && ` (${which})`}`);
        return;
      }
      case 'key': {
        const keys = input.words;
        if (keys.length === 0) {
          sayMistake('The `key` command needs a key, e.g. `key j` or `key Shift+ArrowRight`');
          return;
        }
        const unjoined = keys.find((k) => keyParts(k).includes(''));
        if (unjoined) {
          sayMistake(`${quoted(unjoined)} has a ${quoted('+')} with no key on one side. Join keys with ${quoted('+')}, as in ${quoted('Shift+Tab')}.`);
          return;
        }
        const named = keys.map(keyName);
        // Escape leaves fullscreen as Chrome's own shortcut, which a key
        // sent over CDP never reaches. The page may still leave on its
        // own. Fullscreen before and after, so one the keys entered isn't
        // taken for one Escape failed to leave.
        const escape = named.some((k) => keyParts(k).at(-1) === 'Escape');
        const isFullscreen = () => document.fullscreenElement !== null;
        const wasFullscreen = escape && await pageSays(page, isFullscreen);
        const pressing = (async () => {
          for (const key of named) await pressKey(page, key);
        })();
        await act(pressing, ui`Pressed ${named.map((k) => code(k)).join(', ')}`);
        if (wasFullscreen && !tab.dialogs?.current && await pageSays(page, isFullscreen)) {
          say('The page is still fullscreen. Escape sent by sm-dev goes to the page rather than to Chrome. To exit, use `eval document.exitFullscreen()`.');
        }
        return;
      }
      case 'snapshot': {
        const flagged = input.flags['--selector'];
        const selector = typeof flagged === 'string' ? flagged : '';
        const visible = input.flags['--visible'] === true;
        const parts = partOptions(input.flags, !!selector);
        if (typeof parts === 'string') {
          sayMistake(`${parts}`);
          return;
        }
        const count = selector ? await matches(page, selector, say, frame, tab.link.host.frameIds) : 0;
        if (count === null) return false;
        let tree = '';
        const taking = (async () => {
          const doc = await documentOf(page);
          // The whole page is `:root`, not `body`: scripts often add their
          // panels to <html>, after <body>.
          const whole = (frame ?? page).locator(':root');
          tree = await whole.ariaSnapshot({ mode: 'ai', boxes: visible, timeout: actionMs() });
          noteRefs(page, tree, doc, frame);
          if (visible) {
            // A frame's boxes are from its own corner, so by its window.
            const [width, height] = await (frame ?? page).evaluate(() => [window.innerWidth, window.innerHeight]);
            tree = onScreen(tree, width, height);
          }
          if (!parts) {
            tree = tidy(withoutDocument(tree));
            return;
          }
          // Each match is found in the whole tree by its refs (an element
          // keeps its ref across snapshots). Only enough for the limit:
          // each costs a snapshot of the match.
          const found = selector ? locate(page, selector, frame) : null;
          const tops: string[][] = [];
          let rest: { total?: number; unsearched?: number } = {};
          for (let i = 0; found && i < count; i++) {
            tops.push(await refsOf(found.nth(i), actionMs()));
            if (parts.limit > 0 && i + 1 < count && treeParts(tree, { ...parts, matches: tops }).length >= parts.limit) {
              // The selector's count is the total, but --find's hits in
              // the matches not looked at are unknown.
              rest = parts.text === undefined ? { total: count } : { unsearched: count - i - 1 };
              break;
            }
          }
          // Refs resolve against the latest snapshot only, so the whole
          // is taken again, after the matches'. Failing, it costs only the
          // refs outside the last match.
          if (found) await whole.ariaSnapshot({ mode: 'ai', timeout: actionMs() }).catch(() => null);
          // A part can be the whole, however named (`:root`, `html`).
          const shown = treeParts(tree, { ...parts, matches: found ? tops : undefined }).map((part) => tidy(withoutDocument(part)));
          tree = shown.length === 0 ? '' : partsText(shown, parts.limit, rest);
        })();
        if (!await done(taking)) {
          say(`The page opened ${opened()} during the snapshot, which is waiting for an answer.`);
          return;
        }
        if (parts && tree === '') {
          // Not the selector itself, which can be long.
          const where = selector ? ' in the selector\'s matches' : '';
          if (parts.text !== undefined) say(`No element${where} contains "${parts.text}"${visible ? ' on screen' : ''}`);
          else say(`No selector match is ${visible ? 'on screen' : 'in the accessibility tree, which leaves out hidden elements'}`);
          return;
        }
        const outFile = input.flags['--out'];
        if (typeof outFile === 'string') {
          await write(outFile, () => writeFile(file(outFile), tree + '\n'));
          say(ui`Wrote ${url(shown(outFile))} (${tree.split('\n').length} lines) from ${url(page.url())}`);
          return;
        }
        for (const line of tree.split('\n')) out(snapshotLine(line));
        return;
      }
      case 'screenshot': {
        const [image] = input.words;
        if (!image) {
          sayMistake('The `screenshot` command needs a file, e.g. `screenshot c.png`, or for an element, `screenshot c.png --selector \'#comments\'`');
          return;
        }
        if (!IMAGE_FILE.test(image)) {
          sayMistake(`The ${quoted('screenshot')} command writes a .png or .jpg file, and ${quoted(image)} is neither. For an element, give its selector with ${quoted('--selector')}.`);
          return;
        }
        const flagged = input.flags['--selector'];
        const selector = typeof flagged === 'string' ? flagged : undefined;
        let which = '';
        if (selector) {
          if (input.flags['--full']) {
            sayMistake('The `--full` flag is for the whole page, not an element');
            return;
          }
          const count = await matches(page, selector, say, frame, tab.link.host.frameIds);
          if (count === null) return false;
          const picked = await firstVisible(page, selector, frame, count);
          which = picked.which;
          await write(image, () => elementScreenshot(page, picked.target, file(image), actionMs()));
        } else if (frame) {
          // The frame as it shows on the page: its <iframe> element.
          if (input.flags['--full']) {
            sayMistake('The `--full` flag is for the whole page, not a frame');
            return;
          }
          await write(image, async () => elementScreenshot(page, await frame.frameElement(), file(image), actionMs()));
        } else {
          try {
            await write(image, () => pageScreenshot(page, { path: file(image), fullPage: input.flags['--full'] === true, timeout: within(SCREENSHOT_TIMEOUT_MS) }));
          } catch (err) {
            if ((err as Error).name !== 'TimeoutError' || page.isClosed()) throw err;
            say(`Screenshot failed: Browser did not capture the page within ${seconds(shownMs(given ?? SCREENSHOT_TIMEOUT_MS))}`);
            return false;
          }
        }
        say(ui`Wrote ${url(shown(image))}${selector ? ui` (${namedMarked(page, selector)}${inFrame}${which && `, ${which}`})` : frame ? ui` (in ${frameShown})` : ''} from ${url(page.url())}`);
        return;
      }
      case 'savehtml': {
        const words = input.words;
        if (words.length !== 1) {
          sayMistake('The `savehtml` command needs a file, e.g. `savehtml page.html`');
          return;
        }
        let html = '';
        await write(words[0], async () => { html = await savePageHtml(page, file(words[0]), input.userscripts); });
        say(ui`Wrote ${url(shown(words[0]))} (${html.length} chars) from ${url(page.url())}`);
        if (input.userscripts.length > 0) say('It has the scripts\' changes in it, and its header lists them. For a copy without them, save it from a tab without scripts (`newtab --noscript`).');
        return;
      }
      case 'probe': {
        if (input.words.length === 0) {
          sayMistake('The `probe` command needs a selector or more, e.g. `probe \'.titleline\' \'#hnmain\'`');
          return;
        }
        const css = input.flags['--css'] === true;
        const html = input.flags['--html'] === true;
        // How many matches `--css` and `--html` show; 0 for all.
        const limit = countFlag(input.flags, '--limit', PROBE_MAX);
        if (typeof limit === 'string') {
          sayMistake(limit);
          return;
        }
        if (input.flags['--limit'] !== undefined && !css && !html) {
          sayMistake(`The ${quoted('--limit')} flag goes with ${quoted('--css')} or ${quoted('--html')}`);
          return;
        }
        const max = limit === 0 ? Number.MAX_SAFE_INTEGER : limit;
        if (input.json) {
          const selectors: ProbeData['selectors'] = [];
          for (const selector of input.words) {
            const entry: ProbeData['selectors'][number] = { selector };
            const probing = (async () => {
              const count = await refProblem(page, selector) ?? await refFrameProblem(page, selector, frame, tab.link.host.frameIds) ?? await countOf(page, selector, frame);
              if (typeof count === 'string') {
                entry.error = count;
                return;
              }
              entry.count = count;
              if (count === 0 || (!css && !html)) return;
              const found = await probeMatches(page, selector, max, actionMs(), frame).catch((err: Error) => plain(err));
              if (typeof found === 'string') {
                say(`The matches of ${quoted(selector)} could not be read: ${found}`);
                return;
              }
              const inFrame = await matchesFrame(page, selector, found.framed, frame);
              if (inFrame) entry.frame = `F${tab.link.host.frameIds.number(inFrame)}`;
              entry.matches = found.matches.map((match) => ({
                // Not for a frame that can't be named, where it wouldn't work.
                ...(css && inFrame !== null && !match.shadow && match.css ? { css: match.css } : {}),
                ...(html ? { html: match.html } : {}),
              }));
            })();
            if (!await done(probing)) {
              say(`The page opened ${opened()} during the probe, which is waiting for an answer.`);
              return false;
            }
            selectors.push(entry);
          }
          out(jsonResult('probe', { tab: `T${tab.n}`, url: page.url(), selectors } satisfies ProbeData));
          return;
        }
        for (const selector of input.words) {
          const lines: string[] = [];
          const probing = (async () => {
            const count = await refProblem(page, selector) ?? await refFrameProblem(page, selector, frame, tab.link.host.frameIds) ?? await countOf(page, selector, frame);
            // Marked up, for output.
            if (typeof count === 'string') lines.push(ui`invalid  ${code(selector)}  (${message(count)})`);
            else if (count === 0) lines.push(ui`missing  ${code(selector)}`);
            else {
              lines.push(ui`found    ${code(selector)}  (${count})`);
              if (!css && !html) return;
              const found = await probeMatches(page, selector, max, actionMs(), frame).catch((err: Error) => plain(err));
              if (typeof found === 'string') {
                lines.push(`    The matches could not be read: ${found}`);
                return;
              }
              // A selector for one in a frame only works within it
              // (`--frame`), so the frame comes first: the selector is
              // free-form, and the end of the line is its own. One in a
              // frame that can't be named gets none.
              const inFrame = await matchesFrame(page, selector, found.framed, frame);
              const where = inFrame ? ui` (in ${idRole(`F${tab.link.host.frameIds.number(inFrame)}`)})` : '';
              for (const match of found.matches) {
                const none = inFrame === null ? 'in a frame' : match.shadow ? 'in a shadow root' : null;
                if (css) lines.push(ui`    selector${where}: ${none ? `(none: ${none})` : match.css != null ? code(match.css) : '(none found)'}`);
                if (html) lines.push(ui`    html${where}: ${code(match.html)}`);
              }
              if (found.count > found.matches.length) lines.push(ui`    (${found.count - found.matches.length} more; ${cmd('--limit 0')} shows all)`);
            }
          })();
          const finished = await done(probing);
          for (const line of lines) out(line);
          if (!finished) {
            say(`The page opened ${opened()} during the probe, which is waiting for an answer.`);
            return;
          }
        }
        return;
      }
      case 'cdp': {
        const name = input.flags['--file'];
        const reset = input.flags['--reset'] === true;
        const alone = !input.text && input.block === undefined && name === undefined;
        // `--file <path>`: the calls from a file, one per line, as a block
        // has them.
        let calls: CdpCall[] | string = [];
        if (reset && alone) {
          // Only the reset, below.
        } else if (typeof name === 'string') {
          if (input.text || input.block !== undefined) {
            sayMistake('The `cdp` command takes calls or `--file <path>`, not both');
            return;
          }
          try {
            calls = cdpCallsTyped(readInputFile(file(name), shown(name)), { first: 1, name: (n) => `${shown(name)}, line ${n}` });
          } catch (err) {
            sayMistake(`${(err as Error).message}`);
            return;
          }
        } else if (input.block !== undefined) {
          // The command's own line is line 0, the block's first line 1.
          calls = cdpCallsTyped(`${input.text ?? ''}\n${input.block}`, { first: 0, name: (n) => `Line ${n} of the block` });
        } else {
          calls = cdpCallsTyped(input.text ?? '');
        }
        if (typeof calls === 'string') {
          sayMistake(`${calls}`);
          return;
        }
        // `--reset`: the tab's lasting session dropped first, which
        // undoes what its calls set. Alone, that's all.
        if (reset) {
          const dropped = await dropTabSession(page);
          if (alone) {
            say(ui`${dropped ? 'Dropped the' : 'There was no'} CDP session for ${idRole(`T${tab.n}`)}${dropped ? ', undoing what its calls set' : ''}.`);
            return;
          }
        }
        // On the tab, its lasting session (`tabSessions`), so what a
        // call sets for its session (Emulation.* overrides, init
        // scripts, enabled domains) lasts across loads, as in DevTools.
        // With `--frame`, a session of its own, detached at the end:
        // on the target the frame is in, its own, or for one in its
        // parent's process (which Playwright refuses a session for) the
        // nearest ancestor's that has one, the tab's at the top. That
        // target reaches all its frames, so the calls name the frame
        // themselves where they need to; said, with its id.
        let session: CDPSession | undefined;
        let lasting = false;
        for (let at: Frame | null = frame ?? null; at && at !== page.mainFrame() && !session; at = at.parentFrame()) {
          session = await page.context().newCDPSession(at).catch(() => undefined);
          if (session && at !== frame) {
            const frameId = await tab.link.frameCdpId(frame!);
            say(ui`${frameShown} is part of ${idRole(`F${tab.link.host.frameIds.number(at)}`)}'s target, so the calls go there.${frameId ? ui` Name the frame in them by its frameId, ${code(frameId)}.` : ''}`);
          }
        }
        if (!session && !frame) {
          lasting = true;
          session = await tabSession(page);
        }
        if (!session) {
          session = await page.context().newCDPSession(page);
          if (frame) {
            const frameId = await tab.link.frameCdpId(frame);
            say(ui`${frameShown} is part of ${idRole(`T${tab.n}`)}'s target, so the calls go there.${frameId ? ui` Name the frame in them by its frameId, ${code(frameId)}.` : ''}`);
          }
        }
        // A call that navigates the page is cut off, or never answers,
        // which is no failure when navigating was its point.
        // - Cut off: its error says so.
        // - No answer: a new document loaded during the call (with a
        //   navigation request), not a hash or pushState change.
        // An error of another kind is the call's own, whatever the page
        // did meanwhile (a Page.reload before it lands during the next).
        let navigated = false;
        const onRequest = (request: Request): void => {
          if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigated = true;
        };
        page.on('request', onRequest);
        try {
          for (const { method, params } of calls) {
            navigated = false;
            let result: unknown;
            const sent = session.send(method as never, params as never).then((r) => { result = r; });
            // A reply may never come: a Runtime.evaluate that navigates
            // the page, a page paused in the debugger.
            const timeout = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), within(CDP_TIMEOUT_MS)).unref());
            let outcome: boolean | 'timeout';
            try {
              outcome = await Promise.race([done(sent), timeout]);
            } catch (err) {
              // Playwright's wrapping, `Protocol error (Page.nope): `, repeats the method.
              const message = plain(err as Error).replace(/^Protocol error \([^)]*\): /, '');
              // A lasting session that has gone (its target crashed) is
              // dropped, so the next command gets a new one.
              if (lasting && /closed|detached/i.test(message)) void dropTabSession(page);
              if (page.isClosed() || CUT_OFF_BY_NAVIGATION.test(message)) {
                say(page.isClosed() ? `The tab closed before ${method} finished` : `${method} got no answer, since the page navigated`);
                return;
              }
              say(`${method} failed: ${message.charAt(0).toUpperCase()}${message.slice(1)}`);
              return false;
            }
            if (outcome === 'timeout') {
              if (navigated) {
                say(`${method} got no answer, since the page navigated`);
                return;
              }
              say(`${method} got no answer within ${seconds(shownMs(given ?? CDP_TIMEOUT_MS))}. A paused page never answers.`);
              return false;
            }
            if (!outcome) {
              say(`${method} opened ${opened()}, which is waiting for an answer.`);
              return;
            }
            out(JSON.stringify(result, null, 2));
          }
        } finally {
          // Not waited for: with a dialog open, detaching doesn't finish
          // until it's answered, and the command must return so that
          // `dialog accept` can run.
          if (!lasting) session.detach().catch(() => undefined);
          else {
            // What would leave the page waiting on nobody is turned off:
            // intercepted requests, a paused debugger.
            const used = (prefix: string): boolean => calls.some((c) => c.method.startsWith(prefix));
            for (const domain of ['Fetch', 'Debugger']) {
              if (used(`${domain}.`)) session.send(`${domain}.disable` as never).catch(() => undefined);
            }
            // New frames and workers held at their start for a debugger.
            if (used('Target.setAutoAttach')) session.send('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false }).catch(() => undefined);
          }
          page.off('request', onRequest);
        }
        return;
      }
    }
  } catch (err) {
    say(page.isClosed() ? `The tab closed before the ${command} command finished` : `The ${command} command failed: ${plain(err as Error)}`);
    return false;
  }
}

// How CDP and Playwright say a call was cut off by the page leaving.
const CUT_OFF_BY_NAVIGATION = /context was destroyed|Cannot find context|navigated or closed/i;

const CDP_USAGE = 'e.g. `cdp Input.dispatchMouseEvent \'{"type": "mouseWheel", "x": 400, "y": 300, "deltaX": 0, "deltaY": 600}\'`';
const ONE_CALL = 'A `cdp` command makes one call. For multiple in one session, put one per line in a `cdp {{` block.';
const notAMethod = (word: string): string => `${quoted(word)} is not a CDP method. Methods are named Domain.method, as in ${quoted('Page.reload')}.`;

type CdpCall = { method: string; params: object };

/**
 * `cdp`'s calls (on its line, in a `{{` block, or in a `--file`): one
 * per line, all in one session. Not split into words first, which would
 * take the quotes out of JSON strings. Blank lines and `#` comments are
 * skipped.
 * - `lines`: for a block or file, how to name a line in a message, from
 *   its number. A block's first line is the command's own, line 0.
 */
export function cdpCallsTyped(raw: string, lines?: { first: number; name: (n: number) => string }): CdpCall[] | string {
  const calls: CdpCall[] = [];
  for (const [i, line] of raw.split('\n').entries()) {
    const text = line.trim();
    if (!text || text.startsWith('#')) continue;
    const call = cdpCallLine(text);
    if (typeof call === 'string') return lines ? `${lines.name(lines.first + i)}: ${call}` : call;
    calls.push(call);
  }
  if (calls.length === 0) return `The ${quoted('cdp')} command needs a method, ${CDP_USAGE}`;
  return calls;
}

/**
 * One call: a `Domain.method`, then its params as a JSON object (`{}`
 * when none), bare or in single quotes. Quotes of either kind may be in
 * the JSON's strings.
 */
function cdpCallLine(text: string): CdpCall | string {
  const [method] = text.split(/\s/, 1);
  // A `{{` block reaches here only from the command line, where
  // blocks aren't read.
  if (method === '{{') return `A ${quoted('{{')} block can't be given on the command line. Put the calls in a file for ${quoted('cdp --file')}, or send the commands with ${quoted('--stdin')}.`;
  if (!CDP_METHOD.test(method)) return notAMethod(method);
  let params = text.slice(method.length).trim();
  if (CDP_METHOD.test(params.split(/\s/, 1)[0])) return ONE_CALL;
  const singleQuoted = params.startsWith('\'{');
  let after = '';
  if (singleQuoted || params.startsWith('{')) {
    const stop = jsonObjectEnd(params, singleQuoted ? 1 : 0);
    if (stop < 0) return `The params for ${quoted(method)} have no closing ${quoted('}')}. A call and its params go on one line.`;
    if (singleQuoted && params[stop] !== '\'') return `The params for ${quoted(method)} open with a ${quoted("'")} that doesn't close after them`;
    after = params.slice(singleQuoted ? stop + 1 : stop).trim();
    params = params.slice(singleQuoted ? 1 : 0, stop);
  }
  if (after) return CDP_METHOD.test(after.split(/\s/, 1)[0]) ? ONE_CALL : `The params for ${quoted(method)} have more after them: ${quoted(after)}`;
  if (!params) return { method, params: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(params);
  } catch (err) {
    return `The params for ${quoted(method)} are not valid JSON (${(err as Error).message}): ${quoted(params)}`;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return `The params for ${quoted(method)} must be a JSON object: ${quoted(params)}`;
  return { method, params: parsed };
}

// Where the JSON object starting at `from` ends: past its closing brace,
// braces in strings not counted. -1 if it never closes.
function jsonObjectEnd(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
    } else if (c === '{' || c === '[') depth++;
    else if ((c === '}' || c === ']') && --depth === 0) return i + 1;
  }
  return -1;
}

// Writes a file, saying which and why when it can't be.
async function write(name: string, work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (err) {
    const problem = writeProblem(err);
    if (problem) throw new Error(`Could not write ${quoted(name)}: ${problem}`);
    throw err;
  }
}

// The key names Playwright's `keyboard.press` takes, matched without
// regard to case: its US layout's `code` names (KeyA, Digit1, Home),
// which mostly match the standard `key` names, and the modifiers. It
// mirrors playwright-core's USKeyboardLayout, so a Playwright upgrade
// may add names.
const KEY_NAMES = [
  'Shift', 'Control', 'Alt', 'Meta', 'ControlOrMeta', 'AltGraph',
  'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight',
  'Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'Insert', 'Space',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown',
  'CapsLock', 'NumLock', 'ScrollLock', 'PrintScreen', 'Pause', 'ContextMenu',
  'AudioVolumeUp', 'AudioVolumeDown', 'AudioVolumeMute', 'MediaPlayPause', 'MediaTrackNext', 'MediaTrackPrevious',
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
  ...Array.from({ length: 26 }, (_, i) => `Key${String.fromCharCode(65 + i)}`),
  ...Array.from({ length: 10 }, (_, i) => `Digit${i}`),
  ...Array.from({ length: 10 }, (_, i) => `Numpad${i}`),
  'NumpadAdd', 'NumpadSubtract', 'NumpadMultiply', 'NumpadDivide', 'NumpadDecimal', 'NumpadEnter',
  'Backquote', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon', 'Quote',
  'Comma', 'Period', 'Slash',
];

// Other names people reach for, lowercase. None may be a name above
// too (`minus` would shadow the Minus key, which Shift makes `_`).
const KEY_ALIASES: Record<string, string> = {
  ctrl: 'Control', ctl: 'Control', cmd: 'Meta', command: 'Meta', super: 'Meta', win: 'Meta', windows: 'Meta',
  opt: 'Alt', option: 'Alt', mod: 'ControlOrMeta', cmdorctrl: 'ControlOrMeta', ctrlorcmd: 'ControlOrMeta',
  esc: 'Escape', return: 'Enter', del: 'Delete', ins: 'Insert', bksp: 'Backspace', bs: 'Backspace',
  spacebar: 'Space', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
  pgup: 'PageUp', pgdn: 'PageDown', pgdown: 'PageDown', menu: 'ContextMenu', apps: 'ContextMenu',
  prtsc: 'PrintScreen', prtscn: 'PrintScreen', break: 'Pause', caps: 'CapsLock', plus: '+',
};

const KEYS_BY_LOWER = new Map([
  ...KEY_NAMES.map((name) => [name.toLowerCase(), name] as const),
  ...Object.entries(KEY_ALIASES),
]);

/**
 * A typed key, or combination (`ctrl+home`), as Playwright names it.
 * A single character stays as typed, since its case is the key (`A` is
 * Shift+a). A name it doesn't know is passed on, for Playwright's error.
 */
export function keyName(typed: string): string {
  return keyParts(typed).map((part) => (part.length <= 1 ? part : KEYS_BY_LOWER.get(part.toLowerCase()) ?? part)).join('+');
}

// Each tab's lasting session for `cdp` calls, until `cdp --reset` or
// the tab closes, with the page's size before its first call.
// `restored`: `dropTabSession` set `size` on it as an override, which
// the next detach clears.
const tabSessions = new WeakMap<Page, { session: CDPSession; size?: PageSize; restored?: boolean }>();

interface PageSize { width: number; height: number; deviceScaleFactor: number }

// How long a page gets to report its size.
const PAGE_SIZE_WAIT_MS = 1000;

// The page's size as its window shows it, for `dropTabSession` to put back.
function pageSize(page: Page): Promise<PageSize | undefined> {
  // A page showing a dialog or busy in a script doesn't answer, and
  // `cdp --reset` must still end, to leave `dialog accept` free to run.
  return withTimeout(page.evaluate(() => ({ width: innerWidth, height: innerHeight, deviceScaleFactor: devicePixelRatio })), PAGE_SIZE_WAIT_MS).catch(() => undefined);
}

/**
 * `page`'s lasting `cdp` session, opened on first use with the Page
 * domain on: `Page.addScriptToEvaluateOnNewDocument` scripts run only
 * with it. That isn't waited for: with a dialog open, it doesn't return
 * until the dialog is answered. Sent first, it's on before the calls'.
 */
async function tabSession(page: Page): Promise<CDPSession> {
  const held = tabSessions.get(page);
  if (held) return held.session;
  const size = await pageSize(page);
  const session = await page.context().newCDPSession(page);
  tabSessions.set(page, { session, size });
  session.send('Page.enable').catch(() => undefined);
  return session;
}

// How long `cdp --reset` waits for the session to detach: with a dialog
// open, it doesn't until the dialog is answered, which the run's next
// command (`dialog accept`) must be free to do.
const DETACH_WAIT_MS = 1000;
// How long it waits after that for a size override to come undone.
const SIZE_SETTLE_MS = 2000;

/**
 * Detaches `page`'s lasting `cdp` session, which undoes what its calls
 * set. False when it had none.
 *
 * Detaching clears a size override altogether, the viewport a hidden
 * browser's launch set included (set from another connection, which
 * the run can't ask to set it again). So a page left at another size
 * than before the first call gets that size back, on a new lasting
 * session. Only when the detach changed it, so a window a person resized
 * while no override was set keeps its size. One resized under an override
 * goes back to the earlier size.
 */
async function dropTabSession(page: Page): Promise<boolean> {
  const held = tabSessions.get(page);
  if (!held) return false;
  tabSessions.delete(page);
  const attached = await pageSize(page);
  await Promise.race([held.session.detach().catch(() => undefined), new Promise<void>((r) => setTimeout(r, DETACH_WAIT_MS).unref())]);
  const before = held.size;
  const differs = (a?: PageSize, b?: PageSize): boolean => !!a && !!b && (a.width !== b.width || a.height !== b.height);
  let now = await pageSize(page);
  // Chrome finishes undoing an override a moment after the detach, so
  // a page with an override known to be set gets time to change.
  const overridden = held.restored === true || differs(attached, before);
  const deadline = Date.now() + SIZE_SETTLE_MS;
  while (overridden && now && !differs(now, attached) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 50));
    now = await pageSize(page);
  }
  if (before && differs(now, attached) && differs(now, before)) {
    const session = await tabSession(page);
    await session.send('Emulation.setDeviceMetricsOverride', { ...before, mobile: false }).catch(() => undefined);
    tabSessions.set(page, { session, size: before, restored: true });
  }
  return true;
}

// The numpad keys Playwright's layout has with NumLock off (`Numpad1`
// is End, keyCode 35): with it on, as on most keyboards, each types its
// character. The values are each one's character and keyCode.
const NUMPAD_TYPING: Record<string, [string, number]> = {
  ...Object.fromEntries(Array.from({ length: 10 }, (_, n) => [`Numpad${n}`, [String(n), 96 + n]])),
  NumpadDecimal: ['.', 110],
};

// CDP's modifier bits, by Playwright's name.
const MODIFIER_BITS: Record<string, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8, ControlOrMeta: process.platform === 'darwin' ? 4 : 2 };

/**
 * Presses `key` (`Shift+Numpad3`) as `page.keyboard.press` does, except
 * that a numpad digit or point types it, as with NumLock on: the
 * modifiers held through Playwright, the key itself sent over CDP.
 */
async function pressKey(page: Page, key: string): Promise<void> {
  const parts = keyParts(key);
  const last = parts.at(-1)!;
  const typing = NUMPAD_TYPING[last];
  if (!typing) {
    await page.keyboard.press(key);
    return;
  }
  const held = parts.slice(0, -1);
  const [text, keyCode] = typing;
  const modifiers = held.reduce((bits, m) => bits | (MODIFIER_BITS[m] ?? 0), 0);
  // Shift alone still types; with Control, Alt or Meta held, a key types nothing.
  const typed = (modifiers & ~MODIFIER_BITS.Shift) === 0 ? { text, unmodifiedText: text } : {};
  const event = { key: text, code: last, windowsVirtualKeyCode: keyCode, isKeypad: true, modifiers };
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const m of held) await page.keyboard.down(m);
    await cdp.send('Input.dispatchKeyEvent', { type: typed.text ? 'keyDown' : 'rawKeyDown', ...event, ...typed });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  } finally {
    for (const m of held.reverse()) await page.keyboard.up(m).catch(() => undefined);
    await cdp.detach().catch(() => undefined);
  }
}

// `+` joins the parts, and is a key itself last (`Control++`). An
// empty part is a `+` with no key on one side (`Shift+`).
function keyParts(typed: string): string[] {
  return typed === '+' ? ['+'] : typed.endsWith('++') ? [...typed.slice(0, -2).split('+'), '+'] : typed.split('+');
}

// Playwright's click (and hover) options that `click`'s flags set.
interface ClickFlags {
  button?: 'left' | 'right' | 'middle';
  modifiers?: (typeof MODIFIERS)[number][];
  clickCount?: number;
  position?: { x: number; y: number };
}

/** A flag's whole number (`--limit 5`), `fallback` when not given, or what's wrong with it. */
function countFlag(flags: Record<string, string | true>, flag: string, fallback: number): number | string {
  const value = flags[flag];
  if (value === undefined) return fallback;
  const n = Number(value);
  return typeof value === 'string' && value.trim() !== '' && Number.isInteger(n) && n >= 0 ? n : `The ${quoted(flag)} flag takes a whole number, not ${quoted(value)}`;
}

/**
 * Which parts of the page `snapshot` shows, from its flags: the
 * `--find` text, and how much around each match (see `treeParts`).
 * Null for all of it (no selector or --find); what's wrong, if anything
 * is.
 */
export function partOptions(flags: Record<string, string | true>, selector: boolean): { text?: string; up: number; context: boolean; limit: number } | null | string {
  const count = (flag: string, fallback: number): number | string => countFlag(flags, flag, fallback);
  const find = flags['--find'];
  if (typeof find === 'string' && find.trim() === '') return 'The `--find` flag needs some text';
  const text = typeof find === 'string' ? find : undefined;
  if (text === undefined && !selector) {
    const other = ['--up', '--context', '--limit'].find((f) => flags[f] !== undefined);
    return other ? `The ${quoted(other)} flag goes with ${quoted('--selector')} or ${quoted('--find')}` : null;
  }
  const up = count('--up', 0);
  if (typeof up === 'string') return up;
  const limit = count('--limit', PART_LIMIT);
  if (typeof limit === 'string') return limit;
  return { text, up, context: flags['--context'] === true, limit };
}

/**
 * `snapshot`'s parts as shown: one bare; more numbered, a blank line
 * apart, the first `limit` of them (0: all), and what wasn't shown.
 * When only some of a selector's matches were looked at: `total`, all
 * the matches; or for --find, `unsearched`, how many weren't searched.
 */
export function partsText(parts: string[], limit: number, { total = parts.length, unsearched = 0 }: { total?: number; unsearched?: number } = {}): string {
  if (total === 1 && unsearched === 0) return parts[0];
  const shown = limit === 0 ? parts : parts.slice(0, limit);
  let text = shown.map((part, i) => `# Match ${i + 1}\n${part}`).join('\n\n');
  if (unsearched > 0) {
    const more = unsearched === 1 ? '1 more selector match was' : `${unsearched} more selector matches were`;
    text += `\n\n# Showed ${shown.length} matches. ${more} not searched for find matches. --limit 0 shows all.`;
  } else if (shown.length < total) {
    text += `\n\n# Showed ${shown.length} of ${total} matches. --limit 0 shows all.`;
  }
  return text;
}

/**
 * `click`'s or `hover`'s flags as Playwright's options for them, with
 * its selector, and how the action differs from a plain one, as said
 * after it (`the right button`). Or what's wrong with them. Which flags
 * each takes is its syntax's (command-list.ts).
 */
export function clickOptions(given: Record<string, string | true>, selector: string): {
  selector: string;
  click: ClickFlags;
  how: string[];
} | string {
  const flags = Object.fromEntries(Object.entries(given).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  const click: ClickFlags = {};
  const how: string[] = [];
  const button = flags['--button']?.toLowerCase();
  if (button !== undefined) {
    if (button !== 'left' && button !== 'right' && button !== 'middle') return `${quoted(flags['--button'])} is not a mouse button. Use ${quoted('left')}, ${quoted('right')} or ${quoted('middle')}.`;
    click.button = button;
    if (button !== 'left') how.push(`the ${button} button`);
  }
  if (flags['--modifiers'] !== undefined) {
    const keys = flags['--modifiers'].split(/[+,]/).filter(Boolean).map(keyName);
    const bad = keys.find((key) => !(MODIFIERS as readonly string[]).includes(key));
    if (bad !== undefined || keys.length === 0) return `${quoted(bad ?? flags['--modifiers'])} is not a modifier key. Use ${MODIFIERS.map((m) => quoted(m)).join(', ')}, joined by ${quoted('+')}.`;
    click.modifiers = keys as (typeof MODIFIERS)[number][];
    how.push(`${keys.join('+')} held`);
  }
  if (flags['--count'] !== undefined) {
    const count = Number(flags['--count']);
    if (!Number.isInteger(count) || count < 1 || count > 10) return `The ${quoted('--count')} flag takes a number of clicks from 1 to 10, not ${quoted(flags['--count'])}`;
    click.clickCount = count;
    if (count > 1) how.push(`${count} clicks`);
  }
  if (flags['--at'] !== undefined) {
    const at = /^(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(flags['--at'].replace(/\s/g, ''));
    if (!at) return `The ${quoted('--at')} flag takes x,y in pixels from the top left corner of the element (or of the window, with no selector), e.g. ${quoted('--at 10,5')}, not ${quoted(flags['--at'])}`;
    click.position = { x: Number(at[1]), y: Number(at[2]) };
    how.push(`the mouse at ${at[1]},${at[2]} in it`);
  }
  return { selector, click, how };
}

// Playwright's message as a person should see it: its first line,
// without the method it came from (`locator.click: `), capitalized, and
// with plain words for the common cases.
export function plain(err: Error): string {
  const first = err.message.split('\n')[0].replace(/^(\w+(\.\w+)+: )+/, '').replace(/\.$/, '');
  const key = /Unknown key: "(.+)"/.exec(first);
  if (key) return `${quoted(key[1])} is not a key name. Keys are named as in ${quoted('Enter')}, ${quoted('ArrowLeft')}, ${quoted('Shift+Tab')} (case-insensitive), or a single character.`;
  const timeout = /Timeout (\d+)ms exceeded/.exec(first);
  if (timeout) return notReady(err.message, shownMs(Number(timeout[1])) / 1000);
  return first.charAt(0).toUpperCase() + first.slice(1);
}

// Longest a covering element's HTML is shown, in characters.
const COVER_HTML_MAX = 150;

/**
 * Why an action timed out waiting on its element, from the last check
 * Playwright's call log says failed (it retries them until the timeout).
 * A log that names none keeps the general wording.
 */
function notReady(message: string, seconds: number): string {
  // The call log's lines are dimmed with terminal color codes.
  const lines = stripAnsi(message).split('\n').map((line) => line.trim().replace(/^- /, ''));
  const within = `for ${seconds} seconds`;
  for (const line of lines.reverse()) {
    const covered = /^(.+) intercepts pointer events$/.exec(line);
    if (covered) {
      const html = covered[1].length > COVER_HTML_MAX ? `${covered[1].slice(0, COVER_HTML_MAX)}…` : covered[1];
      return `${COVERED}${within}, by ${html}`;
    }
    if (line === 'element is not visible') return stayedHidden(seconds);
    if (line === 'element is not enabled') return `The element stayed disabled ${within}`;
    if (line === 'element is not stable') return `The element kept moving ${within}`;
    if (line === 'element is outside of the viewport') return `The element stayed outside the viewport ${within}, where it can't be scrolled to`;
  }
  return notReadyGeneral(seconds);
}

function stayedHidden(seconds: number): string {
  return `The element stayed hidden (or zero-size) for ${seconds} seconds`;
}

/**
 * Whether the page's tab is hidden behind another one. False when that
 * can't be told. Read in a world of sm-dev's own, since some scripts
 * redefine `visibilityState` in the page's to keep it from pausing.
 */
async function inBackground(page: Page): Promise<boolean> {
  const session = await withTimeout(page.context().newCDPSession(page), 1000).catch(() => null);
  if (!session) return false;
  const read = async (): Promise<boolean> => {
    const { frameTree } = await session.send('Page.getFrameTree');
    const world = await session.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'sm-dev' });
    const { result } = await session.send('Runtime.evaluate', { expression: 'document.visibilityState', contextId: world.executionContextId });
    return result.value === 'hidden';
  };
  try {
    return await withTimeout(read(), 1000);
  } catch {
    return false;
  } finally {
    // Not waited for: a page that didn't answer may not let go either.
    void session.detach().catch(() => undefined);
  }
}

/** Screenshots the page, in a background tab too. */
async function pageScreenshot(page: Page, options: PageScreenshotOptions): Promise<void> {
  const capture = (): Promise<unknown> => page.screenshot(options);
  await (await inBackground(page) ? drawing(page, capture) : capture());
}

/**
 * Runs `capture` with a background tab's page drawing. In a headed
 * browser it draws no frames, and a screenshot waits for one until it
 * times out. A CDP screencast makes the tab draw. The page still sees
 * itself as hidden, so its scripts don't see a tab switch.
 */
async function drawing<T>(page: Page, capture: () => Promise<T>): Promise<T> {
  const session = await page.context().newCDPSession(page);
  try {
    // Chrome stops sending frames until each one is acknowledged.
    session.on('Page.screencastFrame', ({ sessionId }) => {
      void session.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
    });
    // The frames aren't used, so they're as small as they can be.
    await session.send('Page.startScreencast', { format: 'jpeg', quality: 1, maxWidth: 16, maxHeight: 16 });
    return await capture();
  } finally {
    // Detaching ends the screencast too, when the page can't answer.
    await session.detach().catch(() => undefined);
  }
}

/**
 * Screenshots one element, waiting up to `timeout` for it to show.
 * Playwright's own element screenshot waits for animation frames, which
 * the page in a background tab doesn't get even while it's drawing. So
 * there, the page is captured and clipped to the element.
 */
async function elementScreenshot(page: Page, target: Locator | ElementHandle, to: string, timeout: number): Promise<void> {
  if (!await inBackground(page)) {
    await target.screenshot({ path: to, timeout });
    return;
  }
  const until = Date.now() + timeout;
  const left = (): number => Math.max(1, until - Date.now());
  const secs = shownMs(timeout) / 1000;
  const answer = <T>(promise: Promise<T>): Promise<T> => withTimeout(promise, left(), `The page did not answer within ${secs} seconds`);
  while (!await answer(target.isVisible())) {
    if (left() <= VISIBLE_POLL_MS) throw new Error(stayedHidden(secs));
    await new Promise((r) => setTimeout(r, VISIBLE_POLL_MS));
  }
  // Scrolled here, since Playwright's scrolling waits for frames too.
  await answer((target as Locator).evaluate(scrollToShow));
  const box = await answer(target.boundingBox());
  if (!box) throw new Error('The element was removed or hidden during the screenshot');
  const view = await answer(page.evaluate(() => ({ width: innerWidth, height: innerHeight, x: scrollX, y: scrollY })));
  const fits = box.x >= 0 && box.y >= 0 && box.x + box.width <= view.width && box.y + box.height <= view.height;
  // One larger than the window is clipped from the whole page, whose
  // clip counts from the page's top left corner.
  const x = fits ? box.x : box.x + view.x;
  const y = fits ? box.y : box.y + view.y;
  // Whole pixels, outward, so a fractional edge isn't cut off.
  const clip = { x: Math.floor(x), y: Math.floor(y), width: Math.ceil(x + box.width) - Math.floor(x), height: Math.ceil(y + box.height) - Math.floor(y) };
  await drawing(page, () => page.screenshot({ path: to, clip, fullPage: !fits, timeout: left() }));
}

// How often a hidden element is checked again, in milliseconds.
const VISIBLE_POLL_MS = 100;

/**
 * Scrolls an element into view, and not at all when it already is. Runs
 * in the page, so it can use nothing outside itself.
 *
 * One larger than a scrolling panel (or iframe) it's in can't show
 * whole, so it's scrolled to its top or left edge. `nearest` could leave
 * it at the other end. The page's own scroller doesn't count, since the
 * whole page can be captured.
 */
function scrollToShow(node: Element | Node): void {
  const el = node as Element;
  const { width, height } = el.getBoundingClientRect();
  let block: ScrollLogicalPosition = 'nearest';
  let inline: ScrollLogicalPosition = 'nearest';
  for (let up = el.parentElement; up; up = up.parentElement) {
    const style = getComputedStyle(up);
    const root = up === document.scrollingElement;
    if (root && window === window.top) continue;
    if ((root || style.overflowY !== 'visible') && height > up.clientHeight) block = 'start';
    if ((root || style.overflowX !== 'visible') && width > up.clientWidth) inline = 'start';
  }
  el.scrollIntoView({ block, inline, behavior: 'instant' });
}

// How `notReady` starts when the element was covered.
const COVERED = 'The element stayed covered ';

// `notReady` when the call log names no reason.
function notReadyGeneral(seconds: number): string {
  return `The element wasn't ready (visible, stable, and not covered) within ${seconds} seconds`;
}

/**
 * Why the mouse can't reach the element, for a timeout Playwright gave
 * no specific reason for, or called covered: the `--at` point is
 * outside the element, or outside the window (where Playwright reports
 * whatever is under the point as covering it), or with no `--at`, the
 * whole element is off the window. (Playwright aims at the middle of
 * the element's visible part itself.) Null when none of those, or the
 * element can't be measured.
 */
async function placeProblem(page: Page, target: Locator, position: { x: number; y: number } | undefined): Promise<string | null> {
  const box = await target.boundingBox({ timeout: 1000 }).catch(() => null);
  if (!box) return null;
  const view = page.viewportSize() ?? await withTimeout(page.evaluate(() => ({ width: innerWidth, height: innerHeight })), 1000).catch(() => null);
  if (!view) return null;
  const r = Math.round;
  const size = `${r(box.width)}x${r(box.height)} pixels`;
  if (position && (position.x > box.width || position.y > box.height)) {
    return `The point ${position.x},${position.y} is outside the element, which is ${size} (${quoted('--at')} counts from its top left corner)`;
  }
  // One sentence each: plain() drops a final period.
  const win = `the ${view.width}x${view.height} window`;
  if (position) {
    const x = box.x + position.x;
    const y = box.y + position.y;
    if (x >= 0 && y >= 0 && x < view.width && y < view.height) return null;
    return `The point ${position.x},${position.y} in the element is outside ${win}, at ${r(x)},${r(y)}, so pick a point in the element's visible part`;
  }
  const shows = box.x + box.width > 0 && box.y + box.height > 0 && box.x < view.width && box.y < view.height;
  return shows ? null : `The element (${size} at ${r(box.x)},${r(box.y)}) is entirely outside ${win}, where it can't be scrolled to`;
}

// `promise`, or a rejection after `ms`: a page held by a dialog never answers.
function withTimeout<T>(promise: Promise<T>, ms: number, message = 'timed out'): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// How many elements a selector matches, or why it can't be counted.
export async function countOf(page: Page, selector: string, within?: Frame): Promise<number | string> {
  try {
    return await locate(page, selector, within).count();
  } catch (err) {
    if (page.isClosed()) return 'The tab closed';
    const message = (err as Error).message;
    if (/SyntaxError|not a valid selector|Unexpected token|Unknown engine|Unexpected end/i.test(message)) return 'It isn\'t a valid selector';
    return plain(err as Error);
  }
}

// The iframe a probe's matches are in: the `--frame` one, or else a
// ref's own (a selector without `--frame` looks in the top frame only).
// Undefined in the top frame; null when in one that can't be found.
async function matchesFrame(page: Page, selector: string, framed: boolean, within: Frame | undefined): Promise<Frame | null | undefined> {
  if (!framed) return undefined;
  return within ?? await refOwner(page, selector);
}

// The frame a ref's element is in, or null when it can't be found.
function refOwner(page: Page, selector: string): Promise<Frame | null> {
  return locate(page, selector).first().elementHandle({ timeout: 1000 })
    .then((el) => el.ownerFrame()).catch(() => null);
}

/**
 * With `--frame` (`within`), why a ref doesn't do there: it names an
 * element in another frame. Null when it's in that frame, or isn't a
 * ref, or can't be found (which the count says).
 */
export async function refFrameProblem(page: Page, selector: string, within: Frame | undefined, ids: FrameIds): Promise<string | null> {
  const ref = refOf(selector);
  if (!within || !ref) return null;
  const owner = await refOwner(page, selector);
  if (!owner || owner === within) return null;
  const where = owner === page.mainFrame() ? 'the top frame' : `F${ids.number(owner)}`;
  return `The ref ${quoted(ref)} is in ${where}, not F${ids.number(within)}. A ref names its own frame, so ${quoted('--frame')} can be left out.`;
}

/**
 * The iframe a `--frame` flag names in `tab`: undefined for none given,
 * or the tab's own (its top frame); null, having said why, for one that
 * isn't there. It takes `F2`, `T1.F2`, the tab's own `T1`, or a CDP id
 * as the output shows it (`frameId=...` or `targetId=...`, or the start
 * of one).
 */
export async function pickFrame(word: string | true | undefined, tab: ControlledTab, say: (line: string) => void): Promise<Frame | undefined | null> {
  if (word === undefined) return undefined;
  const sayMistake = (line: string): void => say(`${ERROR_PREFIX}${line}`);
  const text = word === true ? '' : word;
  // A tab's own ID is its top frame: the default, for this tab.
  const tabWord = /^[Tt](\d+)$/.exec(text);
  if (tabWord && Number(tabWord[1]) === tab.n) return undefined;
  if (tabWord) {
    sayMistake(`The ${quoted('--frame')} flag names ${quoted(`T${tabWord[1]}`)}, but the command acts on T${tab.n}`);
    return null;
  }
  const cdpId = CDP_FRAME_ARG.exec(text)?.[1];
  if (cdpId) return frameByCdpId(cdpId, tab, say);
  const ref = parseFrameRef(text);
  if (!ref) {
    sayMistake(`The ${quoted('--frame')} flag takes a frame ID, such as ${quoted('F2')} or ${quoted(`T${tab.n}.F2`)}, or a ${quoted('frameId=...')}, not ${quoted(text)}. Use ${quoted('frames')} to list them.`);
    return null;
  }
  if (ref.tab !== undefined && ref.tab !== tab.n) {
    sayMistake(`The ${quoted('--frame')} flag names a frame in ${quoted(`T${ref.tab}`)}, but the command acts on T${tab.n}`);
    return null;
  }
  const frame = findFrame(tab.page, tab.link.host.frameIds, ref.frame);
  if (!frame) say(`T${tab.n} has no frame ${quoted(`F${ref.frame}`)} now. Use ${quoted('frames')} to list its frames.`);
  return frame ?? null;
}

/**
 * A frame's CDP id as given, copied from the output or typed: `frameId=`
 * or `targetId=`, with its brackets or not, or the start of one long
 * enough not to be a slip.
 */
export const CDP_FRAME_ARG = /^\[?(?:frameId|targetId)=([0-9a-f]{6,})\]?$/i;

// The frame of `tab` whose CDP frame id starts with `id`: the top frame
// (undefined) for the tab's own target id, which is its frame id too.
async function frameByCdpId(id: string, tab: ControlledTab, say: (line: string) => void): Promise<Frame | undefined | null> {
  const upper = id.toUpperCase();
  if (tab.targetId?.toUpperCase().startsWith(upper)) return undefined;
  const hits: Frame[] = [];
  for (const node of frameNodes(tab.page, tab.link.host.frameIds)) {
    if ((await tab.link.frameCdpId(node.frame))?.toUpperCase().startsWith(upper)) hits.push(node.frame);
  }
  if (hits.length === 1) return hits[0];
  const ids = tab.link.host.frameIds;
  say(hits.length > 1
    ? `Multiple frames in T${tab.n} have ids starting with ${quoted(id)} (${hits.map((f) => `F${ids.number(f)}`).join(', ')}). Give more of it.`
    : `No frame of T${tab.n} has an id starting with ${quoted(id)}. Use ${quoted('frames')} to list them.`);
  return null;
}

// A selector as `named` gives it, marked up: a ref as an ID, any other
// selector as code, and the ref's label after it plain.
function namedMarked(page: Page, selector: string): string {
  const label = named(page, selector).slice(selector.length);
  const ref = refOf(selector);
  if (!ref) return ui`${code(selector)}${label}`;
  // Only the ref itself in `[ref=e4]` or `ref=e4`.
  const at = selector.indexOf(ref);
  return ui`${selector.slice(0, at)}${idRole(ref)}${selector.slice(at + ref.length)}${label}`;
}

// A line of a snapshot as printed: each `[ref=e4]`'s ref marked as an
// ID, and a part's `# Match 1` heading. The rest is the page's text, so
// escaped; a snapshot written to a file stays plain.
function snapshotLine(line: string): string {
  if (/^# Match \d+$/.test(line)) return heading(line);
  if (!line.includes('[ref=')) return line;
  return MARKUP + line.split(/\[ref=([^\]\s]+)\]/).map((part, i) => (i % 2 === 1 ? `[ref=${idRole(part)}]` : escapeMarkup(part))).join('');
}

/**
 * The element a command acts on among a selector's `count` matches: the
 * first one that shows, as a person would pick, so a page's hidden copy
 * (a mobile menu's link) isn't taken for it. With none showing, or one
 * match, the first, whose action then says if it stays hidden. `which`
 * says which match it is (`the first of 3 matches`), or is empty for
 * the only one.
 */
async function firstVisible(page: Page, selector: string, within: Frame | undefined, count: number): Promise<{ target: Locator; which: string }> {
  const all = locate(page, selector, within);
  if (count < 2) return { target: all.first(), which: '' };
  // Checked once, before the action, which then waits for its element
  // to show (a menu still opening). A count that fails, as when the
  // page navigates, takes the first.
  const shown = await all.filter({ visible: true }).count().catch(() => count);
  if (shown > 0 && shown < count) return { target: all.filter({ visible: true }).first(), which: `the first visible of ${count} matches` };
  return { target: all.first(), which: `the first of ${count} matches` };
}

// How many elements a selector matches, or null (said why) when none
// does or it can't be counted.
async function matches(page: Page, selector: string, say: (line: string) => void, within?: Frame, ids?: FrameIds): Promise<number | null> {
  const problem = await refProblem(page, selector) ?? (ids ? await refFrameProblem(page, selector, within, ids) : null);
  if (problem) {
    say(problem);
    return null;
  }
  const count = await countOf(page, selector, within);
  if (typeof count === 'string') say(`The selector ${quoted(selector)} can't be used: ${count}`);
  else if (count === 0) {
    const ref = refOf(selector);
    const inFrame = within && ids ? `F${ids.number(within)}` : undefined;
    // Quoted as a typed word, for the probe hint.
    const word = !/[\s'"]/.test(selector) ? selector : selector.includes("'") ? `"${selector}"` : `'${selector}'`;
    // A page still loading may not have it yet, as when the last
    // command made it leave (a redirect after an alert).
    const loading = !ref && !within && await pageSays(page, () => document.readyState === 'loading');
    say(ref ? `No element has the ref ${quoted(ref)}. Take a new snapshot for the page's refs.`
      : loading ? ui`No element matches ${code(selector)} yet, since the page is still loading (${url(page.url())}). Use ${cmd(`wait selector ${word}`)} to wait for it.`
        : `No element matches ${quoted(selector)}${inFrame ? ` in ${inFrame}` : ''}. Use ${quoted(`probe${inFrame ? ` --frame ${inFrame}` : ''} ${word}`)} to look for it.`);
  }
  return typeof count === 'number' && count > 0 ? count : null;
}

