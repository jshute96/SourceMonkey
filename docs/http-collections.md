# HTTP and manifest collections

SourceMonkey accepts userscripts from `http(s)://` URLs in addition to
local `file://` paths, and supports a JSON **manifest** format that
works for both local and remote collections. Implemented in
`src/extension/directories.ts` (URL detection, fetchers, scanners) and consumed
by the [script store](storage.md). Companion to
[file-access.md](file-access.md) for the local-filesystem story.

## What you can point at

- An **http(s) URL ending in `.user.js`** → installed into a scripts
  collection — by default the built-in one for its scheme
  (`Scripts from web` or `Scripts from GitHub`), or whichever the
  install page's dropdown picks — see
  [storage.md](storage.md#container-collections). The script is added
  to that container's `scriptIds` list rather than minting its own
  collection row.
- **Anything whose pathname's basename is `script_manifest.json`** →
  treated as a **manifest** that lists script URLs. The manifest itself
  can live at:
  - an `http(s)://` URL,
  - a `file://` URL, or
  - an absolute local filesystem path.
- A **github.com URL** — see the GitHub section below.

The manifest filename is fixed — `script_manifest.json` is the only
name we recognize.

The URL's *pathname* drives the basename test, so query strings and
fragments don't break detection (`…/foo.user.js?v=2` still classifies
as a single-file URL; `…/script_manifest.json?token=…` still
classifies as a manifest).

Other http URLs (no recognized suffix) are rejected with a message
that points at the supported shapes.

## GitHub URLs

Paste a `github.com` browser URL straight in — SourceMonkey
recognizes three shapes:

- **A single file**: `https://github.com/<o>/<r>/blob/<ref>/<path>`
  whose path ends in `.user.js`, or whose basename is
  `script_manifest.json`.
  - Rewritten to its `raw.githubusercontent.com` counterpart at
    add-collection time. A `.user.js` URL is installed into a scripts
    collection (`Scripts from GitHub` by default); a
    `script_manifest.json` URL is stored as a regular HTTP manifest
    collection.
  - Why: the `github.com/.../blob/...` URL serves an HTML rendering, not
    the raw bytes.
  - The reverse `githubRawToBlobUrl` (in `github-provider.ts`) converts
    back for any UI link target — the bubble and Location row link to
    the github page, not the raw URL.
- **A directory**: `https://github.com/<o>/<r>/tree/<ref>/<path>`
  (a `/blob/<ref>/<dir>` typo is also accepted).
  - Stored as-is. Scanned via the GitHub Contents API (one call per
    walked directory) to discover `.user.js` entries recursively, with
    the same `MAX_SCAN_DEPTH` cap as local directory collections.
  - Each entry fetches from its raw URL; the viewer's Location row
    links to the github.com `/blob/<ref>/<path>` view.
- **A repo root**: `https://github.com/<o>/<r>` (with optional
  trailing `/` or `.git`).
  - Treated as the equivalent of `https://github.com/<o>/<r>/tree/<default-branch>`.
  - The default branch is resolved once at add time via the repo
    metadata endpoint and baked into the stored collection path so refresh
    is deterministic afterwards. The resolved URL is what appears in
    the collections-page heading.

Limits:

- A `.user.js` file deleted from the repo (or absent on the resolved
  branch) drops off the collection on the next refresh — same handling
  as a local-directory collection. Only a listing that comes back
  *entirely* empty leaves the rows behind as `missing`; see
  [storage.md](storage.md#vanished-entries).
- Unauthenticated GitHub API budget is **60 requests / hour / IP**.
  Each repo-root add costs one call (metadata); each refresh costs one
  Contents-API call per walked directory. Per-script raw fetches don't
  count against this budget — `raw.githubusercontent.com` has no API
  rate limit and uses ETag-based conditional GETs, so refresh of
  unchanged scripts is bandwidth-cheap.
- **Authenticated requests** (via the GitHub token on the Options
  page) raise the API budget to **5000/hour** and unlock private
  repos. See the [GitHub authentication](#github-authentication)
  section below.
- Branch names containing slashes (e.g. `feature/foo`) aren't
  supported — the parser takes the first ref segment as `<ref>` and
  treats everything after as the path.
- A repo's default branch can change after the collection is added; the
  stored URL keeps the originally-resolved branch (re-add to track a
  new default).

## GitHub authentication

A personal access token configured on the Options page lets
SourceMonkey:

- **Fetch private repos** — needed for both Contents-API scans and
  per-script raw fetches.
- **Raise the API rate limit** from 60/hour (per-IP) to 5000/hour
  (per-token) against `api.github.com`.

Where the token is sent:

- `api.github.com` — repo-metadata + Contents-API calls.
- `raw.githubusercontent.com` — per-script raw fetches.
- Nothing else — host gate is strict; no token leaks to other origins.

Notable omission: `github.com/<o>/<r>/raw/<ref>/<path>`.

- That route 302s to `raw.githubusercontent.com`.
- The Fetch spec strips `Authorization` on cross-origin redirects,
  so the token wouldn't survive the hop.
- `normalizeGithubInput` rewrites `/blob/` + bare-repo URLs to the
  raw form at add time, so the common case is already handled.

What benefits automatically (no per-call opt-in needed):

- Single-file HTTP collections at a GitHub URL.
- Manifest collections, including per-entry resolved URLs.
- `@require` / `@resource` / `@icon` fetches targeting GitHub.

All flow through `fetchHttpText` / `fetchResourceBytes`, both of
which spread `githubAuthHeaders(url)` into the request headers. From a
page the read itself is made by the service worker
([logging.md](logging.md#keeping-the-errors-panel-clean)), which
attaches the same headers from its own copy of the token — so the token
never rides on a message.

Token scope: **Contents: Read-only** is enough for a fine-grained
PAT. See the Options page for the step-by-step.

## Manifest format

The manifest body is JSON. Two shapes are accepted:

- A bare array of strings:
  ```json
  ["foo.user.js", "sub/bar.user.js", "https://elsewhere/baz.user.js"]
  ```
- An object with a `scripts` array:
  ```json
  { "scripts": ["foo.user.js", "sub/bar.user.js"] }
  ```

A list element is either a URL string, or an object whose `path`
field holds that string:

```json
{ "scripts": [{ "path": "foo.user.js", "note": "my fork" }] }
```

- Fields other than `path` are ignored, so a manifest can carry extra
  per-script bookkeeping without SourceMonkey needing to know about it.
- An object entry without a string `path` fails the source.
- An entry whose path doesn't end in `.user.js` is skipped, as every
  other way of adding a script requires that extension.

Resolution rules for the entry URL:

- **Absolute** URLs are used verbatim (any scheme `fetch()` accepts).
- **Relative** URLs resolve against the manifest URL via standard
  RFC 3986 semantics — the manifest's last path segment is replaced.
  So `foo.user.js` listed in
  `https://example.com/scripts/script_manifest.json` becomes
  `https://example.com/scripts/foo.user.js`; the same entry in
  `/home/me/scripts/script_manifest.json` becomes
  `file:///home/me/scripts/foo.user.js`.

Entries are trimmed; empty strings are dropped. Duplicates collapse
to the first occurrence. An entry that is neither a string nor an
object with a `path` string, or a body that isn't one of the two
supported shapes, fails the whole source with a `scanError`.

### Local vs HTTP — same manifest, different scheme

Because a manifest's entries resolve against *its own* URL, the same
manifest JSON can be tested locally and then served unchanged over
HTTP. A typical workflow:

1. Write `script_manifest.json` next to your `*.user.js` files (or
   make it with `sm-dev manifest <dir> --create`).
2. Add the local path (e.g. `/home/me/scripts/script_manifest.json`)
   as a collection in SourceMonkey to verify the entries load and inject.
3. Serve the directory over HTTP; replace the collection with the
   `https://…/script_manifest.json` URL. The script contents and
   stable IDs come from `relativePath` (the entry's path text), so
   identity carries across the swap.

## Conditional GETs (the `unchanged` path)

The fetch-or-skip optimization is per *entry URL*, not per collection.
That means a manifest can mix schemes and each entry picks the right
strategy:

- **http(s)://** entries use a conditional GET. After every successful
  fetch we store the response's `ETag` and `Last-Modified` headers on
  the script row (`httpEtag` / `httpLastModified`, see
  [storage.md](storage.md)). On the next refresh those values are
  replayed as `If-None-Match` and `If-Modified-Since`. A `304` response
  surfaces as `FetchResult.unchanged` and `rebuildCollection` keeps the
  prior content + validators verbatim — no re-parse, no `loadedAt`
  bump. A `200` response replaces both the body and the validators.
- **file://** entries — in a local-directory collection, reached
  through a manifest, or added on their own into the file container —
  take the pre-fetch listing skip: if Chrome's `addRow(...)` listing
  reports the same `size + mtime` as the stored entry, no fetch happens
  at all. (A manifest or container refresh lists each entry's folder
  once to get that stat; an entry whose folder won't list just
  re-fetches.)

When none of the cheap pre-fetch skips fire (HTTP servers that don't
return validators; a local file whose folder wouldn't list), `buildScriptFromText` falls
back to a content-hash compare against the prior row's `contentHash`
and preserves `loadedAt` if the bytes are identical. So the
"unchanged → no flash" outcome is uniform across every collection/scheme
combination; see [storage.md](storage.md#change-detection-the-last-change-token).

We pass `cache: 'no-store'` on the underlying HTTP `fetch()` so the
browser's HTTP cache can't serve a stale 200 without revalidation —
our own stored validators are the source of truth.

**Manifest body**: only the per-script fetches use conditional GETs
today. The manifest URL itself is re-downloaded every refresh — the
parsed list is small, and stashing a manifest-level ETag on the
collection row is tracked in `TODO.md`.

## Vanished entries (manifest only)

- **Detection**: if a manifest used to list a script and no longer
  does, the script row is **deleted**. The manifest is the user's
  source of truth — removing an entry is an explicit removal, and that
  holds even when the new manifest is empty — the same rule a
  directory collection follows (see
  [storage.md](storage.md#vanished-entries)).
- **Re-adding an entry mints a fresh row.** Identity isn't preserved
  across a delete + re-add — the new row gets a new UUID and starts
  `enabled: true`. Same for a directory file that is deleted and
  restored across two refreshes; only a file still absent from an
  *empty* scan keeps its row (and its `enabled: false`) across the gap.
- **Identity is by entry text**: `relativePath` for manifest
  collections is the entry string from the JSON (the `path` value, for
  object entries), so reformatting `foo.user.js` to `./foo.user.js` is
  treated as deleting the old entry and adding a new one — the old
  row's `enabled` state is lost.
  - The JSON *shape* doesn't matter: rewriting `"foo.user.js"` as
    `{"path": "foo.user.js"}` keeps the same row, and editing the
    other fields on an object entry changes nothing.
- **Scripts in a container can't vanish**: the URL either fetches or
  errors, and the row stays either way — the user added it, so the
  user removes it. (A `file://` one is still stat'ed from its folder's
  listing, for the skip and for the `deleted` / `update available` chips, but
  a listing that lacks it never drops it.)

## Unreadable manifest

- If the manifest body itself can't be fetched (network error, 404,
  …) or doesn't parse as JSON / one of the supported shapes, the
  collection records a `scanError` and **leaves every script untouched** —
  content, status, and `enabled` state all preserved.
- An http(s) manifest that answers with a *web page* (a login wall)
  counts as unfetchable rather than unparseable: `fetchHttpText`
  rejects markup, so the error names the page instead of complaining
  about a `<` in the JSON. It says "not JSON", not "not JavaScript" —
  the fetcher takes an `expects` hint for exactly this call. The
  `file://` leg has no such check yet — see TODO.md.
- This matches the [storage.md](storage.md) policy for unreadable
  directory listings: we don't auto-disable scripts because the collection
  is temporarily unreachable (timed-out creds, flaky network).
- The collections page surfaces the `scanError` as a banner on the collection
  section so the failure is visible.

## Query-string propagation

- The manifest URL's query string is propagated onto each *same-origin
  relative* entry's resolved URL.
- Use case: GitHub raw URLs that carry a `?token=…` for private repos —
  one token on the manifest URL flows through to every script entry
  without having to repeat it per row.
- Propagation rules (in `resolveManifestEntryUrl`):
  - If the entry brings its own `?…`, the entry's query wins.
  - If the resolved entry is cross-origin from the manifest, the
    manifest's query is **not** copied (the token is scoped to its
    origin).
  - If the entry is same-origin and has no query of its own, it
    inherits the manifest's `?…`.

## Permissions

- `<all_urls>` in `host_permissions` covers any `http(s)` origin, so
  no per-host grant is needed for HTTP manifests or entries.
- Local manifests + file:// entries still need the
  `chrome://extensions` "Allow access to file URLs" toggle (the same
  one local directory collections already require).
- Manifest entries are scheme-gated: a resolved entry URL must use
  `http:`, `https:`, or `file:`. Anything else (`data:`,
  `chrome-extension:`, `blob:`, …) fails the collection with a clear
  error. This mirrors the suffix-test policy on the collection URL
  itself — a manifest the user added shouldn't be able to escalate
  the SW's `<all_urls>` reach into smuggled inline content or
  cross-extension probing.

## Where `relativePath` and `fileUrl` come from

| Collection kind            | `relativePath` (display + identity)    | `fileUrl` (what gets fetched)                       |
|------------------------|----------------------------------------|-----------------------------------------------------|
| Local directory        | path relative to the root              | `pathToFileUrl(join(root, rel))`                    |
| Container (file)       | full URL or absolute fs path           | `relativePath` (URL-coerced via `pathToFileUrl`)    |
| Container (http)       | full http(s) URL                       | `relativePath` (URL passes through)                 |
| Container (github)     | full raw.githubusercontent.com URL     | `relativePath` (URL passes through)                 |
| Manifest entry         | raw manifest entry (relative or abs)   | `resolveManifestEntryUrl(rel, collectionCanonicalUrl(manifest)).href` |
| GitHub directory entry | path relative to the collection dir        | `https://raw.githubusercontent.com/<o>/<r>/<ref>/<dir>/<rel>`     |

`collectionCanonicalUrl()` turns a raw local path into its `file://` URL;
URLs pass through. `scriptAbsolutePath()` returns the resolved URL
for any URL-backed collection so the viewer's **Location** row works the
same way for all kinds.

## Module surface

The pure classifiers live in `src/file-locations.ts` and
`src/extension/location-kinds.ts` (`containerKindForSingleFileInput`),
re-exported through `directories.ts`. Pages that only label locations,
like the toolbar popup, import them without the fetch and scan code.

Collection-kind classifiers (all scheme-agnostic — they classify by the
input's pathname suffix, regardless of `http://`, `file://`, or raw
path form):

- `isSingleFileInput(s)` — pathname ends in `.user.js`. Gates the
  add-collection dispatch that routes the input into a container
  collection.
- `isManifestCollection(s)` — pathname's basename is `script_manifest.json`
  (re-exported as `MANIFEST_FILENAME`). Arbitrary `.json` files are
  rejected.
- `isGithubDirCollection(s)` — github.com URL pointing at a directory.
- `isContainerCollection(s)` — any `container:…` path.
  `containerKind(s)` / `containerPath(kind)` — extract / build the fixed
  path of a built-in default (`container:file|http|github`); null for a
  user-created `container:<uuid>`, which `newContainerPath()` mints.
  `collectionKind(s)` — `'scripts' | 'directory' | 'manifest'`.
- `containerKindForSingleFileInput(s)` — classify a script location
  into `'file' | 'http' | 'github'`: which default container it lands in
  when none is chosen, and which scheme chip its row wears.

Scheme classifiers (used at the rare call sites that genuinely care):

- `isHttpUrl(s)` / `isFileUrl(s)`.

Normalizers (turn whichever input form the user gave into the form
needed for I/O — used everywhere instead of branching on scheme):

- `collectionCanonicalUrl(s)` — to URL form (raw paths get wrapped as
  `file://`, URLs pass through).
- `locationFsPath(s)` — the inverse for local inputs (file:// → bare
  fs path with percent-decoded segments; raw paths pass through).
- `normalizeCollectionInput(s)` — at add-collection time, rewrites the user's
  input to the canonical form the rest of the pipeline expects: a
  github.com `/blob/.../foo.user.js` (or a `/blob/.../script_manifest.json`)
  URL becomes its raw counterpart; a bare repo URL becomes
  `tree/<default-branch>` after a metadata API call; everything else
  passes through. Async because the bare-repo case does I/O and can
  throw on rate-limit / 404.
- `canonicalCollectionInput(s)` — runs right after it, and picks one
  spelling per location so every entry point stores the same
  `relativePath`: a `file://` URL collapses to its bare path, and a
  Windows path gets `/` separators; http(s) URLs, POSIX paths and
  `file://` URLs naming another computer pass through. See
  [install-capture.md](install-capture.md#one-file-one-installed-row).

GitHub helpers (live in `src/extension/github-provider.ts`):

- `parseGithubUrl(s)` — splits a `(blob|tree)/<ref>/<path>` URL into
  `{owner, repo, kind, ref, path}` (null on no match).
- `scanGithubDir(s)` — Contents-API-driven recursive directory scan,
  returns the same `FoundScript[]` shape as the other scanners.

`isGithubDirCollection` and `normalizeGithubInput` are re-exported through
`directories.ts` (the latter as `normalizeCollectionInput`) so consumers
don't need to know about the module split.

Fetchers and parsers:

- `fetchHttpText(url, opts?)` — conditional read (made by the service
  worker when a page asks — see `src/http-read.ts`); returns
  `{kind: 'ok', text, etag?, lastModified?}` or `{kind: 'unchanged'}`,
  throws on 4xx/5xx.
- `parseManifest(body)` — array-or-`{scripts}` JSON parser. It and
  `resolveManifestEntryUrl` live in `src/collection-scan.ts`, shared
  with sm-dev, and `directories.ts` re-exports them.
