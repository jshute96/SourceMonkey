// What the extension and sm-dev's remote control server both use: the
// messages between them, and the proof each side gives that it has the
// key. See docs/remote-control.md.

/** Where the server listens when the person hasn't chosen a port. */
export const DEFAULT_REMOTE_PORT = 27183;

/** The only address it listens on, and the extension connects to. */
export const REMOTE_HOST = '127.0.0.1';

/**
 * The version of the messages here, which the server and each end carry.
 * Calls have their own, `SM_DEV_PROTOCOL`: the server passes them on
 * without reading them.
 */
export const RELAY_VERSION = 1;

/**
 * A header on the server's answer to a plain request. The extension looks
 * for it before opening a WebSocket: a WebSocket that fails is listed in
 * chrome://extensions/?errors, and a failed `fetch` isn't.
 */
export const REMOTE_HEADER = 'x-sourcemonkey-remote';

/** How often the extension pings, which also keeps its worker running. */
export const REMOTE_PING_MS = 20_000;

/** How long either side waits for the other's next handshake message. */
export const HANDSHAKE_TIMEOUT_MS = 5_000;

/** The server's close code for an extension that didn't prove it has the key. */
export const CLOSE_BAD_PROOF = 4001;
/** The server's close code for a connection another from the same browser replaced. */
export const CLOSE_REPLACED = 4002;

/** What a browser says of itself. */
export interface RemoteBrowserInfo {
  /** A random id the extension keeps, made when it was approved. */
  id: string;
  /** The name set on the connection page; empty when none is. */
  name: string;
  /** `Chrome`, `Microsoft Edge`. */
  type: string;
  /** Its major version. */
  version: string;
  /** `Linux`, `macOS`, `Windows`. */
  os: string;
  /** SourceMonkey's version. */
  extension: string;
  /** SourceMonkey's `SM_DEV_PROTOCOL`. */
  protocol: { major: number; minor: number };
}

/** First from the side that connected. */
export interface HelloMessage { type: 'hello'; relay: number; nonce: string }
/** The server's answer, proving it has the key. */
export interface ChallengeMessage { type: 'challenge'; relay: number; nonce: string; proof: string }
/** The connecting side's proof. A browser says what it is with it. */
export interface AuthMessage { type: 'auth'; proof: string; browser?: RemoteBrowserInfo }
/** The server took the proof. `name` is what it calls the browser. */
export interface ReadyMessage { type: 'ready'; name: string }

/** A method to run in the extension, from `REMOTE_METHODS`. */
export interface CallMessage { type: 'call'; id: number; method: string; args: unknown[] }
export type ResultMessage =
  | { type: 'result'; id: number; ok: true; result: unknown }
  | { type: 'result'; id: number; ok: false; error: string };

export type ServerToBrowser = ChallengeMessage | ReadyMessage | CallMessage | { type: 'pong' };
/**
 * The connect page is open in this browser, which is connected. `new`:
 * it connected because of the page, by being approved or woken.
 */
export interface OpenedMessage { type: 'opened'; new: boolean }
/** The person chose, on the connect page, whether this browser is the default. */
export interface DefaultMessage { type: 'default'; on: boolean }
export type BrowserToServer = HelloMessage | AuthMessage | ResultMessage | OpenedMessage | DefaultMessage | { type: 'ping' };

/**
 * The calls a remote sm-dev may make, as `self.SourceMonkey` names them.
 * Everything else there (claims, run scripts, stored values, the test
 * hooks) is out of its reach.
 */
export const REMOTE_METHODS = [
  'managedCollections', 'managedScripts', 'managedScriptsOn', 'managedTabs', 'managedMatches', 'managedScriptLog',
  'managed.onDisk', 'managed.setScriptEnabled', 'managed.setCollectionEnabled',
  'managed.refreshScript', 'managed.refreshCollection', 'managed.installScript',
  'managed.uninstallScript', 'managed.moveScript', 'managed.renameCollection',
  'managed.addCollection', 'managed.refreshPath', 'openConnectPage',
  'managed.scriptDetails', 'managed.scriptText', 'managed.scriptFiles', 'managed.scriptIcons',
] as const;

export type RemoteMethod = typeof REMOTE_METHODS[number];

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A new random value of 256 bits, in hex: a key, or a nonce. */
export function randomHex(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

/** Whether `value` has the form of a key or nonce from `randomHex`. */
export function isHex256(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

export function isPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 65535;
}

/**
 * The proof `side` gives that it has the key: an HMAC (a keyed hash) of
 * both nonces.
 * - `side` is in it, so one side's proof can't be sent back as the
 *   other's.
 * - So is the address, so a program that passes messages between the two
 *   at another address fails.
 */
export async function remoteProof(
  key: string, side: 'server' | 'client', address: string, clientNonce: string, serverNonce: string,
): Promise<string> {
  const bytes = Uint8Array.from(key.match(/../g) ?? [], (h) => parseInt(h, 16));
  const hmac = await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const text = JSON.stringify(['sourcemonkey-remote', side, address, clientNonce, serverNonce]);
  return toHex(new Uint8Array(await crypto.subtle.sign('HMAC', hmac, new TextEncoder().encode(text))));
}

/** Compares two proofs in a time that doesn't depend on where they differ. */
export function sameProof(a: string, b: unknown): boolean {
  if (typeof b !== 'string' || a.length !== b.length) return false;
  let differ = 0;
  for (let i = 0; i < a.length; i++) differ |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return differ === 0;
}

/** The config file sm-dev writes, which the connect page reads for the key and port. */
export interface RemoteConfigFile {
  key: string;
  port: number;
  /** The default browser's id. */
  default?: string;
  /** The browsers paired, by id, with what the server calls each. */
  browsers: Record<string, { name: string; type: string }>;
}

/** What the connect page needs of the config file's text, or null when it isn't one. */
export function parseRemoteConfig(text: string): RemoteConfigFile | null {
  try {
    const { key, port, default: chosen, browsers } = JSON.parse(text) as { key?: unknown; port?: unknown; default?: unknown; browsers?: Record<string, { name?: unknown; type?: unknown } | null> };
    if (!isHex256(key) || !isPort(port)) return null;
    const known = Object.fromEntries(Object.entries(browsers ?? {}).flatMap(([id, b]) => (typeof b?.name === 'string' && typeof b.type === 'string' ? [[id, { name: b.name, type: b.type }]] : [])));
    return { key, port, ...(typeof chosen === 'string' && Object.hasOwn(known, chosen) ? { default: chosen } : {}), browsers: known };
  } catch {
    return null;
  }
}
