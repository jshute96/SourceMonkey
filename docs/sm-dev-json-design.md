# sm-dev JSON output: design

The user-facing spec of `--json` output is
[user-guide/sm-dev-json.md](user-guide/sm-dev-json.md). This doc covers
what isn't part of that spec: where the types live, what is planned,
and the decisions behind the format.

## Status

- Built for the existing commands, and SourceMonkey's `collection` and
  `script` commands.
- Not built yet: the [planned commands](#planned-commands),
  [events](#events) and the [schema file](#schema-file). They come with
  [sm-dev-managers.md](sm-dev-managers.md).
- How the output reaches stdout is in
  [sm-dev-design.md](sm-dev-design.md).

## Types

- The spec writes the result types as TypeScript. Their source is
  `src/harness/json-output.ts`; change the two together.

## Schema file

- The build generates a JSON Schema file from the types into `lib/`.
  The package ships it, for programs in any language to validate output
  or generate types from.
- The package also exports the TypeScript types.
- Tests check sm-dev's real `--json` output against the schema, so the
  two can't drift apart.

## Planned commands

These come with [sm-dev-managers.md](sm-dev-managers.md).

- `collection add` gives the collection after, as the
  [commands that change things](user-guide/sm-dev-json.md#commands-that-change-things) do.
- `collection drop` gives the collection as it was, with
  `removed: true`.

## Events

A run reports things as they happen, between and during commands. In
text mode these are the `[event] ... started on ...` lines and the
console lines.

- Under `--json`, each event would print as an object with
  `"type": "event"`. Command results have no `type`, so a program can
  tell the two apart.

```ts
interface Event {
  type: "event";
  time: string;          // ISO 8601
  event:
    | "script-started" | "script-skipped" | "script-error"
    | "console" | "tab-opened" | "tab-closed" | "dialog"
    | "request" | "download" | "notification";
  tab?: string;
  script?: string;
  // ...fields for each event, matching the extension's event stream
}
```

```json
{
  "type": "event",
  "time": "2026-10-03T08:33:37.112Z",
  "event": "script-started",
  "tab": "T1",
  "script": "1",
  "url": "file:///home/me/gm-menu/gm-menu.html"
}
```

## Decisions

- **`--json=single` and `--json=multi` choose the layout**, over the
  terminal-or-pipe default, on the global option or one command.
- **Other log messages stay text on stderr.** Results already carry what a
  program needs. Revisit if a consumer wants them as events.
- **Event fields are settled when events are built**, from the
  extension's sm-dev event stream
  ([sm-dev-design.md](sm-dev-design.md#the-event-stream)).
- **A JSON Schema file ships with the package** (see
  [Schema file](#schema-file)).
