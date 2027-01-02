// Remote control's stored settings and status, which the worker writes
// (remote-control.ts) and pages read.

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
}

export interface RemoteStatus {
  /** `waiting`: allowed, and no server is running. */
  state: 'off' | 'waiting' | 'connected';
  /** Why the last attempt failed, when something answered and wasn't right. */
  problem?: string;
}

/** The settings, or null for a browser that was never allowed. */
export async function readRemoteSettings(): Promise<RemoteSettings | null> {
  const stored = (await chrome.storage.local.get(REMOTE_CONTROL_KEY))[REMOTE_CONTROL_KEY] as Partial<RemoteSettings> | undefined;
  if (typeof stored?.id !== 'string' || !isPort(stored.port)) return null;
  return {
    id: stored.id, name: typeof stored.name === 'string' ? stored.name : '', port: stored.port,
    ...(isHex256(stored.key) ? { key: stored.key } : {}),
  };
}
