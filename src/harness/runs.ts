// The runs `sm-dev start` began on this machine, and how another shell
// reaches one: `sm-dev list`, `sm-dev stop`, and the commands sent to
// a run (`sm-dev status`, or piped to `sm-dev`'s stdin).
//
// Each run writes a record file and listens on a socket of its own,
// both named by its id (`D1`). A run has no terminal to type into:
// every command comes from a client over the socket, runs as a typed
// command would, and its output comes back (see RunClient).
//
// Node-only: no Playwright, so `list`, `stop` and the commands sent to
// a run work anywhere.

import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { killLeftBrowser } from './browser-process.js';
import { STDERR_LINE } from './json-output.js';
import { err as errorLine, escapeMarkup, heading, id as idRole, markupLines, plainLine, quoted, roleCell, tableLines, textCell, url, type Cell } from './output-style.js';
import { LOG_SOURCES, type LogSource } from './run-logs.js';
import { DEFAULT_MANAGER, MANAGERS, type ManagerName } from './managers.js';

/** What `sm-dev list` shows for a run, as its record file holds it. */
export interface RunRecord {
  id: string;
  pid: number;
  /** When it started, in epoch milliseconds. */
  started: number;
  /** The browser's CDP endpoint (`launched` from an older sm-dev). */
  browser: string;
  /** A browser the run launched, which closes when the run ends. */
  owned?: boolean;
  /** That browser's main process and temp profile, for sm-dev to kill it if the run dies first. */
  browserPid?: number;
  browserProfile?: string;
  /** A browser without a window. */
  headless?: boolean;
  /** The loaded scripts' full paths. `list` shows their file names. */
  scripts: string[];
  /** How many tabs it controls, where it keeps count. */
  tabs?: number;
  /** Started by `start --detach`, and so replaced by the next one. */
  detached?: boolean;
  /** The run's log file (see run-log.ts). */
  log?: string;
  /** The userscript manager it works with (`--manager`), when not SourceMonkey. */
  manager?: ManagerName;
}

/**
 * Who the runs belong to, in the directory and pipe names, so two
 * users on one machine neither see nor clash with each other's runs:
 * the user name, kept to characters a file name can take. The uid when
 * there is no name: `os.userInfo()` throws for a uid with no passwd
 * entry, as in a container run with `--user`.
 */
export function owner(): string {
  let name: string | undefined;
  try {
    name = os.userInfo().username;
  } catch {
    name = process.env.USER ?? process.env.USERNAME;
  }
  const safe = name?.replace(/[^\w.-]/g, '_');
  if (safe) return safe;
  const uid = process.getuid?.();
  return uid !== undefined ? String(uid) : 'user';
}

// `SM_DEV_RUNS_DIR` moves it, for tests to keep out of real runs' way.
function runsDir(): string {
  return process.env.SM_DEV_RUNS_DIR || path.join(os.tmpdir(), `sm-dev-runs-${owner()}`);
}

function recordPath(id: string): string {
  return path.join(runsDir(), `${id}.json`);
}

/**
 * Where run `id` listens. Windows has no socket files; a named pipe
 * stands in. Pipe names are shared by the whole machine, so a runs
 * directory of one's own (`SM_DEV_RUNS_DIR`) goes in the name, hashed.
 */
export function socketPath(id: string): string {
  if (process.platform !== 'win32') return path.join(runsDir(), `${id}.sock`);
  const own = process.env.SM_DEV_RUNS_DIR;
  const dir = own ? `-${createHash('sha256').update(path.resolve(own).toLowerCase()).digest('hex').slice(0, 12)}` : '';
  return `\\\\.\\pipe\\sm-dev-${owner()}${dir}-${id}`;
}

// Runs are named D1, D2, as tabs are T1 and menu commands M1: the
// lowest number free when the run starts, so they stay short to type.
// A number is reused once its run has ended. `start --run` can name one
// instead: `D` and then letters, digits, `_` or `-`. Kept short, since
// the id is part of the socket's path, which has a length limit.
const RUN_ID = /^(?:[Dd](\d{1,32})|D([0-9A-Za-z_-]{1,32}))$/;

/** Where `start` records the tabs it opened, for a later run to reuse. */
export function runTabsPath(): string {
  return path.join(runsDir(), 'run-tabs.json');
}

/**
 * A typed run id in its usual form (`d2` is `D2`, `D02` is `D2`), or
 * null if it isn't one. Named ones are taken as typed.
 */
export function runIdOf(typed: string): string | null {
  const m = RUN_ID.exec(typed);
  if (!m) return null;
  return m[1] !== undefined ? `D${BigInt(m[1])}` : `D${m[2]}`;
}

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it exists, under another user.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * The directory for sm-dev's state across runs, made private to its
 * user: the runs' records and sockets, and `start`'s tab records. Created
 * when missing.
 */
export async function ownRunsDir(): Promise<string> {
  const dir = runsDir();
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
  } catch (err) {
    throw new Error(`Could not create the runs directory ${dir}: ${(err as Error).message}`);
  }
  await checkRunsDir();
  return dir;
}

/**
 * The directory, checked before anything in it is trusted, or null
 * when there is none yet. In a shared temp directory another user could
 * have made it first, or be able to write in it, and then plant records
 * whose pids `stop` would signal; such a directory is refused.
 */
export async function checkRunsDir(): Promise<string | null> {
  return checkPrivateDir(runsDir(), 'runs');
}

/**
 * `dir`, or null when it doesn't exist; refused when another user owns
 * it or can write in it. `what` names it in the message (`runs`, `log`).
 */
export async function checkPrivateDir(dir: string, what: string): Promise<string | null> {
  let info;
  try {
    info = await lstat(dir);
  } catch {
    return null;
  }
  const uid = process.getuid?.();
  if (!info.isDirectory() || (uid !== undefined && info.uid !== uid)) {
    throw new Error(`The ${what} directory ${dir} belongs to another user`);
  }
  if (uid !== undefined && (info.mode & 0o022) !== 0) {
    throw new Error(`The ${what} directory ${dir} can be written by other users. Remove it, and sm-dev makes a private one.`);
  }
  return dir;
}

/** Where a client's command came from: its command line, piped input, or its prompt. */
export type CommandSource = 'arg' | 'stdin' | 'prompt';

const SOURCES: readonly CommandSource[] = ['arg', 'stdin', 'prompt'];

/** How a command came: the sender's directory and words, and its connection. */
export interface SentCommand {
  /** Where the files the command names are. */
  cwd?: string;
  /** The words as the sender's shell gave them. */
  words?: string[];
  /** Where the sender got it. `prompt`: typed by a person, rather than scripted. */
  source: CommandSource;
  /** The sending client's process id, as its hello gave it. */
  pid?: number;
  /** The connection gets the run's whole stream already (see `RunClient`). */
  follows?: boolean;
  /** The sender's global --json: commands with a JSON form print it. */
  json?: boolean;
}

/**
 * What a run does with a command a client sent: `reply` receives its
 * output, until the returned promise settles with its exit code. `hold`
 * keeps the connection open, and `reply` receiving, until the run
 * closes it, as `stop` does so the sender sees the run end.
 */
export type SentLineHandler = (line: string, reply: (line: string) => void, sent: SentCommand) => Promise<number | 'hold'>;

/** A run's handlers for its connections. */
export interface RunHandlers {
  command: SentLineHandler;
  /**
   * A connection that asked for the run's stream: `reply` receives each
   * line the run prints from now on, until the returned function is
   * called. `logSources`: the log sources it asked to see, in place of
   * the run's own.
   */
  follow: (reply: (line: string) => void, logSources?: ReadonlySet<LogSource>) => () => void;
  /**
   * The size of the run's log file now, with all it has printed so far
   * in it. For the client that started the run (see `RunClient.open`).
   */
  logSize?: () => number;
}

// How long a sender gets to take the last of the output once the run
// ends its connection, before the run drops it and exits anyway.
const CLOSE_WAIT_MS = 1000;

/** A run's end of the registry: its record file and its socket. */
export class RunControl {
  private readonly sockets = new Set<net.Socket>();
  // Record writes, one at a time, so an older one never lands last.
  private writes: Promise<void> = Promise.resolve();
  private closed = false;

  private constructor(
    private record: RunRecord,
    private readonly server: net.Server,
  ) {}

  /**
   * Takes the run's id, registers it and starts listening. Throws when
   * that fails; the run goes on without, but can't be reached from
   * another shell.
   */
  static async open(fields: Omit<RunRecord, 'id'>, handle: RunHandlers, wanted?: string): Promise<RunControl> {
    await ownRunsDir();
    const server = net.createServer();
    const id = wanted === undefined ? await claimId(server) : await claimNamedId(server, wanted);
    const record = { id, ...fields };
    const control = new RunControl(record, server);
    server.on('connection', (socket) => control.serve(socket, handle));
    // Nothing keeps the process alive for a listener alone: the run
    // ends on its own terms.
    server.unref();
    try {
      await writeRecord(record);
    } catch (err) {
      server.close();
      throw new Error(`Could not write the run's record ${recordPath(record.id)}: ${(err as Error).message}`);
    }
    return control;
  }

  get id(): string {
    return this.record.id;
  }

  /** Records changed scripts or tabs, for `sm-dev list`. */
  update(changes: Partial<Pick<RunRecord, 'scripts' | 'tabs'>>): Promise<void> {
    this.record = { ...this.record, ...changes };
    this.writes = this.writes.then(() => (this.closed ? undefined : writeRecord(this.record))).catch(() => undefined);
    return this.writes;
  }

  /** Unregisters the run, and ends every connection still open. */
  async close(): Promise<void> {
    this.closed = true;
    await this.writes;
    await rm(recordPath(this.record.id), { force: true }).catch(() => undefined);
    for (const socket of this.sockets) socket.end();
    // Not waited on for good: a sender that never closes its end would
    // otherwise hold the run open.
    const closed = new Promise<void>((resolve) => this.server.close(() => resolve()));
    const timer = setTimeout(() => {
      for (const socket of this.sockets) socket.destroy();
    }, CLOSE_WAIT_MS);
    await closed;
    clearTimeout(timer);
  }

  /**
   * A client's connection: JSON messages, a line each. The first may be
   * `{"hello": {"follow": true, "pid": 123, "logSources": ["sm", ...], "markup": true}}`:
   * the run's whole stream, of those log sources if given, which client
   * it is, and that it takes lines with markup (output-style.ts), which
   * others get as plain text. With `"logSize": true` too, a
   * `FOLLOWING` line comes first. Then commands, `{"line": ..., "cwd": ...,
   * "words": [...], "source": "arg"}`, each
   * answered with its output and then a `COMMAND_DONE` line with its
   * exit code before the next is taken.
   */
  private serve(socket: net.Socket, handle: RunHandlers): void {
    this.sockets.add(socket);
    // A client that goes away mid-reply is no concern of the run's.
    socket.on('error', () => undefined);
    // From the hello: whether the client paints markup itself.
    let markup = false;
    const reply = (line: string): void => {
      if (!socket.destroyed && socket.writable) {
        // The client reads line by line, so markup goes as lines that each
        // stand alone, each keeping a `--json` stderr tag the whole had.
        const tag = line.startsWith(STDERR_LINE) ? STDERR_LINE : '';
        const body = line.slice(tag.length);
        const lines = (markup ? markupLines(body) : plainLine(body).split('\n')).map((l) => tag + l);
        socket.write(lines.join('\n') + '\n');
      }
    };
    let unfollow: (() => void) | null = null;
    socket.on('close', () => {
      this.sockets.delete(socket);
      unfollow?.();
    });
    let buffered = '';
    // One command at a time, in order; none after one the run holds.
    let queue: Promise<unknown> = Promise.resolve();
    let held = false;
    // The client's, from its hello.
    let pid: number | undefined;
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      buffered += chunk;
      const lines = buffered.split('\n');
      buffered = lines.pop()!;
      for (const text of lines) {
        let message: { hello?: { follow?: unknown; pid?: unknown; logSources?: unknown; markup?: unknown; logSize?: unknown }; line?: unknown; cwd?: unknown; words?: unknown; source?: unknown; json?: unknown };
        try {
          message = JSON.parse(text.replace(/\r$/, '')) as typeof message;
        } catch {
          // Not a client's message.
          continue;
        }
        if (message.hello) {
          if (typeof message.hello.pid === 'number') pid = message.hello.pid;
          markup = message.hello.markup === true;
          const { logSources } = message.hello;
          const sources = Array.isArray(logSources) ? new Set(logSources.filter((s): s is LogSource => LOG_SOURCES.includes(s as LogSource))) : undefined;
          if (message.hello.follow === true && !unfollow) {
            // Nothing is printed between these two, so each line is either
            // in the log by that size or sent to this client.
            if (message.hello.logSize === true) reply(`${FOLLOWING} ${handle.logSize?.() ?? 0}`);
            unfollow = handle.follow(reply, sources);
          }
          continue;
        }
        if (typeof message.line !== 'string') continue;
        const line = message.line;
        const sent: SentCommand = {
          cwd: typeof message.cwd === 'string' ? message.cwd : undefined,
          words: Array.isArray(message.words) && message.words.every((w) => typeof w === 'string') ? message.words as string[] : undefined,
          source: SOURCES.includes(message.source as CommandSource) ? message.source as CommandSource : 'arg',
          pid,
          follows: unfollow !== null,
          json: message.json === true,
        };
        queue = queue.then(async () => {
          if (held) return;
          try {
            const code = await handle.command(line, reply, sent);
            if (code === 'hold') held = true;
            else reply(doneLine(code));
          } catch (err) {
            reply(`[sm-dev] ${errorLine((err as Error).message)}`);
            reply(doneLine(1));
          }
        });
      }
    });
  }
}

// The lowest free id, taken by listening on its socket: only one
// process can, so two runs starting together never get the same one.
// The record is written after, so `list` never shows a run it can't
// reach yet.
async function claimId(server: net.Server): Promise<string> {
  for (let n = 1; ; n++) {
    const id = `D${n}`;
    if (await listenOn(server, socketPath(id))) return id;
    // In use, or a socket file a killed run left, which nothing listens
    // on. Windows pipes leave no such file.
    if (process.platform !== 'win32' && await takeStale(server, id)) return id;
  }
}

// `start --run`'s id: taken as the lowest free one is, or refused when
// a run holds it still.
async function claimNamedId(server: net.Server, id: string): Promise<string> {
  if (await listenOn(server, socketPath(id))) return id;
  if (process.platform !== 'win32' && await takeStale(server, id)) return id;
  throw new Error(`Run ${quoted(id)} is running already`);
}

// The longest socket path the system takes, in bytes, with room for
// the NUL: `sun_path` is 108 bytes on Linux and 104 on macOS.
const MAX_SOCKET_PATH = process.platform === 'linux' ? 107 : 103;

// Listens on `where`: false when something already holds it.
async function listenOn(server: net.Server, where: string): Promise<boolean> {
  // Too long, it would be cut short, and fail as though it were taken.
  if (process.platform !== 'win32' && Buffer.byteLength(where) > MAX_SOCKET_PATH) {
    throw new Error(`A run's socket path can have at most ${MAX_SOCKET_PATH} bytes, and ${where} is longer. Set ${quoted('SM_DEV_RUNS_DIR')} to a shorter directory.`);
  }
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(where, () => {
        server.off('error', reject);
        resolve();
      });
    });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') return false;
    throw new Error(`Could not listen on ${where}: ${(err as Error).message}`);
  }
}

// Clears a killed run's socket file and listens there instead. Under a
// lock held until the listen, since between one run finding the file
// dead and deleting it, another could clear it and start listening,
// and then lose its live socket to the delete. A lock already held, or
// left by a run killed while holding it, only means trying the next
// number.
async function takeStale(server: net.Server, id: string): Promise<boolean> {
  const lock = path.join(runsDir(), `${id}.clearing`);
  try {
    await mkdir(lock);
  } catch {
    return false;
  }
  try {
    if (await listening(id) !== false) return false;
    await rm(socketPath(id), { force: true });
    return await listenOn(server, socketPath(id));
  } finally {
    await rmdir(lock).catch(() => undefined);
  }
}

// Written whole under a name of its own and renamed into place, so
// `list` never reads half a file.
async function writeRecord(record: RunRecord): Promise<void> {
  const file = recordPath(record.id);
  const temp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(temp, JSON.stringify(record) + '\n', { mode: 0o600 });
  await rename(temp, file);
}

// Deletes an ended run's files. Each is checked first, since a new run
// may have taken the id meanwhile: the record only if it still names
// the old pid, the socket only if nothing listens on it.
async function forget(id: string, pid: number): Promise<void> {
  try {
    const record = JSON.parse(await readFile(recordPath(id), 'utf8')) as RunRecord;
    if (record.pid === pid) await rm(recordPath(id), { force: true });
  } catch {
    // Gone already, or unreadable: nothing to delete.
  }
  if (process.platform !== 'win32' && await listening(id) === false) {
    await rm(socketPath(id), { force: true }).catch(() => undefined);
  }
}

// Nothing listens on the run's socket: it has ended, even if its pid
// has since gone to another process.
function goneCode(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ECONNREFUSED';
}

// Whether a run's socket takes a connection. A connection that sends no
// line runs nothing in the run.
function listening(id: string): Promise<boolean | 'unknown'> {
  return new Promise((resolve) => {
    const socket = net.connect(socketPath(id));
    socket.on('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', (err) => resolve(goneCode(err) ? false : 'unknown'));
  });
}

/**
 * The runs active now, oldest first. A record whose process has gone
 * (killed, or its machine rebooted), or whose socket nothing listens on
 * (its pid reused since), is deleted on the way.
 */
export async function liveRuns(): Promise<RunRecord[]> {
  const dir = await checkRunsDir();
  if (!dir) return [];
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const runs: RunRecord[] = [];
  // Only runs' records: the directory holds other state too.
  await Promise.all(names.filter((n) => n.endsWith('.json') && runIdOf(n.slice(0, -'.json'.length)) === n.slice(0, -'.json'.length)).map(async (name) => {
    const id = name.slice(0, -'.json'.length);
    let record: RunRecord;
    try {
      record = JSON.parse(await readFile(path.join(dir, name), 'utf8')) as RunRecord;
    } catch {
      // Unreadable is as good as gone: nothing could reach it.
      return;
    }
    if (processAlive(record.pid) && await listening(id) !== false) runs.push(record);
    else {
      await forget(id, record.pid);
      // A run that died (killed outright, say) never closed the browser
      // it launched.
      if (record.owned && record.browserPid !== undefined && record.browserProfile && !processAlive(record.pid)) killLeftBrowser(record.browserPid, record.browserProfile);
    }
  }));
  return runs.sort((a, b) => a.started - b.started);
}

/**
 * The start of the line a run sends after each command's output, with
 * its exit code after it, for the client to take rather than print.
 * Starts with a NUL, which no line of output does.
 */
export const COMMAND_DONE = '\u0000sm-dev:done';

// The start of the line a run sends as a client that asked for the log's
// size starts following it, with that size after it.
const FOLLOWING = '\u0000sm-dev:following';

function doneLine(code: number): string {
  return `${COMMAND_DONE} ${code}`;
}

/** A connection's failure when the run has ended, or was never there. */
export class RunGoneError extends Error {}

/**
 * A client's connection to a run, which it sends its commands over, one
 * at a time. `follow`: also receive everything the run prints from now
 * on, between commands too, as a person watching the run would. Output
 * goes to `out` as it arrives, in the order the run printed it.
 */
export class RunClient {
  private buffered = '';
  private pending: { resolve: (code: number) => void; line: string; rewrite?: (line: string) => string } | null = null;
  private closedBy: 'client' | 'run' | null = null;
  /** Settles once the connection has closed, from either end. */
  readonly ended: Promise<void>;
  private end!: () => void;
  // Lines that arrived while `catchUp` runs, to print after it; null
  // once it is done.
  private held: string[] | null = null;
  private following: (logSize?: number) => void = () => undefined;
  private caughtUp: Promise<void> = Promise.resolve();

  private constructor(
    readonly id: string,
    private readonly socket: net.Socket,
    private readonly out: (line: string) => void,
    catchUp?: (logSize?: number) => Promise<void>,
  ) {
    if (catchUp) {
      this.held = [];
      this.caughtUp = new Promise<number | undefined>((resolve) => { this.following = resolve; })
        .then(catchUp).catch((err: Error) => {
          // The lines sent from here on still show.
          this.out(`[sm-dev] ${errorLine(`Some of the run's output could not be read from its log: ${err.message}`)}`);
        }).then(() => {
          const held = this.held!;
          this.held = null;
          for (const line of held) this.take(line);
        });
    }
    this.ended = new Promise((resolve) => { this.end = resolve; });
    socket.on('data', (chunk: string) => {
      this.buffered += chunk;
      const lines = this.buffered.split('\n');
      this.buffered = lines.pop()!;
      for (const l of lines) this.take(l);
    });
    socket.on('close', () => {
      this.closedBy ??= 'run';
      // Closed before it said the size: the log has the rest.
      this.following();
      void this.caughtUp.then(() => this.onClosed());
    });
  }

  private onClosed(): void {
    if (this.buffered) this.take(this.buffered);
    this.buffered = '';
    // A command the run closed on (stop) is done; any other was cut
    // off by the run ending.
    const pending = this.pending;
    this.pending = null;
    if (pending) {
      const stopping = /^\s*stop\s*$/.test(pending.line);
      // Only when the run went; not when this end let go (Ctrl-C).
      if (!stopping && this.closedBy === 'run') this.out(`[sm-dev] Run ${this.id} ended before the command was done`);
      pending.resolve(stopping ? 0 : 1);
    }
    this.end();
  }

  /**
   * Connects to run `id`, passing each line it sends to `out`. `markup`:
   * lines come with their markup (output-style.ts), for an `out` that
   * paints them; otherwise as plain text.
   *
   * `catchUp` (ignored without `follow`) is for the client that started the run and
   * has been reading its log file. It is called once, to pass on the rest of
   * the log up to the size given (all of it with none, when the run has
   * ended). The lines the run sends are those printed after that, and
   * wait for it, so none is lost or shown twice.
   */
  static open(id: string, out: (line: string) => void, { follow = false, logSources, markup = false, catchUp }: { follow?: boolean; logSources?: ReadonlySet<LogSource>; markup?: boolean; catchUp?: (logSize?: number) => Promise<void> } = {}): Promise<RunClient> {
    // The run gives the size only to a client that follows it.
    const sizeAsked = follow && catchUp !== undefined;
    return new Promise((resolve, reject) => {
      const socket = net.connect(socketPath(id));
      socket.setEncoding('utf8');
      const early = (err: NodeJS.ErrnoException): void => {
        reject(goneCode(err) ? new RunGoneError(`Run ${id} has ended`) : new Error(`Run ${id} could not be reached: ${err.message}`));
      };
      socket.once('error', early);
      socket.once('connect', () => {
        socket.off('error', early);
        // Lost later, it is said when a command was waiting on it.
        socket.on('error', () => undefined);
        // Which client this is, for the run to name where its commands came from.
        // With `markup`, lines come with it, for writeOutputLine to paint.
        socket.write(JSON.stringify({ hello: { follow, pid: process.pid, ...(markup ? { markup } : {}), ...(logSources ? { logSources: [...logSources] } : {}), ...(sizeAsked ? { logSize: true } : {}) } }) + '\n');
        const client = new RunClient(id, socket, out, sizeAsked ? catchUp : undefined);
        void client.caughtUp.then(() => resolve(client));
      });
    });
  }

  /** Whether the connection is still open. */
  get open(): boolean {
    return this.closedBy === null;
  }

  /**
   * Sends one command (one line, or a {{ block's several), and
   * resolves to its exit code once it is done. `words`: the sender's own,
   * as its shell gave them. `rewrite`: changes each line that arrives
   * while it runs.
   */
  send(line: string, { words, source = 'arg', json = false, rewrite }: { words?: string[]; source?: CommandSource; json?: boolean; rewrite?: (line: string) => string } = {}): Promise<number> {
    if (!this.open) {
      this.out(`[sm-dev] Run ${this.id} has ended`);
      return Promise.resolve(1);
    }
    return new Promise((resolve) => {
      this.pending = { resolve, line, ...(rewrite ? { rewrite } : {}) };
      this.socket.write(JSON.stringify({ line, cwd: process.cwd(), words, source, ...(json ? { json } : {}) }) + '\n');
    });
  }

  /**
   * Closes the connection; the run goes on. `force`: at once, not
   * waiting for the run to take the last of it, for a client done
   * waiting. A run that doesn't answer is let go after a moment anyway.
   */
  close({ force = false } = {}): Promise<void> {
    if (this.closedBy === null) this.closedBy = 'client';
    if (force) {
      this.socket.destroy();
      return this.ended;
    }
    this.socket.end();
    const timer = setTimeout(() => this.socket.destroy(), CLOSE_WAIT_MS);
    return this.ended.finally(() => clearTimeout(timer));
  }

  private take(line: string): void {
    if (this.held) {
      if (line.startsWith(FOLLOWING)) this.following(Number(line.slice(FOLLOWING.length)));
      else this.held.push(line);
      return;
    }
    if (!line.startsWith(COMMAND_DONE)) {
      this.out(this.pending?.rewrite ? this.pending.rewrite(line) : line);
      return;
    }
    const pending = this.pending;
    this.pending = null;
    pending?.resolve(Number(line.slice(COMMAND_DONE.length).trim()) || 0);
  }
}

/**
 * Sends one command to a run over a connection of its own, passing each
 * line of its output to `out` as it arrives, and resolves to its exit
 * code. `signal` drops the connection, for a sender done waiting.
 * `markup`: lines come with their markup, for an `out` that paints them.
 */
export async function sendLine(id: string, line: string, out: (line: string) => void, signal?: AbortSignal, words?: string[], markup = false): Promise<number> {
  const client = await RunClient.open(id, out, { markup });
  const abort = (): void => { void client.close({ force: true }); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const code = await Promise.race([
      client.send(line, { words }),
      new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(new Error(`Stopped waiting on run ${id}`)), { once: true })),
    ]);
    await client.close();
    return code;
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

// How long a run gets to answer `stop`, and once it has, to finish
// ending: its teardown steps are bounded, and a browser it launched
// that won't close is killed. Past either, it is sent SIGTERM, and
// given the first again to go, and then SIGKILL.
const STOP_WAIT_MS = 5_000;
const TEARDOWN_WAIT_MS = 40_000;

/**
 * Ends a run as its `stop` would, passing on what it prints as it ends.
 * One that doesn't answer, or doesn't finish ending in time, is sent
 * SIGTERM: it ends one that never got the `stop` as Ctrl-C would, and
 * kills one stuck ending. One that SIGTERM doesn't end is killed. A
 * browser the run launched is killed too, if it's still running, so
 * a run that died leaves none behind. A run found to have ended
 * already is never signaled, since its pid may be another process's
 * by now. Resolves to whether the run has gone. `markup`: as for
 * sendLine.
 */
export async function stopRun(record: RunRecord, out: (line: string) => void, markup = false): Promise<boolean> {
  const abort = new AbortController();
  // It answers `stop` with a line straight away, then ends.
  let answered = false;
  const sent = sendLine(record.id, 'stop', (line) => {
    answered = true;
    out(line);
  }, abort.signal, undefined, markup).then(() => 'closed' as const, (err) => (err instanceof RunGoneError ? 'gone' as const : 'failed' as const));
  let outcome = await within(sent, STOP_WAIT_MS);
  if (outcome === 'timeout' && answered) outcome = await within(sent, TEARDOWN_WAIT_MS);
  // Closed without that first line: whatever took it, it wasn't a run
  // ending.
  if (outcome === 'closed' && !answered) outcome = 'failed';
  // So a connection still open can't keep this process alive.
  abort.abort();
  // Its browser, once the run is gone, if the run didn't close it.
  const leftBrowser = (): void => {
    if (record.owned && record.browserPid !== undefined && record.browserProfile && killLeftBrowser(record.browserPid, record.browserProfile)) {
      out(`[sm-dev] The browser run ${record.id} launched was still running, so it was killed`);
    }
  };
  if (outcome === 'gone') {
    await forget(record.id, record.pid);
    leftBrowser();
    out(`[sm-dev] Run ${record.id} had already ended`);
    return true;
  }
  if (outcome === 'closed' && await exited(record.pid, STOP_WAIT_MS)) {
    leftBrowser();
    return true;
  }
  try {
    process.kill(record.pid, 'SIGTERM');
  } catch {
    // Gone meanwhile.
  }
  if (await exited(record.pid, STOP_WAIT_MS)) {
    leftBrowser();
    out(`[sm-dev] Run ${record.id} ${answered ? 'did not finish ending' : 'did not answer'}, so it was sent SIGTERM, and has ended`);
    return true;
  }
  try {
    process.kill(record.pid, 'SIGKILL');
  } catch {
    // Gone meanwhile.
  }
  if (await exited(record.pid, STOP_WAIT_MS)) {
    await forget(record.id, record.pid);
    leftBrowser();
    out(`[sm-dev] Run ${record.id} did not end after SIGTERM, so it was killed`);
    return true;
  }
  out(`[sm-dev] Run ${record.id} (pid ${record.pid}) has not ended, even after SIGKILL`);
  return false;
}

// `work`'s result, or `timeout` if it takes longer than `ms`.
async function within<T>(work: Promise<T>, ms: number): Promise<T | 'timeout'> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

async function exited(pid: number, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (processAlive(pid)) {
    if (Date.now() >= deadline) return false;
    await sleep(100);
  }
  return true;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Past this many, `list` names the first few and counts the rest.
const LISTED_SCRIPTS = 3;

/**
 * `sm-dev list`'s table: a heading row, then a row per run, in aligned
 * columns. Scripts are listed by file name, the first few and a count
 * of the rest, so the total shows without a column of its own. `-` is
 * none, or no tab count for a run that keeps none. `markup`: lines
 * marked up for color (output-style.ts), for printing; otherwise plain,
 * as an error message needs them.
 */
export function runTable(records: RunRecord[], now = Date.now(), { markup = false }: { markup?: boolean } = {}): string[] {
  const rows: Cell[][] = [
    ['Run', 'PID', 'Uptime', 'Browser', 'Manager', 'Tabs', 'Scripts'].map((text) => roleCell(heading, text)),
    ...records.map((r) => {
      const names = r.scripts.map((s) => path.basename(s));
      const shown = names.slice(0, LISTED_SCRIPTS).map((n) => roleCell(url, n));
      if (names.length > LISTED_SCRIPTS) shown.push(textCell(`(${names.length - LISTED_SCRIPTS} more)`));
      const browser = browserLabel(r);
      const where = browserAddress(r);
      return [
        roleCell(idRole, r.id),
        textCell(String(r.pid)),
        textCell(uptime(now - r.started)),
        { plain: browser, styled: url(where) + escapeMarkup(browser.slice(where.length)) },
        textCell(MANAGERS[r.manager ?? DEFAULT_MANAGER].label),
        textCell(r.tabs === undefined ? '-' : String(r.tabs)),
        shown.length > 0
          ? { plain: shown.map((c) => c.plain).join(', '), styled: shown.map((c) => c.styled).join(', ') }
          : textCell('-'),
      ];
    }),
  ];
  return tableLines(rows, { markup });
}

// A run's browser address, without its scheme.
function browserAddress(r: Pick<RunRecord, 'browser'>): string {
  return r.browser.replace(/^https?:\/\//, '');
}

/**
 * A run's browser as `list` shows it: `127.0.0.1:9233`, with
 * `(owned, headless)` after it when so. `status` words it as a
 * sentence (see `browserSentence`).
 */
export function browserLabel(r: Pick<RunRecord, 'browser' | 'owned' | 'headless'>): string {
  const marks = [r.owned && 'owned', r.headless && 'headless'].filter(Boolean);
  const where = browserAddress(r);
  return marks.length > 0 ? `${where} (${marks.join(', ')})` : where;
}

/**
 * A run's browser as `status` says it: `connected to owned headless
 * browser 127.0.0.1:9233`. `how` changes the first words (`launched`).
 */
export function browserSentence(r: Pick<RunRecord, 'browser' | 'owned' | 'headless'>, how = 'connected to'): string {
  const marks = [r.owned && 'owned', r.headless && 'headless'].filter(Boolean);
  return `${how} ${[...marks, 'browser'].join(' ')} ${browserAddress(r)}`;
}

function uptime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
}
