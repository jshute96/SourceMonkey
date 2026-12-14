// ==UserScript==
// @name        SourceMonkey example: gm-resource: GM_getResourceText / GM_getResourceURL
// @namespace   https://github.com/jshute96/SourceMonkey
// @version     1.0.9
// @description Read prefetched @resource files as text and as URLs.
// @icon        https://jshute96.github.io/SourceMonkey/src/icons/icon-48.png
// @match       https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-resource/gm-resource.html
// @match       *://*/*gm-resource/gm-resource.html
// @match       file:///*/gm-resource/gm-resource.html
// @run-at      document-end
// @resource    styleSheet https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-resource/resource.css
// @resource    config     https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-resource/resource.json
// @resource    logo       https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-resource/logo.svg
// @resource    note       data:text/plain;base64,SGVsbG8gZnJvbSBhIGJhc2U2NCBkYXRhOiBVUkwsIGNhZsOp
// @resource    plainNote  data:text/plain;charset=utf-8,Hello%20from%20a%20plain%20data%3A%20URL%2C%20caf%C3%A9
// @grant       GM_addStyle
// @grant       GM_getResourceText
// @grant       GM_getResourceURL
// ==/UserScript==

(function () {
  'use strict';

  const status = document.getElementById('runStatus');
  const log = document.getElementById('log');
  if (!status || !log) return;

  function append(msg) {
    const li = document.createElement('li');
    li.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
    log.prepend(li);
  }

  document.getElementById('btn-css').addEventListener('click', () => {
    // Pull the bytes back as text and hand them to GM_addStyle.
    const css = GM_getResourceText('styleSheet');
    if (typeof css !== 'string') {
      append('GM_getResourceText("styleSheet") returned undefined');
      return;
    }
    GM_addStyle(css);
    // The CSS rule targets #playground.styled — flip the class so it
    // applies. A second click is a no-op (class already present).
    const pg = document.getElementById('playground');
    if (pg) pg.classList.add('styled');
    append(`GM_getResourceText("styleSheet") -> ${css.length} chars; #playground now .styled`);
  });

  document.getElementById('btn-json').addEventListener('click', () => {
    const text = GM_getResourceText('config');
    if (typeof text !== 'string') {
      append('GM_getResourceText("config") returned undefined');
      return;
    }
    let parsed;
    try { parsed = JSON.parse(text); }
    catch (err) {
      append(`GM_getResourceText("config") parse failed: ${err.message}`);
      return;
    }
    append(`GM_getResourceText("config") -> greeting="${parsed.greeting}", items=[${parsed.items.join(',')}]`);
  });

  function showImage(url, call) {
    if (typeof url !== 'string') {
      append(`${call} returned undefined`);
      return;
    }
    const slot = document.getElementById('imgSlot');
    if (slot) {
      slot.replaceChildren();
      const img = document.createElement('img');
      img.src = url;
      img.alt = 'SourceMonkey example logo';
      img.style.border = '1px solid #999';
      slot.appendChild(img);
    }
    append(`${call} -> ${url.slice(0, 24)}…`);
  }

  document.getElementById('btn-img').addEventListener('click', () => {
    showImage(GM_getResourceURL('logo'), 'GM_getResourceURL("logo")');
  });

  // `false` asks for a data: URL rather than a blob: one.
  document.getElementById('btn-img-data').addEventListener('click', () => {
    showImage(GM_getResourceURL('logo', false), 'GM_getResourceURL("logo", false)');
  });

  // Resources given inline as data: URLs, one base64 and one
  // percent-encoded; each payload is the body.
  document.getElementById('btn-data').addEventListener('click', () => {
    for (const name of ['note', 'plainNote']) {
      try {
        append(`GM_getResourceText("${name}") -> ${JSON.stringify(GM_getResourceText(name))}`);
      } catch (err) {
        append(`GM_getResourceText("${name}") threw ${err}`);
      }
    }
  });

  document.getElementById('btn-missing').addEventListener('click', () => {
    const text = GM_getResourceText('nope');
    const url = GM_getResourceURL('nope');
    append(`unknown name → text=${text === undefined ? 'undefined' : JSON.stringify(text)}, url=${url === undefined ? 'undefined' : url}`);
  });

  status.classList.add('ran');
  status.textContent = 'Userscript ran. Click a button to exercise GM_getResource*.';
})();
