// ==UserScript==
// @name        SourceMonkey example: gm-menu: GM_registerMenuCommand
// @namespace   https://github.com/jshute96/SourceMonkey
// @version     1.1.0
// @description Register and unregister entries in the script's menu in the toolbar popup.
// @icon        https://jshute96.github.io/SourceMonkey/src/icons/icon-48.png
// @match       https://jshute96.github.io/SourceMonkey/userscripts/api-examples/gm-menu/gm-menu.html
// @match       *://*/*gm-menu/gm-menu.html
// @match       file:///*/gm-menu/gm-menu.html
// @run-at      document-end
// @grant       GM_registerMenuCommand
// @grant       GM_unregisterMenuCommand
// ==/UserScript==

(function () {
  'use strict';

  const status = document.getElementById('runStatus');
  const log = document.getElementById('log');
  const list = document.getElementById('registered');
  if (!status || !log || !list) return;

  // Local id → name mirror so the page can render what's currently
  // registered. GM_registerMenuCommand doesn't expose a listing API,
  // so we keep our own view in sync with every register / unregister.
  const registered = new Map();

  // Fixed id used by the "by id" buttons. Re-registering with the
  // same id updates the existing entry in place (TM/VM convention).
  const BAR_ID = 'bar-settings';
  const BAR_NAME = 'Open Bar settings';
  const FOO_NAME = 'Toggle Foo';
  const BAZ_NAME = 'Pause Baz';

  function append(msg) {
    const li = document.createElement('li');
    li.textContent = '[' + new Date().toLocaleTimeString() + '] ' + msg;
    log.prepend(li);
  }

  function render() {
    list.textContent = '';
    if (registered.size === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = '(no commands registered)';
      list.appendChild(li);
      return;
    }
    for (const [id, name] of registered) {
      const li = document.createElement('li');
      li.dataset.id = id;
      li.textContent = name + '  (id: ' + id + ')';
      list.appendChild(li);
    }
  }
  render();

  function register(name, opts) {
    const id = opts != null
      ? GM_registerMenuCommand(name, () => {
          append('callback fired for "' + name + '" (id=' + id + ')');
        }, opts)
      : GM_registerMenuCommand(name, () => {
          append('callback fired for "' + name + '" (id=' + id + ')');
        });
    registered.set(id, name);
    append('registered "' + name + '" -> id=' + id);
    render();
    return id;
  }

  function unregister(id) {
    const name = registered.get(id);
    GM_unregisterMenuCommand(id);
    if (name != null) {
      registered.delete(id);
      append('unregistered "' + name + '" (id=' + id + ')');
    } else {
      // Unknown id — exercising the silent-no-op contract. TM, VM,
      // and SM all accept unknown ids without throwing.
      append('GM_unregisterMenuCommand(' + id + ') returned without throwing (no matching entry)');
    }
    render();
  }

  // ---- Register by name, unregister by returned ID ----------------
  // Each Register click creates a registration with a fresh id; the
  // manager's menu shows the caption once, and picking it runs them
  // all (TM and SourceMonkey). Unregister
  // removes the most-recently-registered "Toggle Foo" (LIFO) so
  // repeated clicks peel them off in reverse order.

  document.getElementById('btn-register-by-returned-id').addEventListener('click', () => {
    register(FOO_NAME);
  });
  document.getElementById('btn-unregister-by-returned-id').addEventListener('click', () => {
    let latestId = null;
    for (const [id, name] of registered) {
      if (name === FOO_NAME) latestId = id;  // overwrite → end up with the most recent
    }
    if (latestId != null) {
      unregister(latestId);
    } else {
      append('no entries named "' + FOO_NAME + '" to remove');
    }
  });

  // ---- Register and unregister by fixed ID ------------------------
  // Register always uses options.id = BAR_ID, so the second and later
  // clicks update the existing entry in place rather than adding more.
  // Unregister removes that one entry; a second click is a silent no-op
  // (the GM_unregisterMenuCommand contract).

  document.getElementById('btn-register-by-fixed-id').addEventListener('click', () => {
    register(BAR_NAME, { id: BAR_ID });
  });
  document.getElementById('btn-unregister-by-fixed-id').addEventListener('click', () => {
    unregister(BAR_ID);
  });

  // ---- Register and unregister by name ----------------------------
  // Unregister passes the name, not the id. SourceMonkey and VM remove the
  // command; TM accepts only ids and keeps it. The script can't tell
  // which happened, so this command stays out of the `registered` list.

  document.getElementById('btn-register-baz').addEventListener('click', () => {
    const id = GM_registerMenuCommand(BAZ_NAME, () => {
      append('callback fired for "' + BAZ_NAME + '" (id=' + id + ')');
    });
    append('registered "' + BAZ_NAME + '" -> id=' + id);
  });
  document.getElementById('btn-unregister-baz-by-name').addEventListener('click', () => {
    GM_unregisterMenuCommand(BAZ_NAME);
    append('called GM_unregisterMenuCommand("' + BAZ_NAME + '"); check the manager\'s menu');
  });

  status.classList.add('ran');
  status.textContent =
    'Userscript ran. Use the buttons below to register / unregister, then click the toolbar icon to see the menu.';
})();
