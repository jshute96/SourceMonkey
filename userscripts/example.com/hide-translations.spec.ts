// Tests for hide-translations.user.js.
//
// Loads the live example.com page with the browser's language list
// set to English, French (a language the page has a copy in) or German
// (one it doesn't), and checks which paragraph the script leaves. No
// login needed.
//
//     pnpm exec playwright test userscripts/example.com/hide-translations.spec.ts

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { test, expect } from '../../lib/harness/index.js';

const SCRIPT_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'hide-translations.user.js');

// Each browser language list, and the paragraph the page should keep:
// the copy in the first matching language, or English when none match.
const CASES = [
  { languages: ['en-US', 'en'], kept: 'en', text: /^This domain is for use/ },
  { languages: ['fr-FR', 'fr'], kept: 'fr', text: /^L’usage de ce domaine/ },
  { languages: ['de-DE', 'de'], kept: 'en', text: /^This domain is for use/ },
];

for (const { languages, kept, text } of CASES) {
  test(`keeps only the ${kept} paragraph for browser languages ${languages.join(', ')}`, async ({ page, loadUserscript, reports }) => {
    // The page's s.js picks its copy from navigator.languages, so set
    // that before any of the page's code runs.
    await page.addInitScript((langs) => {
      Object.defineProperty(navigator, 'languages', { get: () => langs });
    }, languages);

    await loadUserscript(SCRIPT_PATH);
    await page.goto('https://example.com/');
    await reports.waitForStart();

    const paragraphs = page.locator('body > p');
    await expect(paragraphs).toHaveCount(1);
    await expect(paragraphs).toHaveAttribute('lang', kept);
    await expect(paragraphs).toHaveText(text);
    await expect(page.locator('body > a', { hasText: 'Learn more' })).toBeVisible();
    expect(reports.errors()).toEqual([]);
  });
}
