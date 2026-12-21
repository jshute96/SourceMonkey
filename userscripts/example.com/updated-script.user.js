// ==UserScript==
// @name         example.com: Updated script
// @namespace    https://github.com/jshute96/SourceMonkey
// @version      1.0.8
// @description  Bullet text includes a version constant so manual edits to the source file are visible on reload.
// @author       Jeff Shute <jshute@gmail.com>
// @license      MIT
// @match        https://example.com/*
// @match        http://example.com/*
// @run-at       document-idle
// @grant        GM_info
// @noframes
// @icon         https://jshute96.github.io/SourceMonkey/userscripts/example.com/example-icon.png
// @require      https://jshute96.github.io/SourceMonkey/userscripts/example.com/installed-list.js
// ==/UserScript==

(function () {
  'use strict';

  // Edit this and reload the page. If the bullet under "Installed
  // userscripts" updates to match, the new script body is being
  // picked up. If it doesn't, the install is stale (raw install
  // instead of pointer install, or browser cache, etc.).
  const VERSION_LABEL = 'V10';

  const TAG = '[updated]';
  const version = GM_info.script.version;
  console.log(TAG, `init: version ${version}, label ${VERSION_LABEL}`);

  smExampleAddInstalledScript(
    'updated-script.user.js',
    `shows running version: ${version}, label: ${VERSION_LABEL}`,
  );

  console.log(TAG, 'ready');
})();
