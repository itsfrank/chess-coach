/** Locally cached chess.com games per user (`.data/games/<user>.json`), newest first. */
import { join } from 'node:path';
import { CONFIG_FILE, GAMES_DIR } from '../config.ts';
import type { ArchivedGame, PlayerColor } from '../core/protocol.ts';
import { UserError } from '../errors.ts';
import { listGames } from '../sources/chesscom.ts';
import { readJsonFile, writeJsonFile } from './json-cache.ts';

/** The configured chess.com username: `CHESSCOM_USER`, else `.data/config.json` chesscomUsername. */
export function defaultChesscomUser(): string | undefined {
  return (
    process.env.CHESSCOM_USER ||
    readJsonFile<{ chesscomUsername?: string }>(CONFIG_FILE, {}).chesscomUsername ||
    undefined
  );
}

type GameFile = { username: string; fetchedAt: string; games: ArchivedGame[] };

const fileOf = (user: string) => join(GAMES_DIR, `${user.toLowerCase()}.json`);

export function cachedGames(user: string): GameFile | null {
  return readJsonFile<GameFile | null>(fileOf(user), null);
}

/** Fetches up to `max` most recent games (merging with the cache) and saves them. */
export async function fetchGames(user: string, max = 100, onProgress?: (line: string) => void) {
  const known = cachedGames(user);
  const byUrl = new Map((known?.games ?? []).map(game => [game.url, game]));
  let before: number | undefined;
  let fetched = 0;
  let spelled = user;
  while (fetched < max) {
    const page = await listGames(user, before);
    spelled = page.username;
    let fresh = 0;
    for (const game of page.games) {
      if (!byUrl.has(game.url)) fresh++;
      byUrl.set(game.url, game);
    }
    fetched += page.games.length;
    onProgress?.(`fetched ${fetched} games (${fresh} new on this page)`);
    // Everything older is already cached once a page brings nothing new.
    if (page.older === null || (known && fresh === 0)) break;
    before = page.older;
  }
  const games = [...byUrl.values()].sort((a, b) => b.playedAt.localeCompare(a.playedAt));
  const file: GameFile = { username: spelled, fetchedAt: new Date().toISOString(), games };
  writeJsonFile(fileOf(user), file);
  return file;
}

export type GameFilter = {
  color?: PlayerColor;
  timeClass?: string;
  limit?: number;
  opening?: string;
  /** UTC dates or timestamps (`2026-12-05`), compared with when the game ended; both ends included. */
  since?: string;
  until?: string;
};

export function selectGames(file: GameFile, filter: GameFilter = {}): ArchivedGame[] {
  return file.games
    .filter(game => !filter.color || game.playerColor === filter.color)
    .filter(game => !filter.timeClass || game.timeClass === filter.timeClass)
    .filter(game => !filter.opening || (game.opening ?? '').toLowerCase().includes(filter.opening.toLowerCase()))
    .filter(game => !filter.since || game.playedAt >= filter.since)
    .filter(game => !filter.until || game.playedAt.slice(0, filter.until.length) <= filter.until)
    .slice(0, filter.limit ?? file.games.length);
}

/** Resolves a game reference: a chess.com URL / id suffix, or `#N` (1 = most recent). */
export function findGame(file: GameFile, ref: string, filter: GameFilter = {}): ArchivedGame {
  const games = selectGames(file, filter);
  const index = ref.match(/^#?(\d{1,3})$/);
  if (index) {
    const game = games[Number(index[1]) - 1];
    if (!game) throw new UserError(404, `Only ${games.length} game(s) cached`);
    return game;
  }
  const game = file.games.find(g => g.url === ref || g.url.endsWith(`/${ref}`));
  if (!game) throw new UserError(404, `Game ${ref} not in the cache (run games fetch)`);
  return game;
}
