// A command's side of remote control: starts the server if need be,
// connects to it, and runs calls in a browser through it. Opens
// SourceMonkey's connect page in the browser to approve it, or to wake
// its worker. See docs/remote-control.md.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { isHex256, randomHex, RELAY_VERSION, remoteProof, sameProof, type RemoteMethod } from '../remote-protocol.js';
import { chromeCandidates } from './browser-launch.js';
import { sourceMonkeyOrigin } from './extension-backend.js';
import { quoted } from './output-style.js';
import { browserNamed, loadRemoteConfig, remoteConfigPath, saveRemoteConfig, type RemoteConfig } from './remote-config.js';
import type { StartReport } from './remote-server-main.js';
import { linesOf, remoteSocketPath, type ListedBrowser, type ServerAnswer, type ServerRequest } from './remote-server.js';

const SERVER_MAIN = fileURLToPath(new URL('./remote-server-main.js', import.meta.url));

// A started server answers in well under a second, but a busy machine
// can take longer.
const START_TIMEOUT_MS = 20_000;
/** An awake extension looks for the server every 5 seconds. */
const AWAKE_WAIT_MS = 6_000;
/** For the connect page to open and its worker to connect. */
const WAKE_WAIT_MS = 15_000;

/** A connection to the server, for one command. */
export class RemoteClient {
  private readonly waiting = new Map<number, { resolve: (v: unknown) => void; reject: (err: Error) => void }>();
  private next = 1;

  private constructor(
    private readonly socket: net.Socket,
    /** The server's `RELAY_VERSION`. */
    readonly relay: number,
    /** How long it had been running, in ms, when this connected. */
    readonly uptime: number,
  ) {}

  /** Connects, starting the server if it isn't running and `start` allows. Null when it isn't running and doesn't. */
  static async open(start: false): Promise<RemoteClient | null>;
  static async open(start?: true): Promise<RemoteClient>;
  static async open(start = true): Promise<RemoteClient | null> {
    const config = await loadRemoteConfig();
    const running = await RemoteClient.connect(config);
    if (running && (running.relay >= RELAY_VERSION || !start)) return running;
    if (!start) return null;
    if (running) {
      // Started by an older sm-dev: this one needs what it lacks.
      await running.stop();
    }
    await startServer(config);
    const client = await RemoteClient.connect(config);
    if (!client) throw new Error('The remote control server stopped just after it started');
    return client;
  }

  private static async connect(config: RemoteConfig): Promise<RemoteClient | null> {
    const where = remoteSocketPath();
    const socket = net.connect(where);
    const connected = await new Promise<boolean>((resolve, reject) => {
      socket.once('connect', () => resolve(true));
      socket.once('error', (err: NodeJS.ErrnoException) => {
        // No server, or the file of one that was killed.
        if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED') resolve(false);
        else reject(new Error(`Could not connect to the remote control server at ${where}: ${err.message}`));
      });
    });
    if (!connected) return null;
    socket.on('error', () => undefined);
    const lines = linesOf(socket);
    const nonce = randomHex();
    socket.write(`${JSON.stringify({ type: 'hello', relay: RELAY_VERSION, nonce })}\n`);
    const challenge = await lines.next<{ type: string; relay: number; nonce: unknown; proof: unknown }>();
    // It stops, giving no answer, when the key file was replaced.
    if (!challenge && socket.destroyed) return null;
    if (challenge?.type !== 'challenge' || !isHex256(challenge.nonce)
      || !sameProof(await remoteProof(config.key, 'server', where, nonce, challenge.nonce), challenge.proof)) {
      socket.destroy();
      throw new Error(`The program listening at ${where} did not prove that it is your remote control server`);
    }
    socket.write(`${JSON.stringify({ type: 'auth', proof: await remoteProof(config.key, 'client', where, nonce, challenge.nonce) })}\n`);
    const ready = await lines.next<{ type: string; uptime: number }>();
    if (ready?.type !== 'ready') {
      socket.destroy();
      throw new Error('The remote control server did not accept this command');
    }
    const client = new RemoteClient(socket, challenge.relay, ready.uptime);
    lines.rest((answer: ServerAnswer) => {
      const request = client.waiting.get(answer.id);
      client.waiting.delete(answer.id);
      if (answer.ok) request?.resolve(answer.result);
      else request?.reject(new Error(answer.error));
    });
    socket.on('close', () => {
      for (const request of client.waiting.values()) request.reject(new Error('The remote control server stopped before it answered'));
      client.waiting.clear();
    });
    return client;
  }

  private ask(request: ServerRequest): Promise<unknown> {
    if (this.socket.destroyed) return Promise.reject(new Error('The remote control server has stopped'));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.socket.write(`${JSON.stringify({ id, ...request })}\n`);
    });
  }

  async list(): Promise<ListedBrowser[]> {
    return await this.ask({ op: 'list' }) as ListedBrowser[];
  }

  async waitFor(browser: string, ms: number): Promise<boolean> {
    return await this.ask({ op: 'wait', browser, ms }) as boolean;
  }

  /** How long to wait for a browser whose worker is awake: a server that has run for longer would have it. */
  awakeWait(): number {
    return Math.max(0, AWAKE_WAIT_MS - this.uptime);
  }

  /** The next browser whose connect page opens, once connected. `already`: it was before. */
  async nextBrowser(ms: number): Promise<{ id: string; already: boolean } | null> {
    return await this.ask({ op: 'next', ms }) as { id: string; already: boolean } | null;
  }

  call(browser: string, method: RemoteMethod, args: unknown[]): Promise<unknown> {
    return this.ask({ op: 'call', browser, method, args });
  }

  async setDefault(browser: string): Promise<void> {
    await this.ask({ op: 'default', browser });
  }

  async forget(browser: string): Promise<void> {
    await this.ask({ op: 'forget', browser });
  }

  /** Stops the server, once other commands' calls are done. */
  async stop(): Promise<void> {
    const closed = new Promise<void>((resolve) => this.socket.once('close', () => resolve()));
    await this.ask({ op: 'stop' });
    await closed;
  }

  close(): void {
    this.socket.destroy();
  }
}

async function startServer(config: RemoteConfig): Promise<void> {
  const child = spawn(process.execPath, [SERVER_MAIN], { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
  const report = await new Promise<StartReport>((resolve) => {
    const failed = (error: string): void => resolve({ ready: false, error });
    const timer = setTimeout(() => {
      child.kill();
      failed('It took too long to start');
    }, START_TIMEOUT_MS);
    child.once('message', (message) => { clearTimeout(timer); resolve(message as StartReport); });
    child.once('error', (err) => { clearTimeout(timer); failed(err.message); });
    child.once('exit', () => { clearTimeout(timer); failed('It stopped while starting'); });
  });
  if (child.connected) child.disconnect();
  child.unref();
  // Another command started one at the same moment: that one will do.
  if (report.ready || report.inUse === 'socket') return;
  if (report.inUse === 'port') {
    throw new Error(`Remote control can't start because another program is using port ${config.port}. It could be another person's remote control server on this computer. `
      + `Choose another port with ${quoted('sm-dev remote port <number>')}.`);
  }
  throw new Error(`The remote control server could not start: ${report.error}`);
}

/** Saves a new port, and restarts the server if it's running. */
export async function changePort(port: number): Promise<void> {
  const running = await RemoteClient.open(false);
  await running?.stop();
  const config = await loadRemoteConfig();
  config.port = port;
  await saveRemoteConfig(config);
  if (running) (await RemoteClient.open()).close();
}

// ---------- Opening the connect page ----------

/** The config file's URL, which the connect page reads the key from. */
export function remoteConfigUrl(): string {
  return pathToFileURL(path.resolve(remoteConfigPath())).href;
}

/**
 * The address of SourceMonkey's connect page. It gives the config file's
 * path and never the key, since other users can see a program's command
 * line.
 * - `browser`: the id of the one wanted. In any other, the page says so
 *   rather than asking for approval.
 * - `stay`: show the browser's settings, rather than closing once it has
 *   connected.
 */
export async function connectPageUrl(browser: string | null, stay = false): Promise<string> {
  const url = new URL(`${await sourceMonkeyOrigin()}/connect-remote-control.html`);
  url.searchParams.set('config', remoteConfigUrl());
  if (browser !== null) url.searchParams.set('browser', browser);
  if (stay) url.searchParams.set('stay', '1');
  return url.href;
}

/** Opens the connect page in the person's browser. Google Chrome opens it in the profile used last. */
export async function openInBrowser(url: string): Promise<void> {
  const chosen = process.env.SM_DEV_REMOTE_BROWSER?.trim();
  const chrome = chosen || chromeCandidates().find((f) => existsSync(f));
  if (!chrome) {
    throw new Error(`Google Chrome isn't installed where sm-dev looks for it. Set ${quoted('SM_DEV_REMOTE_BROWSER')} to the browser's program, or open this link in the browser: ${url}`);
  }
  // On macOS, starting Chrome's program again doesn't reach the one
  // that's running, and `open` does.
  const app = process.platform === 'darwin' ? /^(.*\.app)\/Contents\/MacOS\//.exec(chrome)?.[1] : undefined;
  const [file, args] = app ? ['open', ['-a', app, url]] : [chrome, [url]];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(file, args, { detached: true, stdio: 'ignore' });
    child.once('error', (err) => reject(new Error(`Could not start ${file}: ${err.message}`)));
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

/** What `--remote` gives: the browser to call, connected. */
export interface RemoteTarget {
  client: RemoteClient;
  browser: ListedBrowser;
}

/**
 * Connects to the browser `name` names, or the default one. One that
 * isn't connected is woken by opening the connect page in it. Never
 * another browser in its place.
 */
export async function openRemote(name: string | undefined): Promise<RemoteTarget> {
  const config = await loadRemoteConfig();
  const known = Object.values(config.browsers).map((b) => b.name);
  const id = name === undefined ? config.default ?? null : browserNamed(config, name);
  if (id === null) {
    const connect = `Use ${quoted('sm-dev remote connect')} to connect to SourceMonkey in your browser.`;
    if (known.length === 0) throw new Error(`No browser is set up for remote control yet. ${connect}`);
    if (name === undefined) throw new Error(`There is no default browser for remote control. Choose one with ${quoted('sm-dev remote default <name>')}: ${known.join(', ')}.`);
    throw new Error(`There is no browser named ${quoted(name)} for remote control. The ones set up are: ${known.join(', ')}. ${connect}`);
  }
  const client = await RemoteClient.open();
  try {
    await wake(client, id, config.browsers[id].name);
    const browser = (await client.list()).find((b) => b.id === id);
    if (!browser?.info) throw new Error(`${config.browsers[id].name} disconnected`);
    return { client, browser };
  } catch (err) {
    client.close();
    throw err;
  }
}

async function wake(client: RemoteClient, id: string, name: string): Promise<void> {
  if (await client.waitFor(id, client.awakeWait())) return;
  const url = await connectPageUrl(id);
  await openInBrowser(url);
  if (await client.waitFor(id, WAKE_WAIT_MS)) return;
  throw new Error(`${name} did not connect. sm-dev opened a SourceMonkey page in the browser profile used last, which shows what is wrong. `
    + `If that was another profile, paste this link into the address bar in ${name}, then run the command again: ${url}`);
}
