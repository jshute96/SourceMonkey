// ==UserScript==
// @name         example.com: Run from context menu
// @namespace    https://github.com/jshute96/SourceMonkey
// @version      1.0.2
// @description  Runs only when chosen from the right-click menu, and shows how many times it has run on the page.
// @author       Jeff Shute <jshute@gmail.com>
// @license      MIT
// @match        https://example.com/*
// @match        http://example.com/*
// @run-at       context-menu
// @noframes
// @icon         https://jshute96.github.io/SourceMonkey/userscripts/example.com/example-icon.png
// @require      https://jshute96.github.io/SourceMonkey/userscripts/example.com/installed-list.js
// ==/UserScript==

(function () {
  'use strict';

  const TAG = '[run from menu]';
  const FILENAME = 'run-at-context-menu.user.js';
  const COUNT_ID = 'sm-example-run-at-context-menu-count';

  console.log(TAG, 'init');

  // Each run is a fresh execution, so the run count lives in the page.
  let count = document.getElementById(COUNT_ID);
  if (!count) {
    count = document.createElement('span');
    count.id = COUNT_ID;
    count.dataset.runs = '0';
    smExampleAddInstalledScript(FILENAME, count);
  }

  const runs = Number(count.dataset.runs) + 1;
  count.dataset.runs = String(runs);
  count.textContent = `ran from context menu ${runs} ${runs === 1 ? 'time' : 'times'}`;
  console.log(TAG, `run ${runs}`);
})();
