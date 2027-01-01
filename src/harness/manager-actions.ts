// The `manager` verbs: `fetch` a manager into sm-dev's cache, `install`
// it into a browser, and `enable` or `disable` it there. sm-dev runs
// them itself, never in a run: they act on the browser's extensions,
// which a run doesn't hold.

import { existsSync } from 'node:fs';
import path from 'node:path';

import {
  allowUserScripts, inDeveloperMode, installedManagers, keepInstalled, loadUnpacked, otherManagersWarning, setExtensionEnabled, type InstalledManager,
} from './browser-extensions.js';
import { withTilde } from './browser-launch.js';
import { EXTENSION_DIR } from './extension-launch.js';
import { managerFixCommand, managerUnusable } from './manager-advice.js';
import { fetchManager, fetchedDir, fetchedVersion } from './manager-fetch.js';
import { MANAGERS, managerFlag, type ManagerName } from './managers.js';
import { cmd, id as idRole, message, quoted, SM_DEV_PREFIX, ui, url } from './output-style.js';
import { realpath } from './project-copy.js';
import { rebuildAdvice } from './rebuild-advice.js';

// A line of sm-dev's own, as a note, without its `[sm-dev] ` prefix.
const withoutPrefix = (line: string): string => (line.startsWith(SM_DEV_PREFIX) ? line.slice(SM_DEV_PREFIX.length) : line);

export type ManagerVerb = 'fetch' | 'install' | 'enable' | 'disable';

export interface ManagerActionOptions {
  verb: ManagerVerb;
  manager: ManagerName;
  /** The browser's CDP endpoint; not needed for `fetch`. */
  endpoint?: string;
  /** The runs using the manager in that browser, which `disable` can't turn SourceMonkey off under. */
  runsUsing?: string[];
  /** Results, for stdout. */
  out: (line: string) => void;
  /** Progress, warnings and failures, for stderr. */
  note: (line: string) => void;
}

/** A failure the person made in asking, rather than one doing it. */
export class ManagerUsageError extends Error {}

/** Does one verb. Returns false when it failed, having said why. */
export async function managerAction(o: ManagerActionOptions): Promise<boolean> {
  const { label } = MANAGERS[o.manager];
  if (o.verb === 'fetch') {
    if (o.manager === 'sourcemonkey') throw new ManagerUsageError(`${label} comes with sm-dev, so there is nothing to fetch. Use ${quoted('--manager')} to name another.`);
    const fetched = await fetchManager(o.manager, (line) => o.note(withoutPrefix(line)));
    if (!fetched.downloaded) {
      o.out(ui`${label} ${fetched.version} is the newest version, and is already in ${url(withTilde(fetched.dir))}`);
      return true;
    }
    o.out(ui`Fetched ${label} ${fetched.version} into ${url(withTilde(fetched.dir))}${fetched.replaced ? `, replacing ${fetched.replaced}` : ''}`);
    if (fetched.replaced) o.out(message(`A browser with it installed from there gets the new version with ${quoted(`sm-dev ${managerFlag(o.manager)} manager install`)}.`));
    return true;
  }
  const endpoint = o.endpoint!;
  const managers = await browserManagers(endpoint);
  const copies = managers.filter((m) => m.manager === o.manager);
  if (o.verb === 'install') {
    if (!await install(o, managers, copies)) return false;
  } else {
    if (copies.length === 0) {
      o.note(message(managerUnusable(o.manager, 'absent', false)));
      return false;
    }
    const enable = o.verb === 'enable';
    if (!enable && o.manager === 'sourcemonkey' && (o.runsUsing ?? []).length > 0) {
      const runs = o.runsUsing!;
      const ids = runs.map((run) => idRole(run)).join(', ');
      o.note(ui`SourceMonkey can't be turned off while ${runs.length === 1 ? ui`run ${ids} uses` : ui`runs ${ids} use`} it. Stop ${runs.length === 1 ? 'that run' : 'them'} first.`);
      return false;
    }
    for (const copy of copies) {
      if (copy.enabled === enable) {
        o.out(`${copy.name} ${copy.version} is already ${enable ? 'enabled' : 'disabled'}`);
        continue;
      }
      await setExtensionEnabled(endpoint, copy.id, enable);
      copy.enabled = enable;
      o.out(`${enable ? 'Enabled' : 'Disabled'} ${copy.name} ${copy.version}`);
    }
    const off = enable ? copies.find((c) => !c.userScripts) : undefined;
    if (off) o.note(message(`Its Allow User Scripts is off, so it can't run scripts. Turn it on in its extension settings (chrome://extensions/?id=${off.id}).`));
  }
  // Not after turning it off, when it's no longer in use either.
  if (o.verb !== 'disable') for (const line of otherManagersWarning(managers, o.manager)) o.note(line);
  return true;
}

// `manager install`: loads the manager unpacked, from sm-dev's copy of
// SourceMonkey or the fetched copy of another, with "Allow User
// Scripts" on. One there already is left as it is, but for turning
// that on, for a fetched copy, updating it to the version fetched
// since, and for a temporary one, making it last (`keepTemporary`).
async function install(o: ManagerActionOptions, managers: InstalledManager[], copies: InstalledManager[]): Promise<boolean> {
  const { label } = MANAGERS[o.manager];
  const endpoint = o.endpoint!;
  let dir: string;
  let version: string | null;
  if (o.manager === 'sourcemonkey') {
    dir = EXTENSION_DIR;
    if (!existsSync(path.join(dir, 'manifest.json'))) {
      o.note(ui`The built extension is missing from ${url(dir)}. ${message(rebuildAdvice())}`);
      return false;
    }
    version = null;
  } else {
    // Fetched the first time it's wanted, as `manager fetch` would.
    version = fetchedVersion(o.manager) ?? (await fetchManager(o.manager, (line) => o.note(withoutPrefix(line)))).version;
    dir = fetchedDir(o.manager);
  }
  // Chrome reports an unpacked extension's path with symlinks resolved,
  // such as macOS's /var/folders as /private/var/folders. Both sides are
  // resolved before comparing.
  const real = (p: string): string => realpath(p) ?? path.resolve(p);
  const ours = copies.find((m) => m.path !== undefined && real(m.path) === real(dir));
  const copy = ours ?? copies[0];
  if (copy) {
    if (ours && version !== null && ours.version !== version) {
      await loadLasting(o, dir);
      o.out(ui`Updated ${copy.name} from ${copy.version} to ${version}, from ${url(withTilde(dir))}`);
    } else {
      // Where Chrome says it came from, when it says.
      const from = copy.path ? ui`, from ${url(withTilde(copy.path))}` : copy.fromStore ? ', from the Chrome Web Store' : '';
      o.out(ui`${copy.name} ${copy.version} is already installed${from}${copy.enabled ? '' : ui`, but disabled. Turn it on with ${cmd(managerFixCommand(o.manager, 'enable'))}.`}`);
      if (ours) await keepTemporary(o, ours);
    }
    if (!copy.userScripts) {
      await allowUserScripts(endpoint, copy.id);
      o.out('Turned on its Allow User Scripts');
    }
    return true;
  }
  const id = await loadLasting(o, dir);
  await allowUserScripts(endpoint, id);
  const loaded = (await browserManagers(endpoint)).find((m) => m.id === id);
  managers.push(...(loaded ? [loaded] : []));
  o.out(ui`Installed ${label}${loaded ? ` ${loaded.version}` : ''} from ${url(withTilde(dir))}, with Allow User Scripts on`);
  return true;
}

// Loads or updates the extension in `dir` so that it's still there after
// the browser restarts. Returns its id.
async function loadLasting(o: ManagerActionOptions, dir: string): Promise<string> {
  const id = await loadUnpacked(o.endpoint!, dir);
  await keep(o, id);
  return id;
}

async function keep(o: ManagerActionOptions, id: string): Promise<void> {
  if (await keepInstalled(o.endpoint!, id)) o.note('Turned on Developer mode in chrome://extensions, which Chrome needs to keep the extension');
}

// Makes a copy that's already there last, if it's a temporary one, such
// as an older sm-dev installed.
// - Chrome doesn't report which copies are temporary. An enabled one with
//   Developer mode off is, since Chrome disables a lasting one then.
// - With Developer mode on, there's no telling, so the copy is left as it
//   is: `keepInstalled` reloads it, which would interrupt specs using it.
async function keepTemporary(o: ManagerActionOptions, copy: InstalledManager): Promise<void> {
  if (!copy.enabled || await inDeveloperMode(o.endpoint!)) return;
  const runs = o.runsUsing ?? [];
  if (runs.length > 0) {
    o.note(ui`${copy.name} will be removed when this browser closes. To keep it, stop ${runs.length === 1 ? 'run' : 'runs'} ${runs.map((run) => idRole(run)).join(', ')} and install it again.`);
    return;
  }
  await keep(o, copy.id);
}

// The managers in the browser, or a failure naming it.
async function browserManagers(endpoint: string): Promise<InstalledManager[]> {
  try {
    return await installedManagers(endpoint);
  } catch (err) {
    throw new Error(`Could not read the extensions of the browser at ${endpoint.replace(/^https?:\/\//, '')}: ${(err as Error).message}`);
  }
}
