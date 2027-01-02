// sm-dev's remote control server: browsers' extensions connect to it on
// a port, and sm-dev commands on a socket of its own, and it passes the
// commands' calls to the browsers. sm-dev starts it in the background
// when a command needs it (remote-client.ts), and it exits once unused
// for a while. See docs/remote-control.md.
//
// It reads nothing in the calls, so different versions of sm-dev can
// share it.

import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import type { Duplex } from 'node:stream';

import { WebSocketServer, type WebSocket } from 'ws';

import {
  CLOSE_BAD_PROOF, CLOSE_REPLACED, HANDSHAKE_TIMEOUT_MS, isHex256, randomHex, RELAY_VERSION, REMOTE_HEADER, REMOTE_HOST, REMOTE_PING_MS,
  remoteProof, sameProof, type BrowserToServer, type RemoteBrowserInfo, type ServerToBrowser,
} from '../remote-protocol.js';
import { sourceMonkeyOrigin } from './extension-backend.js';
import { hasRemoteKey, loadRemoteConfig, noteBrowser, remoteDir, saveRemoteConfig, type RemoteConfig } from './remote-config.js';
import { owner } from './runs.js';

/** How long the server runs on after the last command. `SM_DEV_REMOTE_IDLE_MS` changes it, for tests. */
const IDLE_MS = 30 * 60_000;

// The largest message from a browser: a script with its files, in base64.
const MAX_MESSAGE = 256 * 1024 * 1024;
// And before it has proved it has the key.
const MAX_HANDSHAKE = 16 * 1024;
// For commands to take in the answers already sent, when stopping.
const FLUSH_MS = 5_000;
// For another server that has the port to open its command socket.
const OTHER_START_MS = 2_000;

/**
 * Where commands connect: a socket file in the config directory, or on
 * Windows a named pipe, whose name includes the directory's hash.
 */
export function remoteSocketPath(): string {
  const dir = path.resolve(remoteDir());
  if (process.platform !== 'win32') return path.join(dir, 'remote-control.sock');
  return `\\\\.\\pipe\\sm-dev-remote-${owner()}-${createHash('sha256').update(dir.toLowerCase()).digest('hex').slice(0, 12)}`;
}

/** A browser as `list` gives it. */
export interface ListedBrowser {
  id: string;
  name: string;
  type: string;
  connected: boolean;
  default: boolean;
  seenAt: number;
  /** What it said of itself; absent when it isn't connected. */
  info?: RemoteBrowserInfo;
}

/** What a command asks the server, after the handshake. */
export type ServerRequest =
  | { op: 'list' }
  /** Answered once `browser` is connected, or after `ms` with false. */
  | { op: 'wait'; browser: string; ms: number }
  /** Answered with the next browser whose connect page opens, once it is connected; null after `ms`. */
  | { op: 'next'; ms: number }
  | { op: 'call'; browser: string; method: string; args: unknown[] }
  | { op: 'default'; browser: string }
  | { op: 'forget'; browser: string }
  /** Stops it once the calls under way are done. */
  | { op: 'stop' };

export type ServerAnswer = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

type BrowserEvent = { id: string; kind: 'connected' } | { id: string; kind: 'opened'; new: boolean };

interface Wait {
  /** The command waiting. */
  client: Duplex;
  heard(event: BrowserEvent): void;
  cancel(why: string): void;
}

interface Connected {
  socket: WebSocket;
  info: RemoteBrowserInfo;
  /** The calls sent to it and not answered, by id. */
  waiting: Map<number, { resolve: (result: unknown) => void; reject: (err: Error) => void }>;
}

/** Thrown when the port or the command socket is in use. */
export class InUseError extends Error {
  constructor(readonly what: 'port' | 'socket', message: string) {
    super(message);
  }
}

export class RemoteServer {
  private readonly browsers = new Map<string, Connected>();
  private readonly clients = new Set<Duplex>();
  // Requests waiting for a browser, each told of one that connects or
  // has its connect page open.
  private readonly waits = new Set<Wait>();
  private readonly startedAt = Date.now();
  private readonly web = http.createServer((_req, res) => {
    // For the extension to recognize. It tells a web page nothing it
    // could use, and a page can't read it.
    res.writeHead(404, { [REMOTE_HEADER]: String(RELAY_VERSION) });
    res.end();
  });
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });
  private readonly control = net.createServer((socket) => void this.serveCommand(socket));
  private nextCall = 1;
  private calls = 0;
  private stopping = false;
  private closing = false;
  private idle: NodeJS.Timeout | undefined;
  private saves: Promise<void> = Promise.resolve();
  private done!: () => void;
  /** Settles once the server has stopped. */
  readonly stopped = new Promise<void>((resolve) => { this.done = resolve; });

  private constructor(private readonly config: RemoteConfig, private readonly origin: string, private readonly idleMs: number) {}

  /** Starts listening. Throws `InUseError` when another program has the port, or another server the socket. */
  static async start(): Promise<RemoteServer> {
    const config = await loadRemoteConfig();
    const server = new RemoteServer(config, await sourceMonkeyOrigin(), Number(process.env.SM_DEV_REMOTE_IDLE_MS) || IDLE_MS);
    server.web.on('upgrade', (req, socket, head) => server.upgrade(req, socket, head));
    // The port first: only one of the servers started at the same moment
    // gets it, and only that one may replace a killed server's socket
    // file. Otherwise one could remove the file another had just made.
    try {
      await listen(server.web, { host: REMOTE_HOST, port: config.port });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;
      for (const until = Date.now() + OTHER_START_MS; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 50))) {
        if (await answers(remoteSocketPath())) throw new InUseError('socket', 'The remote control server is already running');
      }
      throw new InUseError('port', `Another program is using port ${config.port}`);
    }
    try {
      await server.listenForCommands();
    } catch (err) {
      server.web.close();
      server.web.closeAllConnections();
      throw err;
    }
    server.used();
    return server;
  }

  private async listenForCommands(): Promise<void> {
    const where = remoteSocketPath();
    for (let tries = 0; ; tries++) {
      try {
        await listen(this.control, where);
        return;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw new Error(`Could not listen on ${where}: ${(err as Error).message}`);
        // A file a killed server left has nothing listening on it.
        if (tries > 0 || process.platform === 'win32' || await answers(where)) throw new InUseError('socket', 'The remote control server is already running');
        await rm(where, { force: true });
      }
    }
  }

  // ---------- Browsers ----------

  private upgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    // Node leaves it with no listener, and a connection that is reset
    // would then end the server.
    socket.on('error', () => undefined);
    // A web page's WebSocket has the page's origin. Other programs can
    // give any, so this alone proves nothing.
    if (req.headers.origin !== this.origin || this.stopping) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    this.sockets.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', () => undefined);
      void this.serveBrowser(ws);
    });
  }

  private async serveBrowser(socket: WebSocket): Promise<void> {
    const address = `${REMOTE_HOST}:${this.config.port}`;
    const send = (message: ServerToBrowser): void => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    };
    const next = messagesOf(socket);
    const hello = await next();
    if (hello?.type !== 'hello' || !isHex256(hello.nonce)) return socket.close(CLOSE_BAD_PROOF);
    const nonce = randomHex();
    send({ type: 'challenge', relay: RELAY_VERSION, nonce, proof: await remoteProof(this.config.key, 'server', address, hello.nonce, nonce) });
    const auth = await next();
    if (auth?.type !== 'auth' || !sameProof(await remoteProof(this.config.key, 'client', address, hello.nonce, nonce), auth.proof)
      || !isBrowserInfo(auth.browser)) return socket.close(CLOSE_BAD_PROOF);
    if (!await this.keyIsCurrent() || socket.readyState !== socket.OPEN || this.stopping) return socket.close();

    const info = auth.browser;
    // A restarted worker can connect before its old connection is seen
    // to have ended.
    this.browsers.get(info.id)?.socket.close(CLOSE_REPLACED);
    const connected: Connected = { socket, info, waiting: new Map() };
    this.browsers.set(info.id, connected);
    const { name } = noteBrowser(this.config, info, Date.now());
    this.save();
    send({ type: 'ready', name });

    // Nothing for three pings: its worker is gone without closing.
    let quiet: NodeJS.Timeout;
    const heard = (): void => {
      clearTimeout(quiet);
      quiet = setTimeout(() => socket.terminate(), REMOTE_PING_MS * 3);
    };
    heard();
    socket.on('message', (data) => {
      heard();
      const message = parse<BrowserToServer>(String(data));
      if (message?.type === 'ping') send({ type: 'pong' });
      if (message?.type === 'opened') this.tellWaits({ id: info.id, kind: 'opened', new: message.new === true });
      if (message?.type === 'default') {
        // Turned down by the first browser, which connecting made it.
        if (message.on) this.config.default = info.id;
        else if (this.config.default === info.id) delete this.config.default;
        this.save();
      }
      if (message?.type !== 'result') return;
      const call = connected.waiting.get(message.id);
      connected.waiting.delete(message.id);
      if (message.ok) call?.resolve(message.result);
      else call?.reject(new Error(String(message.error)));
    });
    socket.on('close', () => {
      clearTimeout(quiet);
      for (const call of connected.waiting.values()) {
        call.reject(new Error('The browser disconnected before it answered. If this was a change, it may still have been made.'));
      }
      if (this.browsers.get(info.id) !== connected) return;
      this.browsers.delete(info.id);
      const known = this.config.browsers[info.id];
      if (known) {
        known.seenAt = Date.now();
        this.save();
      }
    });
    this.tellWaits({ id: info.id, kind: 'connected' });
  }

  private tellWaits(event: BrowserEvent): void {
    for (const wait of [...this.waits]) wait.heard(event);
  }

  private call(browser: string, method: string, args: unknown[]): Promise<unknown> {
    const connected = this.browsers.get(browser);
    if (!connected) return Promise.reject(new Error('That browser is not connected'));
    const id = this.nextCall++;
    return new Promise((resolve, reject) => {
      connected.waiting.set(id, { resolve, reject });
      connected.socket.send(JSON.stringify({ type: 'call', id, method, args } satisfies ServerToBrowser));
    });
  }

  // ---------- Commands ----------

  // One command's connection: the same handshake as a browser's, then
  // requests, each answered by its id. All are JSON, a line each.
  private async serveCommand(socket: net.Socket): Promise<void> {
    this.clients.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => {
      this.clients.delete(socket);
      for (const wait of [...this.waits]) if (wait.client === socket) wait.cancel('The command ended');
    });
    const lines = linesOf(socket);
    const send = (message: unknown): void => {
      if (socket.writable) socket.write(`${JSON.stringify(message)}\n`);
    };
    const address = remoteSocketPath();
    const hello = await lines.next<{ type: string; nonce: unknown }>();
    if (hello?.type !== 'hello' || !isHex256(hello.nonce)) return void socket.destroy();
    // The command closes the connection on a wrong proof, so a server
    // with a key that was replaced stops before giving one.
    if (!await this.keyIsCurrent()) return void socket.destroy();
    const nonce = randomHex();
    send({ type: 'challenge', relay: RELAY_VERSION, nonce, proof: await remoteProof(this.config.key, 'server', address, hello.nonce, nonce) });
    const auth = await lines.next<{ type: string; proof: unknown }>();
    if (auth?.type !== 'auth' || !sameProof(await remoteProof(this.config.key, 'client', address, hello.nonce, nonce), auth.proof)) {
      return void socket.destroy();
    }
    send({ type: 'ready', uptime: Date.now() - this.startedAt });
    lines.rest((request: ServerRequest & { id: number }) => {
      this.calls++;
      this.used();
      void this.answer(request, socket)
        .then((result) => send({ id: request.id, ok: true, result } satisfies ServerAnswer))
        .catch((err: unknown) => send({ id: request.id, ok: false, error: (err as Error).message } satisfies ServerAnswer))
        .finally(() => {
          this.calls--;
          this.used();
          if (this.stopping) this.stopWhenDone();
        });
    });
  }

  private async answer(request: ServerRequest, client: Duplex): Promise<unknown> {
    if (this.stopping && request.op !== 'list') throw new Error('The remote control server is stopping. Try again.');
    switch (request.op) {
      case 'list': return this.list();
      case 'wait': return this.waitFor(client, request.browser, request.ms);
      case 'next': return this.nextBrowser(client, request.ms);
      case 'call': return this.call(request.browser, request.method, request.args);
      case 'default':
        if (!this.config.browsers[request.browser]) throw new Error('There is no such browser');
        this.config.default = request.browser;
        await this.save();
        return null;
      case 'forget':
        if (this.browsers.has(request.browser)) throw new Error('That browser is connected. Turn off remote control there first, on the page that `sm-dev remote connect <name>` opens.');
        delete this.config.browsers[request.browser];
        if (this.config.default === request.browser) delete this.config.default;
        await this.save();
        return null;
      case 'stop':
        this.stopping = true;
        for (const wait of [...this.waits]) wait.cancel('The remote control server was stopped');
        return null;
      default: throw new Error(`Internal error: the remote control server has no ${String((request as { op: unknown }).op)} request`);
    }
  }

  private list(): ListedBrowser[] {
    return Object.entries(this.config.browsers).map(([id, known]) => {
      const info = this.browsers.get(id)?.info;
      return { id, ...known, connected: info !== undefined, default: this.config.default === id, ...(info ? { info } : {}) };
    });
  }

  private async waitFor(client: Duplex, browser: string, ms: number): Promise<boolean> {
    return this.browsers.has(browser) || await this.wait(client, ms, (e) => (e.id === browser ? true : undefined)) === true;
  }

  private nextBrowser(client: Duplex, ms: number): Promise<{ id: string; already: boolean } | null> {
    return this.wait(client, ms, (e) => (e.kind === 'opened' ? { id: e.id, already: !e.new } : undefined));
  }

  // The first answer `check` gives for a browser that connects or opens
  // its connect page; null after `ms`.
  private wait<T>(client: Duplex, ms: number, check: (event: BrowserEvent) => T | undefined): Promise<T | null> {
    return new Promise((resolve, reject) => {
      const end = (): void => {
        clearTimeout(timer);
        this.waits.delete(wait);
      };
      const wait: Wait = {
        client,
        heard: (event) => {
          const result = check(event);
          if (result === undefined) return;
          end();
          resolve(result);
        },
        cancel: (why) => {
          end();
          reject(new Error(why));
        },
      };
      const timer = setTimeout(() => {
        end();
        resolve(null);
      }, ms);
      this.waits.add(wait);
    });
  }

  // ---------- The config and stopping ----------

  // One write at a time. A failure is the caller's to report, or for a
  // browser's times, not worth reporting.
  private save(): Promise<void> {
    // Once it's stopping, the file is the next server's.
    if (this.closing) return Promise.resolve();
    const saved = this.saves.then(async () => {
      if (await this.keyIsCurrent()) await saveRemoteConfig(this.config);
    });
    this.saves = saved.catch(() => undefined);
    return saved;
  }

  // Whether the config still has this server's key. Replacing the file is
  // how the person revokes every browser, so this server then stops, and
  // never writes its own key back.
  private async keyIsCurrent(): Promise<boolean> {
    if (await hasRemoteKey(this.config.key)) return true;
    void this.close();
    return false;
  }

  // A command used it just now: the idle time starts again.
  private used(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.calls > 0) return;
      this.stopping = true;
      this.stopWhenDone();
    }, this.idleMs);
  }

  private stopWhenDone(): void {
    if (this.calls === 0) void this.close();
  }

  /** Stops listening and ends every connection. */
  async close(): Promise<void> {
    if (this.closing) return this.stopped;
    this.stopping = true;
    this.closing = true;
    clearTimeout(this.idle);
    // Before commands hear it has stopped, as one may then write the file.
    await this.saves;
    for (const { socket } of this.browsers.values()) socket.close(1001);
    for (const socket of this.sockets.clients) setTimeout(() => socket.terminate(), 500).unref();
    this.web.close();
    this.web.closeAllConnections();
    this.control.close();
    await Promise.all([...this.clients].map((socket) => new Promise<void>((resolve) => {
      const timer = setTimeout(() => socket.destroy(), FLUSH_MS);
      socket.once('close', () => { clearTimeout(timer); resolve(); });
      socket.end();
    })));
    this.done();
  }
}

function listen(server: net.Server, where: string | net.ListenOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(where as net.ListenOptions, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

// Whether something is listening on a socket file.
function answers(where: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(where);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

function parse<T>(text: string): T | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? value as T : null;
  } catch {
    return null;
  }
}

// A browser's handshake messages, one at a time: null for one that is
// too long, or doesn't come in time, or the connection closing.
function messagesOf(socket: WebSocket): () => Promise<BrowserToServer | null> {
  return () => new Promise((resolve) => {
    const finish = (message: BrowserToServer | null): void => {
      clearTimeout(timer);
      socket.off('message', onMessage);
      socket.off('close', onClose);
      resolve(message);
    };
    const onMessage = (data: Buffer): void => finish(data.length > MAX_HANDSHAKE ? null : parse(String(data)));
    const onClose = (): void => finish(null);
    const timer = setTimeout(onClose, HANDSHAKE_TIMEOUT_MS);
    socket.on('message', onMessage);
    socket.on('close', onClose);
  });
}

function isBrowserInfo(info: RemoteBrowserInfo | undefined): info is RemoteBrowserInfo {
  return !!info && [info.id, info.name, info.type, info.version, info.os, info.extension].every((v) => typeof v === 'string' && v.length <= 200)
    && /^[\w-]{8,64}$/.test(info.id)
    && typeof info.protocol?.major === 'number' && typeof info.protocol.minor === 'number';
}

/**
 * The JSON messages on a socket, a line each: `next` gives one (null for
 * none in time, or a connection that ended), and `rest` hands over every
 * later one.
 */
export function linesOf(socket: net.Socket): { next<T>(): Promise<T | null>; rest<T>(each: (message: T) => void): void } {
  const queued: string[] = [];
  let buffered = '';
  let each: ((line: string) => void) | null = null;
  let waiting: (() => void) | null = null;
  let ended = false;
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    buffered += chunk;
    if (!each && buffered.length > MAX_HANDSHAKE) return void socket.destroy();
    const lines = buffered.split('\n');
    buffered = lines.pop()!;
    for (const line of lines) {
      if (each) each(line);
      else queued.push(line);
    }
    waiting?.();
  });
  socket.on('close', () => {
    ended = true;
    waiting?.();
  });
  return {
    async next<T>() {
      if (queued.length === 0 && !ended) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, HANDSHAKE_TIMEOUT_MS);
          waiting = () => { clearTimeout(timer); resolve(); };
        });
        waiting = null;
      }
      const line = queued.shift();
      return line === undefined ? null : parse<T>(line);
    },
    rest<T>(take: (message: T) => void) {
      each = (line) => {
        const message = parse<T>(line);
        if (message) take(message);
      };
      for (const line of queued.splice(0)) each(line);
    },
  };
}
