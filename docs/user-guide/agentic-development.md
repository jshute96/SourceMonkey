# Agentic userscript development

SourceMonkey and `sm-dev` are built to work with coding agents like
[Claude Code](https://claude.com/claude-code). SourceMonkey's agent
skills show the agent how to build, test and debug userscripts with
these tools.

## How it works

1. Ask for what you want: *"Build me a script to do X on site Y."*
2. The agent opens the page in a hidden test browser with
   [`sm-dev`](sm-dev.md), inspects the page, figures out how it works,
   and writes the script.
3. The agent runs the script on the live page with `sm-dev`, and fixes
   it until it works.
4. When the agent reports that it's done, reload the page in your own
   browser, and try it.
   - This needs the script's directory added as a collection in
     SourceMonkey (see [Local development](local-development.md)), or
     the agent can install the script with the
     `install-in-SourceMonkey` skill.
5. To refine the script or update it later, ask the agent for the
   change you want. That repeats the process above. Reload the page and
   try the updated version.

Simple scripts, such as layout changes or adding buttons, often take a
single prompt.

Agents can also build more complex scripts with state, on interactive
web apps, media sites or multi-page flows.

## Setting up the skills

The skills come in the `sourcemonkey` npm package, in its `skills/`
directory. In a repo of userscripts:

1. Add the package (see [Getting sm-dev](sm-dev.md#getting-sm-dev)):
   ```sh
   pnpm add -D sourcemonkey @playwright/test
   pnpm exec playwright install chromium
   ```
2. Link the skills you want into the agent's skills directory. For
   Claude Code, that's `.claude/skills`:
   ```sh
   SKILLS_DIR=.claude/skills
   SM_SKILLS=../../node_modules/sourcemonkey/skills   # relative to SKILLS_DIR
   mkdir -p $SKILLS_DIR

   ln -s $SM_SKILLS/SourceMonkey-dev $SKILLS_DIR/
   ln -s $SM_SKILLS/SourceMonkey-userscripts $SKILLS_DIR/
   ln -s $SM_SKILLS/install-in-SourceMonkey $SKILLS_DIR/

   # Optional skills. See details below.
   ln -s $SM_SKILLS/install-in-Tampermonkey $SKILLS_DIR/
   ln -s $SM_SKILLS/install-in-Violentmonkey $SKILLS_DIR/
   ln -s $SM_SKILLS/userscript-collections $SKILLS_DIR/
   ln -s $SM_SKILLS/publish-on-GreasyFork $SKILLS_DIR/
   ln -s $SM_SKILLS/SourceMonkey-friction $SKILLS_DIR/
   ```

To link the skills from a global install of `sm-dev` instead, use
`sm-dev --version` to find its install directory. The skills are in a
`skills/` subdirectory under that.

## The skills

**The main development skills**:

- [SourceMonkey-dev](../../skills/SourceMonkey-dev/SKILL.md): how to
  develop and test userscripts with `sm-dev` and the test fixture. It
  also covers testing any script from a file, URL, directory or page of
  links, with a safety check first.
- [SourceMonkey-userscripts](../../skills/SourceMonkey-userscripts/SKILL.md):
  the steps from a request to a working script, and fixes for things
  sites do that break scripts (single-page apps, React, sandboxed pages
  and more).
- [install-in-SourceMonkey](../../skills/install-in-SourceMonkey/SKILL.md):
  how to install a script in SourceMonkey in your own browser.

**Recommended patterns for a userscript repo**:

- [userscript-collections](../../skills/userscript-collections/SKILL.md):
  a layout for a repo of scripts, with a manifest, docs, and generated
  README tables and site icons.
  - For an example, the [jshute96/userscripts](https://github.com/jshute96/userscripts)
    repo uses this layout, for many scripts built with Claude Code.

**For publishing on Greasy Fork**:

- [publish-on-GreasyFork](../../skills/publish-on-GreasyFork/SKILL.md):
  how to publish and update scripts on Greasy Fork. It uses the
  [prefill-forms-from-hash](../../userscripts/greasyfork/prefill-forms-from-hash.md)
  userscript.

**For other userscript managers**:

- [install-in-Tampermonkey](../../skills/install-in-Tampermonkey/SKILL.md):
  how to install a script in Tampermonkey.
- [install-in-Violentmonkey](../../skills/install-in-Violentmonkey/SKILL.md):
  how to install a script in Violentmonkey.

**For SourceMonkey development and feedback**:

- [SourceMonkey-friction](../../skills/SourceMonkey-friction/SKILL.md):
  has agents log problems they hit with these tools, as feedback for
  improving them.

## Tips

- **Use screenshots to show the agent what to change.** The
  [SeeWhatISee](https://github.com/jshute96/SeeWhatISee) extension can
  capture screenshots and HTML DOM snapshots interactively from your
  live browser. Highlight what you want changed, describe the change,
  and send it all to the agent, to build your userscript in one step.
- **For pages that require login**, or other complex setup, agents can
  work from a saved snapshot rather than the live page.
  - Save the page with [SeeWhatISee](https://github.com/jshute96/SeeWhatISee),
    Chrome's **Save Page As**, or `sm-dev savehtml`.
  - The agent then builds and tests the script against the saved page,
    without logging in.
  - See [Saved pages](sm-dev-reference.md#saved-pages) in the sm-dev reference.
