// The page about a new install or an update (src/welcome.html).
// welcome-form.ts picks which of the two it shows.

import { isCollectionEnabled } from './copy-rivals.js';
import { openNamedTab, namedPageUrl, wireOpenButton } from './page-links.js';
import { SCRIPTS_OFF_HEADING, TURN_OFF_ALL_TITLE, TURN_ON_ALL_TITLE } from './popup-view.js';
import { describeError, getCollections } from './script-store.js';
import { readScriptsOn, SCRIPTS_ON_KEY } from './scripts-switch.js';
import { touchesStructuralRows } from './structural-keys.js';
import { onReturnToPage, probeUserScriptsApi, renderUserScriptsBanner } from './user-scripts-access.js';
import { setScriptsOn, syncAfterUserScriptsAllowed } from './worker-client.js';

const byId = (id: string): HTMLElement => document.getElementById(id)!;
const updated = new URLSearchParams(location.search).has('updated');

// ---------- The scripts switch ----------

const toggle = byId('scripts-toggle') as HTMLButtonElement;
const switchText = byId('scripts-state-text');
let scriptsOn = true;

async function paintSwitch(): Promise<void> {
  try {
    scriptsOn = await readScriptsOn();
  } catch (err) {
    console.info('[SourceMonkey] could not read the global switch:', describeError(err));
    switchText.textContent = 'Could not read whether script injection is on.';
    toggle.hidden = true;
    return;
  }
  byId('scripts-state').classList.toggle('off', !scriptsOn);
  switchText.textContent = scriptsOn ? 'Script injection is on.' : SCRIPTS_OFF_HEADING;
  toggle.textContent = scriptsOn ? 'Turn off' : 'Turn on';
  toggle.title = scriptsOn ? TURN_OFF_ALL_TITLE : TURN_ON_ALL_TITLE;
  toggle.disabled = false;
  toggle.hidden = false;
}

toggle.addEventListener('click', () => {
  setScriptsOn(!scriptsOn).catch((err: unknown) => {
    console.info('[SourceMonkey] could not change the global switch:', describeError(err));
    return paintSwitch();
  });
});

// ---------- The installed scripts ----------

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

let scriptCount = 0;

async function paintCount(): Promise<void> {
  const text = byId('script-count');
  try {
    const collections = await getCollections();
    scriptCount = collections.reduce((sum, c) => sum + c.scriptIds.length, 0);
    text.textContent = scriptCount === 0
      ? 'No scripts are installed.'
      : `${count(scriptCount, 'script')} in ${count(collections.length, 'collection')}.`;
    // The switch above doesn't turn these on.
    if (scriptCount > 0 && !collections.some(isCollectionEnabled)) {
      text.textContent += collections.length === 1 ? ' The collection is off.' : ' All collections are off.';
    }
  } catch (err) {
    console.info('[SourceMonkey] could not read the collections:', describeError(err));
    text.textContent = 'Could not read the installed scripts.';
  }
}

wireOpenButton(byId('open-collections'), namedPageUrl('collections'), () => openNamedTab('collections'));

// ---------- "Allow User Scripts" ----------
//
// Only on the update form, and only when there are scripts it stops. After
// an install, the collections page has the banner, beside the one about
// file access.

// The last probe's answer, null before the first.
let userScriptsUsable: boolean | null = null;

async function checkUserScripts(): Promise<void> {
  const state = await probeUserScriptsApi();
  const wasUsable = userScriptsUsable;
  userScriptsUsable = state.usable;
  const slot = byId('user-scripts-off');
  slot.hidden = state.usable || scriptCount === 0;
  // Drawn once, so a recheck doesn't replace a link being clicked.
  if (!state.usable && !slot.firstChild) slot.append(renderUserScriptsBanner(state.error));
  // As on the collections page: nothing else would tell the worker.
  if (state.usable && wasUsable === false) await syncAfterUserScriptsAllowed();
}

// ---------- Drawing ----------

function check(): void {
  if (!updated) return;
  checkUserScripts().catch((err: unknown) => {
    console.info('[SourceMonkey] user scripts recheck failed:', describeError(err));
  });
}

void paintSwitch();
void paintCount().then(check);
if (updated) onReturnToPage(check);

// A refresh writes many rows, one after another.
let countTimer: ReturnType<typeof setTimeout> | null = null;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (SCRIPTS_ON_KEY in changes) void paintSwitch();
  if (touchesStructuralRows(Object.keys(changes))) {
    countTimer ??= setTimeout(() => {
      countTimer = null;
      void paintCount().then(check);
    }, 100);
  }
});

// ---------- Removing ----------

byId('remove').addEventListener('click', () => void removeExtension());

async function removeExtension(): Promise<void> {
  const problem = byId('remove-problem');
  problem.hidden = true;
  try {
    // Chrome shows its own confirmation. This page closes if it's accepted.
    await chrome.management.uninstallSelf({ showConfirmDialog: true });
  } catch (err) {
    // Chrome tells these apart only by its message, which is always in
    // English.
    const message = describeError(err);
    if (/canceled by user/i.test(message)) return;
    console.info('[SourceMonkey] not removed:', message);
    problem.textContent = /cannot be modified by user/i.test(message)
      ? 'Chrome did not allow SourceMonkey to be removed. '
        + 'An administrator or another program set a policy that blocks uninstall.'
      : `Chrome could not remove SourceMonkey: ${message}`;
    problem.hidden = false;
  }
}
