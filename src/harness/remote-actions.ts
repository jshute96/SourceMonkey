// The `remote` commands, which set up and list the browsers that
// `--remote` reaches, and the connection the `collection` and `script`
// commands use with that flag. See docs/remote-control.md.

import { compareProtocol, managerControl } from './extension-link.js';
import { jsonResult, type RemoteListData } from './json-output.js';
import type { ManagerControl } from './manager-commands.js';
import { heading, message, name as nameRole, quoted, ui } from './output-style.js';
import { changePort, openConnectPage, openRemote, RemoteClient } from './remote-client.js';
import { browserNamed, loadRemoteConfig, portGiven, type RemoteConfig } from './remote-config.js';
import type { ListedBrowser } from './remote-server.js';

// For the person to see the page and click Allow.
const APPROVE_WAIT_MS = 120_000;

/** A mistake in how the command was given, rather than a failure doing it. */
export class RemoteUsageError extends Error {}

interface RemoteOutput {
  /** Results, for stdout. */
  out: (line: string) => void;
  /** What to do meanwhile, for stderr. */
  note: (line: string) => void;
  json: boolean;
}

/** Runs one `remote` command. Returns false when it failed, having said why. */
export async function remoteAction(verb: string | undefined, words: string[], o: RemoteOutput): Promise<boolean> {
  const [word] = words;
  switch (verb) {
    case 'connect': return connect(o);
    case 'list': return list(o);
    case 'default': return setDefault(given(word, 'remote default <name>'), o);
    case 'forget': return forget(given(word, 'remote forget <name>'), o);
    case 'port': return port(given(word, 'remote port <number>'), o);
    case 'stop': return stop(o);
    default:
      throw new RemoteUsageError(word === undefined ? 'The `remote` command needs a verb: `connect`, `list`, `default`, `forget`, `port` or `stop`'
        : `The ${quoted('remote')} command has no ${quoted(word)} verb. It takes ${['connect', 'list', 'default', 'forget', 'port', 'stop'].map((v) => quoted(v)).join(', ')}.`);
  }
}

function given(word: string | undefined, usage: string): string {
  if (word === undefined) throw new RemoteUsageError(`The command needs a value: ${quoted(usage)}`);
  return word;
}

async function connect(o: RemoteOutput): Promise<boolean> {
  const client = await RemoteClient.open();
  try {
    // Asked first, so a page that connects at once isn't missed.
    const next = client.nextBrowser(APPROVE_WAIT_MS);
    next.catch(() => undefined);
    await openConnectPage(null);
    o.note('sm-dev opened a SourceMonkey page in your browser. If it asks for permission, click `Allow`.');
    const found = await next;
    const browser = found && (await client.list()).find((b) => b.id === found.id);
    if (browser) {
      o.out(ui`${found.already ? 'Already connected to' : 'Connected to'} ${nameRole(browser.name)}${browser.default ? ', the default browser for remote control' : ''}`);
      return true;
    }
    o.note(message('No browser connected. If no SourceMonkey page opened, check that SourceMonkey is installed in the browser profile you used last.'));
    return false;
  } finally {
    client.close();
  }
}

// The browsers, from the server if it's running; else none is connected,
// and the config has the rest.
async function browsers(): Promise<ListedBrowser[]> {
  const client = await RemoteClient.open(false);
  if (client) {
    try {
      return await client.list();
    } finally {
      client.close();
    }
  }
  const config = await loadRemoteConfig();
  return Object.entries(config.browsers).map(([id, b]) => ({ id, ...b, connected: false, default: config.default === id }));
}

async function list(o: RemoteOutput): Promise<boolean> {
  const all = (await browsers()).sort((a, b) => Number(b.default) - Number(a.default) || a.name.localeCompare(b.name));
  if (o.json) {
    o.out(jsonResult('remote list', {
      browsers: all.map((b) => ({
        name: b.name, internalId: b.id, type: b.type, connected: b.connected, ...(b.default ? { default: true as const } : {}),
        lastSeen: new Date(b.seenAt).toISOString(), ...(b.info ? { version: b.info.extension } : {}),
      })),
    } satisfies RemoteListData));
    return true;
  }
  if (all.length === 0) {
    o.out(message(`No browsers are set up for remote control. Use ${quoted('sm-dev remote connect')} to add one.`));
    return true;
  }
  o.out(ui`${heading('Browsers for remote control')}:`);
  for (const b of all) {
    const notes = [
      ...(b.default ? ['default'] : []),
      b.info ? `connected, ${b.info.type} ${b.info.version} on ${b.info.os}, SourceMonkey ${b.info.extension}` : `not connected, last seen ${new Date(b.seenAt).toLocaleString()}`,
    ];
    o.out(ui`  ${nameRole(b.name)}: ${notes.join(', ')}`);
  }
  return true;
}

function known(config: RemoteConfig, name: string): string {
  const id = browserNamed(config, name);
  if (id !== null) return id;
  const names = Object.values(config.browsers).map((b) => b.name);
  throw new Error(`There is no browser named ${quoted(name)} for remote control. ${names.length > 0 ? `The ones set up are: ${names.join(', ')}.` : 'None is set up.'}`);
}

// Through the server, which is what writes the browsers' part of the config.
async function setDefault(name: string, o: RemoteOutput): Promise<boolean> {
  const config = await loadRemoteConfig();
  const id = known(config, name);
  const client = await RemoteClient.open();
  try {
    await client.setDefault(id);
  } finally {
    client.close();
  }
  o.out(ui`The default browser is now ${nameRole(config.browsers[id].name)}`);
  return true;
}

async function forget(name: string, o: RemoteOutput): Promise<boolean> {
  const config = await loadRemoteConfig();
  const id = known(config, name);
  const client = await RemoteClient.open();
  try {
    await client.forget(id);
  } finally {
    client.close();
  }
  o.out(ui`Removed ${nameRole(config.browsers[id].name)} from the browsers for remote control`);
  return true;
}

async function port(value: string, o: RemoteOutput): Promise<boolean> {
  let wanted: number;
  try {
    wanted = portGiven(value);
  } catch (err) {
    throw new RemoteUsageError((err as Error).message);
  }
  await changePort(wanted);
  o.out(message(`Remote control now uses port ${wanted}. Each browser switches to it the next time sm-dev opens SourceMonkey there, or you can change it in SourceMonkey's options.`));
  return true;
}

async function stop(o: RemoteOutput): Promise<boolean> {
  const client = await RemoteClient.open(false);
  if (!client) {
    o.out('The remote control server is not running');
    return true;
  }
  await client.stop();
  o.out('Stopped the remote control server');
  return true;
}

/** SourceMonkey in the browser `name` names, or the default one, for one command. */
export async function openRemoteManager(name: string | undefined): Promise<{ manager: ManagerControl; versionNote: string | null; close(): void }> {
  const { client, browser } = await openRemote(name);
  const compared = compareProtocol(browser.info!.protocol);
  if (compared?.error) {
    client.close();
    throw new Error(compared.error);
  }
  return {
    manager: managerControl((method, args) => client.call(browser.id, method, args)),
    versionNote: compared?.note ?? null,
    close: () => client.close(),
  };
}
