# sm-dev JSON output

The `--json` option makes sm-dev print each command's result as JSON instead of
text, for other programs to read. This page is the spec for that
output: how sm-dev prints it, and the fields of each command's result.

- For the commands themselves, see the
  [sm-dev reference](sm-dev-reference.md).
- For how sm-dev produces the output, see
  [sm-dev-json-design.md](../sm-dev-json-design.md).

## Contents

- [Turning it on](#turning-it-on)
- [Layout](#layout)
- [stdout and stderr](#stdout-and-stderr)
- [Result objects](#result-objects)
- [Schemas](#schemas)
  - [Stability](#stability)
  - [Shared types](#shared-types)
- [Commands](#commands)
  - [`status`](#status)
  - [`--version`](#--version)
  - [`list`](#list)
  - [`tabs`](#tabs)
  - [`frames`](#frames)
  - [`scripts`](#scripts)
  - [`values`](#values)
  - [`get`](#get)
  - [`match`](#match)
  - [`validate`](#validate)
  - [`menu`](#menu)
  - [`logs`](#logs)
  - [`probe`](#probe)
  - [`dialog show`](#dialog-show)
  - [`collection list`](#collection-list)
  - [`collection find`](#collection-find)
  - [`script list`](#script-list)
  - [`script find`](#script-find)
  - [`script show`](#script-show)
  - [`script log`](#script-log)
  - [`script tabs`](#script-tabs)
  - [`script print`](#script-print)
  - [`script save`](#script-save)
  - [`collection show`](#collection-show)
  - [Commands that change things](#commands-that-change-things)
  - [What a result covers](#what-a-result-covers)
  - [Commands without a JSON form](#commands-without-a-json-form)

## Turning it on

- **`--json` as a global option** (before the first command) turns on
  JSON for every command that has a JSON form. The other commands print
  text as usual (see
  [Commands without a JSON form](#commands-without-a-json-form)).
- **`--json` or `--nojson` on one command** (`scripts --json`) turns
  JSON on or off for that command only, overriding the global option.
  This is mostly for testing.
- **Both take an optional layout:** `--json=single` or `--json=multi`
  (see [Layout](#layout)). A command's own `--json` with no layout uses
  the global option's layout.

## Layout

Each command prints one JSON object: its result.

- At a terminal, each object is spread over multiple lines, as in the
  examples below, so people can read it.
- When the output is piped, each object is on one line (JSON Lines), so
  a program can split the output on newlines. `gh --json` does the
  same.
- `--json=single` or `--json=multi` picks one layout either way.
- Programs that use a streaming JSON parser, or `jq`, can read either
  layout.

## stdout and stderr

- **Results go to stdout.** With the global `--json`, sm-dev's own
  messages go to stderr as text. These are the `[sm-dev] ...` lines,
  and the `arg > ...` echoes of the commands sm-dev runs.
  - Sending JSON commands to a detached run therefore puts only JSON on
    stdout.
  - A command line that starts a run and follows its output also
    prints the page's console lines on stdout.
- **Warnings go to stderr.** A warning about a command's result prints
  on stderr as text, however `--json` was given.
- **Errors are reported as text messages, not JSON objects.** They're
  always printed on stderr, in place of a result.
  - Many error messages are formatted text, such as a table of runs,
    which a JSON string would only make harder to read.
  - A program can tell that a command failed by its exit code, or by
    finding no result on stdout.
- **Exit codes** are the same as in text mode.

## Result objects

Every result object has the same top-level shape:

```json
{
  "command": "tabs",
  "tabs": [ ... ]
}
```

- `command` is the name of the command that produced the result. For a
  two-level command, it includes the verb (`script list`). It doesn't
  include the command's arguments.
- The other fields are the command's own, as listed for each command
  [below](#commands). No command has its own field named `command` or
  `type`.

## Schemas

This page writes the result types as TypeScript types, which are
shorter to read than JSON Schema. A `?` after a field name means the
field can be left out.

### Stability

- Field names and the meaning of enum values are fixed once released.
- New fields and new enum values can be added. Readers should ignore
  fields they don't know, and treat an unknown enum value as "other".
- Text values meant for people (`message`, `name`) can change wording.

### Shared types

```ts
// Short form of a collection, inside other objects.
interface CollectionRef {
  id?: string;           // "C2", or a run's test collection's run ("D1")
  name: string;
}

// A collection in the manager.
interface Collection {
  id?: string;           // "C2", or a run's test collection's run ("D1")
  internalId: string;    // its id inside the manager (a UUID in SourceMonkey)
  name: string;
  kind: "container" | "directory" | "manifest";
  location?: string;     // directory or manifest; none for a container
  runCollection?: string; // the run id, for a run's test collection
  enabled: boolean;
  status: "ok" | "load-failed";
  error?: string;        // why it failed to load
  scriptCount: number;
  // collection list and show: a local collection's files that differ
  // from what it loaded, as the collections page's "update available" chip.
  // A manifest's deleted files aren't counted: see each script's onDisk
  onDisk?: { modified: number; deleted: number; added: number; manifest?: true };
}

interface Tab {
  id: string;            // "T1"
  url: string;
  targetId?: string;     // the CDP target id
  selected: boolean;     // the tab the page commands act on
  noScript?: boolean;    // opened with --noscript
  savedFrom?: string;    // the .html file it serves, with --from-saved
  offline?: boolean;     // a saved page served with --offline
  openedBy?: string;     // the tab that opened it
  dialogs?: { id: string; title: string; message?: string }[]; // waiting for an answer, oldest first
  scripts: string[];     // the ids of the run's scripts running in its top frame
  frames?: Frame[];      // its iframes, absent for none
}

// One of a tab's iframes (see sm-dev-frames.md), each after its parent.
interface Frame {
  id: string;            // "F3": unique in the run; the top frame is the tab's id
  parent: string;        // "T1", or another frame's id
  url: string;
  scripts: string[];     // the ids of the run's scripts running in it
                         // (expected in it, under another manager)
  hidden?: true;         // its <iframe> isn't visible
  frameId?: string;      // its CDP frame id
  targetId?: string;     // its CDP target, when it runs in a process of its own
                         // (the same id as frameId)
}

// A script: one the run loaded ("1"), or one installed in the
// manager ("E1").
interface Script {
  id?: string;           // none in script list for another run's script
  installedAs?: string;  // under another manager, a run's script in scripts
                         // and status: its id there ("E6")
  kind: "run" | "installed";
  name: string;
  file?: string;         // run's scripts: the path it was loaded from
  collection?: CollectionRef; // installed: the collection holding it
  // Installed scripts, in `script list`:
  internalId?: string;   // its id inside the manager (a UUID in SourceMonkey)
  namespace?: string;
  version?: string;
  location?: string;     // where it is loaded from
  enabled?: boolean;
  status?: "ok" | "invalid"; // run's scripts, and in `script list`
  error?: string;        // why it is invalid
  updateError?: string; // why its last update failed; its last good copy still runs
  onDisk?: "modified" | "deleted"; // script list and show: its local file, since it loaded
  selected?: boolean;    // the script get and set act on
  // Under another manager, in script list and show:
  run?: string;          // a live run's script: the run ("D1")
  leftBy?: string;       // left by a run that ended ("D1")
  tabs?: TabActivity[];  // in scripts and status
  values?: number;       // in scripts and status, a run's script under SourceMonkey: values stored
}

// What a script is doing on one tab.
interface TabActivity {
  tab: string;           // "T1"
  state: TabState;       // "running" when it runs in any of the tab's frames
  // Where in the tab it runs, the tab's id for its top frame. Absent
  // when that's the top frame only.
  frames?: string[];     // ["T1", "F1", "F3"]
  // The rest for the run's scripts only.
  matches?: boolean;     // its rules match the tab's page (top frame)
  expected?: boolean;    // matches and is on; absent for a manual script
  notExpected?: "disabled" | "manager-off" | "noscript"; // why not, though it matches
  skipped?: string;      // why SourceMonkey skipped it on this page
  // Under SourceMonkey, on the tab's current page, in all its frames.
  menuCommands?: number;
  errors?: number;
  warnings?: number;
  lastError?: string;
  lastErrorFrame?: string; // "F2", when the last error came from an iframe
  lastWarning?: string;
}

type TabState =
  | "running"
  | "not-running"        // a run's script that isn't running there, or a
                         // picked installed one that isn't on the page
  | "manual"             // a manual script (@run-at context-menu) that
                         // matches, and hasn't been run there
  // An installed script, as the toolbar badge shows it:
  | "error"              // started, then threw
  | "refused"            // Chrome refused to run it
  | "not-started"        // it matches, but hasn't started
  | "unexpected"         // running, though it doesn't match
  | "changed"            // changed since it started
  | "kept-out"           // matches, but the run's claim keeps it out, or
                         // the page was loaded without userscripts
  | "unknown"            // its page loaded before SourceMonkey started, or while user scripts were disabled
  // Under another manager, which doesn't say what ran: by its match rules.
  | "expected"
  | "not-expected";
```

## Commands

Each command's section gives a TypeScript type for its result, such as
`StatusData` for `status`. The result object has `command`, plus the
fields of that type. Each example shows the command's text output, then
its JSON result for the same state.

### `status`

```ts
interface StatusData {
  run?: RunSummary & {
    // How this sm-dev came to the run: it started it, attached to it, or
    // picked it otherwise (--run, or an earlier command on the line);
    // "other" for one listed with no run picked.
    connection?: "started" | "attached" | "selected" | "other";
    detached?: boolean;      // started with --detach
    sourceMonkey?: "installed" | "disabled" | "absent"; // left out when not known
    managers?: BrowserManager[]; // the managers in the browser; left out when not known
    testCollection?: string; // once a script was pushed
    managerOff?: true;       // the manager's own switch is off (SourceMonkey's script injection switch, or Tampermonkey's or Violentmonkey's on/off switch), so no scripts run
    log?: string;            // the run's log file
    downloads?: string;      // where a temp browser saves downloads
  };
  tabs: Tab[];
  unattachedTabs?: UnattachedTab[];  // tabs it couldn't attach to (see `tabs`), absent for none
  tab?: string;          // the selected tab
  scripts: StatusScript[]; // the run's, then the installed ones on the tab
}

// A userscript manager extension in the browser, enabled or not.
interface BrowserManager {
  manager: ManagerName;
  name: string;          // as the extension names itself: "Tampermonkey BETA"
  version: string;
  id: string;            // its extension id
  enabled: boolean;
  userScripts: boolean;  // "Allow User Scripts" is on, which it needs to run scripts
}

// With no run picked (no --run, and no start or attach earlier in the
// line): the browser the line names, and every active run's status,
// even when only one is going.
interface StatusRunsData {
  browser?: BrowserStatus; // with --existing-browser or --open-browser

  runs: StatusData[];    // each with connection: "other"
}

interface BrowserStatus {
  address: string;       // --browser's, as host:port
  answering: boolean;    // whether a browser answers there
  version?: string;      // Chrome's, when it answers
  headless?: boolean;
  manager: ManagerName;  // the one --manager picks
  managers?: BrowserManager[]; // left out when not known
}

// With --remote.
interface StatusRemoteData {
  remote: {
    name: string;          // the name --remote= takes
    internalId: string;
    default?: true;
    type: string;          // "Chrome"
    version: string;
    os: string;
    sourceMonkey: string;  // SourceMonkey's version
  };
  scriptsOn: boolean;      // SourceMonkey's switch for all scripts
  scriptCount: number;
  activeScriptCount: number; // loaded, and enabled along with their collection
  collectionCount: number;
  runningScriptCount: number; // scripts running in any open tab
  runningTabCount: number; // open tabs with a script running
  currentTab?: TabWithScripts; // the tab used last; left out when it has no scripts
}

// An open tab, with the scripts that match or ran there. BrowserTab and
// ScriptInTab are in `script tabs`.
interface TabWithScripts extends BrowserTab {
  scripts: ({ script: Script } & ScriptInTab)[];
}

// The counts are for the run's scripts; installed ones have none.
interface StatusScript extends Script {
  // With no tab open: all its errors, from tabs since closed. With
  // tabs, each tab's are in `tabs`.
  errors?: number;
  lastError?: string;
  // Its connection prompts waiting for an answer (each also a dialog, for
  // `dialog show`); the URL without its query.
  permissionPrompts?: { host: string; method: string; url: string; dialog: string }[]; // dialog: its id
}
```

Text, with `--run D1`. The first line's heading says how this sm-dev
came to the run: `Started run:`, `Started run (detached):`, `Attached
run:` or `Selected run:`.

```text
Selected run: D1 (pid 4171043), connected to owned headless browser 127.0.0.1:38583 (has SourceMonkey)
Managers: SourceMonkey 0.5.0 (in use)
Backend: SourceMonkey extension, test collection D1-f691
Log: /tmp/sm-dev-logs-me/sm-dev-20261003-085822-497.log (D1.log)
Downloads: /tmp/sm-dev-logs-me/sm-dev-20261003-085822-497-downloads
Tabs:
* T1: file:///home/me/gm-menu/gm-menu.html [targetId=CB4200EEA6397DAC9E7BC5A3B995A3A5]
   * 1: Menu example
Scripts:
* 1: Menu example (scripts/gm-menu.user.js)
     T1: Running
       1 menu command
     1 stored value
  2: Log example (scripts/gm-log.user.js)
```

With no run picked, the browser the line names (with
`--existing-browser` or `--open-browser`), then every run, each headed
`Other run:`:

```text
No current run. (Use start or attach to connect to one.)
Browser: 127.0.0.1:9233 (Chrome 154.0.8037.57)
Managers: SourceMonkey 0.5.0 (chosen), Tampermonkey 5.5.1 (disabled)

Other active runs:

Other run: D1 (pid 4171043), connected to owned headless browser 127.0.0.1:38583 (has SourceMonkey)
...
```

(or `No other active runs`.)

JSON, with `--run D1` (without it: `{"command": "status", "browser":
{...}, "runs": [...]}`, each element this without `command`, with
`"connection": "other"`):

```json
{
  "command": "status",
  "run": {
    "id": "D1",
    "pid": 4171043,
    "browser": {
      "address": "127.0.0.1:38583",
      "owned": true,
      "headless": true
    },
    "manager": "sourcemonkey",
    "connection": "selected",
    "sourceMonkey": "installed",
    "managers": [
      {
        "manager": "sourcemonkey",
        "name": "SourceMonkey",
        "version": "0.5.0",
        "id": "cgeoigcimmclmhiamjicgccmojfdgkkd",
        "enabled": true,
        "userScripts": true
      }
    ],
    "testCollection": "D1-f691",
    "log": "/tmp/sm-dev-logs-me/sm-dev-20261003-085822-497.log",
    "downloads": "/tmp/sm-dev-logs-me/sm-dev-20261003-085822-497-downloads"
  },
  "tabs": [
    {
      "id": "T1",
      "url": "file:///home/me/gm-menu/gm-menu.html",
      "targetId": "CB4200EEA6397DAC9E7BC5A3B995A3A5",
      "selected": true,
      "scripts": [
        "1"
      ]
    }
  ],
  "tab": "T1",
  "scripts": [
    {
      "id": "1",
      "kind": "run",
      "name": "Menu example",
      "file": "scripts/gm-menu.user.js",
      "status": "ok",
      "selected": true,
      "tabs": [
        {
          "tab": "T1",
          "state": "running"
        }
      ],
      "menuCommands": 1,
      "values": 1,
      "errors": 0
    },
    {
      "id": "2",
      "kind": "run",
      "name": "Log example",
      "file": "scripts/gm-log.user.js",
      "status": "ok",
      "tabs": [
        {
          "tab": "T1",
          "state": "not-running"
        }
      ],
      "menuCommands": 0,
      "values": 0,
      "errors": 0
    }
  ]
}
```

### `--version`

```ts
interface VersionData {
  version: string; // the sourcemonkey package's version
  dir: string;     // the package directory sm-dev runs from
  update?: {       // when a newer published version is known
    latest: string;   // its version
    command?: string; // the command that updates to it or runs it, if sm-dev is sure of one
  };
}
```

### `list`

```ts
interface ListData {
  runs: RunSummary[];
}

interface RunSummary {
  id: string;            // "D1"
  pid: number;
  started?: string;      // ISO 8601, in list
  browser: { address: string; owned: boolean; headless: boolean };
  manager?: ManagerName; // the manager it works with (--manager)
  tabCount?: number;     // in list
  scriptFiles?: string[]; // in list: the loaded scripts' paths
}

type ManagerName = "sourcemonkey" | "tampermonkey" | "violentmonkey";
```

Text:

```text
Run  PID      Uptime  Browser                            Manager       Tabs  Scripts
D3   3732823  3h52m   127.0.0.1:9233                     SourceMonkey  2     bold-on-hover.user.js, config-value.user.js
D1   4161390  0s      127.0.0.1:41139 (owned, headless)  Tampermonkey  1     -
```

JSON:

```json
{
  "command": "list",
  "runs": [
    {
      "id": "D3",
      "pid": 3732823,
      "started": "2026-10-03T04:41:02.104Z",
      "browser": {
        "address": "127.0.0.1:9233",
        "owned": false,
        "headless": false
      },
      "manager": "sourcemonkey",
      "tabCount": 2,
      "scriptFiles": [
        "/home/me/scripts/bold-on-hover.user.js",
        "/home/me/scripts/config-value.user.js"
      ]
    },
    {
      "id": "D1",
      "pid": 4161390,
      "started": "2026-10-03T08:33:25.512Z",
      "browser": {
        "address": "127.0.0.1:41139",
        "owned": true,
        "headless": true
      },
      "manager": "tampermonkey",
      "tabCount": 1,
      "scriptFiles": []
    }
  ]
}
```

### `tabs`

```ts
interface TabsData {
  tabs: Tab[];
  unattachedTabs?: UnattachedTab[];  // tabs it couldn't attach to, absent for none
}

// With --remote: the open tabs that have scripts (see `status`).
interface TabsRemoteData {
  tabs: TabWithScripts[];
}

// A tab one of the run's tabs opened that the run couldn't attach to.
interface UnattachedTab {
  id: string;            // "T5"; `closetab T5` closes it
  url: string;           // its address when it opened
  openedBy: string;      // the tab that opened it
}
```

Text:

```text
Tabs:
* T1: file:///home/me/gm-menu/gm-menu.html [targetId=CB4200EEA6397DAC9E7BC5A3B995A3A5]
   * 1: Menu example
```

JSON:

```json
{
  "command": "tabs",
  "tabs": [
    {
      "id": "T1",
      "url": "file:///home/me/gm-menu/gm-menu.html",
      "targetId": "CB4200EEA6397DAC9E7BC5A3B995A3A5",
      "selected": true,
      "scripts": [
        "1"
      ]
    }
  ]
}
```

### `frames`

Syntax: `frames [tab|frame|all]`

```ts
interface FramesData {
  tabs: {
    tab: string;
    url: string;
    scripts: string[];   // the top frame's
    frames: Frame[];     // with a frame named, it and those in it
  }[];
}
```

JSON:

```json
{
  "command": "frames",
  "tabs": [
    {
      "tab": "T1",
      "url": "http://localhost:8765/frames/frames.html",
      "scripts": ["1", "3"],
      "frames": [
        { "id": "F1", "parent": "T1", "url": "http://localhost:8765/frames/frame-a.html", "scripts": ["1"] },
        { "id": "F2", "parent": "T1", "url": "http://127.0.0.1:8765/frames/frame-b.html", "scripts": ["1", "2"], "targetId": "C1E043C264F12D216F204784C021C567" },
        { "id": "F3", "parent": "F2", "url": "http://127.0.0.1:8765/frames/frame-nested.html", "scripts": ["1"] }
      ]
    }
  ]
}
```

### `scripts`

The run's scripts, then the installed scripts on the selected tab.

```ts
interface ScriptsData {
  tab?: string;          // the selected tab
  scripts: Script[];     // kind "run" first, then "installed"
}
```

Text:

```text
Loaded scripts:
* 1: Menu example (scripts/gm-menu.user.js)
     T1: Running
  2: Log example (scripts/gm-log.user.js)
SourceMonkey-managed scripts on T1:
  E1: Dark mode (Scripts from web): SourceMonkey script not loaded in sm-dev tab
```

JSON:

```json
{
  "command": "scripts",
  "tab": "T1",
  "scripts": [
    {
      "id": "1",
      "kind": "run",
      "name": "Menu example",
      "file": "scripts/gm-menu.user.js",
      "status": "ok",
      "selected": true,
      "tabs": [
        {
          "tab": "T1",
          "state": "running"
        }
      ]
    },
    {
      "id": "2",
      "kind": "run",
      "name": "Log example",
      "file": "scripts/gm-log.user.js",
      "status": "ok",
      "tabs": [
        {
          "tab": "T1",
          "state": "not-running"
        }
      ]
    },
    {
      "id": "E2",
      "kind": "installed",
      "internalId": "9b2d4e61-7c3a-4b1f-8d5e-2a6f0c9e4b73",
      "name": "Broken",
      "location": "file:///home/me/scripts/broken.user.js",
      "collection": {
        "id": "C1",
        "name": "Scripts from local disk"
      },
      "enabled": true,
      "status": "invalid",
      "error": "The script has a syntax error: Unexpected end of input (in broken.user.js, line 12)"
    },
    {
      "id": "E1",
      "kind": "installed",
      "name": "Dark mode",
      "collection": {
        "name": "Scripts from web"
      },
      "tabs": [
        {
          "tab": "T1",
          "state": "kept-out"
        }
      ]
    }
  ]
}
```

### `values`

Syntax: `values [what]`

```ts
interface ValuesData {
  tab?: string;          // values T2: only the scripts running there
  scripts: { script: string; name: string; values: Record<string, unknown> }[];
}
```

Text:

```text
Stored values:
* 1: Menu example (scripts/gm-menu.user.js)
    foo = {"a":1}
  2: Log example (scripts/gm-log.user.js)
    Nothing stored
```

JSON:

```json
{
  "command": "values",
  "scripts": [
    {
      "script": "1",
      "name": "Menu example",
      "values": {
        "foo": {
          "a": 1
        }
      }
    },
    {
      "script": "2",
      "name": "Log example",
      "values": {}
    }
  ]
}
```

### `get`

Syntax: `get <key>`

```ts
interface GetData {
  script: string;
  key: string;
  found: boolean;        // false: not stored, and no value
  value?: unknown;
}
```

Text:

```text
  foo = {"a":1}
```

JSON:

```json
{
  "command": "get",
  "script": "1",
  "key": "foo",
  "found": true,
  "value": {
    "a": 1
  }
}
```

### `match`

```ts
interface MatchData {
  results: {
    script: string;      // its id in a run, else its file or URL
    name: string;
    valid: boolean;      // false: it can't run anywhere
    error?: string;      // why it is invalid
    pages: {
      url: string;
      tab?: string;
      matches: boolean;
      matchedBy: string[];
      excludedBy?: string[]; // absent for none
      frames?: MatchFrame[]; // with --frames, a tab's iframes
    }[];
  }[];
}

// An iframe, checked by its own URL.
interface MatchFrame {
  id: string;            // "F3"
  parent: string;        // "T1", or another frame's id
  url: string;
  matches: boolean;      // false for a @noframes script
  matchedBy: string[];
  excludedBy?: string[];
  noframes?: true;       // its rules match, but @noframes keeps it out
}
```

Text:

```text
Where  Result  Rules  URL
T1     match   M1     file:///home/me/gm-menu/gm-menu.html
Rules:
  M1: @match file:///*/gm-menu/gm-menu.html
```

JSON:

```json
{
  "command": "match",
  "results": [
    {
      "script": "1",
      "name": "Menu example",
      "valid": true,
      "pages": [
        {
          "url": "file:///home/me/gm-menu/gm-menu.html",
          "tab": "T1",
          "matches": true,
          "matchedBy": [
            "@match file:///*/gm-menu/gm-menu.html"
          ]
        }
      ]
    }
  ]
}
```

- Read whether each page matched from `matches`. The exit code is 0
  whether or not they match, and 1 for an invalid script or a failed
  command.

### `validate`

```ts
interface ValidateData {
  results: {
    script: string;      // its file or URL
    verdict: "ok" | "invalid" | "unchecked";
    error?: string;      // why it is invalid, or couldn't be checked
    warnings?: string[]; // absent when there are none
  }[];
}
```

Text:

```text
INVALID  bad.user.js
    @match https://www.*.com/* uses "*" inside its host, so this script would never run on any page; "*" has to be the whole host or its first label, as in *.example.com (in bad.user.js, line 3)
ok       scripts/gm-log.user.js

1 ok, 1 invalid
```

JSON:

```json
{
  "command": "validate",
  "results": [
    {
      "script": "bad.user.js",
      "verdict": "invalid",
      "error": "@match https://www.*.com/* uses \"*\" inside its host, so this script would never run on any page; \"*\" has to be the whole host or its first label, as in *.example.com (in bad.user.js, line 3)"
    },
    {
      "script": "scripts/gm-log.user.js",
      "verdict": "ok"
    }
  ]
}
```

### `menu`

Syntax: `menu [what]`

Listing only: `menu`, `menu T2`, `menu all`. Firing one prints text.

```ts
interface MenuData {
  tabs: {
    tab: string;
    url: string;
    // `builtin: "run"`: a manual script's "Run this script", listed
    // first under it whether or not it has run.
    commands: {
      id: string; script: string; name: string; builtin?: "run";
      frame?: string;    // registered in an iframe: its id ("F3")
    }[];
  }[];
}
```

Text:

```text
Menu commands:
* 1: Menu example (scripts/gm-menu.user.js)
    M1: Say hello
    M2: Reset counter
```

JSON:

```json
{
  "command": "menu",
  "tabs": [
    {
      "tab": "T1",
      "url": "file:///home/me/gm-menu/gm-menu.html",
      "commands": [
        {
          "id": "M1",
          "script": "1",
          "name": "Say hello"
        },
        {
          "id": "M2",
          "script": "1",
          "name": "Reset counter"
        }
      ]
    }
  ]
}
```

### `logs`

Syntax: `logs [--tab <tab>|all] [--script <script>]`

```ts
interface LogsData {
  tab?: string;    // the tab asked for; absent for `all`
  script?: string; // the script asked for
  lines: LogLine[];
  until: number;   // the position reached, as a log ID, for --since
}

interface LogLine {
  id: number;      // log ID: when it arrived, in microseconds since the epoch
  time: string;    // ISO 8601
  tab?: string;
  frame?: string;  // from an iframe of the tab: its id ("F3")
  script?: string;
  source: "sm" | "event" | "script" | "page";
  also?: ("sm" | "event" | "script" | "page")[]; // other sources it belongs to
  kind: string;    // console type, Log entry level, or event name
  text: string;
}
```

See [sm-dev-logs.md](../sm-dev-logs.md) for the sources and positions.
The `[sm-dev] Logs up to ...` line goes to stderr.

Text:

```text
08:58:22.904 T1 [event] Loaded file:///home/me/gm-menu/gm-menu.html
08:58:22.961 T1 [event] Menu example started on file:///home/me/gm-menu/gm-menu.html
08:58:22.963 T1 [event] GM_registerMenuCommand "Say hi"
[sm-dev] Logs up to 1791043102963118 (08:58:22.963)
```

JSON:

```json
{
  "command": "logs",
  "tab": "T1",
  "lines": [
    {
      "id": 1791043102904266,
      "time": "2026-10-03T15:58:22.904Z",
      "tab": "T1",
      "source": "event",
      "kind": "load",
      "text": "Loaded file:///home/me/gm-menu/gm-menu.html"
    },
    {
      "id": 1791043102961530,
      "time": "2026-10-03T15:58:22.961Z",
      "tab": "T1",
      "script": "1",
      "source": "event",
      "kind": "started",
      "text": "Menu example started on file:///home/me/gm-menu/gm-menu.html"
    },
    {
      "id": 1791043102963118,
      "time": "2026-10-03T15:58:22.963Z",
      "tab": "T1",
      "script": "1",
      "source": "event",
      "kind": "menu-command",
      "text": "GM_registerMenuCommand \"Say hi\""
    }
  ],
  "until": 1791043102963118
}
```

### `probe`

Syntax: `probe <selector>...`

```ts
interface ProbeData {
  tab: string;           // the tab probed
  url: string;           // its page
  selectors: {
    selector: string;
    count?: number;      // absent when the selector is invalid
    error?: string;      // why the selector is invalid
    frame?: string;      // with --css / --html, for matches in an iframe: F2
    matches?: { css?: string; html?: string }[]; // with --css / --html; css works within frame
  }[];
}
```

Text:

```text
found    body  (1)
missing  h1
```

JSON:

```json
{
  "command": "probe",
  "tab": "T1",
  "url": "file:///home/me/gm-menu/gm-menu.html",
  "selectors": [
    {
      "selector": "body",
      "count": 1
    },
    {
      "selector": "h1",
      "count": 0
    }
  ]
}
```

### `dialog show`

The dialogs waiting on one tab (see [sm-dev-dialogs.md](../sm-dev-dialogs.md)).

```ts
interface DialogShowData {
  default?: string;      // the dialog `dialog` commands apply to by default; absent with none waiting
  dialogs: WaitingDialog[];
  otherTabs?: string[];  // the other tabs with dialogs waiting
}

interface WaitingDialog {
  id: string;            // "T1.2": its tab, and a number counting that tab's dialogs
  tab: string;
  title: string;         // its kind: "Confirm", "Leave site", "Connection permission"
  from: "page" | "Chrome" | "SourceMonkey"; // who wrote its text
  fromText: string;      // the text output's From: line
  message?: string;
  openedAt: string;      // ISO 8601
  openedDuring?: string; // the command running when it opened
  default: boolean;      // whether `dialog` commands apply to it by default
  fields: { name: string; value?: string[]; default?: string[]; multiple?: boolean; command: string }[];
  buttons: { label: string; role?: "accept" | "cancel"; does?: string; command: string }[];
}
```

JSON, for a page's `confirm`:

```json
{
  "command": "dialog",
  "default": "T1.1",
  "dialogs": [
    {
      "id": "T1.1",
      "tab": "T1",
      "title": "Confirm",
      "from": "page",
      "fromText": "The page (file:///home/me/lists.html)",
      "message": "Delete 3 items?",
      "openedAt": "2026-11-08T17:27:37.112Z",
      "openedDuring": "click 'text=Delete'",
      "default": true,
      "fields": [],
      "buttons": [
        { "label": "OK", "role": "accept", "command": "dialog accept" },
        { "label": "Cancel", "role": "cancel", "command": "dialog cancel" }
      ]
    }
  ]
}
```

### `collection list`

Also `collection`, `collections` and `collections list`.

```ts
interface CollectionListData {
  collections: Collection[];
}
```

- Numbered collections first, by number, then runs' test collections.

Text:

```text
Collections in SourceMonkey:
  C1: Scripts from local disk (container): 3 scripts
  C2: Scripts from web (container): 1 script
  C3: My scripts (directory): 7 scripts, disabled
      file:///home/me/scripts/
  D1: sm-dev test collection (run D1-3fa2) (container): 2 scripts
```

- A location is shown under the name, unless it is the name.

JSON:

```json
{
  "command": "collection list",
  "collections": [
    {
      "id": "C1",
      "internalId": "6b1e2f0a-4c3d-4e5f-8a9b-0c1d2e3f4a5b",
      "name": "Scripts from local disk",
      "kind": "container",
      "enabled": true,
      "status": "ok",
      "scriptCount": 3
    },
    {
      "id": "C3",
      "internalId": "0f9e8d7c-6b5a-4c3d-2e1f-0a9b8c7d6e5f",
      "name": "My scripts",
      "kind": "directory",
      "location": "file:///home/me/scripts/",
      "enabled": false,
      "status": "ok",
      "scriptCount": 7
    },
    {
      "id": "D1",
      "internalId": "9a8b7c6d-5e4f-4a3b-2c1d-0e9f8a7b6c5d",
      "name": "sm-dev test collection (run D1-3fa2)",
      "kind": "container",
      "runCollection": "D1",
      "enabled": true,
      "status": "ok",
      "scriptCount": 2
    }
  ]
}
```

(`C2` left out here.)

### `collection find`

Syntax: `collection find <text>...`

The same as [`collection list`](#collection-list), with only the collections
found.

### `remote list`

```ts
interface RemoteListData {
  browsers: RemoteBrowser[];
}

interface RemoteBrowser {
  name: string;       // the name --remote= takes
  internalId: string;
  type: string;       // "Chrome", "Microsoft Edge"
  connected: boolean;
  default?: true;
  lastSeen: string;   // ISO 8601: when it last connected or disconnected
  version?: string;   // SourceMonkey's version, while it's connected
}
```

### `script list`

Syntax: `script list [collection]`

```ts
interface ScriptListData {
  collection?: CollectionRef; // when one was named
  scripts: Script[];          // kind "installed", no `tabs`
}
```

- The JSON is a flat list, each script naming its collection, so it has
  the same `Script` shape as every other listing. The text groups the
  scripts under their collections, for reading.
- `collection <collection> show` gives one collection with its scripts
  nested.
- Runs' test collections' scripts are listed too, with `kind: "run"`.
  - In its own run, a script has its number there (`"1"`).
  - Elsewhere, it has no `id`, since only its run knows its number.
  - `file` is its path as the run was given it (often relative to where
    the run started), and the text shows that. `location` is its
    file's `file://` URL.
- In a run, the selected script has `selected: true`, and `*` in the
  text.

Text:

```text
C1: Scripts from local disk
  E2: Broken: INVALID
      file:///home/me/scripts/broken.user.js
      The script has a syntax error: Unexpected end of input (in broken.user.js, line 12)
C2: Scripts from web
  E1: Dark mode 2.1
      https://example.org/dark-mode.user.js
```

JSON:

```json
{
  "command": "script list",
  "scripts": [
    {
      "id": "E2",
      "kind": "installed",
      "internalId": "9b2d4e61-7c3a-4b1f-8d5e-2a6f0c9e4b73",
      "name": "Broken",
      "location": "file:///home/me/scripts/broken.user.js",
      "collection": {
        "id": "C1",
        "name": "Scripts from local disk"
      },
      "enabled": true,
      "status": "invalid",
      "error": "The script has a syntax error: Unexpected end of input (in broken.user.js, line 12)"
    },
    {
      "id": "E1",
      "kind": "installed",
      "internalId": "3f6c0a52-0d4e-4f8e-9a8e-6f1c2b7d9e10",
      "name": "Dark mode",
      "version": "2.1",
      "location": "https://example.org/dark-mode.user.js",
      "collection": {
        "id": "C2",
        "name": "Scripts from web"
      },
      "enabled": true,
      "status": "ok"
    }
  ]
}
```

### `script show`

Syntax: `script [script] show`

```ts
interface ScriptShowData {
  script: ScriptDetails;
}

interface ScriptDetails extends Script {
  description?: string;
  author?: string;
  updatedAt?: string;       // when its current text was loaded, ISO 8601
  matching: {
    match: string[];
    include: string[];
    exclude: string[];
    excludeMatch: string[];
  };
  runAt: string;            // "document-idle" when the header gives none
  grants: string[];
  requires: FileStatus[];
  resources: (FileStatus & { name: string })[];
  icon?: {                  // its own @icon, resolved
    url: string;
    path?: string;          // where `script save` writes it
    local?: string;         // the local file read instead, if any
  };
  siteIcons?: SiteIcon[];   // in page order; none until looked up
  valueCount?: number;      // none when the manager doesn't say
}

interface SiteIcon {
  path?: string;            // where `script save` writes it, relative;
                            // none for no icon found (the globe)
  source?: "favicon-store" | "page" | "favicon.ico" | "google";
  sites: string[];          // the sites it stands for, by the URL it links to
}

interface FileStatus {
  url: string;              // as the header gives it
  status?: "ok" | "not-loaded"; // not-loaded when the script failed to load;
                            // none when the manager doesn't say
  local?: string;           // the local file read instead, if any
}
```

Text:

```text
E1: Dark mode 2.1
  Namespace:    https://example.org
  Description:  Dark colors on example.com
  Collection:   C2: Scripts from web
  Location:     https://example.org/dark-mode.user.js
  Status:       Enabled, ok
  Updated:      2026-09-28 19:03
  @match:       https://example.com/*
  @run-at:      document-start
  @grant:       GM_addStyle, GM_getValue, GM_setValue
  @require:     https://cdn.example.org/lib.js (ok)
  Tabs:         T1: SourceMonkey script not loaded in sm-dev tab
  Values:       2 stored (values E1 to see them)
```

JSON:

```json
{
  "command": "script show",
  "script": {
    "id": "E1",
    "kind": "installed",
    "internalId": "3f6c0a52-0d4e-4f8e-9a8e-6f1c2b7d9e10",
    "name": "Dark mode",
    "namespace": "https://example.org",
    "version": "2.1",
    "description": "Dark colors on example.com",
    "location": "https://example.org/dark-mode.user.js",
    "collection": {
      "id": "C2",
      "name": "Scripts from web"
    },
    "enabled": true,
    "status": "ok",
    "updatedAt": "2026-09-28T19:03:11Z",
    "matching": {
      "match": [
        "https://example.com/*"
      ],
      "include": [],
      "exclude": [],
      "excludeMatch": []
    },
    "runAt": "document-start",
    "grants": [
      "GM_addStyle",
      "GM_getValue",
      "GM_setValue"
    ],
    "requires": [
      {
        "url": "https://cdn.example.org/lib.js",
        "status": "ok"
      }
    ],
    "resources": [],
    "tabs": [
      {
        "tab": "T1",
        "state": "kept-out"
      }
    ],
    "valueCount": 2
  }
}
```

- `tabs` is there in a run only: what the script does on each of the
  run's tabs.
- The text leaves out a row with nothing in it.

### `script log`

Syntax: `script [script] log [--tail N|PERIOD] [--out <file>]`

```ts
interface ScriptLogData {
  script: Script;
  out?: string;          // with --out: the file it was written to, as text
  entries?: {            // oldest first; absent with --out
    time: string;        // ISO 8601
    level: string;       // "info", "warning", "error"
    source: string;      // what made it: "gm-log", "script-wrapper", ...
    message: string;
    tabId?: number;      // Chrome's id for the tab it came from
    state?: string;      // the load state it moved the script to, such as
                         // "ok" or "refresh-failed"
    count?: number;      // for one that stands for more than one: how many,
    lastTime?: string;   // and when the latest came
  }[];
}
```

### `script tabs`

Syntax: `script [script] tabs`

```ts
interface ScriptTabsData {
  script: Script;
  tabs: (BrowserTab & ScriptInTab)[];
}

// An open tab of a browser with no run.
interface BrowserTab {
  tabId: number;       // Chrome's id for it, as in the script's log
  url: string;
  title: string;
  active?: true;       // in front in its window
  current?: true;      // the tab used last, of all windows
}

interface ScriptInTab {
  state: TabState;     // see Shared types
  message?: string;    // the error, for "error"
  framesOnly?: true;   // it matches only the page's iframes
}
```

### `script find`

Syntax: `script find [text]... [url]`

```ts
interface ScriptFindData {
  url?: string;          // the page URL given
  scripts: (Script & {
    active: boolean;     // it loaded, and it and its collection are enabled
    runningTabs?: number; // open tabs it's running in; left out when not known
    wouldRun?: boolean;  // with a page URL: whether it would run there
  })[];                  // active ones first
}
```

### `script print`

Syntax: `script [script] print`

```ts
interface ScriptPrintData {
  script?: string;       // its id; none for another run's script
  name: string;
  file?: {               // with --file: the file printed
    kind: 'require' | 'resource' | 'icon';
    url: string;
    name?: string;       // a @resource's
  } | {
    kind: 'site-icon';
    path: string;        // as `script save` names it
    sites: string[];
  };
  text?: string;         // the installed text; none with --out
  out?: string;          // with --out: the file written, absolute
}
```

- The text form is the text alone, or with `--out`, `Wrote <file> (N
  bytes)`.

### `script save`

Syntax: `script [script] save <dir>`

```ts
interface ScriptSaveData {
  script?: string;       // its id; none for another run's script
  name: string;
  dir: string;           // absolute
  files: {
    kind: 'script' | 'require' | 'resource' | 'icon';
    url?: string;
    name?: string;       // a @resource's
    path: string;        // relative to dir
  }[];
  siteIcons?: SiteIcon[]; // with --include site-icons, in page order
  notes?: string[];      // what wasn't saved, and why
}
```

Text:

```text
Saved E3: Dark mode to out: 2 files and 2 site icons
  out/dark.user.js
  out/cdn.example.com/lib/x.js
Site icons, in page order:
  out/site-icons/github.com.svg          github.com, gist.github.com
  out/site-icons/npmjs.com/package.png   npmjs.com/package/
  No icon                                example.org
```

### `collection show`

Syntax: `collection <collection> show`. `collection <collection> list` gives the
same result.

```ts
interface CollectionShowData {
  collection: Collection & { scripts: Script[] };
}
```

Text:

```text
C3: My scripts
  Kind:       directory
  Location:   file:///home/me/scripts/
  Status:     Enabled
  Scripts:    2 scripts
  E4: Dark mode 2.1
  E5: Broken: INVALID
```

### Commands that change things

`collection enable`, `disable` and `rename`, and `script enable`,
`disable`, `install` and `move`, give the object as it is after the
change, and `script uninstall` as it was:

```ts
interface CollectionChangeData { collection: Collection }
interface ScriptChangeData {
  script: Script;
  removed?: true;        // script uninstall: the script as it was
  turnedOff?: Script[];  // enable, move, install: the other copies it disabled
  collectionDisabled?: true; // enabled, but its collection is disabled
}
interface ScriptInstallData {
  script: Script;
  turnedOff?: Script[];
  collectionDisabled?: true;
  already?: true;        // it was installed there already: nothing changed
  replaced?: true;       // under another manager: it replaced the script
                         // with the same name and namespace
}
```

- The text form starts with one line: `Disabled E4: Dark mode`,
  `Installed E6: Solo in C1: Scripts from local disk`.
  - Then a line for each copy turned off, and one when its collection
    is disabled (see [sm-dev-managers.md](../sm-dev-managers.md)).
- `turnedOff` and `collectionDisabled` are left out when they don't
  apply.
- A change sm-dev or SourceMonkey refuses is a failure, as text on
  stderr, like any other.

`collection add` and the `update` verbs report what they added or
updated:

```ts
interface ScriptUpdateData {
  script: Script;
  updated: boolean;      // it loaded different text
}
interface CollectionAddData {          // collection add
  collection: Collection;
  scripts: Script[];     // the scripts added
  turnedOff?: Script[];  // other copies of them, which it disabled
  already?: true;        // it was a collection already: nothing changed
}
interface CollectionUpdateFileData {   // collection update-file
  collections: CollectionUpdateData[];
  scripts: ScriptUpdateData[];   // scripts installed by themselves from the path
  failed?: { name: string; error: string }[];   // what couldn't be updated
}
interface CollectionUpdateData {
  collection: Collection;
  updated: Script[];     // added, or loaded different text
  unchanged: number;
  removed: Script[];     // gone, as they were
  failed?: Script[];     // under TM or VM: couldn't be updated, each with updateError
}
```

Text:

```text
Checked C3: My scripts: 1 updated, 4 unchanged, 1 removed
  Updated E7: New one
  Removed E5: Broken
```

- `script update` on one of the run's own scripts re-reads it from
  disk, as `update` does: its text is what `update` prints, and its
  JSON a `ScriptUpdateData`.

### What a result covers

- A list of things usually not there (`validate`'s `warnings`,
  `match`'s `excludedBy`) is left out when empty, as an `error` is, so
  the output is easier to scan.
- Any other list is kept when empty: `[]` means there are none (a menu's
  `commands`, `match`'s `matchedBy`).

- A result focused on one thing names it, so an empty list still shows
  where nothing was found: `menu` and `logs` give their `tab`, `values
  T2` its `tab`, `get` its `script` and `key`, `probe` its `tab` and
  `url`.
- New commands follow the same rule: `script list C2` names its
  `collection`.

### Commands without a JSON form

- `snapshot`, `eval` and `cdp` already print their own formats, and
  keep them under `--json`. `eval` and `cdp` print JSON values already.
  - An `eval` result over 10,000 characters is cut, so it no longer
    parses. Use `eval --out FILE` for those.
- `set`, the commands that pick (`tab T2`, `script 2`) and the ones that
  act on the page (`click`, `open`, `wait`, ...) print what they print
  now.
- A program mixing these with JSON commands reads each command's output
  knowing which command it sent.
