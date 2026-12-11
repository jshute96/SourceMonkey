// Runs part of the tests, for a GitHub Actions run started by hand with
// `tests`, `grep` or `repeat` (.github/workflows/tests.yml, described in
// docs/testing.md). It expects the build to be done. It fails when a file
// or pattern picks no test, so a mistake in one doesn't look like a pass.
//
// The choices come from the environment, so no shell has to read them.
// Shells differ between the systems.
// - SUITE: all, unit, e2e or sm-dev. Not used when TESTS is given.
// - TESTS: test files or directories, separated by spaces. A spec file can
//   name the line a test starts on (`tests/e2e/popup.spec.ts:<line>`).
// - GREP: a regular expression. Only tests whose names match it run.
// - REPEAT: how many times to run each test.
// - PLAYWRIGHT_FLAGS: more flags for Playwright, separated by spaces.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const PROJECTS = { e2e: 'sourcemonkey', 'sm-dev': 'sm-dev' };
const PLAYWRIGHT = createRequire(import.meta.url).resolve('@playwright/test/cli');
const LINE = /(:\d+)+$/;

const words = (text) => (text ?? '').split(/\s+/).filter(Boolean);
const suite = process.env.SUITE || 'all';
const grep = process.env.GREP ?? '';
const repeat = Number(process.env.REPEAT || 1);

function stop(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

if (!Number.isInteger(repeat) || repeat < 1) stop(`The repeat count must be a whole number above 0, not ${process.env.REPEAT}`);
if (suite !== 'all' && suite !== 'unit' && !(suite in PROJECTS)) stop(`There is no test suite named ${suite}`);

// From the repo's root, with `/` on every system.
const picked = words(process.env.TESTS).map((given) => {
  const line = LINE.exec(given)?.[0] ?? '';
  const file = path.relative(process.cwd(), path.resolve(given.replace(LINE, ''))).replaceAll('\\', '/');
  if (!existsSync(file)) stop(`There is no test file ${given}`);
  const unit = `${file}/`.startsWith('tests/unit/');
  if (unit && line) stop(`A unit test can't be picked by line (${given}). Use grep to pick it by name.`);
  return { unit, arg: unit && statSync(file).isDirectory() ? `${file}/**/*.test.mjs` : file + line };
});
const specs = picked.filter((p) => !p.unit).map((p) => p.arg);
const unitFiles = picked.length ? picked.filter((p) => p.unit).map((p) => p.arg)
  : ['all', 'unit'].includes(suite) ? ['tests/unit/**/*.test.mjs'] : [];
const suites = picked.length ? (specs.length ? Object.keys(PROJECTS) : [])
  : Object.keys(PROJECTS).filter((name) => suite === 'all' || suite === name);
const projectFlags = suites.map((name) => `--project=${PROJECTS[name]}`);
const grepFlags = grep ? [`--grep=${grep}`] : [];

/** Runs Node with `args`, showing its output. True when it succeeded. */
function node(args) {
  console.log(`$ node ${args.join(' ')}`);
  return spawnSync(process.execPath, args, { stdio: 'inherit' }).status === 0;
}

/** Whether Playwright finds a test for `args`. Stops on any other error. */
function playwrightFinds(args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [PLAYWRIGHT, 'test', '--list', '--reporter=list', ...projectFlags, ...args], { encoding: 'utf8' });
  if (status === 0) return true;
  if (`${stdout}${stderr}`.includes('No tests found')) return false;
  return stop(`Playwright couldn't list the tests:\n${stdout}${stderr}`);
}

for (const spec of specs) {
  if (playwrightFinds([spec])) continue;
  stop(LINE.test(spec) ? `No e2e or sm-dev test starts at ${spec}. Give the line its \`test(\` is on.` : `There are no unit, e2e or sm-dev tests in ${spec}`);
}

/**
 * Runs the unit tests once, and counts them. With a name pattern, Node
 * reports a file with no matching test as a test that passed, named for
 * the file, so those aren't counted.
 */
function runUnitTests() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sm-ci-tests-'));
  const results = path.join(dir, 'results.tap');
  try {
    const ok = node([
      '--test', '--test-timeout=120000',
      '--test-reporter=spec', '--test-reporter-destination=stdout',
      '--test-reporter=tap', `--test-reporter-destination=${results}`,
      ...(grep ? [`--test-name-pattern=${grep}`] : []), ...unitFiles,
    ]);
    const names = [...readFileSync(results, 'utf8').matchAll(/^\s*(?:not )?ok \d+ - (.*)$/gm)].map((m) => m[1]);
    return { ok, count: names.filter((name) => !name.endsWith('.test.mjs')).length };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

let passed = true;
let found = false;
if (unitFiles.length) {
  for (let i = 0; i < repeat; i++) {
    const { ok, count } = runUnitTests();
    passed = ok && passed;
    found ||= count > 0;
    if (!count) break;
  }
}
// Playwright fails when it finds none, which is no mistake when the pattern
// matched a unit test.
if (suites.length && playwrightFinds([...grepFlags, ...specs])) {
  found = true;
  passed = node([
    PLAYWRIGHT, 'test', ...projectFlags, ...words(process.env.PLAYWRIGHT_FLAGS),
    '--output=test-results/selected', `--repeat-each=${repeat}`, ...grepFlags, ...specs,
  ]) && passed;
}
if (!found) stop(`No test matches ${grep || 'what was picked'}`);
process.exitCode = passed ? 0 : 1;
