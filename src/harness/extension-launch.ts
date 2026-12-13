// A throwaway Chromium with the package's built SourceMonkey (dist/)
// loaded: sm-dev's temp browser, the `sourcemonkey/harness`
// fixture's, and the repo's own e2e suites'. With `--manager`, a
// fetched Tampermonkey or Violentmonkey instead (manager-fetch.ts).
//
// - Playwright's Chromium, since Google Chrome (137+) ignores
//   `--load-extension`. Hidden runs use Chrome's new headless mode
//   (`--headless=new`), the only headless mode that loads extensions,
//   with a windowed Chrome's user agent (see `windowedUserAgent`) and
//   a mouse (see `MOUSE_SETTINGS`).
// - A fresh profile in a temp directory, deleted when the browser is
//   closed. "Allow User Scripts" is turned on through Chrome's own
//   extensions page, in place of a click (chrome.userScripts is
//   undefined without it). On macOS and Windows, Chrome ignores it
//   when it's written to the profile's Preferences.
// - Launched as a persistent context (a profile directory needs one),
//   which has no Playwright `Browser`. A caller that needs one (sm-dev's
//   run, the fixture's `browser`) connects over CDP to the launched
//   browser's port; the e2e suites use the context as it is.

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { BrowserContext } from '@playwright/test';

import { allowUserScripts } from './browser-extensions.js';
import { leaveDialogsOpen } from './console-commands.js';
import { ExtensionMissingError, extensionIdFromKey, findExtensionWorker, sourceMonkeyExtensionId } from './extension-backend.js';
import { fetchedDir } from './manager-fetch.js';
import { MANAGERS, managerFlag, type ManagerName } from './managers.js';
import { loadPlaywright, missingChromium } from './playwright-chromium.js';
import { rebuildAdvice } from './rebuild-advice.js';
import { quoted } from './output-style.js';
import { SHOW_SUGGESTIONS_KEY } from '../suggestions.js';

// dist/, beside lib/: in the checkout, and in an installed package,
// which ships both.
export const EXTENSION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist');

export interface ExtensionLaunchOptions {
  /** The debugging port, which must be free. Chrome picks one when not given. */
  port?: number;
  /** A visible window. Hidden otherwise. */
  headed?: boolean;
  /** Without sound (the default), or with it when false. */
  muted?: boolean;
  /** More Chrome flags. */
  args?: string[];
  /**
   * Chrome's own download manager saves downloads here, rather than
   * Playwright's, which hides their real names and paths from
   * `chrome.downloads`.
   */
  downloadsDir?: string;
  /**
   * Another Playwright client drives the browser, over `endpoint`. The
   * launch's own client then leaves the pages' dialogs to it; otherwise
   * it would dismiss them first.
   */
  connectedElsewhere?: boolean;
  /** The manager to load in place of SourceMonkey, already fetched. */
  manager?: ManagerName;
  /** With `manager`: turn on its "Allow access to file URLs". */
  fileAccess?: boolean;
  /**
   * With `manager`: optional API permissions of its manifest to grant
   * ahead, such as Tampermonkey's `downloads`, which it otherwise asks
   * for through a bubble a hidden browser can't show.
   */
  permissions?: string[];
  /**
   * Keep Chrome's back/forward cache, which Playwright turns off by
   * default. Tests of pages restored from it ask for it.
   */
  backForwardCache?: boolean;
}

export interface LaunchedExtensionBrowser {
  /** The launched browser's CDP endpoint, for a client to connect to. */
  endpoint: string;
  /** The launch's own Playwright context: the browser's default one. */
  context: BrowserContext;
  /** The temp profile, deleted by `close`. */
  profile: string;
  /** Closes the browser and deletes its profile. */
  close(): Promise<void>;
}

/**
 * Launches Chromium with SourceMonkey loaded, or `options.manager`.
 * Throws an error saying why when it can't. It has one blank tab,
 * opened after the warm-up (see `warmUp`), for a run's first tab.
 */
export async function launchExtensionBrowser(options: ExtensionLaunchOptions = {}): Promise<LaunchedExtensionBrowser> {
  const manager = options.manager ?? 'sourcemonkey';
  const dir = managerDir(manager);
  const headed = options.headed === true;
  const profile = mkdtempSync(path.join(os.tmpdir(), 'sm-dev-extension-'));
  let context: BrowserContext | undefined;
  const close = async (): Promise<void> => {
    await context?.close().catch(() => undefined);
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may hold a file briefly */ }
  };
  try {
    if (manager === 'sourcemonkey') await prepareProfile(profile, options.downloadsDir);
    else writePreferences(profile, fetchedId(dir, manager), options.downloadsDir, { fileAccess: options.fileAccess, permissions: options.permissions });
    // Port 0 has Chrome pick a free port and write it to the profile.
    // A port picked here could be taken before Chrome binds it, and the
    // run would connect to whatever took it. A port given is checked
    // first, since Chrome starts without its port when it's taken.
    if (options.port !== undefined && !await portFree(options.port)) {
      throw new Error(portInUse(options.port));
    }
    context = await launch(profile, headed, [`--remote-debugging-port=${options.port ?? 0}`, ...(options.muted === false ? [] : ['--mute-audio']), ...(options.args ?? [])], dir, options.backForwardCache === true);
    // Chrome writes the port it picked; one given, it doesn't.
    const endpoint = `http://127.0.0.1:${options.port ?? await pickedPort(profile)}`;
    // SourceMonkey's was turned on with its first run (prepareProfile).
    if (manager !== 'sourcemonkey') await allowUserScripts(endpoint, fetchedId(dir, manager));
    if (options.connectedElsewhere) leaveDialogsOpen(context);
    if (options.downloadsDir) await chromeDownloads(context);
    if (manager === 'sourcemonkey') await warmUp(context);
    else if (manager === 'tampermonkey') await quietTampermonkey(context, fetchedId(dir, manager));
    // The launch's first tab predates the warm-up, so scripts fail in
    // it. A new one replaces it (opened first: a headed browser with
    // no tab left would quit).
    const stale = context.pages();
    await context.newPage();
    for (const page of stale) await page.close();
    return { endpoint, context, profile, close };
  } catch (err) {
    await close();
    if (err instanceof ExtensionMissingError) throw new Error(extensionNotLoaded('Chromium', EXTENSION_DIR));
    throw err;
  }
}

const PICKED_PORT_WAIT_MS = 10_000;

/**
 * The debugging port Chrome picked, which it writes to the profile.
 * Chrome writes the file once the port is open. That can be just after
 * Playwright's launch returns, and this waits for it. A first line
 * without its newline is still being written.
 */
export async function pickedPort(profile: string): Promise<string> {
  const file = path.join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + PICKED_PORT_WAIT_MS;
  for (;;) {
    let port = '';
    try {
      const text = readFileSync(file, 'utf8');
      if (text.includes('\n')) port = text.split('\n')[0].trim();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    if (port) return port;
    if (Date.now() > deadline) throw new Error(`Chrome didn't write its debugging port to ${file} within ${PICKED_PORT_WAIT_MS / 1000}s`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** The folder a temp browser loads the manager from. Throws when it isn't there. */
export function managerDir(manager: ManagerName): string {
  const dir = manager === 'sourcemonkey' ? EXTENSION_DIR : fetchedDir(manager);
  if (!existsSync(path.join(dir, 'manifest.json'))) {
    throw new Error(manager === 'sourcemonkey' ? `The built extension is missing from ${EXTENSION_DIR}. ${rebuildAdvice()}`
      : `${MANAGERS[manager].label} isn't fetched. Fetch it with ${quoted(`sm-dev ${managerFlag(manager)} manager fetch`)}`);
  }
  return dir;
}

/** Why a temp browser can't be launched on `port`: something listens there. */
export function portInUse(port: number): string {
  return `Port ${port} is already in use. Use ${quoted('--existing-browser')} to connect to a browser there, or pick another port.`;
}

/** Why a temp browser's run can't go on: the manager's worker never showed up. */
export function extensionNotLoaded(browser: string, dir: string): string {
  return `${browser} did not load the extension from ${dir}`;
}

/** Whether nothing listens on `port` on this machine. */
export function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

// The user agent a windowed Chrome of this version sends, in Chrome's
// reduced form (`Chrome/153.0.0.0`). A hidden one says HeadlessChrome,
// which some servers refuse, and the extension fetches a script's
// `@require`s and `GM_xmlhttpRequest`s with it. Only the user agent
// string changes: the client hints (`Sec-CH-UA`,
// `navigator.userAgentData`) still name HeadlessChrome. Null when the
// version can't be read; the browser's own is kept then.
export async function windowedUserAgent(executable: string): Promise<string | null> {
  const version = process.platform === 'win32'
    // There `chrome.exe --version` opens a window instead of printing;
    // the version is the name of a folder beside it.
    ? readdirSync(path.dirname(executable)).find((name) => /^\d+\.\d+\.\d+\.\d+$/.test(name)) ?? ''
    : await new Promise<string>((resolve) => {
      // Long enough for a slow machine, where the first start of a browser
      // can take over 5s.
      execFile(executable, ['--version'], { timeout: 30_000 }, (err, stdout) => resolve(err ? '' : stdout));
    });
  const major = /(\d+)\.\d+\.\d+\.\d+/.exec(version)?.[1];
  if (!major) return null;
  const platform = process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7'
    : process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64'
      : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

/**
 * Turns off Tampermonkey's "installed" page, which it opens in a new
 * tab a second or so after each start of a copy loaded with
 * `--load-extension` (Chrome installs it anew each time): its
 * `notification_showUpdate` setting, set before it gets that far.
 */
export async function quietTampermonkey(context: BrowserContext, id: string): Promise<void> {
  const ours = (w: { url(): string }): boolean => w.url().startsWith(`chrome-extension://${id}/`);
  const worker = context.serviceWorkers().find(ours) ?? await context.waitForEvent('serviceworker', { predicate: ours, timeout: 10_000 });
  await worker.evaluate(async () => {
    const key = '!extdb.#config';
    const config = (await chrome.storage.local.get(key))[key] ?? { origin: 'normal', value: {} };
    config.value.notification_showUpdate = 'off';
    await chrome.storage.local.set({ [key]: config });
  });
}

/** The id of a fetched manager, from the key its manifest was given. */
export function fetchedId(dir: string, manager: ManagerName): string {
  const { key } = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as { key?: unknown };
  if (typeof key !== 'string') throw new Error(`The extension in ${dir} has no key in its manifest. Fetch it again with ${quoted(`sm-dev --manager ${MANAGERS[manager].short} manager fetch`)}`);
  return extensionIdFromKey(key);
}

// Blink's settings for a mouse: a fine pointer that can hover. With no
// pointing device, new headless matches `(hover: none)` and
// `(pointer: none)`, so a page hides what it shows on hover (GitHub's
// tooltips) as on a phone. The values are Blink's bit flags: hover 2,
// fine pointer 4.
export const MOUSE_SETTINGS = '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4';

// The longest path `profileTempEnv` gives a browser for its temp folder.
// - At startup, the browser makes a folder in its temp folder
//   (`org.chromium.Chromium.*` for Chromium, `com.google.Chrome.*` for
//   Chrome) and puts its singleton socket there. That socket is how a
//   second launch on the profile finds the running browser.
// - The OS limits a Unix socket's path to 104 bytes on macOS and 108 on
//   Linux, with the closing null byte (`sun_path` in `sockaddr_un`). The
//   browser fails to start when the path is longer.
// - The 103 below is macOS's limit, the smaller one, less the null byte.
//   macOS is also where the limit matters, since its temp folder's path
//   is long. The browser on Windows has no singleton socket, so the check
//   is skipped there.
const MAX_TEMP_LENGTH = 103 - '/org.chromium.Chromium.XXXXXX/SingletonSocket'.length;

/**
 * Creates a `tmp` folder in `profile` and returns an environment that
 * makes it a browser's temp directory. The browser's own temp files, which
 * it leaves when it is killed (its singleton socket's folder), are then
 * deleted with the profile. Returns undefined, for the usual environment,
 * when that path is too long, as macOS's temp directory makes it.
 */
export function profileTempEnv(profile: string): NodeJS.ProcessEnv | undefined {
  const temp = path.join(profile, 'tmp');
  if (process.platform !== 'win32' && temp.length > MAX_TEMP_LENGTH) return undefined;
  mkdirSync(temp, { recursive: true });
  return { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp };
}

async function launch(
  profile: string, headed: boolean, args: string[] = [], dir = EXTENSION_DIR, backForwardCache = false,
): Promise<BrowserContext> {
  const { chromium, install } = await loadPlaywright();
  // Playwright's own message names only the missing path.
  const missing = missingChromium(chromium.executablePath(), install);
  if (missing) throw new Error(missing);
  const userAgent = headed ? null : await windowedUserAgent(chromium.executablePath()).catch(() => null);
  try {
    return await chromium.launchPersistentContext(profile, {
      // `headless: false` keeps Playwright from adding its own headless
      // flag (the old mode, which doesn't load extensions); a hidden
      // browser gets `--headless=new` instead.
      headless: false,
      env: profileTempEnv(profile),
      // The run closes it as it stops, on the signals it handles itself.
      // Playwright's own handlers would close it first, and the run would
      // report the browser gone. It still closes it if sm-dev exits.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      // A visible browser gets no emulated viewport, so its windows are
      // sized as in a browser a person runs. Playwright's default (a
      // fixed 1280x720) resizes every window it sees in a visible browser
      // to fit, popups such as SourceMonkey's connection prompt included.
      // A hidden one keeps the default: nobody sees its windows, and its
      // pages keep the size they always had.
      ...(headed ? { viewport: null } : {}),
      ...(backForwardCache ? { ignoreDefaultArgs: ['--disable-back-forward-cache'] } : {}),
      args: [
        ...(headed ? [] : ['--headless=new', MOUSE_SETTINGS]),
        ...(userAgent ? [`--user-agent=${userAgent}`] : []),
        ...extensionArgs(dir),
        ...args,
      ],
    });
  } catch (err) {
    // Playwright's message starts with the call's name, and may go on
    // for lines (a boxed install hint); the first line says what failed.
    const first = (err as Error).message.split('\n')[0].replace(/^browserType\.\w+: /, '');
    throw new Error(`Chromium could not start: ${first}`);
  }
}

/**
 * Installs a script and removes it again, before the run opens its tab.
 *
 * - In a fresh profile, a tab opened before the extension's first script
 *   install can't message the extension, even after a reload: a script
 *   that runs there reports that it couldn't read its stored GM values.
 *   Only a tab in a new renderer process (another site) recovers.
 * - The run pushes its scripts after its tab is open, so it needs a tab
 *   opened after this. See TODO.md.
 */
export async function warmUp(context: BrowserContext): Promise<void> {
  const worker = await findExtensionWorker(context);
  await worker.evaluate(async (text) => {
    const api = (self as unknown as { SourceMonkey: WarmUpApi }).SourceMonkey;
    const run = 'sm-dev-warm-up';
    await api.writeRunScript({ run, text });
    await api.releaseRun(run);
  }, '// ==UserScript==\n// @name sm-dev warm-up\n// @match https://sm-dev.invalid/*\n// ==/UserScript==\n');
}

// The part of the worker's `self.SourceMonkey` `warmUp` calls.
interface WarmUpApi {
  writeRunScript(args: { run: string; text: string }): Promise<unknown>;
  releaseRun(runId: string): Promise<void>;
}

/**
 * Readies a new profile for SourceMonkey (Preferences, "Allow User
 * Scripts" on, first run done, suggestions off), for a browser started
 * with `extensionArgs`. Also for a test's own browser, launched outside
 * Playwright.
 */
export async function prepareProfile(profile: string, downloadsDir?: string): Promise<void> {
  writePreferences(profile, await sourceMonkeyExtensionId(), downloadsDir);
  await primeFirstRun(profile);
}

/** The Chrome flags that load the package's SourceMonkey (or the extension in `dir`), and only it. */
export function extensionArgs(dir = EXTENSION_DIR): string[] {
  return [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`];
}

// Pins the extension to the toolbar, with the key Chrome writes when
// that is clicked, and makes the `grants` asked for ("Allow access to
// file URLs", optional permissions) the same way. Those are tested only
// on Linux: macOS and Windows may ignore them, as they do "Allow User
// Scripts" (see `allowUserScripts`). With `downloadsDir`, also the keys
// Chrome writes when the download location is changed in its settings:
// `directory_upgrade` marks it user-chosen, so Chrome doesn't fall back
// to its platform default.
export function writePreferences(
  profile: string, extensionId: string, downloadsDir?: string,
  grants: { fileAccess?: boolean; permissions?: string[] } = {},
): void {
  const dir = path.join(profile, 'Default');
  mkdirSync(dir, { recursive: true });
  // `granted_permissions` is what the person approved, `active_permissions`
  // what the extension holds now: both, as Chrome writes them.
  const granted = grants.permissions?.length ? { api: grants.permissions } : undefined;
  const settings = {
    ...(grants.fileAccess ? { newAllowFileAccess: true } : {}),
    ...(granted ? { granted_permissions: granted, active_permissions: granted } : {}),
  };
  const prefs = {
    extensions: { settings: { [extensionId]: settings }, pinned_extensions: [extensionId] },
    ...(downloadsDir ? { download: { default_directory: downloadsDir, directory_upgrade: true, prompt_for_download: false } } : {}),
  };
  writeFileSync(path.join(dir, 'Preferences'), JSON.stringify(prefs));
}

// Hands downloads back to Chrome. Playwright has told it to save every
// download under a GUID name in its own temp dir (CDP
// `Browser.setDownloadBehavior: allowAndName`), with no option to opt
// out. `default` undoes that, so the Preferences above apply.
async function chromeDownloads(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  try {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' });
    await cdp.detach();
  } finally {
    await page.close();
  }
}

/**
 * Marks the extension's first run done and turns on its "Allow User
 * Scripts", in a launch of its own before the run's.
 *
 * - On a first run, the extension opens its collections page, which
 *   would be a stray tab in the run.
 * - That starts while the browser is still starting, so the flag can't
 *   be set in time in the run's own launch. Set here, it's in storage
 *   for the next launch, whose first-run check then does nothing.
 * - Also turns off "Show suggested scripts".
 * - Chrome keeps "Allow User Scripts" in the profile, so the extension
 *   has it from the start of the next launch.
 */
async function primeFirstRun(profile: string): Promise<void> {
  const context = await launch(profile, false, ['--remote-debugging-port=0']);
  try {
    await markFirstRunDone(context);
    await allowUserScripts(`http://127.0.0.1:${await pickedPort(profile)}`, await sourceMonkeyExtensionId());
  } finally {
    // A clean close is what writes the storage to disk.
    await context.close();
    // So the next launch's port isn't read from this one's file.
    rmSync(path.join(profile, 'DevToolsActivePort'), { force: true });
  }
}

/** Records SourceMonkey's first run as done, and turns off "Show suggested scripts". */
export async function markFirstRunDone(context: BrowserContext): Promise<void> {
  const worker = await findExtensionWorker(context);
  // Key mirrors FIRST_RUN_DONE_KEY in src/extension/script-store.ts.
  // Suggestions off too, so the collections page shows the run's
  // own scripts without a box of suggestions above them.
  await worker.evaluate((key) => chrome.storage.local.set({ firstRunComplete: true, [key]: false }), SHOW_SUGGESTIONS_KEY);
}
