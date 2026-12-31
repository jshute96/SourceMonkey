# SourceMonkey user guide

These pages cover using SourceMonkey and its developer tools. For what
SourceMonkey is and how to install it, see the
[main README](../../README.md).

## Using SourceMonkey

- [Using SourceMonkey](using-sourcemonkey.md): adding and installing
  scripts, the collections page, script pages, the toolbar popup,
  backups and options.
- [Local development](local-development.md): developing scripts on
  local disk, local file overrides and manifest files.

## Developer tools

- [Testing userscripts with sm-dev](sm-dev.md): getting `sm-dev`, and
  running scripts in a test browser.
- [Agentic development setup](agentic-development-setup.md): the
  one-time setup for coding agents.
- [Agentic development](agentic-development.md): setting up a scripts
  directory, using coding agents to build and test scripts, and what
  each skill does.
- [Writing tests for userscripts](writing-tests.md): the Playwright
  test fixture.

## Reference

- [Supported GM APIs](supported-GM-APIs.md): what each `GM_*` API
  does, and where other managers differ.
- [Supported headers](supported-headers.md): what each userscript
  header does, and where other managers differ.
- [sm-dev reference](sm-dev-reference.md): all `sm-dev` commands and
  options.
- [sm-dev JSON output](sm-dev-json.md): the spec of `--json` output,
  for programs that read it.
