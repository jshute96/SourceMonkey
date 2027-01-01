// The stored permissions of each script for the sites its
// `GM_xmlhttpRequest` may reach: what the user chose on the install page,
// on the script's page or in the connection prompt (`connect-prompt.ts`).
// What they mean is in `connect-permissions.ts`.
//
// - One row per script (`chrome.storage.local`), kept across updates and
//   removed with the script. No row means the defaults: the script's
//   `@connect` sites are allowed, and SourceMonkey asks about the rest.
// - Hosts are `URL.hostname`s, lowercased: one host each, no subdomains,
//   any port (as `@connect` matches hosts).

import { assertWorkerContext } from '../run-context.js';
import type { ParsedHeader } from '../userscript-header.js';
import {
  withAllSitesAllowed, withBackupGrants, withChoices, withSiteState, type ConnectChoices, type ConnectGrants, type ConnectState,
} from './connect-permissions.js';
import { mutate } from './store-lock.js';

// The prompt window's page, and what it sends the worker: the answer,
// and while it waits, a message every so often so the worker isn't
// stopped for being idle (pending work alone doesn't count) and lose
// the requests waiting on it. Here rather than in `connect-prompt.ts`
// so the page needn't load the worker's side.
export const CONNECT_PROMPT_PAGE = 'connect-prompt.html';
export const CONNECT_ANSWER_MESSAGE = 'sm:connect-answer';
export const CONNECT_PROMPT_ALIVE_MESSAGE = 'sm:connect-prompt-alive';

// `once` lets the requests waiting now go, and `cancel` refuses them;
// neither keeps anything, so the next request asks again.
export type ConnectChoice = 'once' | 'cancel' | 'allow' | 'allow-all' | 'deny';

export interface ConnectAnswerMessage {
  type: typeof CONNECT_ANSWER_MESSAGE;
  promptId: string;
  scriptId: string;
  host: string;
  choice: ConnectChoice;
}

const GRANTS_PREFIX = 'connectGrants:';

export function connectGrantsKey(scriptId: string): string {
  return GRANTS_PREFIX + scriptId;
}

export async function getConnectGrants(scriptId: string): Promise<ConnectGrants> {
  const key = connectGrantsKey(scriptId);
  const row = (await chrome.storage.local.get(key))[key] as ConnectGrants | undefined;
  return {
    hosts: Array.isArray(row?.hosts) ? row.hosts : [],
    ...(row?.allHosts ? { allHosts: true } : {}),
    ...(row?.denyOthers ? { denyOthers: true } : {}),
    ...(Array.isArray(row?.denied) && row.denied.length > 0 ? { denied: row.denied } : {}),
    ...(row?.declared ? { declared: row.declared } : {}),
  };
}

// Reads a script's current header, or undefined once the script is gone.
// Called under the lock: an edit made with a header from before an update
// would drop the states of the sites that update added.
export type ReadHeader = () => Promise<ParsedHeader | null | undefined>;

// Set the state of one site, or with `site` null, of all other sites.
// See `withSiteState` for what `site` is.
export async function setConnectSite(
  scriptId: string, readHeader: ReadHeader, site: string | null, state: ConnectState,
): Promise<void> {
  return change(scriptId, (grants, header) => withSiteState(grants, header, site, state), readHeader);
}

// Set the state of one host, whatever the script declares. `readHeader`
// tells whether the script is still there.
export async function setConnectHost(scriptId: string, readHeader: ReadHeader, host: string, state: ConnectState): Promise<void> {
  return change(scriptId, (grants) => withSiteState(grants, null, host, state), readHeader);
}

// Apply what the install page has set to a version it updated.
export async function applyConnectChoices(
  scriptId: string, readHeader: ReadHeader, choices: ConnectChoices, had?: readonly string[],
): Promise<void> {
  return change(scriptId, (grants, header) => withChoices(grants, header, choices, had), readHeader);
}

// The prompt's "Allow all sites", for a prompt about `host`.
export async function allowAllConnectSites(
  scriptId: string, readHeader: ReadHeader, host: string, pageHost?: string,
): Promise<void> {
  return change(scriptId, (grants, header) => withAllSitesAllowed(grants, header, host, pageHost), readHeader);
}

// Replace a script's permissions with a backup's.
export async function applyBackupGrants(scriptId: string, readHeader: ReadHeader, saved: ConnectGrants): Promise<void> {
  return change(scriptId, (grants, header) => withBackupGrants(saved, grants, header), readHeader);
}

// Give a new copy of a script the permissions of the one it was made
// from.
export async function copyConnectGrants(fromId: string, toId: string): Promise<void> {
  const from = await getConnectGrants(fromId);
  return change(toId, () => from);
}

// Read the row, apply `edit`, and write it back (or remove it once
// nothing is left in it). Under the store's lock, since an update writes
// this row too, along with the script's.
function change(
  scriptId: string, edit: (grants: ConnectGrants, header: ParsedHeader | null) => ConnectGrants, readHeader: ReadHeader | null = null,
): Promise<void> {
  assertWorkerContext('write storage');
  return mutate(async () => {
    const header = readHeader ? await readHeader() : null;
    if (header === undefined) return;
    const grants = edit(await getConnectGrants(scriptId), header);
    const key = connectGrantsKey(scriptId);
    const { hosts, ...rest } = grants;
    if (hosts.length === 0 && Object.keys(rest).length === 0) await chrome.storage.local.remove(key);
    else await chrome.storage.local.set({ [key]: grants });
  });
}
