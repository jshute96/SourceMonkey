// `screenshot` in a background tab of a browser a person uses, where the
// tab is hidden and draws no frames. The browser is headed, since a
// headless one draws its hidden tabs, on Chromium's display layer that
// needs no display (`--ozone-platform=headless`, Linux only).

import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { chromium, expect, test } from '@playwright/test';
import { pickedPort } from '../../lib/harness/extension-launch.js';
import { playwrightBrowsersDir } from '../fixtures/playwright-browsers.js';
import { removeDir } from '../fixtures/remove-dir.js';

const CLI = fileURLToPath(new URL('../../lib/harness/cli.js', import.meta.url));

test.skip(process.platform !== 'linux', 'The browser needs a display layer that only Linux has');

let dir: string;
let endpoint: string;
let browser: ChildProcess;

test.beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'sm-dev-background-'));
  const profile = path.join(dir, 'profile');
  browser = spawn(chromium.executablePath(), [
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--password-store=basic',
    '--ozone-platform=headless', '--ozone-override-screen-size=1280,900', '--window-size=1200,800', 'about:blank',
  ], { stdio: 'ignore' });
  endpoint = `http://127.0.0.1:${await pickedPort(profile)}`;
});

test.afterEach(async () => {
  await cli('stop', '--all');
  const gone = new Promise((resolve) => { browser.once('exit', resolve); });
  browser.kill();
  await gone;
  await removeDir(dir);
});

function cli(...args: string[]): Promise<{ code: number | null; out: string }> {
  const env = {
    ...process.env, SM_DEV_RUNS_DIR: dir, SM_DEV_LOGS_DIR: dir, SM_DEV_BROWSER: endpoint,
    XDG_CACHE_HOME: path.join(dir, 'cache'), PLAYWRIGHT_BROWSERS_PATH: playwrightBrowsersDir(),
  };
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [CLI, '--existing-browser', ...args], { env, timeout: 60_000 }, (_err, stdout, stderr) => {
      resolve({ code: child.exitCode, out: stdout + stderr });
    });
    child.stdin?.end();
  });
}

// A PNG's size, from its header.
function pngSize(file: string): [number, number] {
  const bytes = readFileSync(file);
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

// A PNG's color at a pixel, read by a browser page.
async function pixel(file: string, x: number, y: number): Promise<string> {
  const headless = await chromium.launch();
  try {
    const page = await headless.newPage();
    return await page.evaluate(async ({ src, x, y }) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      context.drawImage(image, 0, 0);
      return [...context.getImageData(x, y, 1, 1).data.slice(0, 3)].join();
    }, { src: `data:image/png;base64,${readFileSync(file).toString('base64')}`, x, y });
  } finally {
    await headless.close();
  }
}

// Starts a run with `body` as its page in T1, behind another tab.
async function openBehind(body: string): Promise<void> {
  const html = path.join(dir, 'page.html');
  writeFileSync(html, `<!DOCTYPE html>${body}`);
  expect((await cli('manager', 'install')).code).toBe(0);
  expect((await cli('start', '--detach', pathToFileURL(html).href)).code).toBe(0);
  expect((await cli('newtab', 'about:blank')).code).toBe(0);
  expect((await cli('focus', 'T2')).code).toBe(0);
}

async function inPage(expression: string): Promise<string> {
  return (await cli('eval', '--page', '--tab', 'T1', expression)).out.trim();
}

// Screenshots T1, and gives the image's size.
async function shot(name: string, ...args: string[]): Promise<[number, number]> {
  const file = path.join(dir, name);
  const { code, out } = await cli('screenshot', file, '--tab', 'T1', ...args);
  expect(out).toContain('Wrote ');
  expect(code).toBe(0);
  return pngSize(file);
}

test('screenshot works in a background tab, which stays hidden', async () => {
  test.setTimeout(120_000);
  await openBehind(`<body style="margin: 0; height: 3000px">
    <div id="low" style="position: absolute; top: 2000px; width: 120px; height: 40px; background: red"></div>
    <div id="tall" style="width: 50px; height: 1500px; background: blue"></div>
    <script>
      window.seen = [];
      const shown = () => window.seen.push(document.visibilityState);
      shown();
      document.addEventListener('visibilitychange', shown);
    </script>`);
  const before = await inPage('window.seen.join()');
  expect(before).toMatch(/hidden"?$/);
  expect((await shot('view.png'))[1]).toBeLessThan(1000);
  expect((await shot('full.png', '--full'))[1]).toBe(3000);
  // Off the window, and taller than it.
  expect(await shot('low.png', '--selector', '#low')).toEqual([120, 40]);
  expect(await shot('tall.png', '--selector', '#tall')).toEqual([50, 1500]);
  expect(await inPage('window.seen.join()')).toBe(before);
});

test('an element screenshot in a background tab waits, scrolls and measures as in a front one', async () => {
  test.setTimeout(120_000);
  await openBehind(`<body style="margin: 0; height: 3000px">
    <div id="seen" style="position: absolute; left: 10.4px; top: 500px; width: 100.5px; height: 40.5px; background: red"></div>
    <div id="none" style="display: none; width: 30px; height: 20px"></div>
    <div id="panel" style="width: 200px; height: 300px; overflow: auto">
      <div id="big" style="width: 900px; height: 2000px; background: linear-gradient(lime 0 20px, blue 20px)"></div>
    </div>
    <iframe style="position: absolute; left: 400px; top: 0; border: 0; width: 160px; height: 90px"
      srcdoc="<body style='margin: 0; height: 900px'><p id=inner style='margin: 400px 0 0; width: 70px; height: 30px; background: red'>"></iframe>
    <script>
      // As a script that keeps the page from pausing does.
      Object.defineProperty(document, 'visibilityState', { get: () => 'visible' });
      window.scrolls = 0;
      addEventListener('scroll', () => window.scrolls++, true);
    </script>`);
  // Already in view, so nothing scrolls. Its fractional edges are kept.
  expect(await shot('seen.png', '--selector', '#seen')).toEqual([101, 41]);
  expect(await inPage('scrollY + window.scrolls')).toBe('0');

  // Larger than its panel, which is scrolled to the far corner.
  await inPage('document.querySelector("#panel").scrollTo(9999, 9999)');
  await shot('big.png', '--selector', '#big');
  expect(await inPage('document.querySelector("#panel").scrollTop + document.querySelector("#panel").scrollLeft')).toBe('0');
  expect(await pixel(path.join(dir, 'big.png'), 5, 5)).toBe('0,255,0');

  expect(await shot('frame.png', '--frame', 'F1')).toEqual([160, 90]);
  expect(await shot('inner.png', '--frame', 'F1', '--selector', '#inner')).toEqual([70, 30]);

  const none = await cli('screenshot', path.join(dir, 'none.png'), '--tab', 'T1', '--selector', '#none', '--timeout-seconds', '2');
  expect(none.out).toContain('The element stayed hidden (or zero-size) for 2 seconds');
  await inPage('void setTimeout(() => { document.querySelector("#none").style.display = "block"; }, 1500)');
  expect(await shot('late.png', '--selector', '#none')).toEqual([30, 20]);
});
