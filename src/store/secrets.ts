/**
 * API keys the toolkit keeps between conversations, so nobody has to paste them again.
 *
 * Each key is one file in the data dir, mode 0600. An environment variable wins over the file.
 * Values never go to stdout: callers get them as return values, and `describe` reports only
 * where a key came from.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { CHESS_API_KEY_FILE, LICHESS_TOKEN_FILE } from '../config.ts';

export type SecretName = 'chess' | 'lichess';

type SecretSpec = { label: string; env: string; file: string; fallbacks: string[] };

export const SECRETS: Record<SecretName, SecretSpec> = {
  chess: { label: 'chess.frk.gg API key', env: 'CHESS_API_KEY', file: CHESS_API_KEY_FILE, fallbacks: [] },
  lichess: {
    label: 'Lichess token',
    env: 'LICHESS_TOKEN',
    file: LICHESS_TOKEN_FILE,
    // Where chess.frk.gg's help page tells agents to save the token.
    fallbacks: [join(homedir(), '.cache', 'chess-app', 'lichess-token')],
  },
};

const ALIASES: Record<string, SecretName> = {
  chess: 'chess',
  board: 'chess',
  frk: 'chess',
  'frk.gg': 'chess',
  'chess.frk.gg': 'chess',
  lichess: 'lichess',
};

/** Resolves a user-typed key name (`chess`, `chess.frk.gg`, `lichess`, …), or null. */
export function secretName(raw: string): SecretName | null {
  return ALIASES[raw.toLowerCase()] ?? null;
}

function readTrimmed(file: string): string {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}

/** Where a key comes from: the env var, the data-dir file, a fallback file, or nowhere. */
export function describeSecret(name: SecretName): { source: 'env' | 'file' | 'fallback' | null; where: string } {
  const spec = SECRETS[name];
  if (process.env[spec.env]?.trim()) return { source: 'env', where: `$${spec.env}` };
  if (readTrimmed(spec.file)) return { source: 'file', where: spec.file };
  const fallback = spec.fallbacks.find(file => readTrimmed(file));
  if (fallback) return { source: 'fallback', where: fallback };
  return { source: null, where: spec.file };
}

/** The key's value, or '' when none is stored. */
export function readSecret(name: SecretName): string {
  const spec = SECRETS[name];
  const fromEnv = process.env[spec.env]?.trim();
  if (fromEnv) return fromEnv;
  for (const file of [spec.file, ...spec.fallbacks]) {
    const value = readTrimmed(file);
    if (value) return value;
  }
  return '';
}

/** Saves a key to its data-dir file with mode 0600 (written atomically). Returns the path. */
export function writeSecret(name: SecretName, value: string): string {
  const clean = value.trim();
  if (!clean) throw new Error(`Refusing to save an empty ${SECRETS[name].label}`);
  if (/\s/.test(clean)) throw new Error(`${SECRETS[name].label} must be a single token without spaces`);
  const file = SECRETS[name].file;
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, clean + '\n', { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
  return file;
}

/** Deletes the data-dir file for a key (env vars and fallbacks are left alone). */
export function removeSecret(name: SecretName): string {
  const file = SECRETS[name].file;
  rmSync(file, { force: true });
  return file;
}
