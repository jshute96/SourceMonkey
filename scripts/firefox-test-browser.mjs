// The Firefox the tests run in: a release build of a fixed version,
// downloaded once per machine and never the person's own Firefox.
//
// The copy's automation code (WebDriver BiDi, in JavaScript) is patched. It
// leaves out extension pages, until it has full support for them
// (https://bugzilla.mozilla.org/show_bug.cgi?id=1755014), and some tabs
// that an extension opens. The patches turn off those checks, so tests
// can drive SourceMonkey's own pages. Nothing that runs web pages or
// extensions changes. See docs/firefox.md#testing.
//
// Run directly, this downloads and patches the browser if need be.

import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TEST_FIREFOX_VERSION = '162.0.2';

const CACHE = path.join(os.homedir(), '.cache', 'sourcemonkey-test-firefox');
const INSTALLED = path.join(CACHE, `${TEST_FIREFOX_VERSION}-${process.platform}`);
// Written last, naming the executable, so an interrupted download is
// never taken for a finished one.
const READY = path.join(INSTALLED, 'ready.json');

// Each is replaced by code of the same length, as the archive (omni.ja)
// holds its files uncompressed and an index of where each one starts.
const PATCHES = [
  { find: '!isExtensionContext(browsingContext)', put: 'true' },
  { find: 'browsingContext.currentRemoteType === "extension"', put: 'false' },
  { find: '!supportsPrivilegedScope', put: 'false' },
  // A tab an extension opens changes process before Firefox reports it,
  // and is then taken for one it has reported already. The launcher
  // drops the repeats this lets through (tests/fixtures/firefox-launch.ts).
  {
    find: 'if (why === "replace") {\n        return;\n      }\n\n      // TODO: Bug 1852941. We should also filter out events',
    put: '// TODO: Bug 1852941. We should also filter out events',
    atEnd: true,
  },
];

/** The browser's executable, or null when it isn't downloaded yet. */
export async function testFirefoxPath() {
  if (!existsSync(READY)) return null;
  const ready = JSON.parse(await readFile(READY, 'utf8'));
  // A copy made before a change to PATCHES is made again.
  if (ready.patches !== JSON.stringify(PATCHES)) return null;
  return path.join(INSTALLED, ready.executable);
}

export async function ensureTestFirefox() {
  const have = await testFirefoxPath();
  if (have) return have;
  const { Browser, detectBrowserPlatform, install } = await import('@puppeteer/browsers');
  await mkdir(CACHE, { recursive: true });
  const building = path.join(CACHE, `.building-${process.pid}`);
  try {
    console.log(`Downloading Firefox ${TEST_FIREFOX_VERSION} for the tests`);
    const got = await install({
      browser: Browser.FIREFOX,
      buildId: `stable_${TEST_FIREFOX_VERSION}`,
      cacheDir: building,
      platform: detectBrowserPlatform(),
    });
    await patchAutomation(got.executablePath);
    await writeFile(path.join(building, 'ready.json'), JSON.stringify({ executable: path.relative(building, got.executablePath), patches: JSON.stringify(PATCHES) }));
    await rm(INSTALLED, { recursive: true, force: true });
    await rename(building, INSTALLED);
  } finally {
    await rm(building, { recursive: true, force: true });
  }
  return testFirefoxPath();
}

async function patchAutomation(executable) {
  const dir = path.dirname(executable);
  // Beside the executable, or in Resources/ inside a macOS app.
  const archive = [path.join(dir, 'omni.ja'), path.join(dir, '..', 'Resources', 'omni.ja')].find(existsSync);
  if (!archive) throw new Error(`Firefox's omni.ja was not found near ${executable}`);
  // latin1 keeps every byte as it is.
  let text = await readFile(archive, 'latin1');
  for (const { find, put, atEnd } of PATCHES) {
    if (!text.includes(find)) throw new Error(`Firefox ${TEST_FIREFOX_VERSION} has no ${find} to patch. See PATCHES in scripts/firefox-test-browser.mjs`);
    text = text.replaceAll(find, atEnd ? put.padStart(find.length) : put.padEnd(find.length));
  }
  await writeFile(archive, text, 'latin1');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(await ensureTestFirefox());
}
