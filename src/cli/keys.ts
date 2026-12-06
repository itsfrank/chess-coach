/** `chess-coach key …` (stored API keys) and `chess-coach board …` (chess.frk.gg requests with the stored key). */
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { CHESS_BASE } from '../config.ts';
import { UserError } from '../errors.ts';
import { boardRequest, chessApiKey } from '../sources/board.ts';
import { lichessToken } from '../sources/lichess.ts';
import { SECRETS, describeSecret, removeSecret, secretName, writeSecret, type SecretName } from '../store/secrets.ts';
import { dispatch, emit, jsonArg, note, num, out, parse, readInput, str, type Command } from './util.ts';

const NAMES = 'chess (chess.frk.gg API key) or lichess (Lichess token)';

function nameArg(raw: string | undefined): SecretName {
  const name = raw ? secretName(raw) : null;
  if (!name) throw new UserError(400, `Name a key: ${NAMES}`);
  return name;
}

/** Reads one secret from stdin: piped, or typed at a prompt that doesn't echo. */
async function readSecretInput(label: string): Promise<string> {
  if (!process.stdin.isTTY) return readInput('-');
  process.stderr.write(`${label}: `);
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!muted) process.stderr.write(chunk);
      done();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  muted = true;
  try {
    return await new Promise<string>(resolve => rl.question('', resolve));
  } finally {
    rl.close();
    process.stderr.write('\n');
  }
}

const set: Command = {
  summary: 'Save a key once (0600 file in the data dir). Reads it from stdin or a hidden prompt, never from argv.',
  usage:
    '<chess|lichess> [--from-board]\n\n' +
    '  pbpaste | chess-coach key set chess      save the chess.frk.gg key from the clipboard\n' +
    '  chess-coach key set lichess              prompt for the Lichess token (input hidden)\n' +
    '  chess-coach key set lichess --from-board fetch the Lichess token from chess.frk.gg (needs the chess key\n' +
    '                                           and "Allow agents to fetch this token" in the board settings)',
  async run(argv) {
    const { flags, args } = parse(argv, { 'from-board': { type: 'boolean' } });
    const name = nameArg(args[0]);
    if (args.length > 1) {
      throw new UserError(400, 'Pass the key on stdin, not as an argument (arguments end up in shell history and transcripts).');
    }
    let value: string;
    if (flags['from-board']) {
      if (name !== 'lichess') throw new UserError(400, '--from-board only applies to the lichess token');
      const response = await boardRequest('GET', '/api/lichess-token');
      if (response.status === 403) throw new UserError(403, 'The board refused: enable "Allow agents to fetch this token" in chess.frk.gg Settings.');
      if (response.status === 404) throw new UserError(404, 'No Lichess token is saved in the chess.frk.gg settings.');
      if (!response.ok) throw new UserError(response.status, `chess.frk.gg answered HTTP ${response.status}`);
      value = response.body;
    } else {
      value = await readSecretInput(SECRETS[name].label);
    }
    const file = writeSecret(name, value);
    const result = { key: name, saved: file, mode: '0600' };
    emit(flags, result, () => `Saved the ${SECRETS[name].label} to ${file} (0600).`);
    if (process.env[SECRETS[name].env]) note(`Note: $${SECRETS[name].env} is set and takes precedence over the file.`);
  },
};

async function check(name: SecretName): Promise<string> {
  try {
    if (name === 'chess') {
      if (!chessApiKey()) return 'missing';
      const response = await boardRequest('GET', '/api/me', undefined, { timeoutMs: 15_000 });
      if (!response.ok) return `rejected (HTTP ${response.status}${response.status === 401 ? ': expired or revoked?' : ''})`;
      const me = JSON.parse(response.body) as { user?: string; id?: string };
      return `ok (${me.user ?? me.id ?? 'signed in'})`;
    }
    const token = lichessToken();
    if (!token) return 'missing';
    const response = await fetch('https://lichess.org/api/account', {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return `rejected (HTTP ${response.status})`;
    const account = (await response.json()) as { username?: string };
    return `ok (${account.username ?? 'valid'})`;
  } catch (error) {
    return `unreachable (${(error as Error).message})`;
  }
}

const status: Command = {
  summary: 'Which keys are stored and where (never their values). --check also tries them against the services.',
  usage: '[--check] [--json]',
  async run(argv) {
    const { flags } = parse(argv, { check: { type: 'boolean' } });
    const rows: { key: SecretName; label: string; stored: boolean; source: string; where: string; check?: string }[] = [];
    for (const name of Object.keys(SECRETS) as SecretName[]) {
      const found = describeSecret(name);
      rows.push({
        key: name,
        label: SECRETS[name].label,
        stored: found.source !== null,
        source: found.source ?? 'missing',
        where: found.where,
        ...(flags.check ? { check: await check(name) } : {}),
      });
    }
    emit(flags, { base: CHESS_BASE, keys: rows }, () =>
      rows
        .map(row => {
          const state = row.stored ? `${row.source}: ${row.where}` : `missing — \`chess-coach key set ${row.key}\``;
          return `${row.key.padEnd(8)} ${state}${row.check ? `  [${row.check}]` : ''}`;
        })
        .join('\n'),
    );
  },
};

const remove: Command = {
  summary: 'Delete a stored key file (env vars are left alone).',
  usage: '<chess|lichess>',
  run(argv) {
    const { flags, args } = parse(argv, {});
    const name = nameArg(args[0]);
    const file = removeSecret(name);
    emit(flags, { key: name, removed: file }, () => `Removed ${file}.`);
  },
};

export const key = (argv: string[]) =>
  dispatch('key', { set, status, remove }, argv, `Stored API keys: ${NAMES}. Values are never printed.`);

export const board: Command = {
  summary: `chess.frk.gg API request with the stored key (no curl or $CHESS_API_KEY needed).`,
  usage:
    'chess-coach board <get|post|put|patch|delete> <path> [--data JSON|@file|@-] [--expected-version N]\n\n' +
    `  <path> is relative to ${CHESS_BASE}/api (e.g. help, me, sessions/$ID, sessions/$ID/state).\n` +
    '  --data            JSON body, inline or @file (@- reads stdin)\n' +
    '  --expected-version N  merged into the body as expectedVersion (handy when piping `rules quiz --board`)\n\n' +
    '  The response body goes to stdout. A non-2xx status exits 1 with "HTTP <status>" on stderr, but the\n' +
    '  body is still printed (a 409 VERSION_CONFLICT carries the fresh state to retry from).\n' +
    `  Set CHESS_BASE to target another board (e.g. http://127.0.0.1:5173).`,
  async run(argv) {
    const { flags, args } = parse(argv, { data: { type: 'string' }, 'expected-version': { type: 'string' } });
    const [method, path] = args;
    if (!method || !path || !/^(get|post|put|patch|delete)$/i.test(method)) {
      throw new UserError(400, 'Usage: chess-coach board <get|post|put|patch|delete> <path> [--data …]');
    }
    const raw = str(flags, 'data');
    let body: unknown = raw === undefined ? undefined : jsonArg<unknown>(raw, '--data');
    const version = num(flags, 'expected-version');
    if (version !== undefined) {
      if (body !== undefined && (typeof body !== 'object' || body === null || Array.isArray(body))) {
        throw new UserError(400, '--expected-version needs a JSON object body');
      }
      body = { ...((body as object | undefined) ?? {}), expectedVersion: version };
    }
    const response = await boardRequest(method, path, body, { timeoutMs: 90_000 });
    if (response.body) out(response.body);
    if (!response.ok) {
      note(`HTTP ${response.status}${response.status === 401 || response.status === 403 ? ' (key missing, expired or revoked? `chess-coach key status --check`)' : ''}`);
      process.exitCode = 1;
    }
  },
};
