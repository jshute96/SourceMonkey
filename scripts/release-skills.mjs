#!/usr/bin/env node
// Copy the agent skills into the skills release repo, and set the
// version in its manifests. See docs/releasing.md#releasing-the-skills.
//
// Usage:
//   node scripts/release-skills.mjs <version> [options]
//
// Options:
//   --target DIR     The release repo. Default: ../SourceMonkey-skills.
//   --same-version   Allow the release repo's current version.
//   --allow-dirty    Copy uncommitted changes in skills/ too.
//   --dry-run        Report what would change, and write nothing.
//   --no-validate    Skip `claude plugin validate` and `agy plugin validate`.
//
// What it writes:
// - Only `plugins/<plugin>/skills/` and the `version` fields in the
//   release repo (github.com/jshute96/SourceMonkey-skills).
// - The repo's other files (README, LICENSE, marketplace files,
//   manifests) are hand-written there.
// - It commits nothing.
//
// Which skills go where:
// - PLUGINS below lists each plugin's skills.
// - A skill no plugin ships goes in UNRELEASED.
// - A skill in neither is an error, so a new one isn't left out.
//
// Versions:
// - X.Y.Z matches a SourceMonkey release. X.Y.Z.N is a skills update
//   between releases.
// - It must be newer than the release repo's, since installed copies
//   update only when the version changes. `--same-version` allows the
//   current one, for more changes before it's pushed.

import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Each plugin in the release repo, and the skills (directories under `skills/`) it gets. */
export const PLUGINS = {
  'sourcemonkey': ['SourceMonkey-dev', 'SourceMonkey-userscripts', 'install-in-SourceMonkey', 'userscript-collections'],
  'sourcemonkey-tampermonkey': ['install-in-Tampermonkey'],
  'sourcemonkey-violentmonkey': ['install-in-Violentmonkey'],
  'sourcemonkey-greasyfork': ['publish-on-GreasyFork'],
};

/** Skills under `skills/` that no plugin ships. */
export const UNRELEASED = ['SourceMonkey-friction'];

const CLAUDE_MARKETPLACE = '.claude-plugin/marketplace.json';
const CODEX_MARKETPLACE = '.agents/plugins/marketplace.json';
/** Each plugin's manifests that carry a version. Claude's `plugin.json` has none: its marketplace entry's version decides updates. */
const VERSIONED_MANIFESTS = ['plugin.json', '.antigravity-plugin/plugin.json'];

function git(args, cwd = REPO) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || '').trim()}`);
  return r.stdout;
}

/** The skill directories under `skills/`, from the files git tracks there. */
export function trackedSkills() {
  const names = new Set();
  for (const file of git(['ls-files', '-z', 'skills']).split('\0').filter(Boolean)) {
    const parts = file.split('/');
    if (parts.length > 2) names.add(parts[1]);
  }
  return [...names].sort();
}

/** Problems with PLUGINS and UNRELEASED against the skills that exist. Empty when they agree. */
export function mappingProblems(skills, plugins = PLUGINS, unreleased = UNRELEASED) {
  const problems = [];
  const placed = new Map();
  for (const [plugin, list] of Object.entries(plugins)) {
    for (const skill of list) {
      if (placed.has(skill)) problems.push(`The skill ${skill} is in both ${placed.get(skill)} and ${plugin}`);
      else placed.set(skill, plugin);
    }
  }
  for (const skill of unreleased) {
    if (placed.has(skill)) problems.push(`The skill ${skill} is in ${placed.get(skill)} and also listed as unreleased`);
  }
  for (const skill of [...placed.keys(), ...unreleased]) {
    if (!skills.includes(skill)) problems.push(`The skill ${skill} is listed, but skills/${skill} doesn't exist`);
  }
  for (const skill of skills) {
    if (!placed.has(skill) && !unreleased.includes(skill)) {
      problems.push(`The skill ${skill} is in no plugin. Add it to PLUGINS or UNRELEASED in scripts/release-skills.mjs`);
    }
  }
  return problems;
}

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?$/;

/** The version's numbers, with a missing fourth as 0, or null if it isn't X.Y.Z or X.Y.Z.N. */
export function parseVersion(v) {
  const m = VERSION_RE.exec(v ?? '');
  return m ? [m[1], m[2], m[3], m[4] ?? '0'].map(Number) : null;
}

export function compareVersions(a, b) {
  const pa = parseVersion(a), pb = parseVersion(b);
  for (let i = 0; i < 4; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/**
 * Why `version` can't be released, or null if it can.
 * - `packageVersion`: package.json's, the version of the next SourceMonkey release.
 * - `latestTag`: the newest vX.Y.Z tag, the last SourceMonkey release (null if none).
 * - `current`: the version the release repo has now (null if none).
 * - `sameVersion`: allow `current` itself.
 */
export function versionProblem(version, { packageVersion, latestTag, current, sameVersion = false }) {
  const parsed = parseVersion(version);
  if (!parsed) return `The version ${version} must be X.Y.Z or X.Y.Z.N`;
  const released = latestTag?.replace(/^v/, '') ?? null;
  const fourPart = version.split('.').length === 4;
  // A fourth number marks an update after a release, so it goes only on the latest tag.
  const allowed = fourPart ? [released] : [packageVersion, released];
  const base = version.split('.').slice(0, 3).join('.');
  if (!allowed.includes(base)) {
    const choices = [...new Set([packageVersion, released].filter(Boolean))];
    const forms = choices.map((v) => (v === released ? `${v} or ${v}.N` : v));
    return `The version ${version} doesn't match a SourceMonkey release. Use ${forms.join(', or ')}`;
  }
  if (current && parseVersion(current)) {
    const order = compareVersions(version, current);
    if (order < 0) return `The version ${version} is older than the release repo's ${current}`;
    if (order === 0 && !sameVersion) {
      return `The release repo already has version ${version}. Use a newer version, or \`--same-version\` to update ${version} before it's pushed`;
    }
  }
  return null;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function writeJson(file, data) {
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

/** Problems with the release repo's manifests: each plugin in PLUGINS needs its marketplace entries and manifests. */
export function targetProblems(target, plugins = PLUGINS) {
  const problems = [];
  const names = Object.keys(plugins);
  for (const file of [CLAUDE_MARKETPLACE, CODEX_MARKETPLACE]) {
    const full = path.join(target, file);
    if (!existsSync(full)) { problems.push(`The release repo has no ${file}`); continue; }
    const listed = (readJson(full).plugins ?? []).map((p) => p.name);
    for (const name of names) if (!listed.includes(name)) problems.push(`${file} has no entry for the plugin ${name}`);
    for (const name of listed) if (!names.includes(name)) problems.push(`${file} lists the plugin ${name}, which PLUGINS doesn't have`);
  }
  for (const name of names) {
    for (const file of ['.claude-plugin/plugin.json', ...VERSIONED_MANIFESTS]) {
      if (!existsSync(path.join(target, 'plugins', name, file))) problems.push(`The plugin ${name} has no ${file}`);
    }
  }
  return problems;
}

/** The release repo's current version, from its Claude marketplace entries (null if they have none). */
export function currentVersion(target) {
  const versions = (readJson(path.join(target, CLAUDE_MARKETPLACE)).plugins ?? []).map((p) => p.version).filter(parseVersion);
  return versions.sort(compareVersions).at(-1) ?? null;
}

/**
 * Replaces each plugin's `skills/` with git's tracked files of its skills,
 * keeping file modes. It copies the files as they are on disk, so the
 * caller checks they match the commit. A tracked file deleted on disk
 * (with --allow-dirty) is left out. Returns the files written.
 */
export function copySkills(target, plugins = PLUGINS, { dryRun = false } = {}) {
  const written = [];
  for (const [plugin, skills] of Object.entries(plugins)) {
    const dest = path.join(target, 'plugins', plugin, 'skills');
    if (!dryRun) rmSync(dest, { recursive: true, force: true });
    for (const skill of skills) {
      for (const file of git(['ls-files', '-z', `skills/${skill}`]).split('\0').filter(Boolean)) {
        const from = path.join(REPO, file);
        if (!existsSync(from)) continue;
        const to = path.join(dest, path.relative('skills', file));
        written.push(path.relative(target, to));
        if (dryRun) continue;
        mkdirSync(path.dirname(to), { recursive: true });
        copyFileSync(from, to);
        chmodSync(to, statSync(from).mode);
      }
    }
  }
  return written;
}

/** Sets `version` in the Claude marketplace entries and each plugin's versioned manifests. Returns the files changed. */
export function setVersion(target, version, plugins = PLUGINS, { dryRun = false } = {}) {
  const changed = [];
  const update = (file, apply) => {
    const full = path.join(target, file);
    const before = readFileSync(full, 'utf8');
    const data = JSON.parse(before);
    apply(data);
    const after = JSON.stringify(data, null, 2) + '\n';
    if (after === before) return;
    changed.push(file);
    if (!dryRun) writeFileSync(full, after);
  };
  update(CLAUDE_MARKETPLACE, (m) => { for (const p of m.plugins) p.version = version; });
  for (const name of Object.keys(plugins)) {
    for (const file of VERSIONED_MANIFESTS) update(path.join('plugins', name, file), (m) => { m.version = version; });
  }
  return changed;
}

/** Runs a validator if it's installed. Returns true (passed), false (failed) or null (not installed). */
function validate(command, args) {
  const r = spawnSync(command, args, { encoding: 'utf8' });
  if (r.error?.code === 'ENOENT') return null;
  if (r.status !== 0) {
    process.stdout.write(r.stdout ?? '');
    process.stderr.write(r.stderr ?? '');
  }
  return r.status === 0;
}

function usage() {
  return 'Usage: node scripts/release-skills.mjs <version> [--target DIR] [--same-version] [--allow-dirty] [--dry-run] [--no-validate]';
}

function main(argv) {
  let version = null, target = path.resolve(REPO, '..', 'SourceMonkey-skills');
  let dryRun = false, runValidators = true, sameVersion = false, allowDirty = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(usage()); return 0; }
    else if (a === '--dry-run') dryRun = true;
    else if (a === '--no-validate') runValidators = false;
    else if (a === '--same-version') sameVersion = true;
    else if (a === '--allow-dirty') allowDirty = true;
    else if (a === '--target') {
      const dir = argv[++i];
      if (!dir || dir.startsWith('-')) { console.error(`The \`--target\` option needs a directory\n${usage()}`); return 2; }
      target = path.resolve(dir);
    }
    else if (a.startsWith('-')) { console.error(`Unknown option ${a}\n${usage()}`); return 2; }
    else if (version) { console.error(`Unexpected argument ${a}\n${usage()}`); return 2; }
    else version = a;
  }
  if (!version) { console.error(usage()); return 2; }

  const fail = (problems) => { for (const p of problems) console.error(`ERROR: ${p}`); return 1; };

  if (!existsSync(path.join(target, '.git'))) {
    return fail([`The release repo isn't at ${target}. Clone https://github.com/jshute96/SourceMonkey-skills there, or give its path with \`--target\``]);
  }
  const mapping = mappingProblems(trackedSkills());
  if (mapping.length) return fail(mapping);
  const manifests = targetProblems(target);
  if (manifests.length) return fail(manifests);

  const dirty = git(['status', '--porcelain', '--untracked-files=no', '--', 'skills']).trim();
  if (dirty && !allowDirty) {
    return fail([`The skills/ directory has uncommitted changes. Commit them first, so the release matches a commit, or use \`--allow-dirty\` to try it out:\n${dirty}`]);
  }

  const packageVersion = readJson(path.join(REPO, 'package.json')).version;
  const latestTag = git(['tag', '-l', 'v*', '--sort=-v:refname']).split('\n').find((t) => /^v\d+\.\d+\.\d+$/.test(t)) ?? null;
  const current = currentVersion(target);
  const problem = versionProblem(version, { packageVersion, latestTag, current, sameVersion });
  if (problem) return fail([problem]);
  if (dirty) console.log('Note: copying uncommitted changes in skills/.');

  const files = copySkills(target, PLUGINS, { dryRun });
  const changed = setVersion(target, version, PLUGINS, { dryRun });
  const verb = dryRun ? 'Would copy' : 'Copied';
  console.log(`${verb} ${files.length} files into ${Object.keys(PLUGINS).length} plugins.`);
  console.log(changed.length ? `${dryRun ? 'Would set' : 'Set'} version ${version} in: ${changed.join(', ')}` : `The manifests already give version ${version}.`);
  if (dryRun) return 0;

  if (runValidators) {
    const results = [
      ['claude plugin validate', validate('claude', ['plugin', 'validate', target])],
      ...Object.keys(PLUGINS).map((name) => [`agy plugin validate ${name}`, validate('agy', ['plugin', 'validate', path.join(target, 'plugins', name)])]),
    ];
    for (const [what, ok] of results) console.log(`${what}: ${ok === null ? 'not installed, skipped' : ok ? 'passed' : 'FAILED'}`);
    if (results.some(([, ok]) => ok === false)) return 1;
  }

  console.log(`\nChanges in ${target}:`);
  process.stdout.write(git(['status', '--short'], target) || '(none)\n');
  console.log(`\nReview them, then commit, tag v${version} and push there.`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
