/**
 * Shared CLI helpers: argument parsing, position specs, and output.
 *
 * Conventions (agent-first):
 *  - Default output is compact text meant to be read by a model; `--json` gives structured data.
 *  - Positions are given as moves (`"1. d4 d5 2. c4"`, SAN or UCI, PGN fragments ok) and/or `--fen`.
 *  - Errors go to stderr with exit code 1; progress lines go to stderr so stdout stays parseable.
 */
import { readFileSync } from 'node:fs';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { UserError } from '../errors.ts';

export type Flags = Record<string, string | boolean | string[] | undefined>;
type Options = NonNullable<ParseArgsConfig['options']>;

export const COMMON: Options = {
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

export function parse(argv: string[], options: Options) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      options: { ...COMMON, ...options },
      allowPositionals: true,
      strict: true,
    });
    return { flags: values as Flags, args: positionals };
  } catch (error) {
    throw new UserError(400, (error as Error).message);
  }
}

export const str = (flags: Flags, name: string): string | undefined => {
  const value = flags[name];
  return typeof value === 'string' ? value : undefined;
};

export const num = (flags: Flags, name: string): number | undefined => {
  const value = str(flags, name);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new UserError(400, `--${name} must be a number`);
  return parsed;
};

export const list = (flags: Flags, name: string): string[] | undefined =>
  str(flags, name)
    ?.split(',')
    .map(item => item.trim())
    .filter(Boolean);

/** Reads a file argument, or stdin when it is `-`. */
export function readInput(path: string): string {
  return readFileSync(path === '-' ? 0 : path, 'utf8');
}

/** A JSON argument given inline or as `@file`. */
export function jsonArg<T>(raw: string, what: string): T {
  try {
    return JSON.parse(raw.startsWith('@') ? readInput(raw.slice(1)) : raw) as T;
  } catch (error) {
    throw new UserError(400, `${what} is not valid JSON: ${(error as Error).message}`);
  }
}

export { numbered, position, type Position } from '../core/position.ts';

export const out = (text: string) => process.stdout.write(text.endsWith('\n') ? text : text + '\n');
export const note = (text: string) => process.stderr.write(text + '\n');
export const json = (value: unknown) => out(JSON.stringify(value, null, 2));

/** Emits `value` as JSON with `--json`, else the text from `render`. */
export function emit(flags: Flags, value: unknown, render: () => string) {
  if (flags.json) json(value);
  else out(render());
}

export const cp = (value: number | null | undefined) =>
  value === null || value === undefined ? '?' : `${value >= 0 ? '+' : ''}${(value / 100).toFixed(2)}`;

export const pct = (value: number) => `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`;

/** Aligns rows of cells into columns. */
export function table(rows: (string | number)[][]): string {
  const widths: number[] = [];
  for (const row of rows) row.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, String(cell).length)));
  return rows
    .map(row => row.map((cell, i) => (i === row.length - 1 ? String(cell) : String(cell).padEnd(widths[i]))).join('  '))
    .join('\n');
}

export type Command = {
  summary: string;
  usage: string;
  run: (argv: string[]) => Promise<void> | void;
};

/** Dispatches `<group> <sub> ...` to a table of subcommands with generated help. */
export async function dispatch(
  group: string,
  commands: Record<string, Command>,
  argv: string[],
  intro = '',
) {
  const [sub, ...rest] = argv;
  if (!sub || sub === '--help' || sub === '-h' || sub === 'help') {
    const lines = [intro, `Usage: chess-coach ${group} <command> [options]`, '', 'Commands:'];
    for (const [name, command] of Object.entries(commands)) lines.push(`  ${name.padEnd(12)} ${command.summary}`);
    lines.push('', `Run \`chess-coach ${group} <command> --help\` for options.`);
    out(lines.filter((line, i) => line || i > 0).join('\n'));
    return;
  }
  const command = commands[sub];
  if (!command) throw new UserError(400, `Unknown command "${group} ${sub}". Try \`chess-coach ${group} --help\`.`);
  if (rest.includes('--help') || rest.includes('-h')) {
    out(`${command.summary}\n\nUsage: chess-coach ${group} ${sub} ${command.usage}`);
    return;
  }
  await command.run(rest);
}
