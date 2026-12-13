// ==UserScript==
// @name         example.com: Error buttons
// @namespace    https://github.com/jshute96/SourceMonkey
// @version      1.1.6
// @description  Adds "Error" buttons that throw when clicked (one from the script body, one from @require'd code), and a "Warning" button that makes the manager log a warning.
// @author       Jeff Shute <jshute@gmail.com>
// @license      MIT
// @match        https://example.com/*
// @match        http://example.com/*
// @run-at       document-idle
// @grant        GM_download
// @inject-into  page
// @noframes
// @icon         https://jshute96.github.io/SourceMonkey/userscripts/example.com/example-icon.png
// @require      https://jshute96.github.io/SourceMonkey/userscripts/example.com/installed-list.js
// @require      https://jshute96.github.io/SourceMonkey/userscripts/example.com/error-thrower.js
// ==/UserScript==

(function () {
  'use strict';

  const TAG = '[error button]';
  const BUTTON_ID = 'sm-example-error-button';
  const REQUIRE_BUTTON_ID = 'sm-example-error-from-require-button';
  const WARNING_BUTTON_ID = 'sm-example-warning-button';

  console.log(TAG, 'init');

  if (document.getElementById(BUTTON_ID)) {
    console.log(TAG, 'buttons already present, skipping');
    return;
  }

  // Throws from the script body — the top stack frames should name
  // this .user.js file. One function deep on purpose: throwing
  // straight from the handler gives a single frame, which doesn't
  // show whether intra-script frames survive the way
  // error-thrower.js does for @require'd code.
  function throwFromScriptBody(detail) {
    throw new Error(`error-buttons.user.js: intentional failure from the script body (${detail})`);
  }

  const button = document.createElement('button');
  button.id = BUTTON_ID;
  button.type = 'button';
  button.textContent = 'Error';
  button.addEventListener('click', () => {
    console.log(TAG, 'clicked — about to throw from the script body');
    throwFromScriptBody('clicked');
  });

  // Throws from @require'd library code instead — the interesting
  // case for stack traces. If the manager concatenates requires into
  // the script's own injected source, the top frames should still name
  // error-thrower.js at its own line numbers rather than an offset
  // into the combined source. See error-thrower.js.
  const requireButton = document.createElement('button');
  requireButton.id = REQUIRE_BUTTON_ID;
  requireButton.type = 'button';
  requireButton.textContent = 'Error from @require';
  requireButton.addEventListener('click', () => {
    console.log(TAG, 'clicked — about to throw from @require\'d code');
    smExampleThrowFromRequire('clicked');
  });

  // Logs a warning without throwing. A script can't emit a warning
  // directly (SourceMonkey doesn't capture console.warn), so this uses
  // a download SourceMonkey refuses: a file:// URL fails with
  // not_permitted, which it logs as a warning from this tab, and the
  // script then shows as Warning there.
  const warningButton = document.createElement('button');
  warningButton.id = WARNING_BUTTON_ID;
  warningButton.type = 'button';
  warningButton.textContent = 'Warning';
  warningButton.addEventListener('click', () => {
    console.log(TAG, 'clicked — about to log a warning');
    GM_download({
      url: 'file:///sm-example-warning-button.txt',
      name: 'sm-example-warning-button.txt',
      onload: () => console.log(TAG, 'download unexpectedly succeeded'),
      onerror: (e) => console.log(TAG, 'warning logged (download refused):', e && e.error),
    });
  });

  smExampleAddInstalledScript(
    'error-buttons.user.js',
    'adds ', button, ' ', requireButton, ' ', warningButton,
    ' buttons',
  );

  console.log(TAG, 'ready');
})();
