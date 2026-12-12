// The temp folder for test runs: `sm-tests` in the system's temp
// folder (`sm-tests-<user>` on Linux, whose `/tmp` all users share). `useTestTmpdir` points TMPDIR (TEMP and TMP on Windows) there,
// so the temp files of the tests, and of the browsers and sm-dev runs
// they start, land there instead of loose in the system's temp folder.
//
// Browsers leave files in their temp folder. A Chromium that is killed,
// or that crashes, leaves its `org.chromium.Chromium.*` folder (its
// singleton socket). scripts/clean-stale-test-profiles.mjs deletes what
// is left here.
//
// playwright.config.ts calls `useTestTmpdir`, and the unit tests load
// scripts/use-test-tmpdir.mjs with `--import`, so the processes they
// spawn take the setting too.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The system's temp folder. A process that inherited the test folder
// finds the system's in SM_SYSTEM_TMPDIR, which `useTestTmpdir` sets.
const systemTmp = process.env.SM_SYSTEM_TMPDIR || os.tmpdir();

/** The system's temp folder, before `useTestTmpdir` changed TMPDIR. */
export const SYSTEM_TMPDIR = systemTmp;

// The longest path the test temp folder can have, as for MAX_TEMP_LENGTH
// in src/harness/extension-launch.ts.
// - Chromium puts its singleton socket in a folder in its temp folder.
//   The OS limits a Unix socket's path to 104 bytes on macOS (108 on
//   Linux), with the closing null byte, and Chromium fails to start when
//   the path is longer.
// - macOS's temp folder is long, so the tests stay in it when this one
//   would be too long.
const MAX_LENGTH = 103 - '/org.chromium.Chromium.XXXXXX/SingletonSocket'.length;

// The user's name, as a file name. macOS and Windows give each user a
// temp folder of their own, so the name is needed only elsewhere.
function user() {
  let name;
  try {
    name = os.userInfo().username;
  } catch {
    name = process.env.USER ?? process.env.USERNAME;
  }
  return name ? name.replace(/[^\w.-]/g, '_') : 'user';
}

const shared = process.platform !== 'darwin' && process.platform !== 'win32';
const candidate = path.join(systemTmp, shared ? `sm-tests-${user()}` : 'sm-tests');

/** The test temp folder, or null when its path would be too long. */
export const TEST_TMPDIR = process.platform === 'win32' || candidate.length <= MAX_LENGTH ? candidate : null;

/** Points this process's temp folder, and its children's, at `TEST_TMPDIR`. */
export function useTestTmpdir() {
  if (!TEST_TMPDIR) return;
  fs.mkdirSync(TEST_TMPDIR, { recursive: true });
  process.env.SM_SYSTEM_TMPDIR = systemTmp;
  process.env.TMPDIR = TEST_TMPDIR;
  process.env.TEMP = TEST_TMPDIR;
  process.env.TMP = TEST_TMPDIR;
}
