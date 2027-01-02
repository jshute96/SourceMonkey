// The connect page (src/connect-remote-control.html), which sm-dev opens
// in the person's browser to have remote control allowed, or to wake the
// worker of a browser where it is. It has all there is to set about the
// connection, and Options opens it too. See docs/remote-control.md.
//
// It shows the same parts however it was opened, painted from what is
// stored (`paint`), so a reload shows the same again: the state, Allow or
// the settings, the browsers paired, and a link for another browser.
//
//   ?config=<file URL>  sm-dev's config file, which has the key. The URL
//                       never carries the key itself: other people using
//                       the computer could see it in the command that
//                       opened this page. Absent from Options, which
//                       uses the file this browser was paired with.
//   &browser=<id>       The browser sm-dev is looking for, when it has one.
//   &stay=1             Stay open there. Otherwise the page is there to wake
//                       that browser, and closes once it has connected.
//
// Web pages can't open this page. Another extension could, with a file of
// its own, so a new key always takes a click on Allow.

import { locationFsPath } from '../file-locations.js';
import { parseRemoteConfig, type RemoteConfigFile } from '../remote-protocol.js';
import { isFileSchemeAccessAllowed, renderFileAccessBanner } from './file-access.js';
import {
  browserBrand, describeRemote, isConfigUrl, readRemoteSettings, REMOTE_STATUS_KEY, type RemoteSettings, type RemoteStatus,
} from './remote-settings.js';
import { describeError } from './script-store.js';
import { allowRemoteControl, saveRemoteConnection, turnOffRemoteControl, wakeRemoteControl } from './worker-client.js';

const byId = (id: string): HTMLElement => document.getElementById(id)!;
const nameBox = byId('name') as HTMLInputElement;
const defaultBox = byId('default') as HTMLInputElement;
const params = new URLSearchParams(location.search);
const wanted = params.get('browser');

/** What the page shows, as read by `load`. */
interface View {
  settings: RemoteSettings | null;
  /** sm-dev's config file, when its location is known. */
  url: string | undefined;
  /** Null when it can't be read, with why in `problem`. */
  config: RemoteConfigFile | null;
  problem?: string;
  /** This browser has the config's key. */
  paired: boolean;
  /** sm-dev is looking for another browser. */
  wrong: boolean;
}

let view: View;
let loaded = false;

function say(id: 'message' | 'result', text: string, failed = false): void {
  byId(id).textContent = text;
  byId(id).classList.toggle('err', failed);
}

async function load(): Promise<View> {
  const settings = await readRemoteSettings();
  const given = params.get('config') ?? settings?.config;
  const url = isConfigUrl(given) ? given : undefined;
  const base = { settings, url, config: null, paired: false, wrong: wanted !== null && settings?.id !== wanted };
  if (!url) return { ...base, problem: 'To pair this browser with sm-dev, run: sm-dev remote connect' };
  let text: string;
  try {
    text = await (await fetch(url, { cache: 'no-store' })).text();
  } catch {
    if (!await isFileSchemeAccessAllowed()) {
      byId('file-access').replaceChildren(renderFileAccessBanner());
      return { ...base, problem: 'sm-dev needs this to connect to SourceMonkey. Reload this page after turning it on.' };
    }
    return { ...base, problem: `Could not read sm-dev's settings file ${locationFsPath(url)}. To make a new one and pair this browser, run: sm-dev remote connect` };
  }
  const config = parseRemoteConfig(text);
  if (!config) return { ...base, problem: `The file ${locationFsPath(url)} does not have sm-dev's remote control settings` };
  return { ...base, config, paired: settings?.key === config.key };
}

const hide = (id: string, hidden: boolean): void => { byId(id).hidden = hidden; };

// The name sm-dev has for this browser, or the one chosen here while it
// hasn't connected yet.
function nameHere({ settings, config }: View): string {
  return (settings && config?.browsers[settings.id]?.name) || settings?.name || '';
}

async function paintState(): Promise<void> {
  const status = (await chrome.storage.session.get(REMOTE_STATUS_KEY))[REMOTE_STATUS_KEY] as RemoteStatus | undefined;
  const settings = await readRemoteSettings();
  // sm-dev made a new key, so the one here no longer works.
  const [text, kind] = settings?.key && view.config && !view.paired
    ? ['This browser was paired before, but sm-dev has a new key. Pair it again to use remote control.', '']
    : describeRemote(settings, status);
  byId('state').textContent = text;
  byId('state').className = `status ${kind}`.trim();
}

// Everything but what the last action said (`result`).
async function paint(): Promise<void> {
  view = await load();
  loaded = true;
  const { settings, url, config, problem, paired, wrong } = view;
  await paintState();
  const target = wanted !== null ? config?.browsers[wanted]?.name : undefined;
  say('message', wrong
    ? `sm-dev is looking for ${target ? `the browser it calls "${target}"` : 'another browser or browser profile'}, and this is not it.`
    : problem ?? '', wrong || (problem !== undefined && url !== undefined && byId('file-access').childElementCount === 0));
  // Not in the wrong browser: the person was asked for another.
  const asking = config !== null && !paired && !wrong;
  hide('ask', !asking);
  // Turning it off needs no config, so a browser with a key can always.
  hide('settings', !asking && !settings?.key);
  for (const field of document.querySelectorAll<HTMLElement>('.field')) field.hidden = !asking && !paired;
  hide('allow', !asking);
  hide('cancel', !asking);
  hide('save', !paired);
  hide('off', !settings?.key);

  nameBox.value = nameHere(view);
  const current = config?.default;
  const isThis = current !== undefined && current === settings?.id;
  // With none chosen, a browser being paired is offered as the default.
  defaultBox.checked = isThis || settings?.makeDefault === true || (current === undefined && !paired);
  // Choosing another browser is how this one stops being it.
  defaultBox.disabled = isThis;
  byId('default-note').textContent = isThis ? 'This is the default now. To change it, make another browser the default.'
    : current !== undefined ? `The default is now "${config!.browsers[current].name}".` : '';
  nameNeeded();

  const rows = Object.entries(config?.browsers ?? {}).sort(([, a], [, b]) => a.name.localeCompare(b.name));
  byId('browser-rows').replaceChildren(...rows.map(([id, b]) => {
    const row = document.createElement('tr');
    const notes = [...(id === current ? ['Default'] : []), ...(id === settings?.id ? [paired ? 'This browser' : 'This browser, turned off'] : [])];
    for (const text of [b.name, b.type, notes.join('. ')]) row.insertCell().textContent = text;
    return row;
  }));
  hide('browsers', rows.length === 0);

  hide('link', !config && !wrong);
  byId('link-title').textContent = wrong ? 'Open this page in the right browser' : paired ? 'Pair another browser' : 'Wrong browser?';
  byId('link-about').textContent = wrong
    ? `Copy this link, and open it in ${target ? `"${target}"` : 'the browser sm-dev is looking for'}.`
    : paired ? 'To pair another browser or browser profile, copy this link and open it there.'
    : 'If this page opened in a browser or profile other than the one you want to pair, copy this link and open it in that one.';
  hide('details', !config);
  if (config && url) byId('details').textContent = `sm-dev's settings file: ${locationFsPath(url)}. Port: ${config.port}. To change the port, run: sm-dev remote port <number>`;
}

// Only the default browser can do without a name: commands reach the
// others by theirs.
function nameNeeded(): void {
  nameBox.required = !defaultBox.checked;
  byId('name-note').textContent = defaultBox.checked && nameBox.value.trim() === '' ? `Without one, sm-dev calls it "${browserBrand().type}".` : '';
}

// What is wrong with the name given, or null.
function nameProblem({ settings, config }: View): string | null {
  const name = nameBox.value.trim();
  if (name === '') return nameBox.required ? 'Give this browser a name, since it is not the default' : null;
  const other = Object.entries(config?.browsers ?? {}).find(([id, b]) => id !== settings?.id && b.name.toLowerCase() === name.toLowerCase());
  return other ? `Another browser is named "${other[1].name}". Choose a different name.` : null;
}

// The link for another browser: with the id of the one sm-dev is looking
// for, or none, so that it pairs whichever browser it is opened in.
function linkForOther(): string {
  const link = new URL(location.pathname, location.origin);
  link.searchParams.set('config', view.url!);
  if (view.wrong) {
    link.searchParams.set('browser', wanted!);
    if (params.has('stay')) link.searchParams.set('stay', '1');
  }
  return link.href;
}

// Not the only tab of its window: closing that one would close the
// window, and could quit the browser that sm-dev just connected to.
async function closeTab(): Promise<void> {
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id === undefined) return;
  const inWindow = await chrome.tabs.query({ windowId: tab.windowId });
  if (inWindow.length > 1) await chrome.tabs.remove(tab.id);
}

// Paints once sm-dev's server has saved what this browser just told it, or
// soon after when it isn't running.
async function paintSaved(result: RemoteStatus, isDefault: boolean): Promise<void> {
  for (let tries = 0; result.state === 'connected' && tries < 20; tries++) {
    const { config, settings } = await load();
    if (settings && config?.browsers[settings.id]?.name === result.name && (config?.default === settings.id) === isDefault) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await paint();
}

async function submit(): Promise<void> {
  // Deleting the file, or its key, is how the person unpairs all browsers.
  const now = await load();
  if (!now.config || now.config.key !== view.config?.key) {
    await paint();
    say('result', 'sm-dev\'s settings file has changed, so check this page and try again', true);
    return;
  }
  const problem = nameProblem(now);
  if (problem) {
    say('result', problem, true);
    nameBox.focus();
    return;
  }
  const { config } = now;
  const name = nameBox.value.trim();
  const makeDefault = defaultBox.checked;
  say('result', view.paired ? 'Saving…' : 'Connecting to sm-dev…');
  const pairing = !view.paired;
  const result = pairing
    ? await allowRemoteControl(config.key, config.port, { config: now.url!, name, makeDefault })
    : await saveRemoteConnection(name, makeDefault);
  await paintSaved(result, makeDefault);
  if (result.problem) say('result', 'These settings are saved, but sm-dev could not connect. The problem is at the top of this page.', true);
  else say('result', pairing ? 'This browser is paired. You can close this tab.' : 'Saved.');
}

function failed(err: unknown): void {
  console.info('[SourceMonkey] remote control:', describeError(err));
  say('result', describeError(err), true);
  hide('settings', false);
}

async function open(): Promise<void> {
  await paint();
  if (view.paired && !view.wrong) {
    const { config, url } = view;
    const result = await wakeRemoteControl(config!.key, config!.port, url!);
    await paintState();
    // Here only to wake it.
    if (wanted !== null && !params.has('stay') && result.state === 'connected') await closeTab();
  }
}

byId('settings').addEventListener('submit', (event) => {
  event.preventDefault();
  submit().catch(failed);
});
// The page shows its own message for a missing name.
(byId('settings') as HTMLFormElement).noValidate = true;
defaultBox.addEventListener('change', nameNeeded);
nameBox.addEventListener('input', nameNeeded);
byId('cancel').addEventListener('click', () => {
  closeTab().then(() => say('result', 'Remote control was not allowed. You can close this tab.')).catch(failed);
});
byId('off').addEventListener('click', () => {
  turnOffRemoteControl().then(paint).then(() => say('result', 'Remote control is off. To use it again, pair this browser again.')).catch(failed);
});
byId('link-copy').addEventListener('click', () => {
  const link = linkForOther();
  navigator.clipboard.writeText(link).then(() => { byId('link-copy').textContent = 'Copied'; }, () => {
    byId('link-url').textContent = link;
    hide('link-shown', false);
  });
});
chrome.storage.onChanged.addListener((changes, area) => {
  // Before the first paint there is nothing to update.
  if (area === 'session' && REMOTE_STATUS_KEY in changes && loaded) void paintState();
});

open().catch(failed);
