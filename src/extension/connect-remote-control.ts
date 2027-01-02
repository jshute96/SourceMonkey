// The connect page (src/connect-remote-control.html), which sm-dev opens
// in the person's browser to have remote control allowed, or to wake the
// worker of a browser where it is. It also shows a paired browser's name
// and whether it's the default. See docs/remote-control.md.
//
//   ?config=<file URL>  sm-dev's config file, which has the key. The URL
//                       never carries the key itself: other people using
//                       the computer could see it in the command that
//                       opened this page. Absent from Options, which
//                       uses the file this browser was paired with.
//   &browser=<id>       The browser sm-dev is looking for, when it has one.
//   &stay=1             Show that browser's settings. Otherwise the page is
//                       there to wake it, and closes once it has connected.
//
// Web pages can't open this page. Another extension could, with a file of
// its own, so a new key always takes a click on Allow.

import { locationFsPath } from '../file-locations.js';
import { parseRemoteConfig, type RemoteConfigFile } from '../remote-protocol.js';
import { isFileSchemeAccessAllowed, renderFileAccessBanner } from './file-access.js';
import { browserBrand, isConfigUrl, readRemoteSettings, type RemoteSettings, type RemoteStatus } from './remote-settings.js';
import { describeError } from './script-store.js';
import { allowRemoteControl, saveRemoteConnection, wakeRemoteControl } from './worker-client.js';

const byId = (id: string): HTMLElement => document.getElementById(id)!;
const nameBox = byId('name') as HTMLInputElement;
const defaultBox = byId('default') as HTMLInputElement;
const params = new URLSearchParams(location.search);

function say(text: string, failed = false): void {
  byId('status').textContent = text;
  byId('status').classList.toggle('err', failed);
}

async function readConfig(url: string): Promise<RemoteConfigFile | null> {
  let text: string;
  try {
    text = await (await fetch(url, { cache: 'no-store' })).text();
  } catch {
    if (!await isFileSchemeAccessAllowed()) {
      byId('file-access').append(renderFileAccessBanner());
      say('sm-dev needs this to connect to SourceMonkey. Run the sm-dev command again after turning it on.');
    } else say(`Could not read sm-dev's settings file ${locationFsPath(url)}. To make a new one and pair this browser, run: sm-dev remote connect`, true);
    return null;
  }
  const config = parseRemoteConfig(text);
  if (!config) say(`The file ${locationFsPath(url)} does not have sm-dev's remote control settings`, true);
  return config;
}

// Says whether it connected, or why not.
function showResult(result: RemoteStatus): void {
  if (result.state === 'connected') {
    say(`SourceMonkey is connected to sm-dev${result.name ? `, which calls this browser "${result.name}"` : ''}. You can close this tab.`);
  } else if (result.problem) say(result.problem, true);
  else if (params.has('config')) say("sm-dev's remote control server is not running. Run the sm-dev command again.", true);
  // From Options, with no sm-dev command waiting.
  else say('Remote control is on. SourceMonkey connects when sm-dev next uses this browser.');
}

// Not the only tab of its window: closing that one would close the
// window, and could quit the browser that sm-dev just connected to.
async function closeTab(): Promise<void> {
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id === undefined) return;
  const inWindow = await chrome.tabs.query({ windowId: tab.windowId });
  if (inWindow.length > 1) await chrome.tabs.remove(tab.id);
}

// A link to open this same page in another browser or profile.
function offerLink(about: string, url: string): void {
  byId('link-about').textContent = about;
  byId('link-url').textContent = url;
  byId('link-copy').addEventListener('click', () => {
    navigator.clipboard.writeText(url).then(() => { byId('link-copy').textContent = 'Copied'; }, () => undefined);
  });
  byId('link').hidden = false;
}

function showDefault(config: RemoteConfigFile, id: string | undefined, paired: boolean): void {
  const current = config.default;
  const isThis = current !== undefined && current === id;
  // With none chosen, a browser being paired is offered as the default.
  defaultBox.checked = isThis || (current === undefined && !paired);
  // Choosing another browser is how this one stops being it.
  defaultBox.disabled = isThis;
  byId('default-note').textContent = isThis ? '(it is the default now)' : current !== undefined ? `(now ${config.names[current]})` : '';
}

// The name and default, with Allow for a browser being paired and Save
// for one that is.
function showSettings(config: RemoteConfigFile, settings: RemoteSettings | null, paired: boolean): void {
  nameBox.value = settings?.name ?? '';
  nameBox.placeholder = (settings && config.names[settings.id]) ?? browserBrand().type;
  showDefault(config, settings?.id, paired);
  byId('allow').hidden = paired;
  byId('cancel').hidden = paired;
  byId('save').hidden = !paired;
  byId('settings').hidden = false;
}

async function open(): Promise<void> {
  const settings = await readRemoteSettings();
  const url = params.get('config') ?? settings?.config;
  if (!isConfigUrl(url)) {
    say('To pair this browser with sm-dev, run: sm-dev remote connect', true);
    return;
  }
  const wanted = params.get('browser');
  const config = await readConfig(url);
  if (wanted !== null && settings?.id !== wanted) {
    const name = config?.names[wanted];
    byId('file-access').replaceChildren();
    say(`sm-dev is looking for ${name ? `the browser it calls "${name}"` : 'another browser or browser profile'}, and this is not it.`, true);
    offerLink(`Paste this link into the address bar of ${name ? `"${name}"` : 'that one'}, then run the sm-dev command again if it has ended.`, location.href);
    return;
  }
  if (!config) return;
  const stay = wanted === null || params.has('stay');
  if (stay && params.has('config')) {
    // Without the id, so it pairs whichever browser it is opened in.
    const link = new URL(location.pathname, location.origin);
    link.searchParams.set('config', url);
    offerLink('To pair a different browser or profile, paste this link into its address bar:', link.href);
  }
  if (settings?.key === config.key) {
    say('Connecting to sm-dev…');
    const result = await wakeRemoteControl(config.key, config.port, url);
    showResult(result);
    if (!stay) {
      if (result.state === 'connected') await closeTab();
      return;
    }
    showSettings(config, settings, true);
  } else {
    byId('config').textContent = locationFsPath(url);
    byId('port').textContent = String(config.port);
    byId('ask').hidden = false;
    showSettings(config, settings, false);
  }
  byId('cancel').addEventListener('click', () => {
    byId('ask').hidden = true;
    byId('settings').hidden = true;
    say('Remote control was not allowed. You can close this tab.');
  });
  byId('allow').addEventListener('click', () => {
    byId('ask').hidden = true;
    byId('settings').hidden = true;
    say('Connecting to sm-dev…');
    allowRemoteControl(config.key, config.port, { config: url, name: nameBox.value, makeDefault: defaultBox.checked }).then(showResult).catch(failed);
  });
  byId('save').addEventListener('click', () => {
    save().catch(failed);
  });
  const save = async (): Promise<void> => {
    say('Saving…');
    // Deleting the file, or its key, is how the person unpairs all browsers.
    const now = await readConfig(url);
    if (!now) return;
    if (now.key !== config.key) {
      say('sm-dev\'s settings file was replaced, so this browser has to be paired again. Reload this page to pair it.', true);
      return;
    }
    const makeDefault = defaultBox.checked && !defaultBox.disabled;
    const result = await saveRemoteConnection(nameBox.value, makeDefault);
    if (makeDefault) showDefault({ ...now, default: settings!.id }, settings!.id, true);
    say(result.state === 'connected' ? `Saved. sm-dev calls this browser "${result.name}".` : 'Saved. sm-dev sees the change when it next uses this browser.');
  };
}

function failed(err: unknown): void {
  console.info('[SourceMonkey] remote control:', describeError(err));
  say(describeError(err), true);
}

open().catch(failed);
