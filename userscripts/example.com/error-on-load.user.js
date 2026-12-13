// ==UserScript==
// @name         example.com: Error on load
// @namespace    https://github.com/jshute96/SourceMonkey
// @version      1.0.5
// @description  Throws an unhandled error during initial injection.
// @author       Jeff Shute <jshute@gmail.com>
// @license      MIT
// @match        https://example.com/*
// @match        http://example.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// @icon         https://jshute96.github.io/SourceMonkey/userscripts/example.com/example-icon.png
// @require      https://jshute96.github.io/SourceMonkey/userscripts/example.com/installed-list.js
// ==/UserScript==

(function () {
  'use strict';

  const TAG = '[error load]';
  console.log(TAG, 'init');

  smExampleAddInstalledScript('error-on-load.user.js', 'throws during init');

  throw new Error('error-on-load: intentional failure during init');
})();
