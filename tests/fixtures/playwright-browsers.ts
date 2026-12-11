// Where Playwright keeps its browsers, for a test that gives sm-dev an
// environment of its own: Playwright can look for them under a folder
// the test replaces, such as $XDG_CACHE_HOME.

import { chromium } from '@playwright/test';
import path from 'node:path';

/**
 * A value for PLAYWRIGHT_BROWSERS_PATH: the folder that holds the
 * `chromium-<build>` one. How far down the program is from there varies
 * by system, since on macOS it's inside an app.
 */
export function playwrightBrowsersDir(): string {
  let dir = chromium.executablePath();
  while (!/^chromium-\d+$/.test(path.basename(dir))) {
    const up = path.dirname(dir);
    if (up === dir) throw new Error(`No chromium-<build> folder in ${chromium.executablePath()}`);
    dir = up;
  }
  return path.dirname(dir);
}
