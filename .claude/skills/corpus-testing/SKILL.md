---
name: corpus-testing
description: Test Greasy Fork corpus scripts (greasyfork-testing/) on their live sites and record the results in corpus.json. Covers testing one script, running a batch with parallel agents, pulling their results together, and re-testing earlier failures after a fix. Use when asked to test corpus scripts, re-test failures, or tidy corpus test results.
---

# Testing the Greasy Fork corpus

The corpus (`greasyfork-testing/`) is the 2000 most-installed
Greasy Fork scripts plus others added since, downloaded, with a record per
script in `corpus.json`.
Testing a script means running the downloaded copy on its target site with
`sm-dev`, judging whether it does what it promises, and recording that. The
method is in the `SourceMonkey-dev` skill; this skill adds choosing scripts,
recording results in the corpus, and keeping them tidy.

Where things are:

- `greasyfork-testing/README.md`: the tools and data. Downloading,
  validation, the record format, statuses and blames, the results page. Read
  its "Test results" section once, and its "Adding scripts" section before
  adding any.
- [references/testing-a-script.md](references/testing-a-script.md): what's
  particular to testing and recording corpus scripts. Hand this file to each
  agent in a batch.
- The `SourceMonkey-dev` skill: how to drive `sm-dev`, and in its
  `references/testing-scripts.md`, how to test a script.
- The `SourceMonkey-friction` skill: log tool friction when the work is done.
- `results.html` (served by `serve-results.mjs`, or any static server for
  the folder): the results table, with each tag's description as its tooltip.

Every `.mjs` tool takes `--help`.

## Build first

`sm-dev` runs the built `lib/`, and never builds it, so it can lag the
source: a stale build once made documented commands (`closetab`) fail as
unknown, and would test SourceMonkey as it was, not as it is.

- Run `pnpm run build` before starting any testing.
- Build before launching a batch's agents, not while they run: a build
  swaps `lib/` under every running `sm-dev` session, and a run started
  earlier keeps its old code anyway.
- Agents don't rebuild. One that finds a documented command missing
  reports it.

## Adding scripts to test

To test scripts not in the corpus yet (Greasy Fork IDs or script URLs, a
Greasy Fork search or listing page, or any page that links to scripts), add
them first. The README's "Adding scripts" section has the source types and
options.

```sh
A=greasyfork-testing/add-scripts.mjs
node $A --compare <sources>                # which are new, and how the rest were tested
node $A --add --label-new L <sources>      # label the new ones, to pick them out later
node greasyfork-testing/download-scripts.mjs
node greasyfork-testing/record-results.mjs validate
```

- Choose a label for the collection (`--label-new L`), or `--label-all L`
  to also label the ones already in the corpus.
- Pick the batch with `list --label L --untested --valid ok`, then build
  and test as below. Invalid scripts can't be installed, so they aren't
  tested.

## Picking scripts to test

```sh
R=greasyfork-testing/record-results.mjs
node $R list --untested --valid ok          # candidates, in top2000 rank order
node $R list --label L --untested --valid ok  # one collection, in its rank order
```

`list` doesn't show update dates; filter on them in `results.html` (Test:
untested, sort by Updated) or in `corpus.db` (`Scripts.updated_date`, after
`build-db.mjs`).

`list` marks scripts Greasy Fork no longer has with `(gone as of DATE)`, and
`list --gone` shows only those. Their downloaded copies still run. Add
`--not-gone` to any `list` to leave them out, as when picking scripts to test.

- Prefer valid scripts updated in the last few years; older ones are mostly
  broken against today's sites, which teaches little about SourceMonkey.
- Skip what can't be judged without side effects or an account: game cheats
  and bots, login-only sites, social and dating apps, course and exam sites,
  shopping flows, paid features. Record these as `n/a` without a run,
  with a note starting "Not run:" that says why, so they drop out of
  `list --untested`:
  - `--reason requires-login` for login-only sites and course or exam
    sites, `--reason paid` for paid-feature unlocks.
  - `--reason game` for game cheats, bots and tools.
  - `--reason other` for anything else.
- Don't run scripts that look risky or harmful, for example ones that collect or send
  out private data; record them as `n/a --reason unsafe` instead, with a note
  saying what looked dangerous. Corpus scripts are untrusted;
  `references/testing-scripts.md` in the `SourceMonkey-dev` skill gives what to
  look for. Having a result, they drop out of `list --untested`.
- Do run ones that are only questionable: the test browser has no accounts
  signed in.
- Group a batch by site (YouTube, search engines, scripts that run on every
  site...), so each agent learns one site.

## Running a batch with parallel agents

For more than a handful of scripts, split them across background agents, as
"Many scripts" in the `SourceMonkey-dev` skill's
`references/testing-scripts.md` describes (batch size, how many at once,
cleaning up leftover browsers).

In each agent's prompt:

- Give it its script IDs and a run name prefix of its own (`DhA`, `DhB`,
  ...; never `D1`/`D2`, which are the person's).
- Tell it the scratchpad is shared with the other agents, so its file names
  start with its prefix (`DhA-result-14178.json`).
- Tell it to read
  [references/testing-a-script.md](references/testing-a-script.md) first.
- Add site hints (which sites block headless, which to avoid).
- Tell it to record its own results with `record-results.mjs import-results`
  (safe to run in parallel).
- Tell it not to edit results.html, TODO.md or the friction log, but to
  report new tags, SourceMonkey gaps and friction back to you.

Keep notes as reports arrive (a scratchpad file), since there are many.

### Pulling the results together

When every agent has reported:

1. **Check completeness.** Every ID has a `test`; `scripts/sm-dev list`
   shows no leftover runs; `git status` shows no stray files.
2. **Merge duplicate tags.** Agents define tags independently; two names for
   one problem (`idle-after-load` / `onload-after-idle`) become one with
   `tag merge old new`.
3. **Check new tags' descriptions** with `tag list`, and fix one with
   `tag update NAME DESCRIPTION`.
4. **Check blames against each other.** One agent's `sourcemonkey` blame can
   contradict another's evidence (for example our cross-manager tests showing
   Tampermonkey behaves the same). Re-record with `set ID --test fail --blame
   unknown --note-file F` saying why, rather than leave a wrong blame.
5. **Fix bad notes.** `show ID` lists them in order; `set ID
   --replace-note N --note-file F` rewrites note N (from 1), and
   `--remove-note N` drops a superseded one. Never edit corpus.json by hand.

6. **Report SourceMonkey gaps** to the person, with evidence, and offer
   TODO.md entries (the README says a `sourcemonkey` failure should get one).
7. **Log friction** with the `SourceMonkey-friction` skill: a new entry per
   batch, listing the IDs, with repeats of earlier items marked as such.
8. Tell the person the totals and the SourceMonkey gaps.

## Re-testing after a fix

When a SourceMonkey fix lands, re-test the scripts it should have fixed.

Find them by tag or blame:

- With `record-results.mjs list`, which filters by tag and test status:

  ```sh
  node $R list --tag setclipboard-callback    # a tag names the gap
  node $R list --test fail                    # all failures
  ```

- With SQL over `corpus.db`, for anything `list` can't filter on, such as
  blame. `build-db.mjs --query` rebuilds the database from `corpus.json`
  (about a second) and runs the query, so it sees results imported just now:

  ```sh
  node greasyfork-testing/build-db.mjs --query \
    "SELECT script_id, test_status FROM ScriptResults WHERE test_blame = 'sourcemonkey'"
  ```

  - Add `--no-build` to query the database as it is.
  - The tables and their columns are in `greasyfork-testing/schema.sql`.

For each one:

- Build with the fix in it first (see [Build first](#build-first)).
- Re-read the old notes (`show ID`): they say what failed and how it was
  checked. Repeat that check.
- Record the new result with `set ID --test ...`. It replaces `test`, and the
  new note is appended, so say what changed: "Re-tested after <commit>
  (<fix>): now passes; ..." or "still fails: ...".
- Untag the fixed gap's tag (`--untag`), and once no script carries it,
  drop its definition with `tag remove`.
- A script can fail for a second reason once the first is gone. Record that
  as its own failure, with its own blame.

Results also go stale when the downloaded copy changes, as after
`download-scripts.mjs --update` and `validate` (README: "Updating the
scripts"). `list --stale` and `results.html` flag a test whose `version`
differs from the copy in `files/`. Re-test those the same way, leaving out
the "Not run:" `n/a` records: `list --stale --test pass`, then `--test fail`
and `--test inconclusive`.

`list --test fail` includes `site-gone` failures, which no SourceMonkey fix or
new copy of the script changes. Skip those when re-testing (`show ID` gives the
blame), unless the site may have come back.
