// Remote control's config file, `~/.config/sm-dev/remote-control.json`:
// the key and port, and the browsers that have connected. Only the
// person can read it, which is what makes the key a proof that a program
// runs as them. See docs/remote-control.md.

import { chmod, link, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { DEFAULT_REMOTE_PORT, isPort, parseRemoteConfig, randomHex, type RemoteBrowserInfo } from '../remote-protocol.js';
import { quoted } from './output-style.js';
import { checkPrivateDir } from './runs.js';

/** A browser that has connected before, by its id. */
export interface KnownBrowser {
  /** What commands call it: its own name, or its type, with a number if another has it. */
  name: string;
  type: string;
  /** When it last connected or disconnected, in epoch ms. */
  seenAt: number;
  /** The name set in the browser, which `name` is, or adds a number to. Empty when none is. */
  given: string;
}

export interface RemoteConfig {
  key: string;
  port: number;
  /** The default browser's id. */
  default?: string;
  browsers: Record<string, KnownBrowser>;
}

/** Where the config and the server's socket are. `SM_DEV_REMOTE_DIR` moves it, for tests. */
export function remoteDir(): string {
  const config = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
  return process.env.SM_DEV_REMOTE_DIR?.trim() || path.join(config, 'sm-dev');
}

export function remoteConfigPath(): string {
  return path.join(remoteDir(), 'remote-control.json');
}

function parsed(text: string): RemoteConfig | null {
  const base = parseRemoteConfig(text);
  if (!base) return null;
  const rest = JSON.parse(text) as Partial<RemoteConfig>;
  const browsers = Object.fromEntries(Object.entries(rest.browsers ?? {})
    .filter(([, b]) => typeof b?.name === 'string' && typeof b.type === 'string')
    .map(([id, b]) => [id, { name: b.name, type: b.type, seenAt: Number(b.seenAt) || 0, given: typeof b.given === 'string' ? b.given : '' }]));
  const chosen = rest.default;
  return { key: base.key, port: base.port, ...(chosen !== undefined && Object.hasOwn(browsers, chosen) ? { default: chosen } : {}), browsers };
}

/**
 * The config, made with a new key on first use. Refused when another
 * user owns its directory or can write in it: they could then replace
 * the key with one they know.
 */
export async function loadRemoteConfig(): Promise<RemoteConfig> {
  const dir = remoteDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await closeToOthers(dir);
  await checkPrivateDir(dir, 'sm-dev config');
  const file = remoteConfigPath();
  let text: string;
  try {
    const uid = process.getuid?.();
    if (uid !== undefined && (await lstat(file)).uid !== uid) throw new Error('it belongs to another user');
    text = await readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`Could not read ${file}: ${(err as Error).message}`);
    return createConfig();
  }
  const config = parsed(text);
  if (!config) throw new Error(`The remote control settings in ${file} are damaged. Delete the file, then approve the browser again with ${quoted('sm-dev remote connect')}.`);
  // In case it was copied or edited: others mustn't read the key.
  if (process.platform !== 'win32') await chmod(file, 0o600);
  return config;
}

// The browser profiles share the directory, and made it with the
// person's umask, which can let their group write in it.
async function closeToOthers(dir: string): Promise<void> {
  const info = await lstat(dir);
  if (process.getuid && info.uid === process.getuid() && (info.mode & 0o022) !== 0) await chmod(dir, info.mode & 0o755);
}

/** Whether the config on disk has this key. False when it's gone. */
export async function hasRemoteKey(key: string): Promise<boolean> {
  return parseRemoteConfig(await readFile(remoteConfigPath(), 'utf8').catch(() => ''))?.key === key;
}

// Two commands on first use could each make a key. Linking the written
// file into place fails for the second, which then uses the first's.
async function createConfig(): Promise<RemoteConfig> {
  const config: RemoteConfig = { key: randomHex(), port: DEFAULT_REMOTE_PORT, browsers: {} };
  const file = remoteConfigPath();
  const temp = `${file}.${randomHex().slice(0, 12)}.tmp`;
  try {
    await writeFile(temp, text(config), { mode: 0o600, flag: 'wx' });
    await link(temp, file);
    return config;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw new Error(`Could not write ${file}: ${(err as Error).message}`);
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
  const other = parsed(await readFile(file, 'utf8'));
  if (!other) throw new Error(`Could not read ${file}`);
  return other;
}

function text(config: RemoteConfig): string {
  return `${JSON.stringify(config, null, 2)}\n`;
}

/** Writes the config whole, so a reader never sees part of it. */
export async function saveRemoteConfig(config: RemoteConfig): Promise<void> {
  const file = remoteConfigPath();
  const temp = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(temp, text(config), { mode: 0o600 });
    await rename(temp, file);
  } catch (err) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw new Error(`Could not write ${file}: ${(err as Error).message}`);
  }
}

/**
 * Records that `browser` connected, and gives it its name. The first one
 * becomes the default. Later ones never do by connecting, even once the
 * default is forgotten.
 */
export function noteBrowser(config: RemoteConfig, browser: Pick<RemoteBrowserInfo, 'id' | 'name' | 'type'>, now: number): KnownBrowser {
  if (Object.keys(config.browsers).length === 0) config.default = browser.id;
  const given = browser.name.trim();
  const wanted = given || browser.type;
  const before = config.browsers[browser.id];
  const taken = new Set(Object.entries(config.browsers).filter(([id]) => id !== browser.id).map(([, b]) => b.name.toLowerCase()));
  // Until it is renamed, it keeps the number it has (`Chrome-2`), even once
  // `Chrome` is free.
  let name = before?.given === given ? before.name : wanted;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${wanted}-${n}`;
  const known = { name, type: browser.type, seenAt: now, given };
  config.browsers[browser.id] = known;
  return known;
}

/** The id of the known browser `name` names, by name in any case or by id. */
export function browserNamed(config: RemoteConfig, name: string): string | null {
  if (Object.hasOwn(config.browsers, name)) return name;
  const lower = name.toLowerCase();
  return Object.entries(config.browsers).find(([, b]) => b.name.toLowerCase() === lower)?.[0] ?? null;
}

/** The port `value` gives, or an error saying what is allowed. */
export function portGiven(value: string): number {
  const port = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!isPort(port)) throw new Error(`The port must be a number from 1024 to 65535, not ${quoted(value)}`);
  return port;
}
