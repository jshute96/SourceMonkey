# sm-dev

`sm-dev` is [SourceMonkey](https://github.com/jshute96/SourceMonkey)'s
command-line tool, for developing, debugging and testing userscripts in
a real browser.

This package only runs the `sm-dev` command from the
[`sourcemonkey`](https://www.npmjs.com/package/sourcemonkey) package, so
that `npx sm-dev` works:

```sh
npx sm-dev@latest --help
```

Or install it globally, and run it as `sm-dev`:

```sh
npm install -g sm-dev     # or: pnpm add -g sm-dev
```

Inside a repo that has its own `sourcemonkey` or `sm-dev` dependency, the
global `sm-dev` runs the repo's copy instead.

In a repo of userscripts, install `sourcemonkey` instead. It gives the
same `sm-dev` command, plus the Playwright test fixture and the agent
skills for working with them:

```sh
pnpm add -D sourcemonkey     # or: npm install -D sourcemonkey
```

See the [sm-dev reference](https://github.com/jshute96/SourceMonkey/blob/main/docs/user-guide/sm-dev-reference.md).
