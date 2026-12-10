// install-in-Tampermonkey's convert-to-file-pointer.py: the header-only
// script it makes, which loads the local file with @require.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONVERT = fileURLToPath(new URL('../../skills/install-in-Tampermonkey/scripts/convert-to-file-pointer.py', import.meta.url));

// Runs the converter from the script's folder, on a relative path.
function convert(t, text) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'file-pointer-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (text !== null) fs.writeFileSync(path.join(dir, 'a.user.js'), text);
  const result = spawnSync('python3', [CONVERT, 'a.user.js'], { cwd: dir, encoding: 'utf8' });
  return { ...result, file: path.join(dir, 'a.user.js') };
}

test('keeps the header, marks the name, and requires the local file last', (t) => {
  const { status, stdout, file } = convert(t, `// a comment above
// ==UserScript==
// @name         My Script
// @name:fr      Mon script
// @match        https://example.com/*
// @require      https://example.com/lib.js
// @updateURL    https://example.com/a.meta.js
// @downloadURL  https://example.com/a.user.js
// @grant        GM_getValue
// ==/UserScript==
console.log('body');
`);
  assert.equal(status, 0);
  assert.equal(stdout, `// ==UserScript==
// @name         My Script (from local file)
// @name:fr      Mon script
// @match        https://example.com/*
// @require      https://example.com/lib.js
// @grant        GM_getValue
// @require      file://${file}
// ==/UserScript==
`);
});

test('refuses a script it cannot convert, and prints nothing to install', (t) => {
  const cases = [
    ["console.log('no header');\n", /did not find a complete UserScript header block/],
    ['// ==UserScript==\n// @name A\n', /did not find a complete UserScript header block/],
    ['// ==UserScript==\n// @match https://example.com/*\n// ==/UserScript==\n', /did not find @name in header/],
    [null, /not a file/],
  ];
  for (const [text, message] of cases) {
    const { status, stdout, stderr } = convert(t, text);
    assert.notEqual(status, 0);
    assert.equal(stdout, '');
    assert.match(stderr, message);
  }
});
