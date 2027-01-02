// `--json` output: the shapes each command's result takes, and how a
// result travels from the run to the client that prints it.
//
// The types here are the spec's (docs/user-guide/sm-dev-json.md): change them
// together. Field names and enum meanings are fixed once released;
// fields and enum values can be added.
//
// A result is a line like any other on its way to the client, marked
// by `JSON_RESULT` so the client can print it multi-line at a terminal
// and on one line into a pipe. A command's other lines in JSON mode
// are marked `STDERR_LINE`, so stdout keeps only the JSON.

/** Starts a line that carries one command's JSON result. */
export const JSON_RESULT = '\u0000sm-dev:json ';

/** How a result is laid out: on one line, or over several. */
export type JsonLayout = 'single' | 'multi';

/** The mistake in a `--json=` value, or null for none. */
export function jsonLayoutMistake(value: string): string | null {
  return value === 'single' || value === 'multi' ? null : 'The --json flag takes single or multi, e.g. --json=multi';
}

// A result line, and the layout its command's own `--json=` gave.
const RESULT_LINE = /^\u0000sm-dev:json(?::(single|multi))? /;

/** Whether a line carries a result. */
export function isJsonLine(line: string): boolean {
  return RESULT_LINE.test(line);
}

/**
 * A result line's data (the fields after `command`) and its command's
 * own layout, or null for another line.
 */
export function jsonResultData(line: string): { data: Record<string, unknown>; layout?: JsonLayout } | null {
  const result = RESULT_LINE.exec(line);
  if (!result) return null;
  const { command: _command, ...data } = JSON.parse(line.slice(result[0].length)) as Record<string, unknown>;
  return { data, ...(result[1] ? { layout: result[1] as JsonLayout } : {}) };
}

/** A result line marked with its command's own layout, which wins over the client's. */
export function withLayout(line: string, layout: JsonLayout): string {
  return line.replace(RESULT_LINE, `\u0000sm-dev:json:${layout} `);
}

/** Starts a line the client prints to stderr rather than stdout. */
export const STDERR_LINE = '\u0000sm-dev:stderr ';

/**
 * The commands with a JSON form, by name. `scripts`, `tabs` and `menu`
 * only when they list (see `onlyInspects`), not when they pick or fire;
 * `collection` and `script` with each verb, not `script <script>`
 * (`hasJsonForm`).
 */
export const JSON_COMMANDS = [
  'list', 'status', 'scripts', 'tabs', 'frames', 'values', 'get', 'match', 'validate', 'menu', 'logs', 'probe', 'collection', 'script', 'dialog', 'remote',
];

/** The line carrying `command`'s result, `data`'s fields after `command`. */
export function jsonResult(command: string, data: object): string {
  return JSON_RESULT + JSON.stringify({ command, ...data });
}

/**
 * How a marked line prints: where it goes and its text, or null for a
 * plain line. A result is laid out as its command's `--json=` said,
 * else as `layout` (the client's), else multi-line when stdout is a
 * terminal and one line otherwise, so a program can split the output on
 * newlines.
 */
export function markedLine(line: string, layout: JsonLayout): { stderr: boolean; text: string } | null {
  const result = RESULT_LINE.exec(line);
  if (result) {
    const json = line.slice(result[0].length);
    const own = result[1] as JsonLayout | undefined;
    return { stderr: false, text: (own ?? layout) === 'multi' ? JSON.stringify(JSON.parse(json), null, 2) : json };
  }
  if (line.startsWith(STDERR_LINE)) return { stderr: true, text: line.slice(STDERR_LINE.length) };
  return null;
}

// ---------- Shared types ----------

/** Short form of a collection, inside other objects. */
export interface CollectionRef {
  /** `C2`, or a run's test collection's run (`D1`). */
  id?: string;
  name: string;
}

/** A collection in the manager. */
export interface Collection {
  /** `C2`, or a run's test collection's run (`D1`). */
  id?: string;
  /** Its id inside the manager (a UUID in SourceMonkey), not the extension's. */
  internalId: string;
  name: string;
  kind: 'container' | 'directory' | 'manifest';
  /** A directory's or manifest's location; none for a container. */
  location?: string;
  /** A run's test collection: the run's id (`D1`). */
  runCollection?: string;
  enabled: boolean;
  status: 'ok' | 'load-failed';
  /** Why it failed to load. */
  error?: string;
  scriptCount: number;
  /**
   * In `collection list` and `show`: a local collection's files that
   * differ from what it loaded, so a refresh would load them. Absent
   * when none do. `deleted` is 0 for a manifest: a refresh keeps an
   * entry whose file is gone.
   */
  onDisk?: { modified: number; deleted: number; added: number; manifest?: true };
}

export interface Tab {
  /** `T1`. */
  id: string;
  url: string;
  /** The CDP target id. */
  targetId?: string;
  /** The tab the page commands act on. */
  selected: boolean;
  /** Opened with --noscript: it runs no scripts. */
  noScript?: boolean;
  /** The saved .html file it serves its URL from, with --from-saved. */
  savedFrom?: string;
  /** Serving a saved page with --offline. */
  offline?: boolean;
  /** The tab that opened it. */
  openedBy?: string;
  /** The dialogs waiting on it for an answer, oldest first (`dialog show` has the rest). */
  dialogs?: { id: string; title: string; message?: string }[];
  /** The ids of the run's scripts running in its top frame. */
  scripts: string[];
  /** Its iframes, each after its parent; absent for none. */
  frames?: Frame[];
}

/** One of a tab's iframes. */
export interface Frame {
  /** `F3`: unique in the run. */
  id: string;
  /** The tab's id for a frame in its top frame, else the parent frame's. */
  parent: string;
  url: string;
  /** The ids of the run's scripts running in it; under another manager, expected in it. */
  scripts: string[];
  /** Its <iframe> isn't visible: no size, or hidden. */
  hidden?: true;
  /** Its CDP frame id, in its target. */
  frameId?: string;
  /** Its CDP target, when Chrome runs it in a process of its own (a frame from another site); the same id as `frameId`. */
  targetId?: string;
}

export type ScriptStatus = 'ok' | 'invalid';

/**
 * What a script is doing on one tab. The run's scripts are `running`
 * or `not-running`; a SourceMonkey-managed script has the toolbar
 * badge's states.
 */
export type TabState =
  | 'running'
  | 'not-running'
  // A manual script (`@run-at context-menu`) that matches the tab's
  // page and hasn't been run there.
  | 'manual'
  | 'error'
  | 'refused'
  | 'not-started'
  | 'unexpected'
  | 'changed'
  | 'kept-out'
  // Its page loaded before the extension started, so whether it runs
  // there is unknown.
  | 'unknown'
  // Under another manager, which doesn't say what ran: its rules match
  // the tab's page, or don't (see docs/sm-dev-violentmonkey.md).
  | 'expected'
  | 'not-expected';

export interface TabActivity {
  tab: string;
  /** `running` when it runs in any of the tab's frames. */
  state: TabState;
  /**
   * Where in the tab it runs, by frame id, the tab's own id for its top
   * frame. Absent when that's the top frame only.
   */
  frames?: string[];
  // The rest only for the run's scripts.
  /** Its rules match the tab's page (its top frame). */
  matches?: boolean;
  /** It matches and is on, so it should run there. Absent for a manual script. */
  expected?: boolean;
  /** Why it isn't expected, though it matches. */
  notExpected?: NotExpectedReason;
  /** SourceMonkey skipped it on the tab's current page, for this reason. */
  skipped?: string;
  /**
   * Under SourceMonkey, what it did on the tab's current page, in all
   * its frames. The last error names its frame when from an iframe.
   */
  menuCommands?: number;
  errors?: number;
  warnings?: number;
  lastError?: string;
  lastErrorFrame?: string;
  lastWarning?: string;
}

/** Why a script whose rules match a tab's page isn't expected there. */
export type NotExpectedReason =
  | 'disabled'           // turned off in the manager, or its collection is
  | 'manager-off'        // the manager's own switch is off
  | 'noscript';          // the tab was opened with --noscript

/** A script: one the run loaded (`1`), or one installed in SourceMonkey (`E1`). */
export interface Script {
  /** Absent in `script list` for a run's script: only its run knows its number. */
  id?: string;
  /** Under another manager, a run's script in `scripts` and `status`: its E-id in the manager. */
  installedAs?: string;
  kind: 'run' | 'installed';
  name: string;
  /** The run's scripts: the path it was loaded from. */
  file?: string;
  /** Installed scripts: the collection holding it. */
  collection?: CollectionRef;
  /** Installed scripts, in `script list`: its id inside the manager (a UUID in SourceMonkey). */
  internalId?: string;
  namespace?: string;
  version?: string;
  /** Installed scripts, in `script list`: where it is loaded from. */
  location?: string;
  enabled?: boolean;
  /** The run's scripts, and installed ones in `script list`. */
  status?: ScriptStatus;
  /** Why it is invalid. */
  error?: string;
  /** Why its last update failed, while its last good copy still runs. */
  updateError?: string;
  /**
   * Installed scripts, in `script list` and `show`: its local file
   * changed or went since it was loaded, so a refresh would load that.
   */
  onDisk?: 'modified' | 'deleted';
  /** The script `get` and `set` act on. */
  selected?: boolean;
  /** Under another manager, in `script list` and `show`: the live run whose script it is (`D1`). */
  run?: string;
  /** Under another manager: left by a run that ended (`D1`). */
  leftBy?: string;
  /** In `scripts` and `status`: what it is doing on each tab. */
  tabs?: TabActivity[];
  /** In `scripts` and `status`, a run's script under SourceMonkey: how many values it has stored. */
  values?: number;
}

/** `status`'s extra per-script facts, for the run's scripts. */
export interface StatusScript extends Script {
  /**
   * With no tab open, all its errors, from tabs since closed. With tabs,
   * each tab's are in `tabs`.
   */
  errors?: number;
  lastError?: string;
  /** Its connection prompts waiting for an answer (each also a dialog, for `dialog show`). */
  permissionPrompts?: { host: string; method: string; url: string; dialog: string }[];
}

// ---------- Each command's result ----------

/** A userscript manager, by `--manager`'s full name. */
export type ManagerName = 'sourcemonkey' | 'tampermonkey' | 'violentmonkey';

/** A manager extension in the browser, enabled or not. */
export interface BrowserManager {
  manager: ManagerName;
  /** As the extension names itself (`Tampermonkey BETA`). */
  name: string;
  version: string;
  /** Its extension id. */
  id: string;
  enabled: boolean;
  /** Its "Allow User Scripts" is on, which it needs to run scripts. */
  userScripts: boolean;
}

export interface RunSummary {
  /** `D1`. */
  id: string;
  pid: number;
  /** ISO 8601. */
  started?: string;
  browser: { address: string; owned: boolean; headless: boolean };
  /** The manager the run works with (`--manager`). */
  manager?: ManagerName;
  tabCount?: number;
  /** The loaded scripts' paths. */
  scriptFiles?: string[];
}

export interface ListData {
  runs: RunSummary[];
}

/** A browser set up for remote control. */
export interface RemoteBrowser {
  /** The name `--remote=` takes. */
  name: string;
  internalId: string;
  /** `Chrome`, `Microsoft Edge`. */
  type: string;
  connected: boolean;
  default?: true;
  /** When it last connected or disconnected, as an ISO time. */
  lastSeen: string;
  /** SourceMonkey's version in it, while it's connected. */
  version?: string;
}

export interface RemoteListData {
  browsers: RemoteBrowser[];
}

/**
 * How the client came to the run `status` shows: it started it, attached
 * to it, or picked it some other way (`--run`, or an earlier command
 * on the line); or, with none of its own, another active run.
 */
export type RunConnection = 'started' | 'attached' | 'selected' | 'other';

/** `--version`: the package's version and the directory sm-dev runs from. */
export interface VersionData {
  version: string;
  /** The `sourcemonkey` package directory. */
  dir: string;
  /** A newer published version, and the command that updates to it or runs it, if sm-dev is sure of one. */
  update?: { latest: string; command?: string };
}

export interface StatusData {
  run?: RunSummary & {
    connection?: RunConnection;
    /** Started with `--detach`, so it outlives the client that started it. */
    detached?: boolean;
    /** Whether the browser has SourceMonkey; absent when it couldn't be told. */
    sourceMonkey?: 'installed' | 'disabled' | 'absent';
    /** The managers in the browser; absent when they couldn't be told. */
    managers?: BrowserManager[];
    /** The run's test collection, once a script was pushed. */
    testCollection?: string;
    /**
     * The manager's own switch is off, so no scripts run: SourceMonkey's
     * script injection switch, or another manager's on/off switch.
     */
    managerOff?: true;
    /** The run's log file. */
    log?: string;
    /** Where a temp browser saves downloads. */
    downloads?: string;
  };
  tabs: Tab[];
  /** Tabs the run's tabs opened that it couldn't attach to; absent for none. */
  unattachedTabs?: UnattachedTab[];
  /** The selected tab, whose states `scripts` gives first. */
  tab?: string;
  scripts: StatusScript[];
}

/** The browser `status` shows with no run: the `--existing-browser` or `--open-browser` one, and its managers. */
export interface BrowserStatus {
  address: string;
  /** Whether a browser answers there. */
  answering: boolean;
  /** Chrome's version, when it answers. */
  version?: string;
  headless?: boolean;
  /** The manager `--manager` picks. */
  manager: ManagerName;
  /** The managers in it; absent when they couldn't be told. */
  managers?: BrowserManager[];
}

/**
 * `status` with no run picked (no --run, start or attach): the browser
 * the line names (with `--existing-browser` or `--open-browser`), and
 * every active run's status, each with `connection: "other"`.
 */
export interface StatusRunsData {
  browser?: BrowserStatus;
  runs: StatusData[];
}

export interface TabsData {
  tabs: Tab[];
  /** Tabs the run's tabs opened that it couldn't attach to; absent for none. */
  unattachedTabs?: UnattachedTab[];
}

/** A tab a run's tab opened that the run couldn't attach to. `closetab` closes it. */
export interface UnattachedTab {
  /** `T5`. */
  id: string;
  /** Its address when it opened. */
  url: string;
  /** The tab that opened it. */
  openedBy: string;
}

/** One dialog waiting for an answer, as `dialog show` gives it. */
export interface WaitingDialog {
  /** `T1.2`: its tab, and a number counting that tab's dialogs. */
  id: string;
  tab: string;
  /** Its kind: `Confirm`, `Connection permission`. */
  title: string;
  /** Who wrote its text. */
  from: 'page' | 'Chrome' | 'SourceMonkey';
  /** The `From:` line in text output. */
  fromText: string;
  message?: string;
  /** When it opened, as an ISO 8601 time. */
  openedAt: string;
  /** The command running when it opened. */
  openedDuring?: string;
  /** Whether `dialog` commands apply to it by default. */
  default: boolean;
  fields: { name: string; value?: string[]; default?: string[]; multiple?: boolean; command: string }[];
  buttons: { label: string; role?: 'accept' | 'cancel'; does?: string; command: string }[];
}

/** `dialog show`: the dialogs waiting on one tab. */
export interface DialogShowData {
  /** The id of the dialog `dialog` commands apply to by default; absent with none waiting. */
  default?: string;
  dialogs: WaitingDialog[];
  /** The other tabs with dialogs waiting. */
  otherTabs?: string[];
}

export interface FramesData {
  tabs: {
    tab: string;
    url: string;
    /** The scripts in its top frame. */
    scripts: string[];
    /** Its iframes; with a frame named, that one and those in it. */
    frames: Frame[];
  }[];
}

export interface ScriptsData {
  /** The selected tab. */
  tab?: string;
  /** The run's scripts, then the installed scripts on the selected tab. */
  scripts: Script[];
}

export interface ValuesData {
  /** With a tab named (`values T2`): only the scripts running there. */
  tab?: string;
  scripts: { script: string; name: string; values: Record<string, unknown> }[];
}

export interface GetData {
  script: string;
  key: string;
  found: boolean;
  value?: unknown;
}

export interface MatchPage {
  url: string;
  tab?: string;
  matches: boolean;
  /** The rules that matched it. */
  matchedBy: string[];
  /** The rules that excluded it; absent for none. */
  excludedBy?: string[];
  /** With --frames: the tab's iframes, each checked by its own URL. */
  frames?: MatchFrame[];
}

export interface MatchFrame {
  id: string;
  parent: string;
  url: string;
  /** False too for a script with @noframes. */
  matches: boolean;
  matchedBy: string[];
  excludedBy?: string[];
  /** Its rules match, but @noframes keeps it out of frames. */
  noframes?: true;
}

export interface MatchData {
  results: {
    /** The script's id in a run, else its file or URL. */
    script: string;
    name: string;
    /** False for a script that can't run anywhere. */
    valid: boolean;
    /** Why it can't. */
    error?: string;
    pages: MatchPage[];
  }[];
}

export interface ValidateData {
  results: {
    /** The script's file or URL. */
    script: string;
    verdict: 'ok' | 'invalid' | 'unchecked';
    /** Why it is invalid, or couldn't be checked. */
    error?: string;
    /** Absent when there are none. */
    warnings?: string[];
  }[];
}

export interface MenuData {
  tabs: {
    tab: string;
    url: string;
    /**
     * `builtin: 'run'` marks a manual script's "Run this script", listed
     * first under it whether or not it has run.
     */
    commands: {
      id: string; script: string; name: string; builtin?: 'run';
      /** Registered in an iframe: the frame's id (`F3`). */
      frame?: string;
    }[];
  }[];
}

export interface LogsData {
  /** The tab asked for; absent for `all`. */
  tab?: string;
  /** The script asked for. */
  script?: string;
  lines: LogLine[];
  /** The position reached, as a log ID, for the next `--since`. */
  until: number;
}

/** A log line (see docs/sm-dev-logs.md). */
export interface LogLine {
  /** Its log ID: when it arrived, in microseconds since the epoch. */
  id: number;
  /** ISO 8601. */
  time: string;
  tab?: string;
  /** From an iframe of the tab: its id (`F3`). */
  frame?: string;
  script?: string;
  source: 'sm' | 'event' | 'script' | 'page';
  /** Other sources it belongs to: a script's throw is `event`, also `sm` and `script`. */
  also?: ('sm' | 'event' | 'script' | 'page')[];
  /** The console type, the Log entry's level, or the event's name. */
  kind: string;
  text: string;
}

export interface ProbeData {
  /** The tab probed, and its page. */
  tab: string;
  url: string;
  selectors: {
    selector: string;
    /** Absent when the selector is invalid. */
    count?: number;
    /** Why the selector is invalid. */
    error?: string;
    /**
     * With --css or --html, for matches in an iframe: its id (`F2`).
     * Their `css` works within it (`--frame F2`).
     */
    frame?: string;
    /** With --css or --html: the first matches. */
    matches?: { css?: string; html?: string }[];
  }[];
}

export interface CollectionListData {
  collections: Collection[];
}

export interface ScriptListData {
  /** When one was named. */
  collection?: CollectionRef;
  scripts: Script[];
}

/** `collection show`: the collection with its scripts. */
export interface CollectionShowData {
  collection: Collection & { scripts: Script[] };
}

/** `collection enable`, `disable` and `rename`: the collection after. */
export interface CollectionChangeData {
  collection: Collection;
}

export interface CollectionAddData {
  /** With its scripts, or as it was when it was there `already`. */
  collection: Collection;
  /** The scripts added. */
  scripts: Script[];
  /** Other copies of its scripts, which it disabled. */
  turnedOff?: Script[];
  /** Its location was a collection already, so nothing changed. */
  already?: true;
}

/** `collection update-file`: what covers the path, each as its own update gives it. */
export interface CollectionUpdateFileData {
  collections: CollectionUpdateData[];
  /** Scripts of container collections, installed from the path. */
  scripts: ScriptUpdateData[];
  /** What couldn't be updated, by name. */
  failed?: { name: string; error: string }[];
}

export interface CollectionUpdateData {
  /** As it is after. */
  collection: Collection;
  /** Its scripts that were added or loaded different text. */
  updated: Script[];
  /** How many loaded the same text. */
  unchanged: number;
  /** Its scripts that are gone, as they were. */
  removed: Script[];
  /** Under another manager: its scripts that couldn't be updated, each with `updateError`. */
  failed?: Script[];
}

/** `script enable`, `disable`, `move` and `uninstall`: the script after (or as it was, `removed`). */
export interface ScriptChangeData {
  script: Script;
  /** `script uninstall`: it is gone. */
  removed?: true;
  /**
   * `script enable`, `move` and `install`: its other copies that were
   * running, turned off, as the viewer does.
   */
  turnedOff?: Script[];
  /** It is enabled, but its collection is disabled, so it doesn't run. */
  collectionDisabled?: true;
}

export interface ScriptUpdateData {
  script: Script;
  /** It loaded different text. */
  updated: boolean;
}

export interface ScriptInstallData extends Pick<ScriptChangeData, 'turnedOff' | 'collectionDisabled'> {
  script: Script;
  /** It was already installed there, so nothing changed. */
  already?: true;
  /** Under another manager: it replaced the script with the same name and namespace. */
  replaced?: true;
}

/** `script log`: SourceMonkey's log of it in this browser session, as the script's Log tab shows. */
export interface ScriptLogData {
  script: Script;
  /** Oldest first. Absent with `--out`. */
  entries?: ScriptLogEntry[];
  /** With `--out`: the file it was written to, as text. */
  out?: string;
}

export interface ScriptLogEntry {
  /** ISO 8601. */
  time: string;
  level: string;
  /** What made it: `gm-log`, `script-wrapper`, `manual-update`, ... */
  source: string;
  message: string;
  /** Chrome's id for the tab it came from. */
  tabId?: number;
  /** The load state it moved the script to, such as `ok` or `refresh-failed`. */
  state?: string;
  /** For one that stands for more than one, how many, and when the latest came. */
  count?: number;
  lastTime?: string;
}

/** An open tab of a browser with no run, by Chrome's id for it, as log entries give it. */
export interface BrowserTab {
  tabId: number;
  url: string;
  title: string;
  /** The tab in front in its window. */
  active?: true;
  /** The tab used last, of all windows. */
  current?: true;
}

/** What a script is doing in a `BrowserTab`. */
export interface ScriptInTab {
  state: TabState;
  /** The error, for `error`. */
  message?: string;
  /** It matches only the page's iframes. */
  framesOnly?: true;
}

/** `script tabs`: the open tabs it matches or ran in. */
export interface ScriptTabsData {
  script: Script;
  tabs: (BrowserTab & ScriptInTab)[];
}

/** `script find`: the enabled ones first. */
export interface ScriptFindData {
  /** The page URL given. */
  url?: string;
  scripts: FoundScript[];
}

export interface FoundScript extends Script {
  /** It loaded, and it and its collection are enabled. */
  active: boolean;
  /** How many open tabs it is running in; absent when the manager doesn't say. */
  runningTabs?: number;
  /** With a page URL: whether it would run there. */
  wouldRun?: boolean;
}

/** An open tab, with the scripts that match or ran there. */
export interface TabWithScripts extends BrowserTab {
  scripts: ({ script: Script } & ScriptInTab)[];
}

/** `tabs` with `--remote`: the open tabs that have scripts. */
export interface TabsRemoteData {
  tabs: TabWithScripts[];
}

/** `status` with `--remote`: the browser, and the scripts on its current tab. */
export interface StatusRemoteData {
  remote: {
    /** The name `--remote=` takes. */
    name: string;
    internalId: string;
    default?: true;
    type: string;
    version: string;
    os: string;
    /** SourceMonkey's version. */
    sourceMonkey: string;
  };
  /** SourceMonkey's switch for all scripts. */
  scriptsOn: boolean;
  scriptCount: number;
  /** Those that loaded, and are enabled along with their collection. */
  activeScriptCount: number;
  collectionCount: number;
  /** How many scripts are running, and in how many open tabs. */
  runningScriptCount: number;
  runningTabCount: number;
  /** The tab used last; absent when it has no scripts. */
  currentTab?: TabWithScripts;
}

export interface ScriptPrintData {
  /** Its id, absent for another run's script. */
  script?: string;
  name: string;
  /**
   * With `--file`, the file printed: a `@require`, `@resource` or
   * `@icon` by its URL, or a site icon by its name (`site-icons/github.com.svg`).
   */
  file?: { kind: 'require' | 'resource' | 'icon'; url: string; name?: string } | { kind: 'site-icon'; path: string; sites: string[] };
  /** The installed text; absent with `--out`. */
  text?: string;
  /** With `--out`, the file written, absolute. */
  out?: string;
}

export interface ScriptSaveData {
  /** Its id, absent for another run's script. */
  script?: string;
  name: string;
  /** The directory saved into, absolute. */
  dir: string;
  /** Each file written; `path` is relative to `dir`. */
  files: { kind: 'script' | 'require' | 'resource' | 'icon'; url?: string; name?: string; path: string }[];
  /** With `--include site-icons`: the script's site icons, in the order a page shows them. */
  siteIcons?: SiteIcon[];
  /** What wasn't saved, and why. */
  notes?: string[];
}

/** One of a script's site icons, as a page shows it. */
export interface SiteIcon {
  /** Where `script save` writes it, relative to its directory; absent for none found (the globe). */
  path?: string;
  /** Where it came from; absent for none found, or for one cached before that was kept. */
  source?: 'favicon-store' | 'page' | 'favicon.ico' | 'google';
  /** The sites it stands for, by the URL it links to. */
  sites: string[];
}

/** A `@require` or `@resource`. */
export interface FileStatus {
  /** As the header gives it. */
  url: string;
  /** `not-loaded` when the script failed to load. Absent when the manager doesn't say. */
  status?: 'ok' | 'not-loaded';
  /** The local file read in its place. */
  local?: string;
}

/** A script in full, for `script show`. */
export interface ScriptDetails extends Script {
  description?: string;
  author?: string;
  /** When its current text was loaded, ISO 8601. */
  updatedAt?: string;
  matching: { match: string[]; include: string[]; exclude: string[]; excludeMatch: string[] };
  /** `document-idle` when the header gives none. */
  runAt: string;
  grants: string[];
  requires: FileStatus[];
  resources: (FileStatus & { name: string })[];
  /**
   * Its own `@icon`, resolved; `path` is where `script save` writes it,
   * and `local` the local file read in its place.
   */
  icon?: { url: string; path?: string; local?: string };
  /** Its site icons, in page order; absent until they have been looked up. */
  siteIcons?: SiteIcon[];
  /** Absent when the manager doesn't say. */
  valueCount?: number;
}

export interface ScriptShowData {
  script: ScriptDetails;
}
