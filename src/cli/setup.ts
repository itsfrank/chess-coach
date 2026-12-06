/** `chess-coach doctor` and `chess-coach import-chess-app`. */
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  BOOK_CACHE_FILE,
  CHESS_BASE,
  CONFIG_FILE,
  DATA_DIR,
  ENGINE,
  EVAL_CACHE_FILE,
  FREQUENCY_CACHE_FILE,
  GAME_EVAL_CACHE_FILE,
  LICHESS_TOKEN_FILE,
  REPERTOIRES_DIR,
  RULESETS_DIR,
  STUDENT_FILE,
} from '../config.ts';
import { listRulesetFiles } from '../rules/store.ts';
import { describeSecret } from '../store/secrets.ts';
import { readJsonFile, writeJsonFile } from '../store/json-cache.ts';
import { RepertoireStore } from '../store/repertoires.ts';
import { emit, parse, str, type Command } from './util.ts';

const CHROMES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter((p): p is string => !!p);

export const doctor: Command = {
  summary: 'Check engine, Lichess token, chess.frk.gg key, Chrome (for shots), data dir, student notes and rulesets.',
  usage: '',
  run(argv) {
    const { flags } = parse(argv, {});
    const sf = spawnSync(ENGINE.path, [], { input: 'uci\nquit\n', encoding: 'utf8', timeout: 5000 });
    const engine = sf.status === 0 ? (sf.stdout.match(/id name (.+)/)?.[1] ?? 'ok') : null;
    const chrome = CHROMES.find(p => existsSync(p)) ?? null;
    const reps = new RepertoireStore().all();
    const config = readJsonFile<Record<string, unknown>>(CONFIG_FILE, {});
    const stored = (name: 'chess' | 'lichess', missing: string) => {
      const found = describeSecret(name);
      return found.source ? `found (${found.where})` : `missing — ${missing} (\`chess-coach key set ${name}\`)`;
    };
    const checks = {
      dataDir: DATA_DIR,
      stockfish: engine ? `${engine} (${ENGINE.path})` : `MISSING — install Stockfish or set STOCKFISH_PATH`,
      lichessToken: stored('lichess', 'explorer/frequencies need one'),
      chessApiKey: stored('chess', `the shared board (${CHESS_BASE}) needs one`),
      chrome: chrome ?? 'missing — `shot` PNGs need Chrome/Chromium (set CHROME_BIN); SVG still works',
      student: existsSync(STUDENT_FILE) ? STUDENT_FILE : `none yet — the coach starts ${STUDENT_FILE} (template: skill/references/student-template.md)`,
      rulesets: `${listRulesetFiles().map(entry => entry.id).join(', ') || 'none'} in ${RULESETS_DIR}`,
      repertoires: reps.length ? reps.map(r => `${r.side}:${r.name}`).join(', ') : 'none (rep import, or import-chess-app)',
      chesscomUser: (config.chesscomUsername as string | undefined) ?? process.env.CHESSCOM_USER ?? `unset (chesscomUsername in ${CONFIG_FILE})`,
    };
    emit(flags, checks, () => Object.entries(checks).map(([k, v]) => `${k.padEnd(14)} ${v}`).join('\n'));
  },
};

/** Merges a key→value JSON cache file into ours (ours wins on conflicts). */
function mergeCache(from: string, to: string): number {
  if (!existsSync(from)) return 0;
  const theirs = readJsonFile<Record<string, unknown>>(from, {});
  const ours = readJsonFile<Record<string, unknown>>(to, {});
  let added = 0;
  for (const [key, value] of Object.entries(theirs)) {
    if (!(key in ours)) {
      ours[key] = value;
      added++;
    }
  }
  if (added) writeJsonFile(to, ours);
  return added;
}

export const importChessApp: Command = {
  summary: 'One-time copy of repertoires, caches, token and username from a chess-app .data dir (read-only there).',
  usage: '[--from ~/dev/chess-app/.data]',
  run(argv) {
    const { flags } = parse(argv, { from: { type: 'string' } });
    const from = str(flags, 'from') ?? join(homedir(), 'dev', 'chess-app', '.data');
    if (!existsSync(from)) throw new Error(`${from} does not exist`);
    const result: Record<string, unknown> = { from };
    const repDir = join(from, 'repertoires');
    const copied: string[] = [];
    if (existsSync(repDir)) {
      for (const file of readdirSync(repDir).filter(f => f.endsWith('.json'))) {
        const target = join(REPERTOIRES_DIR, file);
        if (existsSync(target)) continue;
        writeJsonFile(target, readJsonFile(join(repDir, file), {}), true);
        copied.push(file);
      }
    }
    result.repertoires = copied.length;
    result.evalCache = mergeCache(join(from, 'eval-cache.json'), EVAL_CACHE_FILE);
    result.frequencyCache = mergeCache(join(from, 'frequency-cache.json'), FREQUENCY_CACHE_FILE);
    result.bookCache = mergeCache(join(from, 'book-cache.json'), BOOK_CACHE_FILE);
    result.gameEvalCache = mergeCache(join(from, 'game-eval-cache.json'), GAME_EVAL_CACHE_FILE);
    const token = join(from, 'lichess-token');
    if (existsSync(token) && !existsSync(LICHESS_TOKEN_FILE)) {
      copyFileSync(token, LICHESS_TOKEN_FILE);
      chmodSync(LICHESS_TOKEN_FILE, 0o600);
      result.lichessToken = 'copied (0600)';
    }
    const settings = readJsonFile<{ chesscomUsername?: string }>(join(from, 'settings.json'), {});
    const config = readJsonFile<Record<string, unknown>>(CONFIG_FILE, {});
    if (settings.chesscomUsername && !config.chesscomUsername) {
      writeJsonFile(CONFIG_FILE, { ...config, chesscomUsername: settings.chesscomUsername }, true);
      result.chesscomUsername = settings.chesscomUsername;
    }
    emit(flags, result, () => Object.entries(result).map(([k, v]) => `${k.padEnd(15)} ${v}`).join('\n'));
  },
};
