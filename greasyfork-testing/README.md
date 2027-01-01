# Userscript test corpus

Tools and data for testing SourceMonkey against real-world userscripts: the
2000 most-installed scripts on [Greasy Fork](https://greasyfork.org) plus
others added since, downloaded with their dependencies, and a record of what
testing each one found.

The current results are published on GitHub Pages:

- [Test results](https://jshute96.github.io/SourceMonkey/greasyfork-testing/results.html): every script's validation and test status.
- [`Greasy Fork: Show SourceMonkey's userscript test results`](https://jshute96.github.io/SourceMonkey/userscripts/greasyfork/show-test-results.user.js): a userscript that
  **shows these test results inline on Greasy Fork**, on script pages and search pages.
  See [On Greasy Fork pages](#on-greasy-fork-pages).
- [API analysis](https://jshute96.github.io/SourceMonkey/greasyfork-testing/analysis.html): statistics on which headers and `GM_*` APIs the scripts use most.

This README covers the tools and data. For how to test scripts on their
live sites and record results (also for agents), see the `corpus-testing`
skill in [`.claude/skills/corpus-testing/`](../.claude/skills/corpus-testing/SKILL.md).

## Overview

### State files

| File | In git | Contents | Written by | Read by |
|------|:------:|----------|------------|---------|
| `corpus.json` | yes | One record per script (its Greasy Fork `listing` stats, plus test findings), and the hand-added tag definitions | `add-scripts.mjs` and `download-scripts.mjs --update` (listings), `record-results.mjs` (findings, tag definitions) | every tool |
| `files/` | no | Downloaded scripts and their `@require` / `@resource` files (~270 MB) | `download-scripts.mjs` | `build-db.mjs`, `record-results.mjs` |
| `download-report.json` | no | Last download run's counts and failures, and what `--update` changed | `download-scripts.mjs` | you |
| `corpus.db` | no | SQLite database of listings, parsed headers, dependencies and findings; rebuilt from scratch each run | `build-db.mjs` | `render-analysis.mjs`, `build-db.mjs --query`, ad hoc SQL |
| `schema.sql` | yes | The tables in `corpus.db`, with comments on their columns | you | `build-db.mjs` |
| `analysis.sql` | yes | The queries behind `analysis.html` | you | `render-analysis.mjs` |
| `analysis.html` | yes | Corpus statistics report | `render-analysis.mjs` | you |
| `results.html` | yes | Static page that reads `corpus.json` and shows a sortable, filterable table of every script's validity, test status, tags and notes | you (hand-written) | you, in a browser |
| `corpus-help.js` | yes | One-sentence description of each test status, n/a reason, fail blame and built-in tag, shown as its tooltip | you | `results.html`, `show-test-results.user.js` |

`corpus.json` is the source of truth. Everything not in git can be rebuilt
from it.

### Scripts

| Script | Reads | Writes | Does |
|--------|-------|--------|------|
| `add-scripts.mjs` | Greasy Fork, `corpus.json` | `corpus.json` listings | [Finds script IDs](#adding-scripts) from IDs, URLs or pages, and compares or adds them |
| `download-scripts.mjs` | `corpus.json`, Greasy Fork | `files/`, `download-report.json`, `corpus.json` listings (`--update`) | [Downloads](#downloading-the-scripts-themselves) each script, then its dependencies, or [updates](#updating-the-scripts) those that changed |
| `record-results.mjs` | `corpus.json`, `files/` | `corpus.json` findings | **Records individual facts about one script at a time** (a test result, tag or note) as you learn them. [More](#test-results). Its `validate` subcommand is the one bulk step |
| `build-db.mjs` | `corpus.json`, `files/`, `schema.sql` | `corpus.db`, stdout (`--query`) | [Loads everything into SQLite](#analysis-database), and [runs a query](#querying) on it |
| `validate-corpus.mjs` | `files/` | stdout, `--json` file | [Validates](#validating-the-corpus) every downloaded script offline; `record-results.mjs validate` runs it |
| `render-analysis.mjs` | `corpus.db`, `analysis.sql` | `analysis.html` | Renders the statistics report |
| `serve-results.mjs` | `results.html`, `corpus.json`, `corpus-help.js` | | [Serves the results page](#viewing-results) on localhost |
| [`show-test-results.user.js`](../userscripts/greasyfork/show-test-results.user.js) | `corpus.json`, `corpus-help.js`, from GitHub Pages or `serve-results.mjs` | | Userscript that shows each script's validation and test status on Greasy Fork's script pages and listings |
| `corpus.mjs` | | | Shared helpers: locked `corpus.json` updates, URL to `files/` path mapping |

Each script takes `--help`, which prints its usage.

The tools that parse headers import the extension's compiled code from
`dist/` (or `lib/`), so run `pnpm run build` first.

### Rebuilding from a fresh checkout

```sh
pnpm run build
node greasyfork-testing/download-scripts.mjs  # corpus.json → files/ (~20 min)
node greasyfork-testing/build-db.mjs          # → corpus.db
node greasyfork-testing/render-analysis.mjs   # → analysis.html
```

## Adding scripts

```sh
A=greasyfork-testing/add-scripts.mjs
node $A 14178 https://greasyfork.org/en/scripts/4391-name   # IDs and script URLs
node $A "https://greasyfork.org/en/scripts?q=youtube&sort=total_installs" --pages 3
node $A https://github.com/someone/awesome-userscripts      # every Greasy Fork script link on the page
node $A ~/Downloads/some-page.html                          # the same, from a saved page
node $A --add <sources>                                     # add the new ones
```

Sources:

- A script ID, or a Greasy Fork script URL (any page under it, or its
  `update.greasyfork.org` code URL).
- A Greasy Fork listing or search URL (`/scripts?...`,
  `/scripts/by-site/<domain>`). `--pages N` reads N pages from the one given,
  and `--all-pages` reads them all from page 1.
- A Greasy Fork user page (`/users/<id>-<name>`): all that user's scripts.
- Any other URL: every link on it to a Greasy Fork script is taken.
- A saved HTML file: every Greasy Fork script link in it, as for a URL.
  Relative links resolve against the URL the browser recorded when saving
  (or `<base href>`, or the canonical link).

Modes:

- `--compare` (default): one line per ID, showing whether it's new to the
  corpus and, if not, its validation status (whether it passes
  SourceMonkey's offline install checks) and test result. See
  [Record format](#record-format).
  - TESTED is blank for an untested script, or shows the kind of
    validation error when it's invalid (`invalid (require-dead-link)`).
- `--list`: just the unique IDs, for piping.
- `--show`: prints the records `--add` would write, as JSON, without
  writing them.
- `--add`: adds the IDs not yet in the corpus, each with a `listing` block.
  Existing records are left alone.
  - After adding, run `download-scripts.mjs` and `record-results.mjs validate`.

From sources to test results, for a new collection labeled L:

```sh
node $A --compare <sources>                      # what's new, and what's already tested
node $A --add --label-new L <sources>            # or --label-all L, plus --label-with-rank
node greasyfork-testing/download-scripts.mjs
node greasyfork-testing/record-results.mjs validate
node greasyfork-testing/record-results.mjs list --label L --untested --valid ok
```

Then test them as the `corpus-testing` skill
([`.claude/skills/corpus-testing/`](../.claude/skills/corpus-testing/SKILL.md)) describes.

Where the data comes from:

- Greasy Fork's JSON API (`api.greasyfork.org`). A listing URL becomes the
  same path with `format=json`, and one script is `/scripts/<id>.json`.
- Listing and user results already carry each script's data, so `--add` fetches
  only the IDs that came from plain IDs or scraped links.
- Greasy Fork's HTML pages have at times been behind a Cloudflare bot check
  (an anti-scraping filter) that blocks scripted fetches. The API hasn't.
  Scraping links from a Greasy Fork page, such as a user's favorites, reads its
  HTML, and so does `--all-pages` to count the pages. Both fail while the
  check is on; `--pages N` doesn't.

### Labels

A label marks a collection of scripts, like the ones from one listing:

- `--label-new L` gives label L to the scripts `--add` adds.
- `--label-all L` also gives it to the scripts found that are already in the
  corpus.
- `--label-with-rank` ranks each script under the label by the order the
  sources found it, from 1, across pages and sources. Without it, labels
  carry no `rank`.
  - With `--label-new`, only the new scripts get ranks, so the ranks have
    gaps where existing scripts were found.
  - With `--label-all`, existing scripts that already had the label take
    their new rank. Ones that had it but weren't found keep their old rank.
- `top2000` marks scripts from Greasy Fork's top-installs listing, ranked by
  installs when the listing was last read. Scripts that have dropped out
  keep their older rank, so ranks can repeat. `results.html` shows that
  rank in its `#` column, and the other tools process scripts in that
  order, then the rest by ID.

```sh
node $A --add --label-all wiki --label-with-rank --all-pages \
  "https://greasyfork.org/en/scripts/by-site/wikipedia.org?sort=total_installs"
```

## Listing fields

`corpus.json` holds `tags`, the [hand-added tag](#hand-added-tags)
definitions, and `scripts`, a record per script keyed by Greasy Fork's
integer script ID. Each record's `listing` block holds:

| Field | Source in the API's script data |
|-------|---------------------------------|
| `name` | `name` |
| `info_page` | `url`, with the `/en/` locale added |
| `script_url` | `code_url` (the `update.greasyfork.org` `.user.js` URL) |
| `total_installs` | `total_installs` |
| `daily_installs` | `daily_installs` |
| `ratings_good` / `ratings_ok` / `ratings_bad` | `good_ratings` / `ok_ratings` / `bad_ratings` |
| `created_date` | `created_at`, as YYYY-MM-DD |
| `updated_date` | `code_updated_at`, as YYYY-MM-DD |
| `as_of` | The date these were read, as YYYY-MM-DD. Absent on listings older than this field |
| `gone_as_of` | Not from the API: the date `--update` first found Greasy Fork no longer has the script. Absent while it does |

Notes:

- Counts are JSON numbers, or `null` when Greasy Fork gives none.
- A listing is read when its script is added and when `--update` downloads it,
  so counts in different records can be from different dates.
- Greasy Fork listings show English-language results only by default. To
  include the rest, add `&filter_locale=0` to the listing URL.

## Downloading the scripts themselves

The raw `.user.js` URLs fetch normally:

```sh
node greasyfork-testing/download-scripts.mjs [--count N]
```

Four phases: every `script_url` from `corpus.json`, then every unique `@require`
URL, `@resource` URL and `@icon` URL found in the metadata blocks of what it just
downloaded. For icons, that's the one icon SourceMonkey would show.

Options: `--corpus`, `--root`, `--count`, `--delay MS` (default 200),
`--concurrency N` (default 1), `--force`, `--update`, `--include PARTS` (a
comma-separated list of `scripts`, `requires`, `resources`, `icons`, or `all`;
default `all`), `--max-broken-hosts N` (default 5).

`requires`, `resources` and `icons` are found in the headers of scripts already on
disk, so `--include icons` alone needs the scripts from an earlier run.

Requires a build (`pnpm run build`) — the `@require` scan reuses the extension's
own metadata-block parser from `dist/userscript-header.js`.

**Re-run `pnpm run build` after any change to `src/userscript-header.ts`.** The
tools import the compiled copy, and a stale `dist/` mis-parses silently: it once
cost 26 scripts whose metadata blocks start with a UTF-8 BOM, which showed up
only as an oddly long "no metadata block" list.

### Updating the scripts

```sh
pnpm run build
node greasyfork-testing/download-scripts.mjs --update
node greasyfork-testing/record-results.mjs validate
node greasyfork-testing/record-results.mjs list --stale        # the tests to repeat
```

`--update` asks the Greasy Fork API about every script, and acts on those that
changed:

- **Scripts:** it downloads one whose version or last-update date differs. A copy
  with no version to compare goes by the date alone.
- **Listing:** it refreshes the `listing` block of each script it downloads, so
  the counts match the copy and `as_of` gives their date. It keeps two fields:
  - `script_url`: Greasy Fork finds the code by ID whatever name the URL has, so
    a renamed script keeps its path in `files/`.
  - `name`: for one script, the API gives the author's language, where the
    listings that added it gave the English name.
- **Dependencies:** it re-downloads the `@require`, `@resource` and `@icon` files
  of those scripts, even at a URL it already has, to match a fresh install.
  - Files are stored by URL, so this also changes them for other scripts naming
    the same URL. The output lists each one that changed.
  - Dependencies of the other scripts stay as they are, so a test only goes
    stale when its script changes. To refresh them all, use
    `--force --include requires,resources,icons`.
- **Failures:** a failed download keeps the copy on disk.
  - A script Greasy Fork no longer has is listed as gone and marked with
    `gone_as_of` in its `listing`, and its record and copy are kept. `--update`
    keeps checking it, and removes the mark if the script comes back.
  - `list --gone` shows these scripts, and `list --not-gone` leaves them out.
    They also carry the `script-gone` tag (see [Derived tags](#derived-tags)).
  - A script that failed keeps its old `listing`, so the next run tries it again.
  - So does a script naming a file that failed with a 5xx, a network error or a
    host cutoff, since those may pass. A 4xx or 403 doesn't hold back the listing,
    since it would likely repeat on every run.
  - A same-day upload is the exception to these retries: the version on disk is
    new by then and the date matches, so the next run reads it as current.

The output and `download-report.json` list what changed, including scripts
changed with no new `@version`. `results.html` and `--stale` compare versions
only, so they don't flag those scripts.

### On-disk layout

Files land under `greasyfork-testing/files/<host>/<url-path>`, with the
URL's percent-encoding kept verbatim in the filename:

```
https://update.greasyfork.org/scripts/25253/ZOOM%20HACK%20for%20Blobleio%21.user.js
→ files/update.greasyfork.org/scripts/25253/ZOOM%20HACK%20for%20Blobleio%21.user.js
```

- **Query strings** are appended to the filename, since some `@require` URLs
  differ only there.
- **Over-long names** get truncated with `~<hash>` spliced in before the
  extension (`AC-baidu-%E9%87%8D…%E5%BA%94~efdc1ce2.user.js`). Percent-encoded
  CJK costs 9 bytes per character, which can overrun the filesystem's
  per-name limit: 255 bytes normally, but only 143 on an eCryptfs-encrypted
  home. Names are cut at 143 bytes on every machine, so a script's path
  depends only on its URL, and corpus.json can store it.

### The greasyfork.org mirror

`@require` URLs pointing at `greasyfork.org` itself hit the same bot check as its
HTML pages and always 403. `update.greasyfork.org` serves the same bytes
unprotected, so those fetch from the mirror:

- `/scripts/<id>-<slug>/code/<File>.js` → `update…/scripts/<id>/<File>.js`
- `/libraries/<name>/<ver>/<File>.js` → same path on the mirror host
- `?version=<n>`, which the mirror ignores → `update…/scripts/<id>/<n>/<File>.js`

The file is still stored under the URL the script references, so looking it up
by `@require` URL works. A deleted script answers 410 on the mirror and is
recorded as a dead link.

### Path collisions

A host can serve one URL path as a file and use the same path as a directory
prefix for another (`/npm/sweetalert2@11` and `/npm/sweetalert2@11/dist/x.js`).
A filesystem can't have both, so the bare path becomes `<path>/index` — the same
convention already used for URLs ending in `/`.

### Stopping safely

Only a **429** aborts the run — that's the one status that means "slow down".
Everything else is scoped to the host or the URL:

- a host that 403s or won't connect is dropped after 3 strikes, and its
  remaining URLs are skipped
- 404/410 dead links are recorded and otherwise ignored
- the run aborts if more than `--max-broken-hosts` hosts go unreachable, which
  means the problem is on our end

Files already on disk are skipped, so re-running resumes where it left off.
Counts, dead links, blocked hosts, and every failed URL land in
`download-report.json`.

## Validating the corpus

Once the scripts are downloaded, SourceMonkey's install-time checks
(header validation, `@require` / `@resource` loading, syntax check) can
run over all of them without a browser:

```sh
node greasyfork-testing/validate-corpus.mjs \
  --offline-root greasyfork-testing/files greasyfork-testing/files
```

`--offline-root` serves every dependency URL out of `files/` instead of
the network, so the run is reproducible and makes no requests.
`record-results.mjs validate` runs the same check and records each verdict in
`corpus.json` (see [Test results](#test-results)). See
[docs/corpus-validation.md](../docs/corpus-validation.md) for the
tool and [docs/corpus-validation-results.md](../docs/corpus-validation-results.md)
for the last run's findings.

## Analysis database

```sh
node greasyfork-testing/build-db.mjs          # corpus.json + downloaded files → corpus.db
node greasyfork-testing/render-analysis.mjs   # analysis.sql → analysis.html
```

`build-db.mjs` rebuilds `corpus.db` from scratch each run — it is derived data,
and both inputs are cheap to re-read. A build takes about a second. Header
parsing reuses the extension's own `dist/userscript-header.js`, so the database
sees metadata blocks exactly the way SourceMonkey does (`pnpm run build`
first).

### Querying

`--query` rebuilds the database, then runs one SQL statement and prints its
rows as tab-separated lines. `--no-build` skips the rebuild.

```sh
node greasyfork-testing/build-db.mjs --query \
  "SELECT script_id, test_status FROM ScriptResults WHERE test_blame = 'sourcemonkey'"
node greasyfork-testing/build-db.mjs --no-build --query "SELECT COUNT(*) FROM Scripts"
```

The `sqlite3` tool works on `corpus.db` too, for exploring (`.tables`,
`.schema`) and running SQL files, but it doesn't rebuild first.

### Tables

The full schema, with comments on the columns, is
[`schema.sql`](schema.sql), which `build-db.mjs` runs to create them.

| Table | Contents |
|-------|----------|
| `Scripts` | One row per corpus record's `listing`, plus `size` and `local_filename` of the downloaded body |
| `RequiresFiles` | One row per distinct `@require` URL, with `size` / `local_filename` |
| `ResourceFiles` | Same, for `@resource` URLs |
| `ScriptRequiresFiles` | script_id → require URL |
| `ScriptResourcesFiles` | script_id → resource URL, plus the `@resource` name it binds to |
| `ScriptHeaders` | Every metadata line: `header_field`, `header_field_full`, `header_field_suffix`, `argument` |
| `ScriptMatches` | Every `@match` / `@include` line, decomposed into `shape`, `scheme`, `host_pattern`, `site`, and per-component wildcard flags |
| `ScriptResults` | Validation status and error, and test status, reason, blame, date and version, for each record with findings (warnings and sites stay in `corpus.json`) |
| `ScriptTags` | Every tag stored in `corpus.json`, with `source` `validation` (derived) or `manual` |
| `ScriptLabels` | Every label, with its `rank` when it has one |
| `ScriptNotes` | Every dated note |

Notes:

- `size` / `local_filename` are NULL when a file was never fetched — a dead
  link, a blocked host, or a URL the downloader skipped.
- `@description:ar` splits into `header_field` `description`, suffix `ar`,
  full `description:ar`. A tag with no suffix has `header_field_suffix = ''`.
- The join tables are keyed per (script, URL), so a script naming the same URL
  twice counts once. Reference counts mean "scripts referencing".
- `ScriptMatches.shape` classifies how open-ended a pattern is: `absolute` (no
  wildcard), `prefix-glob` (one trailing `*`), `inner-glob` (a `*` before the
  end), or `regex` (an `@include` slash-delimited form).
- `ScriptMatches.site` is the hostname a pattern resolves to, with one leading
  `*.` label stripped — NULL when the host itself is a wildcard (`*://*/*`), so
  site counts never attribute a match-everything pattern to a specific site.

### Reports

`analysis.sql` holds one statement per report, introduced by
`-- @report <title>` with optional `-- @note` prose. `render-analysis.mjs` runs them in
order and renders each result as a table in `analysis.html`, so adding a report
means adding a query — nothing else. The file is also plain SQL:

```sh
sqlite3 greasyfork-testing/corpus.db < greasyfork-testing/analysis.sql
```

## Test results

`corpus.json` also records what we learn about each script: whether it passes
SourceMonkey's install checks, and whether it works when run on its target
site. `record-results.mjs` is the only tool that writes these findings.

How to test corpus scripts (tags, running batches with agents, and re-testing
after a fix) is in the `corpus-testing` skill,
[`.claude/skills/corpus-testing/`](../.claude/skills/corpus-testing/SKILL.md).
The method and blame rules, for any script, are in the `SourceMonkey-dev` skill's
[`references/testing-scripts.md`](../skills/SourceMonkey-dev/references/testing-scripts.md).

**`record-results.mjs` records individual facts into the corpus**: one
script's test result, tag or note, as you (or an agent) learn it. It doesn't
compute anything over the corpus. The exception is `validate`, which checks
every downloaded script and records each verdict.

```sh
R=greasyfork-testing/record-results.mjs
node $R validate                       # offline-validate every downloaded script, import verdicts
node $R list --untested --valid ok --limit 20
node $R list --label awesome-userscripts --untested   # one collection, in its rank order
node $R list --gone                    # scripts Greasy Fork no longer has
node $R list --untested --not-gone     # leave those out; works with any other filter
node $R show 14178                     # one record as JSON; its path under files/ on stderr
node $R set 14178 --test pass --note "Redirect links rewritten on a bing.com search"
node $R set 14178 --test fail --blame sourcemonkey --note-file /tmp/why.md
node $R set 14178 --test n/a --reason requires-login --note "Every matched page needs an account"
node $R tag add firefox-only-api "Uses a browser API that only Firefox has"   # define a tag before using it
node $R set 14178 --tag firefox-only-api
node $R set 14178 --replace-note 1 --note "Better wording"   # notes number from 1, in the order show lists them
node $R set 14178 --remove-note 2
node $R import-results results.json    # results from the testing method's JSON format, each `id` a script id
```

`validate` needs a build (`pnpm run build`), like the other tools.

- It records a verdict for every downloaded script, `tool error` included.
- A verdict that matches the one recorded keeps its old `date`, so a rerun
  redates only the scripts whose result changed.
- A listed script that isn't downloaded has its `valid`, `sites`,
  `version` and `file` cleared, so an old verdict can't pass for a current one.
- Each command refuses options it doesn't take, so a misspelled one fails loudly.

To try a script on its site, run it with `sm-dev`, pointing it at the
downloaded `@require`s so a dead or flaky host doesn't stop the run.
Give the run an ID of your own, since other agents may be testing too:

```sh
scripts/sm-dev --run D<yours> --root greasyfork-testing/files start "<file from show>" <url> --detach
```

Use `--root`, not `--local`: with the repo as the root, a repo file such as
`LICENSE` can stand in for a dead dependency of the same name.

### Record format

Beside `listing`, a record can hold:

| Field | Written by | Contents |
|-------|------------|----------|
| `labels` | `add-scripts.mjs` | `{ label, rank }` list naming the collections the script belongs to; `rank` (from 1) only where the label was given one. [More](#labels) |
| `version` | `validate` | `@version` of the downloaded copy |
| `file` | `validate` | Where the downloaded copy is, relative to `files/` |
| `sites` | `validate` | What its `@match` / `@include` lines target, for the results page: a site, a host pattern, a regex, or `*` |
| `valid` | `validate` | The latest offline verdict: `status` (`ok` / `invalid` / `tool error`), `error`, `warnings` (`warn`-level diagnostics only), derived `tags`, `date`, `version` |
| `test` | `set --test` | The latest run on the target site: `status`, `reason` or `blame`, `date`, `version` |
| `tags` | `set --tag` / `--untag`, `tag rename` / `merge` | [Hand-added tags](#hand-added-tags), each defined in `corpus.json`'s `tags` or built in |
| `notes` | `set --note` | `{ date, version, text }` list, oldest first; `text` is markdown. `--replace-note` / `--remove-note` fix one |

- **Test statuses:**
  - `pass`: the script does what it promises.
  - `fail`: it doesn't. `--blame` gives the cause: `sourcemonkey`, `script`
    (broken or out of date against the site), `site-gone` (the target site no
    longer exists or answers), or `unknown`.
  - `inconclusive`: we ran it on its target site, but what it acts on never
    showed up (no ad served, the popup never appeared, a redesign not served
    to us), so there's no verdict. The note says what was missing.
  - `n/a`: we couldn't meaningfully try it. `--reason` is one of
    `requires-login`, `paid`, `geo-blocked`, `bot-blocked`,
    `needs-interaction`, `not-web`, `other-browser`, `unsafe`, `game`,
    `other`.
  - An `n/a` can also record a script we chose not to run, with a note
    starting "Not run:": `unsafe` for one that looked dangerous, or the
    reason that kept us from trying it (`requires-login`, `paid`, or
    `game` for game cheats, bots and tools).
  - `other-browser` is for a script that relies on another browser's
    features. It's `n/a`, not a failure, since no Chrome extension could run
    it. Say in the note what it relies on.
  - No `test` at all means nobody has tried it yet.
- `fail`, `inconclusive` and `n/a` require a note saying what happened.
- `date` defaults to today, and `version` to the `@version` of the copy in
  `files/` now (which can be newer than the one `validate` last recorded).
  `results.html` and `list --stale` flag a test whose `version` differs from the
  current copy's.
- A `sourcemonkey` failure should also get an entry in `TODO.md` (or a fix).

### Viewing results

`results.html` reads `corpus.json` when it loads, so it's always current and
never needs regenerating.

- [On GitHub Pages](https://jshute96.github.io/SourceMonkey/greasyfork-testing/results.html), it shows the results as last pushed.
  - There, "Code" opens the script's code on Greasy Fork, since the
    downloaded copies aren't in git, and there's no "Copy filename".
- Served locally, it shows results not pushed yet, and its code viewer
  shows the downloaded copies:

  ```sh
  node greasyfork-testing/serve-results.mjs   # then open http://localhost:8765/
  ```

- Served, the page fetches `corpus.json` itself. Its Reload button re-reads it
  and keeps your filters.
- Opened straight from disk, Chrome won't let the page fetch another file, so
  it asks you to choose `corpus.json`. You navigate to it once; after that the
  page offers to reopen the same file with one click.
- Every link opens in a new tab, except the Summary ones below.
- The search box matches names, IDs, sites, tags and notes. A number on its
  own finds only the script with that ID, with its notes shown in full, or
  a "Script N not in test corpus." row (`results.html?q=<id>` links to one).
- Min year and Max year limit the scripts to those last updated on Greasy Fork
  in that range; "none" leaves that end open.
- Summary shows each filter's choices (Validation, Testing, Tag) with how many
  scripts are in each; tags are listed most common first, over the whole corpus.
  - It has the same filter bar as the table, and counts only the scripts the
    filters match ("1500 of 2000 scripts").
  - Last update counts the scripts by the year of their last update, oldest
    first; clicking a year sets Min and Max year to it.
  - Clicking a line sets that filter to its choice (replacing that filter's own
    setting) and stays on the summary. Full results shows the scripts the filters
    match.
  - The line for each filter's current setting is bold, which is "all" when
    that filter isn't set. Last update makes all the years in the range bold.
  - Summary and Full results switch between the two views, keeping the
    filters. They switch in the same tab, so Back and Forward move between
    them; middle-click opens a new tab as usual.
- Under each name:
  - "Code" opens the downloaded copy in a viewer tab (this page with
    `?view=<id>`). A link straight to the `.user.js` file would make a
    userscript manager offer to install it.
  - "Copy filename" copies the file's full path, for opening it in an editor. Served,
    the page reads where `files/` is from `files/_location.json`, which every
    tool that uses `files/` writes.
- Any static server that serves this folder works for the page and viewer,
  not just `serve-results.mjs`.
- Opened from disk, the viewer asks once for access to the `files/` folder,
  since Chrome won't let the page read it otherwise.
- The filters, Notes setting and sort are kept in the URL, so a browser
  reload keeps them and the link reproduces the view. Reset clears them.
- Notes show in a full-width row under each script. The Notes selector sets
  them all to hidden, short or full.
  - Short shows the first entry, cut at three lines, with a Show full button
    when anything is hidden.
  - Full lets the browser's find (Ctrl+F) search them.
  - Each row's Show / Hide button overrides the setting for that row.

### On Greasy Fork pages

[`show-test-results.user.js`](https://jshute96.github.io/SourceMonkey/userscripts/greasyfork/show-test-results.user.js) shows each
script's validation and test status beside its stats, on Greasy Fork's script
pages and listings. Open that link with a userscript manager installed to
install it.

#### Published or local results

The script reads the results from one of two places, chosen in its menu
(the one in use is checked):

- **Published results (GitHub Pages)**, the default: the copy of
  `corpus.json` on GitHub Pages, as last pushed to `main`.
- **Local results (localhost:8765)**: a copy served from your own checkout,
  for results recorded but not pushed yet.

Choosing a mode switches to it and reloads the page. The script
keeps a stored copy of the results for each mode, and checks the file's date
before downloading it again.

To serve local results:

1. In a checkout of this repo, run:

   ```sh
   node greasyfork-testing/serve-results.mjs
   ```

   It serves `corpus.json` from `greasyfork-testing/` on port 8765, read
   fresh on each request, so results recorded since show up on the next
   page load.
2. In the script's menu on any Greasy Fork page, choose
   **Local results (localhost:8765)**.
3. If the server can't be reached, the script uses its stored copy of the
   local results. With none stored yet, the status box says the results
   couldn't load and names the command above.

The same server also shows the [results page](#viewing-results) at
`http://localhost:8765/`.

### Derived tags

`validate` replaces `valid.tags` each run. An invalid script gets
`invalid:<reason>` saying why (`require-dead-link`, `require-too-large`,
`bad-match`, `user-style`, ...; the list is in `corpus-help.js`).
Any script also gets tags for features it uses that SourceMonkey doesn't
support but that don't make it invalid:

- `unsupported-grant:<name>`: an API-shaped `@grant` not in the catalog
  ([supported-GM-APIs.md](../docs/user-guide/supported-GM-APIs.md)).
- `malformed-grant`: a `@grant` line that isn't an API name at all (some
  scripts use them as comments).
- `ignored-match`: a `@match` Chrome would refuse, which SourceMonkey drops.
- `unsupported-run-at`: a `@run-at` value SourceMonkey doesn't support, so the
  script runs at `document-idle` instead.
- `icon-dead-link`, `icon-too-large`: an `@icon` that won't download, or is
  over the icon size limit.
- `resource-dead-link`, `resource-too-large`, `resource-other`: a `@resource`
  that won't download, is over SourceMonkey's size limit, or was refused for
  another reason. The script runs without it.
- `ignored-header:@<tag>`: a header another manager acts on and SourceMonkey
  ignores ([supported-headers.md](../docs/user-guide/supported-headers.md)).

`script-gone` is derived separately, from `listing.gone_as_of`, and isn't stored
in `corpus.json` as a tag. `results.html` and `list --tag` treat it like any other
tag. `corpus.db` has `Scripts.gone_as_of` instead.

### Hand-added tags

Hand-added `tags` are for what only running the script shows, such as an
unsupported feature the checks can't see.

- Each is defined in `corpus.json`'s `tags`, with a one-sentence description
  that `results.html` and `show-test-results.user.js` show as its tooltip.
- `set --tag` takes only a defined tag, or a built-in one (from
  `corpus-help.js`) as what made the test fail. It refuses `script-gone`, as do
  `set --untag` and `tag merge`.
- `record-results.mjs tag` manages the definitions: `list`, `add`, `update`
  (the description), `rename`, `merge` (one tag's uses onto another) and
  `remove`. It refuses built-in names.
- A tag names a problem that still exists: once a SourceMonkey gap is fixed
  and its scripts re-tested, the tag comes off them, and `tag remove` drops
  its definition.

### Parallel writers

Multiple agents can record results at once:

- Every write re-reads `corpus.json` under a lock (`corpus.json.lock`),
  changes only what the command names, and replaces the file by rename.
- Readers never see a half-written file, and concurrent writes don't lose each
  other's changes.
- A lock left by a crashed writer is broken after 30 seconds.

### What isn't stored

The script's path under `files/` is looked up from `listing.script_url` rather
than stored: over-long names are truncated to fit the filesystem, so the path
differs between machines. `show` prints it.
