// Tab completion at the `--interactive` prompt: what Tab inserts (the
// next word) and what it lists (each command syntax that continues what
// was given, or after a `-`, each flag). Both come from the help
// (`commandForms` in command-list.ts), and the words before the cursor
// are read by the commands' own parser, so Tab sees flags and
// subcommands where the command will.
//
// - Inserted: command names, subcommands and flags, and what `help`
//   takes (topics, commands and their subcommands). Not arguments (IDs,
//   files), which only show in the syntaxes listed.
// - A subcommand that needs what it acts on first
//   (`script <script> uninstall`) is listed in its place, not inserted.

import { parseCommandArgs, splitWords, type ParsedArgs } from './command-args.js';
import { COMMAND_NAMES, SAME_COMMANDS, commandForms, commandNamed, commandSyntax, flagOf, helpWords, type CommandForm, type HelpItem } from './command-list.js';
import { splitTypedLine } from './command-lines.js';
import { code, message, tableLines, ui, type Cell } from './output-style.js';

/** What Tab does at the cursor. */
export interface Completion {
  /** Text to insert there; '' when nothing more is certain. */
  insert: string;
  /** Lines to show when nothing is inserted, as output (see output-style.ts), for a terminal this wide. */
  list: (columns: number) => string[];
}

const NOTHING: Completion = { insert: '', list: () => [] };

// Any command takes it, so no command's own help lists it.
const HELP_FLAG: HelpItem = { term: '--help', about: 'Show the command\'s help instead of running it.' };

// A flag more subcommands than this take is listed without naming them.
const MAX_TAKERS = 3;

/**
 * The completion for `text`, the input up to the cursor: for the last
 * of its commands, when `--` separates them. None inside a `{{` block
 * or another command of multiple lines.
 */
export function completeCommand(text: string): Completion {
  if (text.includes('\n')) return NOTHING;
  // A `--` at the cursor may be a flag's start rather than a separator.
  const start = text.endsWith('--') ? '--' : '';
  const line = (splitTypedLine(text.slice(0, text.length - start.length)).at(-1)! + start).trimStart();
  const typedName = /^\S*/.exec(line)![0];
  if (typedName === line) {
    return nameCompletion(line, COMMAND_NAMES);
  }
  const command = commandNamed(typedName);
  if (command === null) return NOTHING;

  // The word the cursor is at the end of, or '' after a space. An
  // unclosed quote ends past the text, so spaces in it are its own.
  const rest = line.slice(typedName.length);
  const last = splitWords(rest).at(-1);
  const current = last && last.end >= rest.length ? last : undefined;
  const word = current?.text ?? '';
  const before = current ? rest.slice(0, current.start) : rest;
  const wordsBefore = splitWords(before);
  if (wordsBefore.some((w) => w.text === '{{')) return NOTHING;
  const given = new Set(wordsBefore.filter((w) => !w.quoted && w.text.startsWith('--')).map((w) => w.text.split('=')[0]));

  // `scripts` takes `script`'s subcommands too.
  const names = [command, ...Object.keys(SAME_COMMANDS).filter((single) => SAME_COMMANDS[single] === command)];
  const all = names.flatMap(commandForms);
  const position = readBefore(names, before);
  if (position === null) return NOTHING;
  const { form, args, tab, needsValue } = position;

  // The forms that can still be meant, before looking at this word.
  const plain = all.filter((f) => f.keyword === '');
  const here = form !== undefined ? all.filter((f) => f.keyword === form)
    : args === 0 ? all
      : args === 1 ? [...plain, ...all.filter((f) => f.subject !== 'none')]
        : plain;
  // A tab leading the arguments (`wait T2`) rules out the forms that
  // take one only as `--tab`, and another `--tab`.
  const ledTab = tab && !given.has('--tab');
  const possible = ledTab ? here.filter((f) => f.syntax.tab !== 'flag') : here;
  if (ledTab) given.add('--tab');

  // A flag's value goes here, so show what it takes.
  if (needsValue !== undefined) return flagCompletion(possible, (flag) => flag === needsValue, '', false);

  if (!current?.quoted && (word === '-' || word.startsWith('--'))) {
    // At a flag's value (`--json=s`), only that flag is shown.
    const [name, value] = word.split('=', 2);
    return flagCompletion(possible, (flag) => !given.has(flag) && (value === undefined ? flag.startsWith(word) : flag === name), word, value === undefined);
  }

  // Whether an argument can go here: not in a form already given all it
  // takes (`status`), nor for this word, before a subcommand that leads.
  const taken = args + (tab ? 1 : 0);
  const takesMore = (f: CommandForm): boolean => (f.keyword === (form ?? '')
    ? argumentsOf(f, given) > (f.syntax.tab === 'flag' ? args : taken)
    : args === 0 && f.subject !== 'none');

  if (command === 'help') return current?.quoted ? NOTHING : nameCompletion(word, helpWords(wordsBefore.filter((w) => !w.text.startsWith('--')).map((w) => w.text)));

  // A subcommand goes here if none was given.
  const named = form === undefined && !current?.quoted ? possible.filter((f) => f.keyword !== '' && f.keyword.startsWith(word)) : [];
  if (named.length > 0) {
    const fits = named.some((f) => args === 1 || f.subject !== 'required');
    // With nothing of the word given yet, an argument can go here too.
    const forms = word === '' ? possible.filter((f) => named.includes(f) || takesMore(f)) : named;
    return {
      insert: fits ? extension(word, named.map((f) => f.keyword)) : '',
      list: (columns) => usageLines(forms, columns),
    };
  }
  return { insert: '', list: (columns) => usageLines(possible.filter(takesMore), columns) };
}

// The most arguments a form takes after its subcommand, counted in its
// usage, less those a flag in `given` replaces (`eval --file`).
function argumentsOf(form: CommandForm, given: Set<string>): number {
  if (form.syntax.args === 'none') return 0;
  const words: string[] = form.usage.match(/\[[^\]]*\]|<[^>]*>|[^\s[<]+/g) ?? [];
  const all = words.slice(form.keyword ? words.indexOf(form.keyword) + 1 : 1);
  const replaced = form.flags.filter((item) => given.has(flagOf(item.term)!.flag)).map((item) => item.replaces);
  const own = all.filter((word) => !replaced.includes(word));
  const open = own.length > 0 && own.length === all.length && (form.syntax.args !== 'words' || form.usage.includes('...'));
  return open ? Infinity : own.length;
}

// Where the cursor is among a command's words.
interface Position {
  /** The subcommand given before it. */
  form?: string;
  /** How many arguments came before it, besides a tab and the subcommand. */
  args: number;
  /** A tab was given, leading or as `--tab`. */
  tab: boolean;
  /** The flag just before it, which takes a value. */
  needsValue?: string;
}

// Reads the words before the cursor as the first of `names` that gives
// them a subcommand, or else as the command given. Null when they have
// a mistake in them.
function readBefore(names: string[], before: string): Position | null {
  // `--help` has the parser let mistakes in the arguments by, such as a
  // flag for a subcommand not given yet.
  const results = names.map((name) => parseCommandArgs(name, { line: `--help ${before}` }));
  const good = results.filter((r): r is ParsedArgs => !('error' in r));
  const parsed = good.find((r) => r.form !== undefined) ?? good[0];
  if (parsed) return { form: parsed.form, args: parsed.words.length + (parsed.text ? splitWords(parsed.text).length : 0), tab: parsed.tab !== undefined };
  const last = splitWords(before).at(-1);
  if (!last || last.quoted || !names.some((name) => commandSyntax(name).flags[last.text] === 'value')) return null;
  const position = readBefore(names, before.slice(0, last.start));
  return position && { ...position, needsValue: last.text };
}

// Completes `word` as one of `candidates`, listing just the names.
function nameCompletion(word: string, candidates: string[]): Completion {
  const names = candidates.filter((name) => name.startsWith(word)).sort();
  return { insert: extension(word, names), list: (columns) => nameColumns(names, columns) };
}

// What to add to `word` to reach what all of `candidates` start with,
// with a space after it when it is the only one.
function extension(word: string, candidates: string[]): string {
  const unique = [...new Set(candidates)];
  if (unique.length === 0) return '';
  let common = unique[0];
  for (const candidate of unique) while (!candidate.startsWith(common)) common = common.slice(0, -1);
  return common.slice(word.length) + (unique.length === 1 ? ' ' : '');
}

// The flags of `forms` that `wanted` picks: completing `word`, when
// `insert`, and listed with what each does.
function flagCompletion(forms: CommandForm[], wanted: (flag: string) => boolean, word: string, insert: boolean): Completion {
  const keywords = [...new Set(forms.map((f) => f.keyword))];
  // One flag can have two terms (`--tail N`, `--tail PERIOD`), or mean
  // different things to two subcommands (`--force`).
  const rows = new Map<string, { item: HelpItem; takers: Set<string> }>();
  for (const form of forms) {
    for (const item of form.flags) {
      if (!wanted(flagOf(item.term)!.flag)) continue;
      const key = `${item.term}\n${String(item.about)}`;
      const row = rows.get(key) ?? { item, takers: new Set() };
      row.takers.add(form.keyword);
      rows.set(key, row);
    }
  }
  if (wanted('--help') && forms.length > 0) rows.set(HELP_FLAG.term, { item: HELP_FLAG, takers: new Set(keywords) });
  const flags = [...rows.values()].map(({ item }) => flagOf(item.term)!);
  const added = extension(word, flags.map((f) => f.flag));
  return {
    // One whose value is optional takes it after `=`, so no space.
    insert: insert ? flags.some((f) => f.kind === 'optional') ? added.trimEnd() : added : '',
    list: (columns) => {
      const width = Math.max(0, ...[...rows.values()].map(({ item }) => item.term.length));
      return tableLines([...rows.values()].map(({ item, takers }): Cell[] => {
        // Before a subcommand is given, which ones take the flag.
        const named = takers.size < keywords.length && takers.size <= MAX_TAKERS && !takers.has('');
        const about = typeof item.about === 'string' ? item.about : item.about[0] ?? '';
        const text = cut((named ? `For ${[...takers].map((k) => `\`${k}\``).join(', ')}: ` : '') + about, columns - width - 3);
        return [{ plain: item.term, styled: code(item.term) }, { plain: text, styled: message(text) }];
      }));
    },
  };
}

// Each form's syntax, in the help's order.
function usageLines(forms: CommandForm[], columns: number): string[] {
  return [...new Set(forms.map((f) => f.usage))].map((usage) => ui`${code(cut(usage, columns - 1))}`);
}

// Names in columns, read down and then across, as `ls` lists files.
function nameColumns(names: string[], columns: number): string[] {
  const width = Math.max(0, ...names.map((name) => name.length)) + 2;
  const across = Math.max(1, Math.floor(columns / width));
  const down = Math.ceil(names.length / across);
  return Array.from({ length: down }, (_, row) => ui`${code(names.filter((_name, i) => i % down === row).map((name) => name.padEnd(width)).join('').trimEnd())}`);
}

// `text`, cut to fit `width`, and not inside a `code` span.
function cut(text: string, width: number): string {
  if (text.length <= width) return text;
  let short = text.slice(0, Math.max(0, width - 3));
  if (short.split('`').length % 2 === 0) short = short.slice(0, short.lastIndexOf('`'));
  return `${short.trimEnd()}...`;
}
