# Remote control

Status: built on the `remote-control` branch. Not yet tried in Google Chrome,
or on macOS or Windows.

| Part | State |
|---|---|
| The server, handshake, connection page, Options section and `remote` commands | Built |
| The existing `collection` and `script` commands over `--remote` | Built |
| `collection add`, `collection update-file`, and the install skill | Built |
| A script's log, and its status in open tabs | Built |
| `status`, `tabs`, `script find` and `collection find` | Built |

What still needs a decision or a check is in
[Open questions](#open-questions).

Remote control lets `sm-dev` talk to SourceMonkey in a person's everyday
browser, without the Chrome DevTools Protocol (CDP) or a debugging port.
The extension connects out to a small server on the same computer, and
`sm-dev` sends it commands through that server.

## Goals

- Replace the `collections.html?add=...` and `?refresh_file=...` links that
  the `install-in-SourceMonkey` skill opens, which can't report a result.
- Run `sm-dev`'s `collection` and `script` commands on a browser that
  wasn't started for `sm-dev`.
- Give agents the status, errors and logs SourceMonkey already keeps for
  installed scripts, so they can debug them.
- Work with multiple browsers and profiles at once, including temp browsers
  and tests.

## Non-goals

- **Controlling pages.** No clicking, navigating, evaluating code,
  screenshots or page consoles. Commands act on SourceMonkey only.
- **Hosting `sm-dev` runs.** Test collections and tab claims still need CDP.
- **An MCP server.** Agents use `sm-dev` through its skill. MCP could be
  added in front of the same calls if an agent that can't run commands
  ever needs it.
- **Access from other computers.**
- **Reading stored values.** Scripts' `GM_setValue` data can hold tokens and
  private data. A script that writes a value to its log with `GM_log` does
  make it readable there.
- **Deleting collections.** That stays on the collections page. Commands can
  turn a collection off.
- **A read-only mode.** Approval covers both looking and changing.

## Overview

```mermaid
flowchart LR
    C1["sm-dev<br/>(any shell or agent)"]
    C2["sm-dev"]
    S["Remote control server<br/>(one per user)"]
    B1["SourceMonkey<br/>in everyday Chrome"]
    B2["SourceMonkey<br/>in another browser"]
    C1 -- "Unix socket or<br/>named pipe" --> S
    C2 --> S
    B1 -- "WebSocket to<br/>127.0.0.1:port" --> S
    B2 --> S
```

- Extensions can't listen on a port, so the browser side always connects
  out. Once connected, messages go both ways.
- `sm-dev` uses a local socket instead of the port, in a directory only the
  user can open, as runs do
  ([Records and sockets](sm-dev-design.md#records-and-sockets)). Web pages
  can't reach it.

## The server

- **Started on demand.** An `sm-dev` command that needs the server starts
  it in the background if it isn't running.
- **Exits when idle**, 30 minutes after the last command. Connected
  browsers alone don't keep it running.
- **Port:** 27183 by default, bound to `127.0.0.1` only.
- **Port in use:** the command fails, names the port and explains how to
  choose another. It doesn't pick one by itself, since browsers wouldn't
  know to look there.
- **One server at a time.** It takes the port first, and then its command
  socket. Only the server with the port may replace the socket file of one
  that was killed.
- **Stopping** waits for calls under way, but ends waits for a browser.
- **A thin relay.** It authenticates browsers, lists them and passes calls
  through without interpreting them.
  - Checkouts with different `sm-dev` versions share the server, so call
    versions are checked between `sm-dev` and the extension, with
    `SM_DEV_PROTOCOL`.
  - The relay has its own version. An `sm-dev` that needs a newer relay
    stops the running one once its calls finish, and starts its own.
- Node has no built-in WebSocket server, so this adds the `ws` package.

### Changing the port

Only one program can use a port, so two people using the same computer at
the same time need different ports.

- `sm-dev remote port <number>` saves the port in the user's
  `remote-control.json`, beside [the key](#the-key), and restarts the server
  if it's running.
- The connection page reads the port from that file, so browsers pick up the
  change the next time `sm-dev` opens the page. A new port with the same key
  doesn't need approval again.
- Until the second person changes theirs, their browser may reach the first
  person's server. It fails [the handshake](#the-handshake), and the browser
  disconnects and waits longer before trying again.

## Connecting

Remote control is off until the person approves it. While it's off, the
extension never tries to connect.

### While the worker is awake

- The service worker looks for the server when it starts, then every 5
  seconds while it's awake.
- It looks with a plain `fetch` to the port, and opens the WebSocket only if
  something answers. A refused WebSocket is listed in
  `chrome://extensions/?errors`, and a refused `fetch` isn't.
- Looking doesn't keep an idle worker awake.
- Once connected, the extension sends a ping every 20 seconds, which also
  keeps the worker from stopping. This ends when the server exits.

### While the worker is asleep

Nothing outside Chrome can wake the worker directly, so `sm-dev` opens a
page:

1. `sm-dev` finds that the browser it needs isn't connected.
2. It opens `connect-remote-control.html` in that browser.
3. The page wakes the worker, which connects.
4. The page closes itself, unless it needs approval or has an error to
   show.

The page opens in the profile whose window was last active, unless
`sm-dev` passes `--profile-directory`. The extension can't tell `sm-dev`
which directory its profile uses.

The page's URL includes the id of the browser `sm-dev` wants, when it knows
it. In any other profile, the page doesn't ask for approval. It names the
browser `sm-dev` is looking for, and has a button that copies a link to open
in that one. The command's error gives the same link.

When the server started less than 6 seconds ago, a command first waits out
that time for an awake worker to find it, which avoids opening a tab. After
that, an awake worker would be connected, so the page opens at once.

The page doesn't close itself when it's the only tab in its window. Closing
that tab would close the window, and could quit the browser.

## Pairing and trust

### What could go wrong

| Threat | Defense |
|---|---|
| Another computer connects to the server | The server listens only on `127.0.0.1`, which other computers can't reach. There's no option to change that |
| Another user on the computer takes the port first and poses as the server | The server must prove it has the key before the extension sends anything |
| Another user's program poses as a browser | The extension must prove it has the key too |
| A web page connects to the server | The server accepts only SourceMonkey's extension origin, and the page has no key |
| A web page opens the connection page | Chrome blocks it, since the page isn't in `web_accessible_resources` |
| Another extension opens the connection page with a key file of its own | A new key always needs the person's approval, on a page showing the file's path |
| A program passes the handshake between the extension and the real server | The proofs cover the address and port, which two programs can't share |

Programs running as the same user are trusted. They can already read the
key, change the browser's profile or edit local scripts.

### Between `sm-dev` and the server

This connection needs no approval, because both ends run as the same user.

- It uses a socket file in a directory only that user can open. Other users
  and web pages can't connect to it.
- It works both ways: `sm-dev` can trust the server too, since another user
  couldn't have put a socket there. `sm-dev` checks the directory's owner and
  permissions first, as it does for runs.
- **Windows** has no socket files, so it uses a named pipe. Another user
  could create a pipe with that name first.
- So both ends also prove they have [the key](#the-key), with the same
  handshake as browsers. This happens on all platforms, to keep one code
  path.
- Only this connection accepts commands. Programs connecting to the port can
  only be browsers, which receive commands and answer them.

### The key

The key is how the extension knows the server runs as our user.

- On first use, `sm-dev` writes a random 256-bit key and the port to
  `~/.config/sm-dev/remote-control.json`, readable only by the user.
- The connection page's URL gives that file's path, never the key. Other users
  can often see a program's command line, including URLs passed to Chrome.
- The extension reads the file through its `file://` access. Chrome runs as
  the user, so it can read the file and other users can't.
- After approval, the extension keeps its own copy in
  `chrome.storage.local`. Exports leave it out.

Opening the page is itself evidence of the right user: another user can't
open a tab in our running Chrome.

### Approving

`sm-dev remote connect` pairs a browser. It opens the page and waits up to 2
minutes for the person. Other commands never ask for approval: with no
browser set up, they fail and name that command.

- It prints the page's link first, for when the page opens in the wrong
  browser or profile, or doesn't open.
- The link works in any browser with SourceMonkey, since it has no browser
  id. The page has a button that copies it.

The page explains what `sm-dev` and agents using it will be able to do, and
what they can't. It also shows the key file's path and the port. The person
clicks **Allow** or **Cancel**.

The page also asks for a name for the browser, and whether to make it
[the default](#the-default-browser).

- A browser that isn't the default needs a name, since commands reach it only
  by name. The default can go without one.
- The name can't be one that another paired browser has.

- **Approval lasts** through restarts of the browser, the extension and
  the server.
- It covers all later commands. They don't ask again one by one.
- **To stop it**, the person turns off remote control on the connection
  page, which deletes that browser's copy of the key.
- **Deleting `remote-control.json`** revokes all browsers at once, since the
  next command makes a new key. A server with the old key stops at the next
  connection, and never writes its key back.
- Without "Allow access to file URLs", the page explains how to turn it on.
  Local collections need that setting too.

### One page for the connection

The page has the same parts however it was opened, and a reload shows the
same again:

- whether remote control is on, and connected;
- the explanation and **Allow**, until the browser is paired;
- its name, whether it's the default, **Save** and **Turn off remote
  control**, once it is;
- the browsers that are paired, and which is the default;
- a button that copies a link, for pairing another browser.

The list of browsers is shown before pairing too. It comes from
`remote-control.json`, which the page has already read for the key. That
file is the person's own, the server isn't asked, and web pages can't read
the page.

| Opened by | What happens |
|---|---|
| `remote connect` | Starts Chrome, even if a browser is connected, since the person may want to pair another profile |
| `remote connect <name>` | If that browser is connected, asks it to open the page itself (`openConnectPage`), so it can't open in the wrong profile. Otherwise starts Chrome |
| Options | Uses the settings file's location saved when the browser was paired. It can pair the browser again after remote control was turned off |
| A command waking the browser | Closes once connected |

- The default is in `remote-control.json`. The extension can read that file,
  and the server changes it when the extension asks.
- When the server isn't running, the extension keeps the choice of default
  (`makeDefault`) and sends it as it next connects.

### The handshake

Each side proves it has the key without sending it. `HMAC` is a keyed
hash, and each nonce is a random number used once.

1. Extension to server: `nonceE`.
2. Server to extension: `nonceS` and
   `HMAC(key, "server", address, nonceE, nonceS)`.
3. The extension checks the proof. If it's wrong, it disconnects and
   Options shows that another program is using the port.
4. Extension to server:
   `HMAC(key, "client", address, nonceE, nonceS)`, then its browser
   details and protocol version.

`address` is the `127.0.0.1:port` each side is using.

## Multiple browsers

- Each install makes a random id and keeps it. It identifies the browser
  across reconnects.
- A browser also reports its type, version and system, and a **name** the
  person can set on the connection page. Extensions can't read the Chrome
  profile's name, so the name starts as the browser's type, such as `Chrome`, with a
  number added if another browser has it (`Chrome-2`).
- `sm-dev remote list` shows the connected browsers, and those seen before.
- A second connection with the same id replaces the first, since a
  restarted worker can reconnect before the server notices the old
  connection ended.

### The default browser

Commands use the default browser unless they name another one. It's
normally the Chrome profile the person uses every day.

- The page that pairs a browser has a checkbox for making it the default. It
  starts checked only when there is no default.
- A browser that is paired can become the default on the same page.
- After the default is forgotten, there is none until the person chooses
  one.
- `sm-dev remote default <name>` picks a different one.
- The choice is saved by the browser's id in `remote-control.json`, so it
  lasts through restarts and renames.
- **Other browsers are never used in its place.** If the default isn't
  connected, `sm-dev` tries to [wake it](#while-the-worker-is-asleep). If
  that fails, the command fails, even when another browser is connected.
- To use another browser, a command names it: `--remote=work`.

### Temp browsers and tests

- Runs don't set up remote control in temp browsers, since they control
  them over CDP already.
- If that changes, `sm-dev` could set the key and port directly, with no
  approval page. A temp browser should then never become the default.
- Tests use their own config directory, server and port, so they never
  touch the person's.

## Commands

`--remote` runs a command on the default browser, and `--remote=<name>` on
another one. The `=` is required, so a name can't be mistaken for a command.

```
sm-dev --remote collection list
sm-dev --remote=work script list
```

### What it can do

| Commands | Notes |
|---|---|
| `collection` list, show, enable, disable, update, rename | The same as over CDP |
| `script` list, show, print, save, enable, disable, update, install, uninstall, move | The same as over CDP |
| `collection add <location>` | Reports the existing collection if there is one, and refuses a location it can't read |
| `collection update-file <path>`, which updates whatever covers a path | Uses the same selection as the `?update_file=` link (`refresh-targets.ts`) |
| `script <script> log` | SourceMonkey's log of the script in this browser session |
| `script <script> tabs` | The open tabs it matches, with their titles, and its state in each |
| `script find`, `collection find` | See [Finding a script](#finding-a-script) |
| `status` | The browser and its versions, how much is installed and running, and the scripts on the current tab |
| `tabs` | The open tabs that have scripts, and each script's state there |
| `scripts`, `script <script>`, `collection <collection>` | With no run there is nothing to select, so these list or show what's installed |

- All of them work over CDP too, except these forms of `status` and `tabs`.
- Logs are the ones the viewer's Log tab shows, including the URLs of pages
  where the script ran. They last until the browser closes.
- A script's status lists the open tabs it matches, with their full
  URLs, and whether it ran there.
- Incognito tabs are left out of both. A log entry is marked as it is
  written, since the tab may be closed by the time the log is read.
- Page commands and runs given `--remote` fail with an error listing the
  commands that work with it.
- A verb that doesn't exist gets an error listing the verbs that go after a
  script or collection, and those that don't.

### Finding a script

A person can have hundreds of scripts, and multiple copies of one.

- `script find` matches text in names, namespaces and locations, or a page's
  URL, and can show only enabled or running scripts.
- It gives each script's ID, version, collection and location, so copies can
  be told apart. A name that fits multiple scripts gets an error with the
  same details.
- Enabled scripts come first. For a URL, the ones that match but aren't
  enabled are listed separately.
- A URL ending in `.user.js` is taken as a script's location, not a page.
- `managedMatches` answers for a URL with the extension's own match index,
  and `managedTabs` gives the open tabs with the scripts on each. `status`,
  `tabs` and `script tabs` use `managedTabs` too.

### The current tab

`status` shows the scripts on one tab only, since a browser can have hundreds
of tabs.

- It is the tab in front in the browser window used last, not a newer one
  opened in the background.
- The connection page is passed over, since `sm-dev` may have just opened it to
  wake the browser. The tab used before it counts instead.
- Incognito windows are passed over too.
- When no script matches the tab, `status` gives no URL for it. The person
  approved sharing only the pages that scripts match.

### The calls

- Over CDP, `sm-dev` sends functions for the worker to run
  (`managerControl`). Extensions can't run code received as text, so remote
  calls are a method name and JSON arguments.
- The extension has a fixed list of the methods allowed. It leaves out
  claims, run scripts, stored values and everything else in `self.SourceMonkey`.
- Most are in `managed-changes.ts`, whose changes return only once Chrome's
  registrations match.
- `managerControl` takes either transport, so the commands themselves are the
  same.
- This needs protocol 3.4 (`SM_DEV_PROTOCOL`).

## In the extension

- **Settings** are in the `remoteControl` row of `chrome.storage.local`, and
  the connection's state is in `remoteControlStatus` in
  `chrome.storage.session` ([storage.md](storage.md)).
- **Options** shows whether remote control is on and connected, and has a
  button for the connection page. It has no settings of its own.
- **`connect-remote-control.html`** is the connection page, which handles
  waking, approval, the browser's name and default, and turning it off.
- **The service worker** owns the connection and runs the calls, since only
  it writes storage ([worker-writes.md](worker-writes.md)).
- Changes appear in the change history like any others.

## The install skill

`install-in-SourceMonkey` uses `sm-dev --remote` when `sm-dev` is
available, and checks the result. The links stay for people without it, or
who don't want to allow remote control.

## Experiments

Tried on Linux on 2027-01-01, with small test extensions in Playwright's
Chromium 161:

| Question | Result |
|---|---|
| Is a refused connection listed in `chrome://extensions/?errors`? | A WebSocket is, even with its error handled. A caught `fetch` isn't. |
| Do attempts keep the worker awake? | No. Workers trying every 5 seconds stopped after about 30 seconds, with either `fetch` or WebSocket. |
| Does a ping every 20 seconds keep it awake? | Yes, for the 100 seconds tested. Without pings, the worker stopped and the connection closed after 30 seconds. |
| Is connecting to `127.0.0.1` blocked? | No, with the `<all_urls>` host permission. |
| Can the connection page read a private key file? | Yes, one readable only by the user, in a hidden directory. |
| Which profile does the page open in? | The last active one, or the one `--profile-directory` names. |
| Can a web page open the connection page? | No, neither by navigating to it nor with `window.open`. |

## Open questions

### To check in real browsers

- Google Chrome itself, including whether it asks for local network
  permission in a visible window. The tests use Playwright's Chromium.
- Opening the page on macOS and Windows.
- Whether a browser installed as a Snap or Flatpak can read the key file.

### To decide

- **Focus.** Opening the connection page may bring Chrome to the front. This is
  accepted for now.
- **Browsers other than Google Chrome.** `sm-dev` opens the page in Google
  Chrome. `SM_DEV_REMOTE_BROWSER` names another program, for all browsers at
  once. Each browser's own program could be remembered instead.
- **The profile to open.** The page opens in the profile used last. When
  that isn't the one wanted, the person pastes the link into the right one.
  `sm-dev` could be told the profile's directory.
- **Memory before the handshake.** `ws` has one message size limit for a
  whole connection, set high for scripts with their files. A program on the
  same computer without the key can make the server hold one 256 MB message
  before it is refused.
- **Temp browsers.** Whether remote control would be useful in them (see
  [Temp browsers and tests](#temp-browsers-and-tests)).
