# Releasing

A release is one version, tagged `vX.Y.Z`, of everything this repo
ships. All the parts share that version number.

## What a release contains

- **The extension**, in two zips built from the same `dist/`:
  - `SourceMonkey-vX.Y.Z.zip`, attached to the GitHub release, for
    people who install it with **Load unpacked**. Its manifest keeps
    `key`, so it gets the same extension ID as the store copy, which
    sm-dev relies on to find SourceMonkey in a person's own Chrome.
  - `SourceMonkey-vX.Y.Z-store.zip`, uploaded by hand to the Chrome Web
    Store. The store refuses a manifest with `key`, so this zip leaves
    it out.
- **The npm packages**, published to npm and also attached to the
  GitHub release as `.tgz` files:
  - `sourcemonkey`: sm-dev and the Playwright test fixture, for a
    userscript repo to install as a dev dependency. It also still holds
    the agent skills, which are now released as plugins instead.
  - `sm-dev`: a small wrapper that depends on `sourcemonkey`, so
    `npx sm-dev` works.
- **The GitHub release** itself, with notes giving the install
  commands.
- **The agent skills**, as plugins in the
  [SourceMonkey-skills](https://github.com/jshute96/SourceMonkey-skills)
  repo. See [Releasing the skills](#releasing-the-skills).

`scripts/release.sh` builds all of these, checks them, tags the
commit and creates the GitHub release. Publishing to npm and uploading
to the store come after you've checked the release.

## Procedure

1. Check that `package.json`, `src/manifest.json` and
   `packages/sm-dev/package.json` all give the version to release, and
   that it's committed and pushed. Step 6 of the last release usually
   set it already.
2. Build the release and create a draft GitHub release with its files:
   ```sh
   scripts/release.sh
   ```
3. Open the draft on GitHub (the script prints its URL), check it, and
   click **Publish release**.
4. Publish the release's packages to npm:
   ```sh
   scripts/release.sh --publish-npm vX.Y.Z
   ```
5. Upload `/tmp/SourceMonkey-vX.Y.Z-store.zip` in the Chrome Web Store
   developer dashboard and submit it for review.
6. Release the skills at the same version, as in
   [Releasing the skills](#releasing-the-skills).
7. Bump the version in the three files from step 1 to the next
   development version. Commit and push.

`scripts/release.sh --help` describes each command, and the comment at
the top of the script each step it takes.

## Releasing the skills

The skills are released as plugins in the
[SourceMonkey-skills](https://github.com/jshute96/SourceMonkey-skills)
repo, for Claude Code, Codex, Antigravity and `npx skills`.

- **The skills are developed here**, under `skills/`.
  `scripts/release-skills.mjs` copies them into that repo's
  `plugins/<plugin>/skills/`, and sets the version in its manifests.
- **The release repo's own files live only there**: its README,
  LICENSE, marketplace files and each plugin's manifests. Edit them
  there.
- **`PLUGINS` in the script lists the skills each plugin gets.** A
  skill that no plugin ships goes in `UNRELEASED`. The script and
  `tests/unit/release-skills.test.mjs` fail on a skill in neither.
  - A new plugin also needs its entries in the release repo's two
    marketplace files, and its manifests, written by hand.

### Versions

- **With a SourceMonkey release**, the skills get the same version,
  `X.Y.Z`.
- **Between releases**, a skills update adds a fourth number to the
  last release's version: `X.Y.Z.1`, then `X.Y.Z.2` and so on. After a
  release, `package.json` already gives the next version, so the base
  is the latest `vX.Y.Z` tag.
- **Each release needs a new version.** Installed plugins update only
  when the version changes. The script refuses one that isn't newer
  than the release repo's, unless `--same-version` is given.
  `--same-version` is for more changes to a version that isn't pushed
  yet.

### Procedure

1. Clone the release repo next to this one, if it isn't there yet,
   and pull its latest changes:
   ```sh
   git clone https://github.com/jshute96/SourceMonkey-skills.git ../SourceMonkey-skills
   git -C ../SourceMonkey-skills pull
   ```
2. Commit the changes to `skills/` here. The script copies the skills
   only from a clean `skills/`, so the release matches a commit.
   `--allow-dirty` skips that check, for trying a release out.
3. Copy the skills and set the version:
   ```sh
   node scripts/release-skills.mjs X.Y.Z      # or X.Y.Z.N
   ```
   - It then runs `claude plugin validate` and `agy plugin validate` on
     the result, and reports whether each passed. It reports a validator
     that isn't installed as skipped.
   - `--dry-run` reports what it would copy and change, without
     writing anything.
4. In `../SourceMonkey-skills`, review the changes, then commit, tag
   and push them:
   ```sh
   cd ../SourceMonkey-skills
   git add -A
   git commit -m "Skills vX.Y.Z"
   git tag vX.Y.Z
   git push origin main vX.Y.Z
   ```

## Building without releasing

To build a distributable zip without releasing:

```sh
scripts/zip_extension.sh                   # writes /tmp/SourceMonkey.zip
scripts/zip_extension.sh --release X.Y.Z   # versioned zip, plus the store zip
```
