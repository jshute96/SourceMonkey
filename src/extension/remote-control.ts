// Remote control: the service worker's connection to sm-dev's server,
// which runs the collection and script commands of `sm-dev --remote`
// here. Off until the person allows it on the connect page
// (connect-remote-control.ts). See docs/remote-control.md.
//
// - Extensions can't listen on a port, so the worker connects out.
// - Nothing outside Chrome can wake a stopped worker. It looks for the
//   server while it's awake, which doesn't keep it awake, and sm-dev
//   opens the connect page to wake it. Once connected, its pings keep it
//   awake, until the server stops.

import {
  CLOSE_REPLACED, HANDSHAKE_TIMEOUT_MS, isHex256, isPort, randomHex, RELAY_VERSION, REMOTE_HEADER, REMOTE_HOST, REMOTE_METHODS, REMOTE_PING_MS,
  remoteProof, sameProof, type BrowserToServer, type RemoteBrowserInfo, type ServerToBrowser,
} from '../remote-protocol.js';
import { assertWorkerContext } from '../run-context.js';
import { SM_DEV_PROTOCOL } from '../sm-dev-protocol.js';
import {
  readRemoteSettings, REMOTE_CONTROL_KEY, REMOTE_STATUS_KEY, type RemoteSettings, type RemoteStatus,
} from './remote-settings.js';
import { describeError } from './script-store.js';

/** How often an awake worker looks for the server. */
const LOOK_MS = 5_000;
// After something on the port that isn't the person's server: another
// person's, say, on a shared computer.
const WRONG_SERVER_WAIT_MS = 60_000;

type Methods = Record<string, (...args: unknown[]) => unknown>;
let methods: Methods = {};
let settings: RemoteSettings | null = null;
let socket: WebSocket | null = null;
let connected = false;
// The attempt under way, which a second one waits for.
let attempt: Promise<void> | null = null;
let status: RemoteStatus = { state: 'off' };
let nextLook = 0;

function setStatus(next: RemoteStatus): void {
  if (next.state === status.state && next.problem === status.problem) return;
  status = next;
  // For Options. Gone with the browser session, as the connection is.
  chrome.storage.session.set({ [REMOTE_STATUS_KEY]: next }).catch((err: unknown) => {
    console.info('[SourceMonkey] could not save the remote control status:', describeError(err));
  });
}

/**
 * Starts it, as the worker does. `api` is `self.SourceMonkey`, of which
 * only `REMOTE_METHODS` can be called.
 */
export function installRemoteControl(api: object): void {
  methods = remoteMethods(api);
  void chrome.storage.session.set({ [REMOTE_STATUS_KEY]: status }).catch(() => undefined);
  setInterval(look, LOOK_MS);
  void reload().then(look);
}

/** The calls a remote sm-dev may make, by name. */
export function remoteMethods(api: object): Methods {
  const found: Methods = Object.create(null) as Methods;
  for (const method of REMOTE_METHODS) {
    const [name, member] = method.split('.');
    const top = (api as Record<string, unknown>)[name];
    const owner = member === undefined ? api : top as object;
    const fn = member === undefined ? top : (top as Record<string, unknown>)[member];
    if (typeof fn !== 'function') throw new Error(`Internal error: There is no method ${method} for remote control`);
    found[method] = (...args) => (fn as (...a: unknown[]) => unknown).apply(owner, args);
  }
  return found;
}

async function reload(): Promise<void> {
  try {
    settings = await readRemoteSettings();
  } catch (err) {
    console.info('[SourceMonkey] could not read the remote control settings:', describeError(err));
  }
  if (!settings?.key) setStatus({ state: 'off' });
  else if (!connected) setStatus({ state: 'waiting' });
}

function look(): void {
  if (!settings?.key || connected || attempt || Date.now() < nextLook) return;
  void connect();
}

// One attempt: resolves once connected, or once it has failed, with the
// reason in `status`.
function connect(): Promise<void> {
  attempt ??= tryToConnect().catch((err: unknown) => {
    setStatus({ state: 'waiting', problem: describeError(err) });
  }).finally(() => { attempt = null; });
  return attempt;
}

async function tryToConnect(): Promise<void> {
  const { key, port } = settings!;
  if (!key) return;
  const address = `${REMOTE_HOST}:${port}`;
  // A plain request first: one that is refused isn't listed in
  // chrome://extensions/?errors, as a WebSocket is.
  let answer: Response;
  try {
    answer = await fetch(`http://${address}/`, { cache: 'no-store', redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(HANDSHAKE_TIMEOUT_MS) });
  } catch {
    setStatus({ state: 'waiting' });
    return;
  }
  if (!answer.headers.has(REMOTE_HEADER)) {
    nextLook = Date.now() + WRONG_SERVER_WAIT_MS;
    setStatus({ state: 'waiting', problem: `Another program is using port ${port}` });
    return;
  }
  const ws = new WebSocket(`ws://${address}/`);
  socket = ws;
  const accepted = await handshake(ws, key, address);
  // Turned off, or its settings changed, meanwhile.
  if (socket !== ws || settings?.key !== key || settings.port !== port) {
    ws.close();
    return;
  }
  if (!accepted) {
    ws.close();
    nextLook = Date.now() + WRONG_SERVER_WAIT_MS;
    setStatus({ state: 'waiting', problem: `The program on port ${port} is not the sm-dev server that was allowed. It may be another person's.` });
    return;
  }
  serve(ws);
}

// Both sides prove they have the key, the server first. False when it
// didn't, or didn't take this side's proof.
function handshake(ws: WebSocket, key: string, address: string): Promise<boolean> {
  return new Promise((resolve) => {
    const nonce = randomHex();
    const finish = (accepted: boolean): void => {
      clearTimeout(timer);
      ws.onmessage = null;
      ws.onclose = null;
      resolve(accepted);
    };
    const timer = setTimeout(() => finish(false), HANDSHAKE_TIMEOUT_MS * 2);
    ws.onopen = () => send(ws, { type: 'hello', relay: RELAY_VERSION, nonce });
    ws.onclose = () => finish(false);
    ws.onerror = () => undefined;
    let proved = false;
    ws.onmessage = (event) => {
      void (async () => {
        const message = parse(event.data);
        if (message?.type === 'challenge' && !proved && isHex256(message.nonce)) {
          const expected = await remoteProof(key, 'server', address, nonce, message.nonce);
          if (!sameProof(expected, message.proof)) return finish(false);
          proved = true;
          send(ws, { type: 'auth', proof: await remoteProof(key, 'client', address, nonce, message.nonce), browser: browserInfo() });
        } else if (message?.type === 'ready' && proved) finish(true);
        else finish(false);
      })();
    };
  });
}

function serve(ws: WebSocket): void {
  connected = true;
  nextLook = 0;
  setStatus({ state: 'connected' });
  const ping = setInterval(() => send(ws, { type: 'ping' }), REMOTE_PING_MS);
  ws.onmessage = (event) => {
    const message = parse(event.data);
    if (message?.type === 'call') void answer(ws, message.id, message.method, message.args);
  };
  ws.onclose = (event) => {
    clearInterval(ping);
    if (socket !== ws) return;
    socket = null;
    connected = false;
    // Another copy of this profile took its place: coming back at once
    // would take it in turn, over and over.
    if (event.code === CLOSE_REPLACED) nextLook = Date.now() + WRONG_SERVER_WAIT_MS;
    setStatus({ state: settings?.key ? 'waiting' : 'off' });
  };
  if (ws.readyState !== WebSocket.OPEN) ws.onclose(new CloseEvent('close'));
}

async function answer(ws: WebSocket, id: number, name: string, args: unknown[]): Promise<void> {
  try {
    const method = methods[name];
    if (!method || !Array.isArray(args)) throw new Error(`SourceMonkey does not allow ${String(name)} through remote control`);
    const result = await method(...args);
    send(ws, { type: 'result', id, ok: true, result: result ?? null });
  } catch (err) {
    send(ws, { type: 'result', id, ok: false, error: describeError(err) });
  }
}

function send(ws: WebSocket, message: BrowserToServer): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}

function parse(data: unknown): ServerToBrowser | null {
  try {
    return JSON.parse(String(data)) as ServerToBrowser;
  } catch {
    return null;
  }
}

function disconnect(): void {
  const ws = socket;
  socket = null;
  connected = false;
  ws?.close();
}

/** This browser as the server lists it. */
function browserInfo(): RemoteBrowserInfo {
  const data = (navigator as { userAgentData?: { platform?: string; brands?: { brand: string; version: string }[] } }).userAgentData;
  const brands = data?.brands ?? [];
  // A Chromium-based browser lists Chromium, a made-up brand, and its own.
  const own = brands.find((b) => b.brand !== 'Chromium' && !/not.*brand/i.test(b.brand)) ?? brands.find((b) => b.brand === 'Chromium');
  return {
    id: settings!.id,
    name: settings!.name,
    type: own?.brand.replace(/^Google /, '') ?? 'Chrome',
    version: own?.version ?? '',
    os: data?.platform ?? '',
    extension: chrome.runtime.getManifest().version,
    protocol: SM_DEV_PROTOCOL,
  };
}

// ---------- What pages ask for, through worker-client.ts ----------

async function write(next: RemoteSettings): Promise<void> {
  assertWorkerContext('change the remote control settings');
  await chrome.storage.local.set({ [REMOTE_CONTROL_KEY]: next });
  settings = next;
}

/** Connects now, unless it is already, for the connect page: what came of it. */
async function connectNow(fresh: boolean): Promise<RemoteStatus> {
  const before = connected;
  nextLook = 0;
  // One already under way may have the old port.
  await attempt;
  if (!connected) await connect();
  if (connected && socket) send(socket, { type: 'opened', new: fresh || !before });
  return status;
}

/** The person allowed the sm-dev whose key this is, on the connect page. */
export async function allowRemoteControl(key: string, port: number): Promise<RemoteStatus> {
  if (!isHex256(key) || !isPort(port)) throw new Error('Internal error: The remote control key or port is not valid');
  const before = await readRemoteSettings();
  disconnect();
  await write({ id: before?.id ?? crypto.randomUUID(), name: before?.name ?? '', key, port });
  return connectNow(true);
}

/**
 * The connect page is open and this key is allowed already: connects, at
 * `port` if that has changed.
 */
export async function wakeRemoteControl(key: string, port: number): Promise<RemoteStatus> {
  const now = await readRemoteSettings();
  if (!now?.key || now.key !== key || !isPort(port)) throw new Error('Internal error: Remote control is not allowed with this key');
  if (now.port !== port) {
    disconnect();
    await write({ ...now, port });
  } else settings = now;
  return connectNow(false);
}

/** Options: the browser's name or port. */
export async function changeRemoteControl(change: { name?: string; port?: number }): Promise<void> {
  const now = await readRemoteSettings();
  if (!now) return;
  if (change.port !== undefined && !isPort(change.port)) throw new Error('The port must be a number from 1024 to 65535');
  await write({
    ...now,
    ...(change.name !== undefined ? { name: change.name.trim().slice(0, 60) } : {}),
    ...(change.port !== undefined ? { port: change.port } : {}),
  });
  // The server learns either as it connects again.
  disconnect();
  nextLook = 0;
  setStatus({ state: now.key ? 'waiting' : 'off' });
  look();
}

/** Turns it off: this browser forgets the key, and has to be allowed again. */
export async function turnOffRemoteControl(): Promise<void> {
  const now = await readRemoteSettings();
  if (now) {
    const { key: _key, ...rest } = now;
    await write(rest);
  }
  disconnect();
  setStatus({ state: 'off' });
}
