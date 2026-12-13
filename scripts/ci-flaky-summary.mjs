// Lists the tests that passed only on their retry, from the JSON reports
// the GitHub Actions run's browser suites write, on the run's summary page.
//
// - Usage: node scripts/ci-flaky-summary.mjs <reports folder>
// - Each `*.json` file in the folder is a Playwright JSON report.
// - The list goes to $GITHUB_STEP_SUMMARY when that is set, and to stdout.
// - Nothing is written when no test was flaky, or the folder is missing.
// - A report that can't be read is named in the list, and the rest are
//   still read.
// - A test flaky in more than one repeat is listed once.

import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('Usage: node scripts/ci-flaky-summary.mjs <reports folder>');
  process.exit(2);
}

// "tests/e2e/popup.spec.ts:338 › toolbar popup › a row ... (sourcemonkey)"
// The report's top-level suites are its files, whose titles are paths
// (with backslashes on Windows), and are left out of the names.
function flakyIn(suite, titles, found, top) {
  const here = !top && suite.title ? [...titles, suite.title] : titles;
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) {
      if (test.status !== 'flaky') continue;
      const name = [...here, spec.title].join(' › ');
      found.add(`${spec.file}:${spec.line} › ${name} (${test.projectName})`);
    }
  }
  for (const child of suite.suites ?? []) flakyIn(child, here, found, false);
}

const found = new Set();
const unread = [];
if (existsSync(dir)) {
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    let report;
    try {
      report = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
    } catch (err) {
      unread.push(`- The report ${file} could not be read: ${err.message}`);
      continue;
    }
    for (const suite of report.suites ?? []) flakyIn(suite, [], found, true);
  }
}
if (found.size > 0 || unread.length > 0) {
  const list = [...[...found].map((f) => `- ${f}`), ...unread];
  const text = `### Flaky tests\n\nThese passed only on their retry:\n\n${list.join('\n')}\n`;
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}
