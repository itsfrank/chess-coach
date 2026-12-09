/**
 * Paths, engine settings, and tunables for the chess-coach toolkit.
 *
 * Everything persistent lives under DATA_DIR (default `<repo>/.data`, override with
 * `CHESS_COACH_DATA`) so the CLI behaves the same from any working directory. That includes
 * everything about the student: `student.md`, `config.json`, their rulebooks and repertoires.
 */
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const DATA_DIR = process.env.CHESS_COACH_DATA || join(ROOT, '.data');
export const REPERTOIRES_DIR = join(DATA_DIR, 'repertoires');
/** The student's rulebooks (`<side>-<name>.json`). `CHESS_COACH_RULESETS` overrides (the tests point it at fixtures). */
export const RULESETS_DIR = process.env.CHESS_COACH_RULESETS || join(DATA_DIR, 'rulesets');
/** Coaching notes about the student, read by every coach before a session. */
export const STUDENT_FILE = join(DATA_DIR, 'student.md');
export const GAMES_DIR = join(DATA_DIR, 'games');
export const SHOTS_DIR = join(DATA_DIR, 'shots');
/** The drill bank (`bank.json`), its attempts log (`attempts.jsonl`), and the coach's hand-written decks. */
export const DRILLS_DIR = join(DATA_DIR, 'drills');
/** What the student said about a game before seeing the engine's view of it. */
export const SELF_REVIEWS_FILE = join(DATA_DIR, 'reviews', 'self-reviews.jsonl');
export const EVAL_CACHE_FILE = join(DATA_DIR, 'eval-cache.json');
export const FREQUENCY_CACHE_FILE = join(DATA_DIR, 'frequency-cache.json');
export const BOOK_CACHE_FILE = join(DATA_DIR, 'book-cache.json');
export const GAME_EVAL_CACHE_FILE = join(DATA_DIR, 'game-eval-cache.json');
export const CONFIG_FILE = join(DATA_DIR, 'config.json');
/** Read-only Lichess personal access token (explorer requires auth). `LICHESS_TOKEN` env wins. */
export const LICHESS_TOKEN_FILE = process.env.LICHESS_TOKEN_FILE || join(DATA_DIR, 'lichess-token');
/** Shared board (chess.frk.gg). `CHESS_BASE` overrides, e.g. http://127.0.0.1:5173 in local dev. */
export const CHESS_BASE = (process.env.CHESS_BASE || 'https://chess.frk.gg').replace(/\/+$/, '');
/** frk.gg API key scoped to `chess` (`chess-coach key set chess`). `CHESS_API_KEY` env wins. */
export const CHESS_API_KEY_FILE = process.env.CHESS_API_KEY_FILE || join(DATA_DIR, 'chess-api-key');

/** Single-position analysis (`chess-coach eval`). */
export const ENGINE = {
  path: process.env.STOCKFISH_PATH || 'stockfish',
  multiPV: 3,
  threads: Math.max(1, Math.min(4, availableParallelism() - 1)),
  hashMB: 64,
};
/** Allowed on top of the thinking time before a search counts as hung. */
export const ENGINE_GRACE_MS = 8500;

/**
 * Repertoire analysis and game review: every position is searched once to a
 * fixed depth so scores are comparable.
 */
const batchWorkers = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
export const BATCH_ENGINE = {
  workers: batchWorkers,
  threads: Math.max(1, Math.floor(Math.max(1, availableParallelism() - 2) / batchWorkers)),
  hashMB: 64,
  timeoutMs: 120_000,
};
export const DEFAULT_REPERTOIRE_DEPTH = 18;
export const DEFAULT_REVIEW_DEPTH = 16;
export const MAX_REVIEW_MOVES = 600;
/**
 * Opening theory, approximated by what strong Lichess players actually play: a move is book while
 * it is among the first half-moves and at least this common in these rating groups.
 */
export const BOOK = { maxPlies: 30, ratings: [2000, 2200, 2500], minShare: 0.05, minGames: 100 };
/** Lichess games that weight repertoire lines: a 1400 player's range, at the slower speeds. */
export const DEFAULT_RATINGS = [1200, 1400];
export const FREQUENCY_SPEEDS = ['blitz', 'rapid', 'classical'];
/** The explorer rejects bursts of more than about twenty requests a minute. */
export const FREQUENCY_SPACING_MS = 3500;
/** Comparing a repertoire with the player's games: how many recent games, and how deep into each. */
export const HABITS = { games: 300, pages: 8, plies: 60 };
