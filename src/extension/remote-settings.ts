// Remote control's stored settings and status, which the worker writes
// (remote-control.ts) and pages read.

import { isNetworkFileUrl } from '../file-locations.js';
import { isHex256, isPort } from '../remote-protocol.js';

/** In `chrome.storage.local`. Backups leave it out: the key is for this browser. */
export const REMOTE_CONTROL_KEY = 'remoteControl';

/** In `chrome.storage.session`. */
export const REMOTE_STATUS_KEY = 'remoteControlStatus';

export interface RemoteSettings {
  /** This browser's id, kept when it's turned off. */
  id: string;
  /** What `sm-dev --remote=` calls it; empty for the browser's type. */
  name: string;
  port: number;
  /** The server's key; absent while remote control is off. */
  key?: string;
  /** The `file://` URL of the config file the key came from, for opening the connect page from Options. */
  config?: string;
  /** Whether to be sm-dev's default browser, chosen on the connect page and not sent yet: only the server can save it. */
  makeDefault?: boolean;
}

export interface RemoteStatus {
  /** `waiting`: allowed, and no server is running. */
  state: 'off' | 'waiting' | 'connected';
  /** Why the last attempt failed, when something answered and wasn't right. */
  problem?: string;
  /** While connected, what sm-dev calls this browser. */
  name?: string;
}

/** Whether `url` can be sm-dev's config file: one on this computer. */
export function isConfigUrl(url: unknown): url is string {
  return typeof url === 'string' && /^file:\/\/\//i.test(url) && !isNetworkFileUrl(url);
}

/** The connect page's file, for `chrome.runtime.getURL`. */
export const CONNECT_PAGE = 'connect-remote-control.html';

/** `Chrome`, `Microsoft Edge`: what this browser is called until it is named. */
export function browserBrand(): { type: string; version: string } {
  const data = (navigator as { userAgentData?: { brands?: { brand: string; version: string }[] } }).userAgentData;
  const brands = data?.brands ?? [];
  // A Chromium-based browser lists Chromium, a made-up brand, and its own.
  const own = brands.find((b) => b.brand !== 'Chromium' && !/not.*brand/i.test(b.brand)) ?? brands.find((b) => b.brand === 'Chromium');
  return { type: own?.brand.replace(/^Google /, '') ?? 'Chrome', version: own?.version ?? '' };
}

/** The state of remote control in words, for Options and the connection page, and its look. */
export function describeRemote(settings: RemoteSettings | null, status: RemoteStatus | undefined): [text: string, kind: '' | 'ok' | 'err'] {
  if (!settings?.key) return ['Remote control is off. This browser is not paired with sm-dev.', ''];
  if (status?.state === 'connected') return [`Remote control is on, and sm-dev is connected.${status.name ? ` It calls this browser "${status.name}".` : ''}`, 'ok'];
  if (status?.problem) return [`Remote control is on, but not connected: ${status.problem}`, 'err'];
  return ['Remote control is on. sm-dev is not running now, and connects when it next uses this browser.', ''];
}

/** The settings, or null for a browser that was never allowed. */
export async function readRemoteSettings(): Promise<RemoteSettings | null> {
  const stored = (await chrome.storage.local.get(REMOTE_CONTROL_KEY))[REMOTE_CONTROL_KEY] as Partial<RemoteSettings> | undefined;
  if (typeof stored?.id !== 'string' || !isPort(stored.port)) return null;
  return {
    id: stored.id, name: typeof stored.name === 'string' ? stored.name : '', port: stored.port,
    ...(isHex256(stored.key) ? { key: stored.key } : {}),
    ...(isConfigUrl(stored.config) ? { config: stored.config } : {}),
    ...(typeof stored.makeDefault === 'boolean' ? { makeDefault: stored.makeDefault } : {}),
  };
}
