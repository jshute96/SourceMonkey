// Every sm-dev command in one list, in the sections `sm-dev help all`
// shows: the ones sm-dev runs itself (start, stop, ...) and the ones it
// sends to a run (status, click, ...), with their arguments and
// options. `help <command>` picks a command out of it, the prompt
// completes its names, and the run takes each command's flags from it.
//
// It imports only help-format.ts, json-output.ts and managers.ts, which
// import nothing else, so cli.ts can load it for help without the run's code.
import { JSON_COMMANDS } from './json-output.js';
import { padTo, quiet, render, textLines, visibleLength, wrap } from './help-format.js';
import { MANAGERS, MANAGER_NAMES, type ManagerName } from './managers.js';
import { quoted } from './output-style.js';

// How many of a selector's matches `probe --css` and `--html` show.
export const PROBE_MAX = 10;

// How many matches `snapshot` shows by default, of a selector or --find.
export const PART_LIMIT = 5;
// How many lines `snapshot --context` lets a match's shown part grow by.
export const CONTEXT_LINES = 10;

// How the collection and script commands name a collection.
const COLLECTION_ARG: HelpItem = { term: '<collection>', about: 'A collection: `C3`, its name or a part of it, or `id=<id>`. A run\'s test collection is `D1`, by its run.' };

// `script uninstall --force`, which removes one of the person's own scripts.
const FORCE_NOTE = 'Needed outside a temp browser, where the scripts are your own.';

/**
 * A term and what it means: an argument, an option, a way to name
 * something. `commands`: for an option listed in a section rather than
 * under one command, the commands that take it, or a subcommand alone
 * (`wait log`).
 */
export interface HelpItem {
  term: string;
  /** Wrapped to fit; each element starts a new line. */
  about: string | string[];
  commands?: string[];
}

/**
 * How a command's words are read (command-args.ts): what its arguments
 * are, beside its flags.
 * - `none`: none.
 * - `words`: separate words, quotes grouping one; `max` of them.
 * - `selector`: the rest of the line as typed, less the flags, which can
 *   be anywhere (a selector never starts with --).
 * - `text`: `before` words, then the rest of the line as typed, less
 *   the flags in it: a word of its own shaped like one (`--name`,
 *   `--name=...`) is a flag anywhere, unless the text is one `/regex/`.
 */
export interface ArgSyntax {
  args: 'none' | 'words' | 'selector' | 'text';
  max?: number;
  before?: number;
  /**
   * How it takes a tab (T2, targetId=...), beside `--tab`, which all of
   * them take.
   * - `flag`: only as `--tab`, for a command where the tab only says
   *   where it acts (`click`). A tab leading its arguments is refused,
   *   naming `--tab`.
   * - `lead`: also leading its arguments, for a command about the tab
   *   (`reload T2`).
   * - `word`: `--tab` is taken as its first argument, for a command
   *   whose argument can be a tab among other things (`closetab T2`,
   *   `frames F3`).
   */
  tab?: 'flag' | 'lead' | 'word';
  /** For a `word` tab: `--tab` can also go beside its text, as the tab it acts on (`menu M1 --tab T2`). */
  tabWithText?: boolean;
  /** `--tab all` names all tabs: as the `all` argument, or for `flag`, as the tab. Refused elsewhere. */
  tabAll?: boolean;
  /** It takes a `{{` block of lines. */
  block?: boolean;
  /** Its text can hold a `{{` word (type's), rather than one being a slip. */
  bracesInText?: boolean;
  /** Text quoted as a whole is unquoted: `any` quotes (default), `single` (JSON), or `none` (`cdp` calls, a menu label). */
  unquote?: 'any' | 'single' | 'none';
}

export interface HelpCommand {
  /** The command's name, then its arguments. */
  usage: string;
  /**
   * How its words are read; `words` when not given. A form named by a
   * keyword (`wait log <text>`) has its own.
   */
  syntax?: ArgSyntax;
  about: string | string[];
  args?: HelpItem[];
  options?: HelpItem[];
  /** Options in titled groups, for a command with many (start). */
  optionGroups?: { title: string; options: HelpItem[] }[];
  /**
   * Listed for the reader's sake only: the command's help is elsewhere,
   * or it is no command (`<command> --help`).
   */
  pointer?: boolean;
  /** A blank line before it in the full help. */
  gap?: boolean;
  /** Its line in `help commands`; the first sentence of `about` when not given. */
  summary?: string;
  /** The managers (`--manager`) it works with; every one when not given. */
  managers?: ManagerName[];
}

export interface HelpSection {
  title: string;
  /**
   * Its help topic, for `help <name>`, shown after its title: ## Logs [`help logs`].
   * A section that is just the command of the same name shows that
   * command's help instead, which has all its options.
   */
  name?: string;
  /** What it covers, beside its name in the `help` index. */
  summary?: string;
  /**
   * Lines before the rest, each wrapped to fit (`proseLines`). '' is a
   * blank line, which a line long enough to wrap gets by itself beside
   * other prose; `- ` or `1. `, after any spaces, starts a bullet; any
   * other line starting with spaces is code, shown as is.
   */
  text?: string[];
  items?: HelpItem[];
  commands?: HelpCommand[];
  /** Options several commands take, or the section's own. */
  options?: HelpItem[];
  optionsTitle?: string;
  subsections?: HelpSection[];
}

/** The longest a Node timer can wait, in seconds. */
export const MAX_TIMER_SECONDS = Math.floor((2 ** 31 - 1) / 1000);

/** The flag any command takes, listed where it waits on something (command-args.ts). */
export const TIMEOUT_FLAG = '--timeout-seconds';

/** A `--timeout-seconds` that isn't a number of seconds, on any command. */
export const TIMEOUT_NEEDS_SECONDS = `The --timeout-seconds flag needs a number of seconds, up to ${MAX_TIMER_SECONDS}`;

/** A `--timeout-seconds` value in ms, or null when it isn't a number of seconds (`TIMEOUT_NEEDS_SECONDS`). */
export function timeoutSecondsMs(value: string | true): number | null {
  const seconds = Number(value);
  return seconds > 0 && seconds <= MAX_TIMER_SECONDS ? seconds * 1000 : null;
}

// The common syntaxes.
const NONE: ArgSyntax = { args: 'none' };
const WORDS: ArgSyntax = { args: 'words' };
// The rest of the line as one argument (a script, a key), so it can
// hold spaces.
const TEXT: ArgSyntax = { args: 'text' };
const TAB_LOADS = ['newtab', 'open', 'reload'];
const SETTLING = ['start', ...TAB_LOADS, 'click', 'hover', 'type', 'key', 'dialog accept', 'dialog cancel', 'dialog click'];
// The commands that wait on the page, so take --timeout-seconds. Those
// whose help lists it themselves (its default differs) aren't here.
const TIMED = ['start', 'click', 'hover', 'type', 'key', 'eval', 'snapshot', 'probe', 'screenshot', 'closetab', 'load', 'update'];
// wait log, listed under both Logs and Waiting.
const WAIT_LOG: HelpCommand = {
  usage: 'wait log [--find=]<text>',
  syntax: { args: 'text', tab: 'flag', tabAll: true },
  about: [],
  options: [{ term: '--tab <tab>', about: 'Only lines from a specific tab (`T2`). By default, lines from any tab or none.' }],
};
const WAIT_LOG_ABOUT = ['Wait for a log line with the text, or matching `/regex/`, logged since the previous command began.'];
// The page commands that act in an iframe with `--frame`.
const IN_FRAME = ['eval', 'click', 'hover', 'type', 'snapshot', 'screenshot', 'probe', 'wait selector', 'wait selector-gone', 'cdp'];
// The commands that take a tab only as `--tab`, so list it. Those
// whose argument is a tab take it too, unlisted (`ArgSyntax.tab`).
// `logs` lists its own, which takes `all`.
const ON_TAB = ['open', 'snapshot', 'screenshot', 'savehtml', 'probe', 'click', 'hover', 'type', 'key', 'eval', 'cdp', 'wait selector', 'wait selector-gone'];
// `status` and `tabs` print each tab's frame tree with this.
const FRAMES_OPTION: HelpItem = { term: '--frames', about: 'Show each tab\'s frames as a tree, with the scripts running in each (see `help frames`).' };
// The `dialog` forms that act on one dialog, so take `--dialog` and `--tab`.
const DIALOG_ACTS = ['dialog show', 'dialog set', 'dialog accept', 'dialog cancel', 'dialog click'];
// The commands whose help lists `--json`: of `dialog`, only `show` has
// a JSON form, and of `remote`, only `list`.
const JSON_HELP_COMMANDS = JSON_COMMANDS.map((c) => (c === 'dialog' ? 'dialog show' : c === 'remote' ? 'remote list' : c));
// The commands that work through SourceMonkey, which a run under
// another manager doesn't have.
const SM: ManagerName[] = ['sourcemonkey'];

export const HELP_SECTIONS: HelpSection[] = [
  {
    title: 'Command input',
    name: 'input',
    summary: 'Send commands from command line, stdin, or interactively',
    text: [
      'Commands run in order, stopping at the first that fails.',
      'Commands come from one or more of:',
      '1. Command-line arguments',
      '   - Multiple commands can be separated by `--`.',
      '2. Piped input',
      '   - With `--stdin`, or with pipe input and no command-line commands.',
      '   - One command per line.',
      '3. A prompt',
      '   - With `--interactive`, or at a terminal with no command-line commands or ending with a `start` command.',
    ],
  },
  {
    title: 'Examples',
    name: 'examples',
    summary: 'Example syntaxes',
    text: [
      'Choose a browser:',
      '  # Start a test browser for this sm-dev run (the default).',
      '  sm-dev start <script> [<url>] ...',
      '',
      '  # Launch a visible browser (if not already running).',
      '  sm-dev --open-browser [--browser <port>] [<commands...>]',
      '',
      '  # Connect to an existing browser.',
      '  sm-dev --existing-browser [--browser <port>|<url>] <commands...>',
      '',
      'Open an interactive prompt (the default at a terminal):',
      '  # Optionally start an initial run first.',
      '  sm-dev [start example.user.js http://example.com]',
      '',
      'Start sm-dev with a tab, running a userscript:',
      '  # Start, run commands (separated by --), then exit.',
      '  sm-dev start example.user.js http://example.com -- status -- snapshot',
      '',
      '  # Start a persistent server, then send it commands.',
      '  # Rerunning start restarts it with new arguments.',
      '  # It shuts down after an idle period, or with stop.',
      '  sm-dev start example.user.js http://example.com --detach',
      '  sm-dev status',
      '  sm-dev screenshot /tmp/image.png',
    ],
  },
  {
    title: 'General commands',
    name: 'general',
    summary: '`help` and `exit` commands',
    commands: [
      { usage: 'help', summary: 'Show help: the topics, one topic or command, or all.', about: 'Show the list of help topics.' },
      { usage: 'help <topic>', about: 'Show help for a topic.' },
      { usage: 'help <command> [subcommand]', syntax: { args: 'words', max: 2 }, about: 'Show help for a command, or one of its subcommands (`help script save`).' },
      { usage: 'help commands', about: 'Show a short list of all commands.' },
      { usage: 'help all', about: 'Show help for all topics.' },
      { usage: '<command> [subcommand] --help', about: 'Show help for a command, or one of its subcommands.', pointer: true },
      { usage: 'exit', syntax: NONE, about: 'End this sm-dev. Runs it started without `--detach` stop.' },
    ],
  },
  {
    title: 'Starting a run',
    name: 'start',
    summary: 'Start a run: a browser, its scripts and tabs',
    text: [
      'A run is an sm-dev server process connected to a browser, managing a list of tabs, and using the SourceMonkey extension to run scripts on them.',
      'The run pushes its scripts into its own test collection in the extension, which gets removed when the run ends. Injected scripts run only in the run\'s managed tabs.',
      'The browser needs SourceMonkey installed and enabled. A temp browser (the default) has it installed automatically.',
      '',
    ],
    commands: [
      {
        usage: 'start [script]... [url]...',
        syntax: WORDS,
        about: ['Start a server process and connect to a browser.', 'Load the listed userscripts.', 'Open a tab for each listed URL.', 'Starts with the ID from `--run`. Stops existing runs with that ID.'],
        args: [
          { term: '[script]...', about: 'Files or URLs ending in `.user.js`, directories, globs, or manifest files (`script_manifest.json`). See `help files`.' },
          { term: '[url]...', about: ['URLs to open.', 'Default: the first script\'s default page (from `@match`), or a blank tab.'] },
        ],
        optionGroups: [
          {
            title: 'Tabs at startup',
            options: [
              { term: '--all', about: 'Open each script\'s default page, one tab per page.' },
              { term: '--notab', about: 'Open no tabs at startup. (Use `newtab` later.)' },
              { term: '--from-saved', about: 'Serve `.html` files as saved page snapshots, at their embedded URLs by default. See `help saved-pages`.' },
              { term: '--url URL', about: 'With `--from-saved` and one `.html` file: The URL to serve it at.' },
              { term: '--offline', about: 'With `--from-saved`: Block network requests from the saved pages.' },
            ],
          },
          {
            title: 'Lifetime',
            options: [
              { term: '--detach', about: 'Leave the run going when this sm-dev ends.' },
              { term: '--new', about: 'With `--detach`: Start a new run (don\'t stop old ones).' },
              { term: '--stop-after-seconds N', about: 'Stop the run after `N` seconds.' },
              { term: '--stop-after-idle-seconds N', about: ['Stop the run after `N` seconds with no activity.', '(Default: `1800`; `0` never stops).'] },
            ],
          },
          {
            title: 'Options',
            options: [
              { term: '--watch', about: 'Re-push and reload when a script or its files change.' },
              { term: '--values JSON', about: ['Seed `GM_*` storage before the scripts run,', 'e.g. `--values \'{"units":"metric"}\'`.'] },
              { term: '--values-file <path>', about: 'Seed `GM_*` storage from a file holding a JSON object.' },
              { term: '--lang LIST', about: 'Set the languages the run\'s tabs prefer, e.g. `--lang zh-CN` or `--lang zh-CN,en`.' },
            ],
          },
        ],
      },
    ],
  },
  {
    title: 'Concurrent runs',
    name: 'runs',
    summary: 'Run IDs, work with runs',
    text: [
      'Each run is identified by a run ID (named `D1`, `D2`, ..., or `D<name>`).',
      'If started with `--detach`, the run continues after sm-dev exits.',
      'sm-dev sends commands to a running server.',
      'If only one run is active, it\'s used by default.',
      'Otherwise, use `--run` to choose.',
      '',
    ],
    commands: [
      { usage: 'start [script]... [url]...', about: 'Start a run, and connect to it. See `help start`.', pointer: true },
      { usage: 'list', syntax: NONE, about: 'List the active runs.' },
      { usage: 'attach [ID]', syntax: { args: 'words', max: 1 }, about: 'Connect to an existing run.' },
      { usage: 'stop [ID|--all]', syntax: { args: 'words', max: 1 }, about: 'Stop a run, or all runs.' },
    ],
  },
  {
    title: 'Status',
    name: 'status',
    summary: 'Overall status for browser and runs',
    commands: [
      {
        usage: 'status',
        syntax: NONE,
        about: [
          'Show overall status, script list, and tab list.',
          'With no run picked: each active run\'s status. With `--existing-browser`, also that browser and its managers.',
          'With `--remote`: that browser, how many scripts are installed and running, and the scripts on its current tab.',
        ],
        options: [FRAMES_OPTION],
      },
    ],
  },
  {
    title: 'Scripts',
    name: 'scripts',
    summary: 'Work with scripts',
    commands: [
      { usage: 'scripts', syntax: TEXT, about: 'List the loaded scripts, and the manager\'s other scripts on the current tab.' },
      { usage: 'script <script>', about: 'Select the active script by ID. With `T2.3`, pick tab `T2` too.' },
      { usage: 'load <script>...', syntax: WORDS, about: 'Load more scripts from disk: files, directories, or globs. See `help files`.' },
      { usage: 'update [script]', syntax: { args: 'text' }, about: 'Re-read one (or all) scripts from disk, and reload all affected tabs.' },
    ],
    subsections: [
      {
        title: 'Checking scripts',
        name: 'checking',
        summary: 'Match and validate scripts',
        text: [
          'Without a run, these check script files and URLs. In a run, they can also reference scripts and tabs by ID, or use the currently selected script and current tab\'s URL by default.',
          '',
        ],
        commands: [
          {
            usage: 'match [script]... [url]...',
            syntax: WORDS,
            about: 'Report whether each script would run on each page, and list the header rules that matched or excluded it.',
            args: [
              { term: 'all-scripts', about: 'In a run: all loaded scripts.' },
              { term: 'all-tabs', about: 'In a run: all tabs.' },
              { term: 'all', about: 'In a run: all scripts on all tabs.' },
            ],
            options: [{ term: '--frames', about: 'In a run: for a tab, also check each of its frames, by the frame\'s URL. `@noframes` keeps a script out of them.' }],
          },
          {
            usage: 'validate [script]...',
            syntax: WORDS,
            about: ['Check scripts (headers, syntax, `@require`s) without loading them.', 'With a directory, all scripts under it.'],
            args: [{ term: 'all', about: 'In a run: all loaded scripts.' }],
            gap: true,
          },
        ],
      },
    ],
  },
  {
    title: 'Tabs',
    name: 'tabs',
    summary: 'Work with tabs',
    commands: [
      { usage: 'tabs', syntax: { args: 'words', max: 1, tab: 'lead' }, about: ['List the tabs this run controls.', 'With `--remote`: list the open tabs that have scripts, and each script\'s status there.'], options: [FRAMES_OPTION] },
      { usage: 'tab <tab>', about: 'Select the active tab by ID.' },
      {
        usage: 'open [page]',
        syntax: { args: 'words', max: 1, tab: 'flag' },
        about: 'Open a URL in the current (or a selected) tab.',
        args: [
          { term: '<url>', about: 'A URL.' },
          { term: '<file>', about: 'A file, or a glob matching one.' },
          { term: '<script ID>', about: 'A script\'s default page: a loaded one (`2`), or an installed one (`E3`).' },
          { term: '(default)', about: 'The selected script\'s default page.' },
        ],
        gap: true,
      },
      {
        usage: 'newtab [page...|all]',
        syntax: WORDS,
        about: [
          'Open a new tab for each page (a URL, file, glob or script ID), or a blank tab.',
          'The first new tab is selected and focused.',
          'With a script ID: that script\'s default URL.',
          'With `all`: one tab for each script\'s default URL.',
        ],
        gap: true,
      },
      {
        usage: 'closetab [T<n>...|all]',
        syntax: { args: 'words', tab: 'word', tabAll: true },
        about: ['Close this tab, the tabs named, or all tabs.', 'Closing the last tab leaves a blank tab open.', 'A page that asks first ("Leave site?") shows its dialog: `dialog accept` leaves, `dialog cancel` stays.'],
        options: [{ term: '--force', about: 'Close without running the pages\' `beforeunload` handlers.' }],
        gap: true,
      },
      {
        usage: 'reload [T<n>|all]',
        syntax: { args: 'words', max: 1, tab: 'lead', tabAll: true },
        about: 'Reload this tab, another tab, or all tabs.',
        options: [{ term: '--force', about: 'Reload even if the page asks first ("Leave site?"), and answer any dialogs already waiting.' }],
        gap: true,
      },
      { usage: 'focus [T<n>]', syntax: { args: 'words', max: 1, tab: 'lead' }, about: 'Bring the tab to the front.', gap: true },
    ],
    optionsTitle: 'Options for `open`, `newtab`, `reload`',
    options: [
      { term: '--noscript', about: 'Run no scripts in the tab. (Sticky)', commands: TAB_LOADS },
      { term: '--script', about: 'Run the scripts in the tab again. (Undo `--noscript`.)', commands: TAB_LOADS },
      { term: '--timeout-seconds S', about: 'Give up after `S` seconds (default: `30`, with at most `5` seconds to settle).', commands: TAB_LOADS },
      { term: '--from-saved', about: 'Serve `.html` files as saved page snapshots, at their embedded URLs by default.', commands: ['newtab', 'open'] },
      { term: '--url URL', about: 'With `--from-saved` and one `.html` file: The URL to serve it at.', commands: ['newtab', 'open'] },
      { term: '--offline', about: 'With `--from-saved`: Block network requests from the saved pages.', commands: ['newtab', 'open'] },
    ],
    subsections: [
      {
        title: 'Saved pages',
        name: 'saved-pages',
        summary: 'Work with saved HTML snapshots',
        text: [
          'With `--from-saved`, pages contents are served from saved html snapshot files. Chrome shows the page running at its original URL, so the page and its scripts work as on the live site. `--offline` blocks network requests to other live pages.',
          '',
          'Page URLs are taken from the header comment in the HTML file if present. Otherwise, pass the URL with `--url`.',
          'The tab keeps serving that URL from the file, rereading it on reloads.',
        ],
      },
    ],
  },
  {
    title: 'Frames',
    name: 'frames',
    summary: 'Work with frames',
    text: [
      'A script runs in each frame (an `<iframe>` in the page) whose own URL it matches, unless it has `@noframes`. Each frame gets an ID, `F1`, `F2`, etc. across the run, which it keeps when it reloads. The top frame goes by its tab\'s ID (`T1`).',
      '',
      'Working in a frame:',
      '- `frames`: Show the frames tree, and the scripts running in each.',
      '- `tabs` or `status` with `--frames`: Include the frames tree.',
      '- `snapshot`: Show refs in frames too, which work in any command as they are.',
      '- `--frame F2`: Make a command act on a frame.',
      '  - A selector looks inside `F2`: `click`, `hover`, `type`, `probe`, `snapshot`, `screenshot`, `wait selector`.',
      '  - `eval` runs there: in the script\'s copy in `F2`, or with `--page` in its page.',
      '  - `cdp` sends CDP commands to `F2`\'s target.',
      '- `match --frames`: Show what each frame\'s own URL would match.',
      '- Log lines from a frame start with it: `[T1.F2]`.',
      '- `menu` labels a frame\'s commands with it: `M3: Toggle (F2)`.',
      '',
    ],
    commands: [
      {
        usage: 'frames [tab|frame|all]',
        syntax: { args: 'words', max: 1, tab: 'word', tabAll: true },
        about: 'List the current tab\'s frames, as a tree, with the scripts running in each.',
        args: [
          { term: 'T2', about: 'That tab\'s frames.' },
          { term: 'F3, T2.F3', about: 'That frame and the frames in it.' },
          { term: 'frameId=<id>', about: 'A frame by its CDP frame id, as the `frames` tree shows it, or the start of one.' },
          { term: 'all', about: 'Every tab\'s frames.' },
        ],
      },
    ],
  },
  {
    title: 'Inspecting the page',
    name: 'inspecting',
    summary: 'Read the page',
    commands: [
      {
        usage: 'snapshot',
        syntax: { args: 'none', tab: 'flag' },
        about: ['Print the page as the accessibility tree, with a ref for each element.'],
        options: [
          { term: '--selector <css>', about: 'Print the elements matching the selector or ref instead.' },
          { term: '--visible', about: 'Only what is on screen.' },
          { term: '--out FILE', about: 'Write it to a file instead.' },
          { term: '--find <text>', about: 'Only elements containing this text (in a name, text, value or URL; case insensitive), within the selector\'s matches.' },
          { term: '--up <n>', about: 'Start from the element `n` levels above each match.' },
          { term: '--context', about: `Go further up from each match while that adds at most ${CONTEXT_LINES} lines: wrapper divs, small containers.` },
          { term: '--limit <n>', about: `How many matches to show (${quoted(PART_LIMIT)} by default, ${quoted('0')} for all).` },
        ],
      },
      {
        usage: 'screenshot <file>',
        syntax: { args: 'words', max: 1, tab: 'flag' },
        about: 'Save a PNG or JPEG of what is on screen, or of an element.',
        options: [
          { term: '--selector <css>', about: ['Capture one element, given as a selector or ref.', 'With multiple matches, the first visible match.'] },
          { term: '--full', about: 'The whole page.' },
        ],
        gap: true,
      },
      { usage: 'savehtml <file>', syntax: { args: 'words', max: 1, tab: 'flag' }, about: 'Save the page\'s HTML (live DOM snapshot).', gap: true },
      {
        usage: 'probe <selector>...',
        syntax: { args: 'words', tab: 'flag' },
        about: ['Look up selectors.', 'Report which are found, how many times.'],
        options: [
          { term: '--css', about: 'For each match, show a unique CSS selector, if one exists.' },
          { term: '--html', about: 'For each match, show the start of its HTML.' },
          { term: '--limit <n>', about: `How many matches to show (${quoted(PROBE_MAX)} by default, ${quoted('0')} for all).` },
        ],
        gap: true,
      },
    ],
  },
  {
    title: 'Logs',
    name: 'logs',
    summary: 'Read or search logs',
    text: [
      'A run tracks log lines from these sources, narrowest first:',
      '1. `sm`: SourceMonkey logs. (From a script\'s Log tab: reloads, updates, errors, etc.)',
      '2. `event`: sm-dev script and tab events. (Starting, page loads, errors, menu commands, dialog boxes, tabs opened, requests, etc.)',
      '3. `script`: Chrome console logs that came from the run\'s scripts.',
      '4. `page`: Full Chrome console logs.',
      '',
      'Some lines are in multiple sources: a script\'s console line is also `page`, and its throw is an `event`, and also `sm`, `script` and `page`.',
      '',
      'By default, sm-dev prints log lines from 1-3 as they arrive.',
      '',
      'Each line has a log ID: when it arrived, in microseconds since the epoch. `logs` and `wait log` end by saying the log ID they read up to. Later commands can resume from there using `--since`.',
      '',
    ],
    commands: [
      {
        usage: 'logs',
        syntax: { args: 'none', tab: 'flag', tabAll: true },
        about: ['Print logs from all scripts running on the current (or a selected) tab.', 'With `--tab all`, from all tabs.'],
        options: [
          { term: '--tab <tab>', about: 'Act on a specific tab (`T2`), or `all` for all tabs.' },
          { term: '--script <script>', about: 'Only logs from one script.' },
          { term: '--tail N', about: 'Only the last `N` lines.' },
          { term: '--tail PERIOD', about: 'Only the last time period, e.g. `30s` or `5m`.' },
        ],
      },
      { ...WAIT_LOG, about: [...WAIT_LOG_ABOUT, 'Includes all log sources by default.'], pointer: true, gap: true },
    ],
    optionsTitle: 'Log selection options (on `logs`, `wait log`, `start`, `attach`)',
    options: [
      {
        term: '--log-source SOURCE',
        about: [
          'The log source to show: `sm`, `event`, `script`, `page`, or `all`. Multiple can be given, separated by commas.',
          'On `start` and `attach`, what logs that sm-dev session shows.',
        ],
        commands: ['start', 'attach', 'logs', 'wait log'],
      },
      { term: '--find TEXT', about: 'Only log lines with the text, or matching `/regex/`.', commands: ['logs', 'wait log'] },
      {
        term: '--since POSITION',
        about: 'Only log lines after a log ID, a time (`2026-10-03T14:05:12Z` or `14:05:12`), or a time ago (`30s`, `5m`).',
        commands: ['logs', 'wait log'],
      },
    ],
  },
  {
    title: 'Driving the page',
    name: 'driving',
    summary: 'Act on the page: clicks, `eval` javascript, etc',
    commands: [
      {
        usage: 'click <selector>',
        syntax: { args: 'selector', tab: 'flag' },
        about: ['Click an element.', 'With multiple matches, the first visible match.'],
        options: [
          { term: '--button <name>', about: '`left` (the default), `right` or `middle`.' },
          { term: '--modifiers <keys>', about: 'Keys held during the click, e.g. `Shift` or `Control+Alt`.' },
          { term: '--count <n>', about: 'Clicks in a row: `2` double-clicks, `3` triple-clicks.' },
          { term: '--at <x,y>', about: ['Where in the element, in pixels from its top left corner (default: its center).', 'With no selector, a point in the window, in pixels from its top left corner.'] },
        ],
      },
      {
        usage: 'hover <selector>',
        syntax: { args: 'selector', tab: 'flag' },
        about: ['Move the mouse over an element.', 'With multiple matches, the first visible match.'],
        options: [
          { term: '--modifiers <keys>', about: 'Keys held, e.g. `Alt`.' },
          { term: '--at <x,y>', about: ['Where in the element, in pixels from its top left corner (default: its center).', 'With no selector, a point in the window, in pixels from its top left corner.'] },
        ],
        gap: true,
      },
      {
        usage: 'type <selector> <text>',
        syntax: { args: 'text', before: 1, tab: 'flag', block: true, bracesInText: true },
        about: ['Type text into an element. (Text box, etc.)', 'With multiple matches, the first visible match.', '`type <selector> {{` starts multi-line text, ended by `}}`.'],
        options: [
          { term: '--file <path>', about: 'Type a file\'s text, in place of `<text>`.' },
          { term: '--clear', about: 'Empty the element first. With no text, only empty it.' },
        ],
        gap: true,
      },
      { usage: 'key <keys>...', syntax: { args: 'words', tab: 'flag' }, about: ['Press keys in order, using common key names.', 'e.g. `key j Shift+ArrowRight Escape`'], gap: true },
      {
        usage: 'eval <js>',
        syntax: { args: 'text', tab: 'flag', block: true },
        about: [
          'Evaluate JavaScript inside the selected script and print the result.',
          'It sees the page\'s DOM, the script\'s `GM_*` APIs, its `@require` libraries and its top-level declarations.',
          'In a script that opens with a `(function () { ... })()` wrapper, it runs inside that, seeing its locals too.',
          'With no script selected, or one that hasn\'t run on the page, it runs in the page.',
          'The last expression is the result, as in the DevTools console. A top-level return works too.',
          '`eval {{` starts a multi-line block, ended by `}}`.',
        ],
        options: [
          { term: '--page', about: 'Evaluate in the page instead, where the page\'s own globals are.' },
          {
            term: '--script[=<script>]',
            about: 'Evaluate inside the selected script, or the one named. A script that hasn\'t run on the page is an error.',
          },
          { term: '--file <path>', about: 'Evaluate a JavaScript file, in place of `<js>`.' },
          { term: '--out FILE', about: 'Write the result to a file instead. Printed results are cut past 10,000 characters.' },
        ],
        gap: true,
      },
    ],
    subsections: [
      {
        title: 'Waiting',
        name: 'waiting',
        summary: 'Wait for some condition',
        commands: [
          {
            usage: 'wait [T<n>|all]',
            summary: 'Wait for the page to settle, an element, a log line, or a time.',
            syntax: { args: 'words', tab: 'lead', tabAll: true },
            about: [
              'Wait until one tab, or all tabs, settles.',
              'Meaning: The page loaded, its scripts ran, and no requests or DOM changes happened for a short interval.',
              'Most commands doing browser actions wait by default before returning, unless they have `--nowait`.',
            ],
          },
          { usage: 'wait selector <css>', syntax: { args: 'selector', tab: 'flag' }, about: 'Wait until an element matches.', gap: true },
          { usage: 'wait selector-gone <css>', syntax: { args: 'selector', tab: 'flag' }, about: 'Wait until no element matches.' },
          { ...WAIT_LOG, about: [...WAIT_LOG_ABOUT, 'See `help logs` for more options.'], gap: true },
          { usage: 'wait <time>', about: 'Wait that long, e.g. `500ms` or `2s`.', gap: true },
        ],
        options: [
          { term: '--timeout-seconds S', about: 'Give up after `S` seconds (default: `5`).', commands: ['wait'] },
        ],
      },
      {
        title: 'Sending raw CDP (Chrome DevTools Protocol) calls',
        name: 'cdp',
        summary: 'Send raw Chrome DevTools Protocol calls',
        text: [
          'Use it for what no other command does.',
          'Calls on a tab share one CDP session, so what they set lasts for the tab, across page loads: `Emulation.*` overrides, `Page.addScriptToEvaluateOnNewDocument` scripts, enabled domains. `cdp --reset` drops it.',
          'Request interception (`Fetch.*`), the debugger (`Debugger.*`) and `Target.setAutoAttach` are turned off at the end of each command, so the page isn\'t left waiting.',
          'With `--frame`, the calls get a session of their own, which ends with the command.',
          'A `{{` block or `--file` holds multiple `Method` calls, one per line, run in order, stopping after errors.',
          'Lines starting with `#` are comments.',
          '`params` is a JSON object, bare or in single quotes.',
          '',
        ],
        commands: [
          {
            usage: 'cdp <Method> [params]',
            summary: 'Send raw CDP calls to the page.',
            syntax: { args: 'text', tab: 'flag', block: true, unquote: 'none' },
            about: ['Make one `Method` call, and print the result as JSON.', 'e.g. `cdp Input.insertText \'{"text": "hello"}\'`'],
          },
          { usage: 'cdp {{', about: 'Make multiple `Method` calls, one per line, ended by `}}`.', gap: true },
          { usage: 'cdp --file <path>', about: 'Make multiple `Method` calls from a file, one per line.', gap: true },
        ],
        options: [
          { term: '--timeout-seconds S', about: 'Give up after `S` seconds (default: `10` for each call).', commands: ['cdp'] },
          { term: '--reset', about: 'Drop the tab\'s session first, which undoes what its calls set (overrides, init scripts).', commands: ['cdp'] },
        ],
      },
      {
        title: 'Menus',
        name: 'menus',
        summary: 'Use userscript menus',
        commands: [
          {
            managers: SM,
            usage: 'menu [what]',
            syntax: { args: 'text', unquote: 'none', tab: 'word', tabAll: true, tabWithText: true },
            about: 'List the tab\'s menu commands, or fire one.',
            args: [
              { term: 'T2', about: 'List a tab\'s.' },
              { term: 'all', about: 'List all tabs\'.' },
              { term: 'M2, T2.M2', about: 'Fire one, by number. `M2 --tab T2` works too.' },
              { term: '<label>', about: 'Fire one, by its label.' },
            ],
          },
        ],
        options: [
          { term: '--timeout-seconds S', about: 'Wait up to `S` seconds for the command to be registered.', commands: ['menu'] },
        ],
      },
      {
        title: 'Stored values',
        name: 'stored-values',
        summary: 'View and update userscript GM storage',
        commands: [
          {
            managers: SM,
            usage: 'values [what]',
            syntax: { args: 'text', tab: 'word', tabAll: true },
            about: 'Print values scripts have stored in GM Storage.',
            args: [
              { term: '<script>', about: 'One script.' },
              { term: 'all', about: 'All scripts. (Default)' },
              { term: 'T2', about: 'Scripts running on a tab.' },
            ],
            options: [
              { term: '--out FILE', about: 'Write one script\'s values to a JSON file (that `start --values-file` can read).' },
            ],
          },
          {
            managers: SM,
            usage: 'get <key>',
            syntax: TEXT,
            about: 'Print one value for the selected script.',
            options: [{ term: '--out FILE', about: 'Write the value to a JSON file (that `set <key> --file` can read).' }],
            gap: true,
          },
          {
            managers: SM,
            usage: 'set <key> <json>',
            syntax: { args: 'text', before: 1, block: true, unquote: 'single' },
            about: ['Store a value for the selected script.', '`set <key> {{` starts a multi-line block of JSON, ended by `}}`.'],
            options: [
              { term: '--file <path>', about: 'Read the JSON from a file, in place of `<json>`.' },
              { term: '--force', about: 'Needed to change the real stored data of a SourceMonkey-managed script (`E1`, ...) outside a temp browser.' },
            ],
          },
        ],
      },
      {
        title: 'Dialog boxes',
        name: 'dialogs',
        summary: 'Answer dialog boxes',
        text: [
          'A dialog box blocks the page, or the script\'s request, until it\'s answered. These include the page\'s `alert`, `confirm` and `prompt`, Chrome\'s "Leave site?" and file chooser, and SourceMonkey\'s connection permission prompt.',
          'Use `dialog` commands to see and answer them. Each one shows in the run\'s output as it opens, with the commands to answer it.',
          '',
          'Each dialog has an id: its tab and a number (`T1.2`). `dialog` commands apply to the default dialog: the one `dialog select` picked, else one on the current tab, else one in the run. A dialog that blocks its page comes first, then the oldest.',
          '',
          'File chooser dialogs take file paths relative to the directory sm-dev ran in. For example, `dialog accept data.json` chooses `data.json` from there.',
          '',
          'After answering, `dialog accept`, `dialog cancel` and `dialog click` wait for the page to settle, as `click` does. Their output then includes the GM values the page\'s scripts store and the dialogs the page opens during that wait. Use `--nowait` to skip the wait.',
        ],
        commands: [
          { usage: 'dialog show', syntax: { args: 'none', tab: 'flag' }, about: 'Show the dialogs waiting on a tab: what each asks, its fields and buttons, and the commands to answer it.' },
          { usage: 'dialog select <id>', syntax: { args: 'words', max: 1 }, about: 'Make that dialog the default.' },
          { usage: 'dialog set <field> <value...>', syntax: { args: 'words', tab: 'flag' }, about: 'Set a field of the dialog.' },
          { usage: 'dialog accept [value...]', syntax: { args: 'words', tab: 'flag' }, about: 'Click the dialog\'s OK button. For a dialog with one field, values given fill that field.' },
          { usage: 'dialog cancel', syntax: { args: 'none', tab: 'flag' }, about: 'Cancel the dialog.' },
          { usage: 'dialog click <button>', syntax: { args: 'text', tab: 'flag' }, about: 'Click that button (`dialog click Allow`).' },
        ],
        options: [
          { term: '--dialog <id>', about: 'Act on that dialog (`T1.2`) for this command only.', commands: DIALOG_ACTS },
          { term: '--tab <tab>', about: 'Act on the selected dialog if it\'s on that tab, else the default one on that tab.', commands: DIALOG_ACTS },
        ],
      },
    ],
  },
  {
    title: 'Manifests',
    name: 'manifests',
    summary: 'Add scripts to a `script_manifest.json`',
    text: [
      'A manifest is a file named `script_manifest.json` that lists userscripts, so they can be loaded together as one collection.',
      'SourceMonkey can add it as a collection from its local path or a web URL. sm-dev\'s `start` and `validate` also accept it to load all the scripts it lists.',
      'The JSON content is a list of script paths, or `{"scripts": [...]}`.',
      'Paths are relative to the manifest\'s directory.',
      '',
    ],
    commands: [
      {
        usage: 'manifest [--dir <directory>] [script]...',
        syntax: WORDS,
        summary: 'Add scripts to a `script_manifest.json`, or make one.',
        about: [
          'Add scripts to `<directory>/script_manifest.json`. Scripts already listed are left as they are.',
          '`<directory>` is the one given by `--dir`, or the only argument when that is a directory (`manifest .`).',
        ],
        args: [
          { term: '[script]...', about: ['Files or URLs ending in `.user.js`, directories, or globs. See `help files`.', 'Files must be under the manifest\'s directory.', 'Default, with `--dir`: all scripts under it.'] },
        ],
        options: [
          { term: '--dir <directory>', about: ['The manifest location.', 'Default: With one directory argument, that directory.'] },
          { term: '--create', about: 'Create `script_manifest.json` if there isn\'t one.' },
          { term: '--format <format>', about: 'With `--create`: The new manifest\'s shape. `array` (default) is a list of paths, `object` is `{"scripts": [...]}`.' },
          { term: '--prune', about: 'Also remove entries whose file no longer exists, under the directories given.' },
          { term: '--dry-run', about: 'Show what would change, and write nothing.' },
        ],
      },
    ],
  },
  {
    title: 'Userscript managers',
    name: 'managers',
    summary: 'Install and control userscript managers',
    text: [
      'sm-dev works with one userscript manager, picked with `--manager`: SourceMonkey (the default), Tampermonkey or Violentmonkey. A run works with the one it started with.',
      'Under Tampermonkey or Violentmonkey, a run installs its scripts into it, marked as the run\'s, and removes them when it ends. The manager runs all its scripts in every tab, so `scripts` and `status` show the ones each tab is expected to run, by their match rules.',
      'The commands that work through SourceMonkey alone (`values`, `menu`, `set`, ...) are refused under the others.',
      'A temp browser has the manager installed. Another browser gets it with `manager install`.',
      'A manager enabled beside the chosen one runs its scripts too, so sm-dev warns of one when it connects, and in `status`.',
      'These act on the run\'s browser, with a run picked (by `--run`, `start` or `attach`). Without one, they need `--existing-browser` or `--open-browser`.',
      '',
    ],
    commands: [
      {
        usage: 'manager fetch',
        summary: 'Fetch, install, enable or disable the userscript manager.',
        syntax: NONE,
        about: 'Download Tampermonkey or Violentmonkey from the Chrome Web Store into `~/.cache/sm-dev/managers`, or update it there to the newest version.',
      },
      {
        usage: 'manager install',
        syntax: NONE,
        about: [
          'Load the manager into the browser as an unpacked extension, with Allow User Scripts on: this sm-dev\'s SourceMonkey, or the fetched copy of another, fetched first if need be.',
          'A copy installed from there before is updated to the version fetched since.',
        ],
      },
      { usage: 'manager enable', syntax: NONE, about: 'Turn the manager on in the browser.' },
      { usage: 'manager disable', syntax: NONE, about: 'Turn the manager off in the browser. Not SourceMonkey while a run uses it.' },
    ],
  },
  {
    title: 'Remote control',
    name: 'remote',
    summary: 'Manage SourceMonkey in your everyday browser',
    text: [
      'With `--remote`, sm-dev manages SourceMonkey in a browser you already use, without a debugging port. It can\'t see or control its pages. These commands work:',
      '- `status`: Show the browser, how many scripts are running, and the scripts on the current tab.',
      '- `tabs`: List the open tabs that have scripts, and the scripts on each.',
      '- `script find`: Find scripts by name, location or the page they match.',
      '- `script` and `collection`: Show and manage what is installed. See `help installed`.',
      '- `scripts` and `collections`: List everything installed.',
      '',
      'Use `remote connect` once for each browser, to pair it with sm-dev. It opens a connection page in the browser, which explains what sm-dev will be able to do there. Pair the browser by clicking `Allow` on that page.',
      'The first browser paired becomes the default, unless you choose otherwise on that page. Others are used only when named:',
      '  sm-dev --remote=NAME collection list',
      'SourceMonkey\'s options allow changing a browser\'s name and turning remote control off.',
      '',
    ],
    commands: [
      {
        usage: 'remote connect [name]',
        summary: 'Connect to SourceMonkey in your everyday browser.',
        syntax: { args: 'words', max: 1 },
        about: [
          'Pair a browser with sm-dev. Opens SourceMonkey\'s connection page in the browser profile used last, and prints a link for opening it in another.',
          'With the name of a browser already paired, open the page there, to change its name or make it the default.',
        ],
      },
      { usage: 'remote list', syntax: NONE, about: 'List the browsers set up for remote control, and which are connected.' },
      { usage: 'remote default <name>', syntax: { args: 'words', max: 1 }, about: 'Choose the browser that `--remote` uses when it is given no name.' },
      { usage: 'remote forget <name>', syntax: { args: 'words', max: 1 }, about: 'Remove a browser from the list, such as one you no longer use.' },
      {
        usage: 'remote port <number>',
        syntax: { args: 'words', max: 1 },
        about: [
          'Save a different port for remote control to use from now on, for when a program or another person on this computer uses the default one (27183).',
          'It is a saved setting, since sm-dev and the browsers must use the same port.',
        ],
      },
      { usage: 'remote stop', syntax: NONE, about: 'Stop the background server that browsers connect to. It also stops by itself when unused, and starts when needed.' },
    ],
  },
  {
    title: 'Managing installed collections and scripts',
    name: 'installed',
    summary: 'Manage installed collections and scripts',
    text: [
      'What SourceMonkey has installed. Collections are named `C1`, `C2`, ... and scripts `E1`, `E2`, ..., by the numbers SourceMonkey keeps for them.',
      'Under Tampermonkey or Violentmonkey, its scripts are `E1`, `E2`, ..., in one collection, `C0`, whose `enable` and `disable` are its switch for all scripts. Violentmonkey\'s are its own numbers; Tampermonkey\'s are ones sm-dev keeps for it.',
      'In a run, these use the run\'s browser. Without one, they need `--existing-browser`, `--open-browser` or `--remote`.',
    ],
    subsections: [
      {
        title: 'Collections',
        name: 'collections',
        summary: 'Manage SourceMonkey collections',
        commands: [
          {
            usage: 'collection [collection] list',
            summary: 'List, find, show, add, enable, disable, update or rename collections.',
            syntax: NONE,
            about: [
              'List the collections, with their kind, location, script count, and whether they are enabled.',
              'A local collection with files changed on disk since it loaded shows `Updates available`, as the collections page does.',
              '`collection`, `collections` and `collections list` do the same.',
              'With a collection, list its scripts, as `show` does.',
            ],
          },
          {
            usage: 'collection find <text>...',
            syntax: WORDS,
            about: 'List the collections with the text in their name or location. With multiple words, each must be there.',
          },
          { usage: 'collection <collection> show', syntax: NONE, about: 'Show one collection, and list its scripts. `collection <collection>` does the same.', args: [COLLECTION_ARG] },
          { usage: 'collection <collection> enable', syntax: NONE, about: 'Turn a collection back on: its scripts run again, except ones turned off on their own.' },
          { usage: 'collection <collection> disable', syntax: NONE, about: 'Turn all of a collection\'s scripts off.' },
          {
            usage: 'collection <collection> update',
            syntax: NONE,
            about: 'Re-read a collection from its location: rescan a directory, re-read a manifest, or re-read each script of a container collection.',
          },
          { usage: 'collection <collection> rename <name>', syntax: { args: 'words' }, about: 'Rename a collection.' },
          {
            usage: 'collection add <location>',
            syntax: { args: 'words', max: 1 },
            about: [
              'Add a directory, a manifest file or URL, or a GitHub directory URL as a persistent collection (not a run\'s temporary one). Its scripts run in all tabs.',
              'If the collection already exists, it isn\'t changed.',
              'To add one script, use `script install`.',
            ],
            options: [{ term: '--allow-empty', about: 'Allow adding a directory that has no scripts yet.' }],
          },
          {
            usage: 'collection update-file <path>',
            syntax: { args: 'words', max: 1 },
            about: 'Update the local collections and scripts that cover a local file or directory, such as after adding or removing a script file. It doesn\'t take URLs: use `collection <collection> update` or `script <script> update` for those.',
          },
        ],
      },
      {
        title: 'Scripts',
        name: 'installed-scripts',
        summary: 'Manage installed scripts',
        text: [
          'The script comes before the verb: `script E4 enable`. Left out, it is the selected script (not for `uninstall`).',
          'Adding or enabling a script disables its other copies, as SourceMonkey does, and lists the ones it disabled.',
          '',
        ],
        commands: [
          {
            usage: 'script list [collection]',
            summary: 'List, find, show, print, check, enable, disable, update, install, uninstall or move installed scripts.',
            syntax: { args: 'words', max: 1 },
            about: ['List the installed scripts, under their collections, or one collection\'s. `scripts list` does the same.', 'A run\'s own scripts show as `1`, `2`, ..., and another run\'s by name only. Under Tampermonkey or Violentmonkey, a run\'s show by their `E` IDs, marked as the run\'s. The selected script is marked `*`.', 'A local file changed or deleted since it loaded shows as modified or deleted on disk.'],
            args: [COLLECTION_ARG],
          },
          {
            usage: 'script find [text]... [url]',
            syntax: WORDS,
            about: [
              'List the scripts that match, with their version, location and collection, and how many open tabs each is running in. Enabled scripts come first.',
              'With text, find scripts with it in their name, namespace or location. With multiple words, each must be there.',
              'With a page\'s full URL (`https://example.com/page`), find scripts that match that page.',
            ],
            options: [
              { term: '--enabled', about: 'Only enabled scripts, in enabled collections.' },
              { term: '--running', about: 'Only scripts running in an open tab.' },
            ],
          },
          {
            usage: 'script [script] show',
            syntax: NONE,
            about: 'Show one script in full: its header, status, files, and in a run, what it does on each tab. Outside a run, `script <script>` does the same.',
            args: [{
              term: '[script]',
              about: ['A script: `E12`, its name or a part of it, or `id=<id>`. In a run, one of its own scripts by its number (`2`).', 'Without one, the selected script.'],
            }],
          },
          {
            usage: 'script [script] print',
            syntax: NONE,
            about: 'Print a script\'s installed text, or one of its `@require`, `@resource` or icon files.',
            options: [
              {
                term: '--file <name>',
                about: 'The file to print: part of one file\'s URL, a `@resource`\'s name, `script` or `icon`.',
              },
              { term: '--out <file>', about: 'Write it to a file instead. A file that isn\'t text must use `--out`.' },
            ],
          },
          {
            usage: 'script [script] save <dir>',
            syntax: { args: 'words', max: 1 },
            about: [
              'Save a script and its `@require`, `@resource` and `@icon` files into a directory, which is created if necessary.',
              'By default, each file is saved in directories matching its URL (`cdn.example.com/lib/x.js`).',
            ],
            options: [
              {
                term: '--include <parts>',
                about: 'A comma-separated list of items to save: `script`, `requires`, `resources`, `icon`, `site-icons`, or `all`, for all but `site-icons`. (Default: `all`)',
              },
              { term: '--flat', about: 'Save all files in the target directory.' },
              { term: '--force', about: 'Overwrite files that already exist.' },
            ],
          },
          {
            usage: 'script [script] log',
            syntax: NONE,
            about: ['Print SourceMonkey\'s log for a script, as its Log tab shows: errors, `GM_log` messages and updates since the browser started.', 'It covers all tabs. `console.log` messages aren\'t in it. (In a run, `logs` has those for the run\'s tabs.)'],
            options: [
              { term: '--tail N', about: 'Only the last `N` entries.' },
              { term: '--tail PERIOD', about: 'Only the last time period, e.g. `30s` or `5m`.' },
              { term: '--out <file>', about: 'Write the log to a file instead.' },
            ],
          },
          {
            usage: 'script [script] tabs',
            syntax: NONE,
            about: 'List the browser\'s open tabs that a script matches, with each tab\'s title and the script\'s status there: running, not started, failed with an error, etc. Incognito tabs aren\'t listed.',
          },
          { usage: 'script [script] enable', syntax: NONE, about: 'Turn a script on. In a run, one of its own scripts too, in the run\'s tabs.' },
          { usage: 'script [script] disable', syntax: NONE, about: 'Turn a script off. In a run, one of its own scripts too, in the run\'s tabs.' },
          {
            usage: 'script [script] update',
            syntax: NONE,
            about: ['Re-read a script from its location, as its `Update` button does.', 'One of the run\'s own scripts is re-read from disk, as `update` does.'],
          },
          {
            usage: 'script install <file|url>',
            syntax: { args: 'words', max: 1 },
            about: [
              'Install a `.user.js` file or URL persistently in SourceMonkey, for all tabs. (`load` adds one to the run instead, for its tabs only.)',
              'Under Tampermonkey or Violentmonkey, it replaces the script with the same name and namespace.',
            ],
            options: [
              {
                term: '--collection <collection>',
                about: 'The container collection to install it in. (Default: the one SourceMonkey keeps for its kind: Scripts from local disk, from web, or from GitHub)',
              },
              { term: '--force', about: 'Under Tampermonkey or Violentmonkey, outside a temp browser: replace a script with the same name and namespace.' },
            ],
          },
          {
            usage: 'script <script> uninstall',
            syntax: NONE,
            about: 'Remove a script from its container collection. A directory or manifest collection\'s scripts come from its files, so they can\'t be.',
            options: [{ term: '--force', about: FORCE_NOTE }],
          },
          {
            usage: 'script [script] move <collection>',
            syntax: { args: 'words', max: 1 },
            about: 'Move a script from one container collection to another.',
          },
        ],
      },
    ],
  },
  {
    title: 'Flags',
    name: 'flags',
    summary: 'Global and command flags',
    subsections: [
      {
        title: 'Global options',
        name: 'global-flags',
        summary: 'sm-dev flags (before the command)',
        text: ['These go first, before any command, and apply for later commands.'],
        subsections: [
          {
            title: 'Where to get input commands (after processing command-line arguments)',
            options: [
              { term: '--stdin', about: ['Read commands from stdin.', 'This is the default when command-line has no commands and stdin is piped input.'] },
              { term: '--interactive', about: ['Read commands interactively from a prompt.', 'This is the default when command-line has no commands and stdin and stdout are a terminal.'] },
            ],
          },
          {
            title: 'Browser mode',
            text: ['Give at most one. It picks the browser `start` uses, and for commands without a run, the browser they act on.'],
            options: [
              { term: '--temp-browser', about: ['(Default) Launch a browser for each run, with an empty profile and the `--manager` manager installed.', 'Close it when the run ends.'] },
              {
                term: '--open-browser',
                about: [
                  'Use the browser at `--browser`, starting it first if none is running there.',
                  'It stays open after sm-dev ends. Uses Chrome if installed, else Chromium.',
                  'Used alone (`sm-dev --open-browser`), just start the browser.',
                ],
              },
              { term: '--existing-browser', about: 'Connect to a browser already running at `--browser`. Assumes the manager is already installed (see `manager install`).' },
              {
                term: '--remote[=NAME]',
                about: [
                  'Manage SourceMonkey in your everyday browser, without a debugging port. Only the `status`, `tabs`, `scripts`, `script` and `collection` commands work with it. See `help remote`.',
                  'Without a name, `--remote` uses the browser chosen with `remote default`.',
                ],
              },
            ],
          },
          {
            title: 'Browser options',
            options: [
              {
                term: '--browser URL|PORT',
                about: [
                  'With `--open-browser` or `--existing-browser`: the browser\'s address, as a URL, `host:port`, or port. `--open-browser` needs a local port.',
                  '(Default: `$SM_DEV_BROWSER` or `9233`)',
                  'With a temp browser: a local port for it. Fails if the port is in use.',
                  '(Default: a free port)',
                ],
                commands: ['start'],
              },
              {
                term: '--browser-type TYPE',
                about: [
                  'The browser to launch: `chrome`, or `chromium` (Chrome for Testing, installed through Playwright). Fails if that one isn\'t installed.',
                  'A temp browser with `chrome` gets a new empty profile with the selected `--manager` installed. The run closes the browser and deletes the profile when it ends.',
                  'With `--open-browser`, a browser already on the port must be that type.',
                  '(Default: `chromium` for a temp browser. For `--open-browser`, Chrome if installed, else Chromium)',
                ],
                commands: ['start'],
              },
              { term: '--profile DIR', about: ['With `--open-browser`: the browser profile, kept between launches. When given, a browser already on the port must be using it.', '(Default: `browser-profile-{chrome,chromium}-<port>` in `~/.config/sm-dev`)'] },
              {
                term: '--manager NAME',
                about: [
                  'The userscript manager to work with: `sm`, `tm` or `vm`, or `sourcemonkey`, `tampermonkey` or `violentmonkey`. See `help managers`.',
                  'A temp browser has it installed automatically.',
                  '(Default: `sm`, or a run\'s own)',
                ],
              },
              { term: '--headed, --headless', about: ['When launching a browser: show its window or not.', '(Default: headed for `--open-browser`, and for a temp browser in `--interactive` mode; headless otherwise)'] },
              { term: '--mute, --nomute', about: ['When launching a browser: turn its sound off or on.', '(Default: muted for a temp browser, sound on for `--open-browser`)'] },
            ],
          },
          {
            title: 'Server selection',
            options: [
              {
                term: '--run ID',
                about: [
                  'A label to identify which sm-dev instance to use, or what to label a newly started run.',
                  'Only needed when multiple are active.',
                  'Default new names are `D1`, `D2`, etc.',
                  'If only one run is active, it\'s chosen by default.',
                ],
              },
            ],
          },
          {
            title: 'Output',
            options: [
              {
                term: '--version',
                about: 'Print sm-dev\'s version and its package directory.',
              },
              {
                term: '--json[=single|multi]',
                about: [
                  'Print results as JSON. (Supported for most commands.)',
                  'Each result is on one line (`single`), or multi-line (`multi`).',
                  '(Default: `multi` at a terminal, `single` when piped)',
                  'Error and status messages go to stderr.',
                ],
              },
            ],
          },
          {
            title: 'Search paths',
            options: [
              {
                term: '--root DIR',
                about: [
                  'The repo root, searched for local copies of `@require` URLs.',
                  '(Default: the current directory)',
                  'A script outside this repo uses its own collection\'s root, the nearest directory above it with a `script_manifest.json`.',
                ],
              },
              { term: '--local DIR', about: 'Additional directory to search. Can repeat.' },
            ],
          },
        ],
      },
      {
        title: 'Common options',
        name: 'common-flags',
        summary: 'Common command flags (after the command)',
        text: ['These apply for multiple commands.'],
        options: [
          {
            term: '--nowait',
            about: ['Don\'t wait for the page to settle after the action.', 'By default, most page actions wait for the page to settle before continuing.'],
            commands: SETTLING,
          },
          {
            term: '--timeout-seconds S',
            about: [
              'The longest the command may take (default: `60`).',
              'Without it, each wait has its own limit: `5` seconds for elements to appear, `5` seconds for pages to settle, `30` seconds for page loads, and `5` seconds for screenshots.',
            ],
            commands: TIMED,
          },
          {
            term: '--tab <tab>',
            about: 'Act on a specific tab (`T2`).',
            commands: ON_TAB,
          },
          {
            term: '--frame <frame>',
            about: 'Act in a frame (`F2`) of the tab. See `help frames`.',
            commands: IN_FRAME,
          },
          {
            term: '--json[=single|multi]',
            about: ['Print the result as JSON: on one line (`single`), or multi-line (`multi`).', '(Default: the global `--json`\'s, else `multi` at a terminal and `single` when piped)'],
            commands: JSON_HELP_COMMANDS,
          },
          {
            term: '--nojson',
            about: 'Print the result as text, despite the global `--json`.',
            commands: JSON_HELP_COMMANDS,
          },
          // All commands take it, but it's read apart from their flags, so no
          // command lists it as one of its own.
          { term: '--help, -h', about: 'Show the command\'s help instead of running it.' },
        ],
      },
    ],
  },
  {
    title: 'Specifying objects',
    name: 'objects',
    summary: 'IDs for scripts, tabs, frames, elements and more',
    text: ['Each object type has a unique keyspace. Some commands determine object type based on these rules.'],
    subsections: [
      {
        title: 'Scripts',
        items: [
          { term: '2', about: 'Script ID in the `scripts` list.' },
          { term: 'T2.3', about: 'Script `3`, on tab `T2`.' },
          { term: 'E1', about: 'An installed script, by its number in `script list`.' },
          { term: '<name>', about: ['Its name, file name or path, or a unique substring.', '(Only in commands that expect script names.)'] },
          { term: '<file>', about: 'A script file. (Ending with `.user.js`)' },
          { term: '<url>', about: 'A script file loaded from a URL. (Ending with `.user.js`)' },
        ],
      },
      {
        title: 'Collections (in SourceMonkey)',
        items: [
          { term: 'C3', about: 'Its number in `collection list`.' },
          { term: 'D1', about: 'A run\'s test collection, by its run.' },
          { term: '<name>', about: 'Its name, or a unique substring.' },
          { term: 'id=<id>', about: 'SourceMonkey\'s own id for it.' },
        ],
      },
      {
        title: 'Pages',
        items: [
          { term: '<url>', about: 'A URL. Protocol (e.g. `http://`) is optional.' },
          { term: '<file>', about: 'A file on disk, interpreted as a `file://` URL.' },
        ],
      },
      {
        title: 'Tabs',
        items: [
          { term: 'T2', about: 'Tab ID in the `tabs` list.' },
          { term: 'targetId=<id>', about: ['Its CDP (Chrome DevTools Protocol) target id.', 'Or its first 6 or more characters. `targetId=` is optional.'] },
        ],
      },
      {
        title: 'Frames',
        items: [
          { term: 'F2', about: 'Frame ID in the `frames` list. The top frame is its tab\'s ID (`T2`).' },
          { term: 'T2.F2', about: 'Frame `F2`, on tab `T2`.' },
          { term: 'frameId=<id>', about: ['Its CDP frame id, as the `frames` tree shows it, or its first 6 or more characters.', 'Frames with their own process get their own `targetId`, which is the same as their `frameId`.'] },
        ],
      },
      {
        title: 'HTML Elements',
        items: [
          { term: '<selector>', about: 'A CSS or Playwright selector.' },
          { term: 'e4, f2e6', about: 'Its ref in the latest `snapshot`. Also `ref=e4` or `[ref=e4]`.' },
        ],
      },
      {
        title: 'Menu items (for userscript menus)',
        items: [
          { term: 'M2', about: 'Its number in the tab\'s `menu` list.' },
          { term: 'T2.M2', about: 'Menu command `M2`, on tab `T2`.' },
          { term: '<label>', about: 'Its label.' },
        ],
      },
      {
        title: 'Runs (instances of sm-dev)',
        items: [
          { term: 'D2', about: 'Its number, as reported by `start`, `status`, `list`.' },
          { term: 'Dname', about: 'A user-chosen ID passed in with `--run`.' },
        ],
      },
    ],
  },
  {
    title: 'Files and file patterns',
    name: 'files',
    summary: 'File names, directories and glob patterns',
    text: ['Commands that take filenames accept:'],
    items: [
      { term: '<filename>', about: 'A file name, optionally with a path.' },
      { term: '<directory>', about: 'Matches all `.user.js` files under it.' },
      { term: '<script URL>', about: 'A URL of a `.user.js` file. For `start`, `validate` and `match`.' },
      { term: '<manifest>', about: 'All scripts listed in a `script_manifest.json`, as a file path or URL. For `start`, `validate` and `match`.' },
      {
        term: '<glob>',
        about: [
          'Matches files against a pattern, e.g. `src/*.user.js`.',
          '`*` matches any characters in one path part.',
          '`**` matches zero or more directories. It must be a whole directory part, and not the last.',
          'Fail if no files match.',
        ],
      },
    ],
  },
];

const INTRO = [
  '**sm-dev**: develop and test userscripts against a real browser,',
  'with the SourceMonkey extension running them.',
  '',
  `Usage: ${quiet('sm-dev [global options] <command> [options] [-- <command> ...]')}`,
];

// Where every description starts, and where lines wrap.
const ABOUT_COLUMN = 22;
const WIDTH = 79;

// Text as a code span: typed or shown as is.
const code = (text: string): string => quoted(text);

// A description's lines, each of its own lines wrapped to `width`.
function aboutLines(about: string | string[], width: number): string[] {
  return (typeof about === 'string' ? [about] : about).flatMap((line) => wrap(line, width));
}

// Lines of text, each wrapped to fit. Prose that wraps is a paragraph, so
// it gets a blank line between it and the prose beside it. Lists and code
// stay with the text that introduces them, and code ends its paragraph.
function proseLines(text: string[]): string[] {
  const isProse = (line: string): boolean => line !== '' && !/^(\s|- |\d+\. )/.test(line);
  const laid = text.map((line) => textLines(line, WIDTH));
  return laid.flatMap((lines, i) => {
    const before = text[i - 1];
    const apart = i > 0 && isProse(text[i]) && (isProse(before) ? lines.length > 1 || laid[i - 1].length > 1 : /^\s+(?!- |\d+\. |\s)/.test(before));
    return apart ? ['', ...lines] : lines;
  });
}

// A term and its description, the description at `column`; a term too
// long for that gets a line of its own. Spaces where a list of names
// (`help commands`) has its bullet.
function itemLines(term: string, about: string | string[], indent: number, column = ABOUT_COLUMN, bullet = false): string[] {
  const pad = ' '.repeat(column);
  const about_ = aboutLines(about, WIDTH - column).map((line) => pad + line);
  const lead = `${' '.repeat(indent)}${bullet ? '- ' : '  '}${quiet(term)}`;
  // At least two spaces before the text, or it reads as part of the term.
  if (visibleLength(lead) + 2 > column) return [lead, ...about_];
  return [padTo(lead, column) + (about_[0]?.trimStart() ?? ''), ...about_.slice(1)];
}

// A heading at `depth` (0 for a top section): `## Logs [`help logs`]`.
function heading(title: string, depth: number): string {
  return `${'#'.repeat(depth + 2)} ${title}`;
}

// A section's title, and its help topic: Logs [`help logs`].
const sectionHeading = (section: HelpSection): string => `${section.title}${section.name ? ` [${code(`help ${section.name}`)}]` : ''}`;

function sectionLines(section: HelpSection, depth: number): string[] {
  // A blank line after the heading before text, not before a list.
  const lines = [heading(sectionHeading(section), depth)];
  if (section.text) lines.push('', ...proseLines(section.text), '');
  for (const item of section.items ?? []) lines.push(...itemLines(item.term, item.about, 0));
  for (const command of section.commands ?? []) {
    if (command.gap) lines.push('');
    lines.push(...itemLines(command.usage, command.about, 0));
    for (const item of [...command.args ?? [], ...command.options ?? []]) lines.push(...itemLines(item.term, item.about, 2));
    // Titles under a command, as `Lifetime:`, rather than headings,
    // which would end the command's entry.
    for (const group of command.optionGroups ?? []) {
      lines.push(`  ${group.title}:`);
      for (const item of group.options) lines.push(...itemLines(item.term, item.about, 2));
    }
  }
  if (section.options) {
    // Under a title when the section has commands, which they follow.
    if ((section.commands ?? []).length > 0) lines.push('', `${section.optionsTitle ?? 'Options'}:`);
    for (const item of section.options) lines.push(...itemLines(item.term, item.about, 0));
  }
  for (const sub of section.subsections ?? []) lines.push('', ...sectionLines(sub, depth + 1));
  return lines;
}

// The whole help, `sm-dev help all`.
function fullLines(): string[] {
  return [...INTRO, ...HELP_SECTIONS.flatMap((section) => ['', ...sectionLines(section, 0)])];
}

// Every section, subsections included, in the order the help lists them.
function allSections(sections = HELP_SECTIONS): HelpSection[] {
  return sections.flatMap((section) => [section, ...allSections(section.subsections ?? [])]);
}

const nameOf = (command: HelpCommand): string => command.usage.split(' ')[0];

// `sm-dev help`: what help can show, and each section's topic.
function indexLines(): string[] {
  const rows: [string, string][] = [];
  const add = (sections: HelpSection[], depth: number): void => {
    for (const section of sections) {
      if (section.name) rows.push([`${' '.repeat(depth * 2)}- ${quiet(section.name)}`, section.summary ?? section.title]);
      add(section.subsections ?? [], depth + 1);
    }
  };
  add(HELP_SECTIONS, 0);
  const usage: [string, string][] = [
    ['help <topic>', 'Help for a topic'],
    ['help <command> [subcommand]', 'Help for a command, or one of its subcommands'],
    ['help commands', 'Short list of all commands'],
    ['help all', 'All topics'],
    ['<command> [subcommand] --help', 'Help for a command, or one of its subcommands'],
  ].map(([term, about]) => [`- ${quiet(term)}`, about]);
  // One column for both lists, so their descriptions line up, sized by
  // the topics: a longer help row has its description on the next line,
  // rather than pushing every topic's far from its name.
  const column = Math.max(...rows.map(([lead]) => visibleLength(lead))) + 2;
  const table = (list: [string, string][]): string[] => list.flatMap(([lead, about]) => {
    const [first, ...rest] = wrap(about, WIDTH - column);
    const indented = rest.map((line) => ' '.repeat(column) + line);
    if (visibleLength(lead) + 2 > column) return [lead, ' '.repeat(column) + first, ...indented];
    return [padTo(lead, column) + first, ...indented];
  });
  return [...INTRO, '', heading('Help', 0), ...table(usage), '', heading('Topics', 0), ...table(rows)];
}

// A command's line in `help commands`: its summary, or what it does up
// to the first sentence's end.
function summaryOf(command: HelpCommand): string {
  if (command.summary) return command.summary;
  const about = typeof command.about === 'string' ? command.about : command.about[0] ?? '';
  return /^.*?\.(?=\s|$)/.exec(about)?.[0] ?? about;
}

// `sm-dev help commands`: each command's name and a line on it, under its topics.
function commandListLines(): string[] {
  const hasCommands = (section: HelpSection): boolean => (section.commands ?? []).some((command) => !command.pointer) || (section.subsections ?? []).some(hasCommands);
  const lines = [`Commands, by topic. Use ${code('help <command>')} for one in full.`];
  // Just past the longest name, which are all short.
  const column = Math.max(...COMMAND_NAMES.map((name) => visibleLength(`- ${quiet(name)}`))) + 2;
  const add = (sections: HelpSection[], depth: number): void => {
    for (const section of sections.filter(hasCommands)) {
      lines.push('', heading(sectionHeading(section), depth));
      // A command of several forms (wait) once, by its first form's line.
      const seen = new Set<string>();
      for (const command of section.commands ?? []) {
        const name = nameOf(command);
        if (command.pointer || seen.has(name)) continue;
        seen.add(name);
        lines.push(...itemLines(name, summaryOf(command), 0, column, true));
      }
      add(section.subsections ?? [], depth + 1);
    }
  };
  add(HELP_SECTIONS, 0);
  return lines;
}

// The section `help <topic>` shows, or null for none. Null too for a
// section that is just the command of that name (frames), whose own
// help has all its options, and the section's text.
function sectionTopic(topic: string): HelpSection | null {
  const section = allSections().find((s) => s.name === topic);
  if (!section) return null;
  const command = commandNamed(topic);
  const own = (section.commands ?? []).filter((c) => !c.pointer).map(nameOf);
  if (command && !section.subsections?.length && own.every((name) => name === command)) return null;
  return section;
}

/** What help shows: a topic (`all`, `commands`, a section), or a command or one of its subcommands. */
export type HelpTarget = { topic: string } | { command: string; subcommand?: string };

/**
 * `sm-dev help [topic|command [subcommand]]`'s words, as what they ask
 * for: none for the index. An error for a name that is no topic or
 * command, a subcommand the command doesn't have, or more words.
 */
export function helpTarget(words: readonly string[]): HelpTarget | null | { error: string } {
  if (words.length === 0) return null;
  const [first, second] = words;
  const takes = `The ${quoted('help')} command takes a topic, or a command and one of its subcommands: ${quoted('help script save')}`;
  if (words.length > 2) return { error: takes };
  const topic = first === 'full' ? 'all' : first;
  const command = commandNamed(first);
  if (second === undefined) {
    if (topic === 'all' || topic === 'commands' || sectionTopic(topic)) return { topic };
    if (command) return { command };
    return { error: `${quoted(first)} is not a command or help topic. Use ${quoted('sm-dev help')} to list the topics, or ${quoted('sm-dev help commands')} for the commands.` };
  }
  if (!command) {
    if (topic === 'all' || topic === 'commands' || sectionTopic(topic)) return { error: takes };
    return { error: `${quoted(first)} is not a command. Use ${quoted('sm-dev help commands')} to list the commands.` };
  }
  const subcommand = currentKeyword(command === 'scripts' ? 'script' : command, second);
  const missing = noSuchSubcommand(command, subcommand);
  return missing ? { error: missing } : { command, subcommand };
}

/** `sm-dev help`'s text for `target` (the index for null), in color for a terminal that has it. */
export function helpText(target: HelpTarget | null, color = false): string {
  return render(color, () => {
    if (target === null) return indexLines();
    if ('command' in target) return commandBlock(target.command, target.subcommand);
    if (target.topic === 'all') return fullLines();
    if (target.topic === 'commands') return commandListLines();
    return sectionLines(sectionTopic(target.topic)!, 0);
  });
}

/**
 * One command's help, or one subcommand's (`save`), or with `''`, its
 * forms with none (`script <script>`), in color for a terminal that has
 * it. For `<command> --help`, which always means the command, never a
 * topic of the same name.
 */
export function commandHelp(name: string, subcommand?: string, color = false): string {
  return render(color, () => commandBlock(commandNamed(name) ?? name, subcommand));
}

// Each command's forms (wait has several), with the section listing them.
function formsOf(name: string): { command: HelpCommand; section: HelpSection }[] {
  const all = allSections().flatMap((section) => (section.commands ?? [])
    .filter((command) => nameOf(command) === name)
    .map((command) => ({ command, section })));
  // A pointer only when there is nothing else to show.
  const real = all.filter(({ command }) => !command.pointer);
  return real.length > 0 ? real : all;
}

/** The managers `name` works with: as its help says, else every one. */
export function commandManagers(name: string): ManagerName[] {
  return formsOf(name).map(({ command }) => command.managers).find((m) => m !== undefined) ?? MANAGER_NAMES;
}

/**
 * Why `name` can't be used with `manager`, or null when it can. `whose`
 * says where the manager came from: `this run uses`, `--manager names`.
 */
export function unsupportedCommand(name: string, manager: ManagerName, whose: string): string | null {
  const managers = commandManagers(name);
  if (managers.includes(manager)) return null;
  return `The ${quoted(name)} command works with ${managers.map((m) => MANAGERS[m].label).join(' or ')} only, and ${whose} ${MANAGERS[manager].label}`;
}

/** Every command's name, in the list's order; one with several forms once. */
export const COMMAND_NAMES = [...new Set(allSections().flatMap((section) => (section.commands ?? []).filter((command) => !command.pointer).map(nameOf)))];

// Words guessed for a command, which a mistake suggests it for.
const GUESSED_NAMES: Record<string, string[]> = {
  goto: ['open'], navigate: ['open'], visit: ['open'],
  log: ['logs'], console: ['logs'],
  dialogs: ['dialog'], accept: ['dialog'], dismiss: ['dialog'], connect: ['dialog'], alert: ['dialog'], confirm: ['dialog'], prompt: ['dialog'], upload: ['dialog'],
  js: ['eval'], exec: ['eval'], evaluate: ['eval'],
  fill: ['type'], press: ['key'], 'close-tab': ['closetab'], 'new-tab': ['newtab'], refresh: ['reload'],
};

/**
 * ` Did you mean `open`?` for a word that is no command but one was
 * likely meant: a known guess, or a name a slip away, among
 * `candidates` (a run's own commands, where only those work). '' for none.
 */
export function commandSuggestion(word: string, candidates: readonly string[] = COMMAND_NAMES): string {
  const lower = word.toLowerCase();
  const names = GUESSED_NAMES[lower]
    ?? (lower.length < 3 ? [] : candidates.filter((name) => editDistance(lower, name) <= (name.length > 5 ? 2 : 1)).slice(0, 2));
  return names.length === 0 ? '' : ` Did you mean ${names.map((n) => quoted(n)).join(' or ')}?`;
}

// The edits (insert, delete, substitute) from one word to the other.
function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** The commands sm-dev runs itself, never sent to a run. */
export const CLIENT_COMMANDS = new Set(['start', 'attach', 'stop', 'list', 'exit', 'help', 'manifest']);

/**
 * The commands sm-dev runs itself when given only files and URLs, and
 * sends to a run for its scripts and tabs. Both lists name them.
 */
export const SHARED_COMMANDS = new Set(['match', 'validate']);

/** The commands sm-dev can run itself: its own and the shared ones. */
export const OWN_COMMANDS = new Set([...CLIENT_COMMANDS, ...SHARED_COMMANDS]);

/** The commands a run takes. */
export const RUN_COMMAND_NAMES = COMMAND_NAMES.filter((name) => !CLIENT_COMMANDS.has(name));

/** The names a command also answers to, when run and in `help`. */
export const ALIASES: Record<string, string> = { '?': 'help', keys: 'key', collections: 'collection' };

/**
 * Singular and plural names that are one command (`script 2` picks as
 * `scripts 2` does), whose help is shown together, under the plural.
 */
export const SAME_COMMANDS: Record<string, string> = { script: 'scripts', tab: 'tabs' };

/** A typed name as the command it is, aliases resolved; null for none. */
export function commandNamed(typed: string): string | null {
  const name = ALIASES[typed] ?? typed;
  return COMMAND_NAMES.includes(name) ? name : null;
}

// The keyword naming a subcommand (`wait log`, `script [script] save`),
// or '' for a form with none (`wait <time>`). Only a form with a syntax
// of its own is a subcommand: `help commands` is a topic.
function keywordOf(command: HelpCommand): string {
  const named = /^\S+ (?:(<[^>]+>|\[[^\]]+\]) )?([a-z][a-z-]*)(\s|$)/.exec(command.usage);
  return named && command.syntax ? named[2] : '';
}

// The names whose forms a command's help shows: its own, and those of
// its singular (`scripts` with `script`).
function namesOf(name: string): string[] {
  return [name, ...Object.keys(SAME_COMMANDS).filter((single) => SAME_COMMANDS[single] === name)];
}

// Subcommands' names from before `refresh` became `update`. Deprecated,
// so help doesn't list them. TODO.md says when to remove them.
const OLD_KEYWORDS: Record<string, Record<string, string>> = {
  collection: { refresh: 'update' },
  script: { refresh: 'update' },
};

/** A subcommand's current name, for a word that may be its old one (`script E4 refresh`). */
export function currentKeyword(command: string, word: string): string {
  const old = OLD_KEYWORDS[command];
  return old && Object.hasOwn(old, word) ? old[word] : word;
}

/** A command's subcommands (`list`, `show`, ... for `script`), in its help's order. */
export function subcommandsOf(name: string): string[] {
  return [...new Set(namesOf(SAME_COMMANDS[name] ?? name).flatMap(formsOf).map(({ command }) => keywordOf(command)).filter(Boolean))];
}

/**
 * Said for a subcommand `name` doesn't have, or null when it has it.
 * `''` names its forms with no subcommand (`script <script>`).
 */
export function noSuchSubcommand(name: string, subcommand: string): string | null {
  const subs = subcommandsOf(name);
  if (subcommand === '' ? hasPlainForm(name) : subs.includes(subcommand)) return null;
  if (subs.length === 0) return `The ${quoted(name)} command has no subcommands`;
  return `The ${quoted(name)} command has no ${quoted(subcommand)} subcommand. It has ${subs.map((sub) => quoted(sub)).join(', ')}.`;
}

/**
 * The words a command's forms with no subcommand spell out as they are
 * (`all` in `wait [T<n>|all]`), which are arguments, not subcommands.
 */
export function plainFormWords(name: string): string[] {
  return namesOf(SAME_COMMANDS[name] ?? name).flatMap(formsOf).filter(({ command }) => keywordOf(command) === '')
    .flatMap(({ command }) => command.usage.split(' ').slice(1).join(' ').replace(/<[^>]*>/g, '').match(/[a-z][a-z-]*/g) ?? []);
}

/** Whether a command has a form with no subcommand (`script <script>`, `wait <time>`), as opposed to only subcommands (`manager`). */
export function hasPlainForm(name: string): boolean {
  return namesOf(SAME_COMMANDS[name] ?? name).flatMap(formsOf).some(({ command }) => keywordOf(command) === '');
}

// Whether a shared option (listed in a section) is for `name`'s
// subcommand `subcommand`: listed for the command, or for that
// subcommand alone. Undefined `subcommand`: any of them.
function sharedFor(item: HelpItem, name: string, subcommand?: string): boolean {
  return (item.commands ?? []).some((c) => c === name || (c.startsWith(`${name} `) && (subcommand === undefined || c === `${name} ${subcommand}`)));
}

// A command's shared options in titled groups: its own section's, then
// those of any other section that lists some for it. `subcommand`:
// only those it takes.
function sharedGroupsOf(name: string, subcommand?: string): { title: string; options: HelpItem[] }[] {
  const home = formsOf(name)[0]?.section;
  const groups: { title: string; options: HelpItem[] }[] = [];
  const shared = (section: HelpSection): HelpItem[] => (section.options ?? []).filter((item) => sharedFor(item, name, subcommand));
  if (home && shared(home).length > 0) groups.push({ title: 'Options', options: shared(home) });
  for (const section of allSections()) {
    if (section === home) continue;
    const options = shared(section);
    if (options.length > 0) groups.push({ title: section.title, options });
  }
  return groups;
}

// A form's own options, in titled groups.
function ownGroupsOf(command: HelpCommand): { title: string; options: HelpItem[] }[] {
  return [...(command.options?.length ? [{ title: 'Options', options: command.options }] : []), ...command.optionGroups ?? []];
}

// Groups with the same title made one, each option once.
function mergedGroups(groups: { title: string; options: HelpItem[] }[]): { title: string; options: HelpItem[] }[] {
  const merged: { title: string; options: HelpItem[] }[] = [];
  for (const group of groups) {
    const same = merged.find((g) => g.title === group.title);
    if (!same) merged.push({ title: group.title, options: [...group.options] });
    else for (const item of group.options) if (!same.options.some((o) => o.term === item.term)) same.options.push(item);
  }
  return merged;
}

/**
 * The flags a command takes, for checking a sent command's words: the
 * first word of each option's term.
 */
export function commandFlags(name: string): string[] {
  return Object.keys(commandSyntax(name).flags);
}

/**
 * How a flag takes a value: `--out FILE` takes one, `--visible` none,
 * and `--script[=<script>]` one when joined by `=`. A bare `--script`
 * takes the next word only when it is a script ID with more words
 * after it (see `takeFlag` in command-args.ts).
 */
export type FlagKind = 'bool' | 'value' | 'optional';

/** How command-args.ts reads a command's words. */
export interface CommandSyntax {
  /** Its syntax, before any form's keyword. */
  base: ArgSyntax;
  /** Each form's, by its keyword (`wait log`). */
  forms: Record<string, ArgSyntax>;
  /** The forms that name what they act on before their keyword (`script <script> show`). */
  subjectForms: Set<string>;
  /** Its flags, any subcommand's: each takes a value, none, or one only as `--name=value`. */
  flags: Record<string, FlagKind>;
  /** The flags each subcommand takes, by its keyword; `''` for the forms with none. */
  formFlags: Record<string, string[]>;
  /** What a value flag's value is, as its help names it (`<path>`, `FILE`). */
  values: Record<string, string>;
  /** Its usage lines, without `sm-dev`, for messages. */
  usage: string[];
}

// An option's flag, how it takes a value, and what the value is:
// `--out FILE`, `--visible`, `--script[=<script>]`. Null for a term
// that is no flag (`<frame>`).
function termFlag(term: string): { flag: string; kind: FlagKind; value?: string } | null {
  const optional = /^(--[\w-]+)\[=([^\]]+)\]$/.exec(term);
  if (optional) return { flag: optional[1], kind: 'optional', value: optional[2] };
  const [flag, value] = term.split(/\s+/);
  if (!flag.startsWith('--')) return null;
  return { flag: flag.split(',')[0], kind: value ? 'value' : 'bool', ...(value ? { value } : {}) };
}

/** A command's syntax, from its help; `words` and no flags for a name that is none. */
export function commandSyntax(name: string): CommandSyntax {
  const forms = formsOf(name);
  const syntax: CommandSyntax = {
    base: WORDS, forms: {}, subjectForms: new Set(), flags: {}, formFlags: { '': [] }, values: {}, usage: forms.map(({ command }) => command.usage),
  };
  const take = (term: string, keywords: string[]): void => {
    const found = termFlag(term);
    if (!found) return;
    const { flag, kind, value } = found;
    syntax.flags[flag] ??= kind;
    // One listed twice (`--tail N`, `--tail PERIOD`) names both: N|PERIOD.
    if (value) syntax.values[flag] = syntax.values[flag] && syntax.values[flag] !== value ? `${syntax.values[flag]}|${value}` : value;
    for (const keyword of keywords) {
      const list = (syntax.formFlags[keyword] ??= []);
      if (!list.includes(flag)) list.push(flag);
    }
  };
  for (const { command } of forms) {
    // A form named by a keyword (`wait log <text>`), perhaps after what
    // it acts on (`script [script] enable`), or the command's own.
    const keyword = keywordOf(command);
    if (keyword) {
      syntax.forms[keyword] = command.syntax!;
      if (/^\S+ (<[^>]+>|\[[^\]]+\]) /.test(command.usage)) syntax.subjectForms.add(keyword);
    } else if (command.syntax) syntax.base = command.syntax;
    syntax.formFlags[keyword] ??= [];
  }
  const keywords = Object.keys(syntax.formFlags);
  // Its forms' own options, then the shared ones, each for the forms it is for.
  for (const { command } of forms) {
    for (const group of ownGroupsOf(command)) for (const item of group.options) take(item.term, [keywordOf(command)]);
  }
  for (const group of sharedGroupsOf(name)) {
    for (const item of group.options) take(item.term, keywords.filter((k) => sharedFor(item, name, k)));
  }
  // The flags in a form's usage line (`script install ... [--force]`).
  for (const { command } of forms) {
    for (const [, flag, value] of command.usage.matchAll(/(--[\w-]+)(?:\s+(<[^>]+>))?/g)) take(value ? `${flag} ${value}` : flag, [keywordOf(command)]);
  }
  // Each form that takes a tab takes `--tab`, listed in its help or not.
  for (const { command } of forms) if (command.syntax?.tab) take('--tab <tab>', [keywordOf(command)]);
  return syntax;
}

// The flags for the whole line, which go before any command.
export const GLOBAL_FLAGS = ['--run', '--root', '--local', '--stdin', '--interactive', '--temp-browser', '--open-browser', '--existing-browser', '--remote', '--browser', '--browser-type', '--manager', '--profile', '--headed', '--headless', '--mute', '--nomute', '--json', '--version'];

// Those of them that take a value.
export const VALUE_GLOBALS = new Set(['--run', '--root', '--local', '--browser', '--browser-type', '--manager', '--profile']);

// A global flag given where a command's own go.
export function globalFlagMistake(flag: string): string {
  return `The ${quoted(flag)} flag is for the whole command line, so it goes first, before any command: ${quoted(`sm-dev ${flag}${VALUE_GLOBALS.has(flag) ? ' ...' : ''} <command>`)}`;
}

/**
 * A command's flag it doesn't have, naming the ones it does, so a near
 * miss (`--timeout` for `--timeout-seconds`) shows the right one.
 * `command` can be a subcommand (`script save`).
 */
export function noSuchFlag(command: string, flag: string, known?: string[], also = ''): string {
  return withUsage(`The ${quoted(command)} command has no ${quoted(flag)} flag.${also}`, command, known);
}

/**
 * A mistake in a command's words, followed by the command's usage, its
 * flags and where its help is, so a guess at where an argument goes
 * shows the right form. `command` can be a subcommand (`wait selector`),
 * for its usage and flags alone; `known` overrides its flags.
 */
export function withUsage(message: string, command: string, known?: string[]): string {
  const [name] = command.split(' ');
  const form = command.slice(name.length + 1);
  const syntax = commandSyntax(name);
  // A subcommand's usage, perhaps after what it acts on (`script [script] save <dir>`).
  const usage = form ? syntax.usage.filter((u) => new RegExp(`^${name} (?:(?:<[^>]+>|\\[[^\\]]+\\]) )?${form}(?:\\s|$)`).test(u)) : syntax.usage;
  const flags = known ?? (form ? syntax.formFlags[form] ?? [] : Object.keys(syntax.flags));
  const shown = flags.map((flag) => {
    const value = syntax.values[flag];
    return quoted(!value ? flag : syntax.flags[flag] === 'optional' ? `${flag}[=${value}]` : `${flag} ${value}`);
  });
  const lines = [
    ...usage.map((u, i) => `  ${i === 0 ? 'Usage:' : '      '} ${quoted(u)}`),
    ...shown.length > 0 ? [`  Flags: ${shown.join(', ')}`] : [],
    `  See ${quoted(`help ${command}`)}.`,
  ];
  return [/[.?]$/.test(message) ? message : `${message}.`, ...lines].join('\n');
}

/**
 * A command's help: its usage, what it does, its arguments and options,
 * with the forms of its singular too (`script` with `scripts`).
 * `subcommand`: only that one's forms and the options it takes; `''`
 * for the forms with none (`script <script>`).
 */
function commandBlock(name: string, subcommand?: string): string[] {
  const names = namesOf(SAME_COMMANDS[name] ?? name);
  const forms = names.flatMap(formsOf).filter(({ command }) => subcommand === undefined || keywordOf(command) === subcommand);
  const shared = mergedGroups(names.flatMap((n) => sharedGroupsOf(n, subcommand)));
  // Each form, and a row after one that names no command
  // (`<command> --help`, after help's).
  const rows = forms.flatMap(({ command, section }) => {
    const next = section.commands?.[section.commands.indexOf(command) + 1];
    return subcommand === undefined && next?.pointer && !commandNamed(nameOf(next)) ? [command, next] : [command];
  });
  // One form's own options lead its groups; with several forms, each
  // form's are listed under it.
  const groups = rows.length === 1 ? mergedGroups([...ownGroupsOf(rows[0]), ...shared]) : shared;
  // Said once, for a command of one form; several list their options below.
  const options = groups.length > 0 && rows.length === 1 ? ' [options]' : '';
  const lines = rows.map((command, i) => `${i === 0 ? 'Usage:' : '      '} ${quiet(`sm-dev ${command.usage}${options}`)}`);
  lines.push('');
  if (rows.length === 1) lines.push(...proseLines([rows[0].about].flat()));
  else {
    for (const command of rows) {
      lines.push(...itemLines(command.usage, command.about, 0));
      for (const group of ownGroupsOf(command)) {
        if (group.title !== 'Options') lines.push(`  ${group.title}:`);
        for (const item of group.options) lines.push(...itemLines(item.term, item.about, 2));
      }
    }
  }
  const args = forms.flatMap(({ command }) => command.args ?? []);
  const list = (title: string, items: HelpItem[]): string[] => ['', `${title}:`, ...items.flatMap((item) => itemLines(item.term, item.about, 0))];
  if (args.length > 0) lines.push(...list('Arguments', args));
  for (const group of groups) lines.push(...list(group.title, group.options));
  const text = [...forms[0].section.text ?? []];
  while (text.at(-1) === '') text.pop();
  if (text.length > 0) lines.push('', ...proseLines(text));
  return lines;
}
