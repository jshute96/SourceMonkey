// The connect page (src/connect-remote-control.html), which sm-dev opens
// in the person's browser to have remote control allowed, or to wake the
// worker of a browser where it is. See docs/remote-control.md.
//
//   ?config=<file URL>  sm-dev's config file, which has the key. The URL
//                       never carries the key itself: other people using
//                       the computer could see it in the command that
//                       opened this page.
//   &browser=<id>       The browser sm-dev is looking for, when it has one.
//
// Web pages can't open this page. Another extension could, with a file of
// its own, so a new key always takes a click on Allow.

import { isNetworkFileUrl, locationFsPath } from '../file-locations.js';
import { parseRemoteConfig, type RemoteConfigFile } from '../remote-protocol.js';
import { isFileSchemeAccessAllowed, renderFileAccessBanner } from './file-access.js';
import { readRemoteSettings, type RemoteStatus } from './remote-settings.js';
import { describeError } from './script-store.js';
import { allowRemoteControl, wakeRemoteControl } from './worker-client.js';

const byId = (id: string): HTMLElement => document.getElementById(id)!;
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
    } else say(`Could not read sm-dev's settings file ${locationFsPath(url)}`, true);
    return null;
  }
  const config = parseRemoteConfig(text);
  if (!config) say(`The file ${locationFsPath(url)} does not have sm-dev's remote control settings`, true);
  return config;
}

// Whether it connected, having said so or why not.
function showResult(result: RemoteStatus): boolean {
  if (result.state === 'connected') {
    say('SourceMonkey is connected to sm-dev. You can close this tab.');
    return true;
  }
  say(result.problem ?? 'sm-dev\'s remote control server is not running. Run the sm-dev command again.', true);
  return false;
}

// Not the only tab of its window: closing that one would close the
// window, and could quit the browser that sm-dev just connected to.
async function closeTab(): Promise<void> {
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id === undefined) return;
  const inWindow = await chrome.tabs.query({ windowId: tab.windowId });
  if (inWindow.length > 1) await chrome.tabs.remove(tab.id);
}

async function open(): Promise<void> {
  const url = params.get('config') ?? '';
  if (!/^file:\/\/\//i.test(url) || isNetworkFileUrl(url)) {
    say('This page is opened by the sm-dev command. To connect, run: sm-dev remote connect', true);
    return;
  }
  const settings = await readRemoteSettings();
  const wanted = params.get('browser');
  if (wanted !== null && settings?.id !== wanted) {
    say('sm-dev is looking for SourceMonkey in another browser or browser profile. Switch to that one, then run the sm-dev command again.', true);
    return;
  }
  const config = await readConfig(url);
  if (!config) return;
  if (settings?.key === config.key) {
    say('Connecting to sm-dev…');
    if (showResult(await wakeRemoteControl(config.key, config.port))) await closeTab();
    return;
  }
  byId('config').textContent = locationFsPath(url);
  byId('port').textContent = String(config.port);
  byId('ask').hidden = false;
  byId('cancel').addEventListener('click', () => {
    byId('ask').hidden = true;
    say('Remote control was not allowed. You can close this tab.');
  });
  byId('allow').addEventListener('click', () => {
    byId('ask').hidden = true;
    say('Connecting to sm-dev…');
    allowRemoteControl(config.key, config.port).then(showResult).catch(failed);
  });
}

function failed(err: unknown): void {
  console.info('[SourceMonkey] remote control:', describeError(err));
  say(describeError(err), true);
}

open().catch(failed);
