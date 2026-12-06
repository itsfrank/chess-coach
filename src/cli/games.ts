/** `chess-coach games …` — chess.com games: fetch/cache, list, engine review. */
import { DEFAULT_REVIEW_DEPTH } from '../config.ts';
import type { ArchivedGame, PlayerColor } from '../core/protocol.ts';
import { numberedMove, turningPoints } from '../core/quality.ts';
import { UserError } from '../errors.ts';
import { GameReviewService } from '../review/game-review.ts';
import {
  cachedGames,
  defaultChesscomUser,
  fetchGames,
  findGame,
  selectGames,
  type GameFilter,
} from '../store/games.ts';
import { dispatch, emit, note, num, numbered, parse, position, str, table, type Command } from './util.ts';

/** Default chess.com username: `--user`, `CHESSCOM_USER`, or `.data/config.json` { chesscomUsername }. */
export function userOf(flag: string | undefined): string {
  const user = flag ?? defaultChesscomUser();
  if (!user) throw new UserError(400, 'Give --user NAME (or set chesscomUsername in .data/config.json)');
  return user;
}

const FILTER_FLAGS = {
  user: { type: 'string' as const, short: 'u' },
  color: { type: 'string' as const },
  'time-class': { type: 'string' as const },
  opening: { type: 'string' as const },
};
const filterOf = (flags: Record<string, unknown>): GameFilter => ({
  color: flags.color as PlayerColor | undefined,
  timeClass: flags['time-class'] as string | undefined,
  opening: flags.opening as string | undefined,
});

const resultFor = (game: ArchivedGame) => {
  if (game.result === '1/2-1/2') return 'draw';
  const whiteWon = game.result === '1-0';
  return whiteWon === (game.playerColor === 'white') ? 'win' : 'loss';
};

const fetch: Command = {
  summary: 'Fetch recent chess.com games into the local cache (newest first, merged).',
  usage: '[--user NAME] [--max N (100)]',
  async run(argv) {
    const { flags } = parse(argv, { user: { type: 'string', short: 'u' }, max: { type: 'string' } });
    const file = await fetchGames(userOf(str(flags, 'user')), num(flags, 'max') ?? 100, note);
    emit(flags, { username: file.username, games: file.games.length, fetchedAt: file.fetchedAt }, () => `${file.games.length} games of ${file.username} cached.`);
  },
};

const listCmd: Command = {
  summary: 'List cached games (#1 = most recent) with result, opening and opponent.',
  usage: '[--user NAME] [--color white|black] [--time-class blitz|rapid|…] [--opening TEXT] [--limit N (20)]',
  run(argv) {
    const { flags } = parse(argv, { ...FILTER_FLAGS, limit: { type: 'string' } });
    const user = userOf(str(flags, 'user'));
    const file = cachedGames(user);
    if (!file) throw new UserError(404, `No cached games for ${user}: run \`games fetch --user ${user}\``);
    const games = selectGames(file, { ...filterOf(flags), limit: num(flags, 'limit') ?? 20 });
    emit(flags, games.map(({ clocks: _clocks, ...game }) => game), () =>
      table(
        games.map((game, i) => {
          const opp = game.playerColor === 'white' ? game.black : game.white;
          return [`#${i + 1}`, game.playedAt.slice(0, 10), game.timeClass, game.playerColor, resultFor(game), `${opp.name} (${opp.rating ?? '?'})`, `${Math.ceil(game.moves.length / 2)} mv`, game.opening ?? ''];
        }),
      ),
    );
  },
};

const show: Command = {
  summary: 'Show one cached game (moves, players, url). Ref: #N (filtered order), url, or game id.',
  usage: '<ref> [--user NAME] [--color …]',
  run(argv) {
    const { flags, args } = parse(argv, FILTER_FLAGS);
    const file = cachedGames(userOf(str(flags, 'user')));
    if (!file) throw new UserError(404, 'No cached games: run games fetch');
    const game = findGame(file, args[0] ?? '#1', filterOf(flags));
    emit(flags, game, () =>
      [
        `${game.white.name} (${game.white.rating}) – ${game.black.name} (${game.black.rating}) ${game.result}, ${game.timeClass} ${game.timeControl}, ${game.playedAt.slice(0, 10)}`,
        game.opening ?? '',
        game.termination,
        game.url,
        numbered(game.moves),
      ].filter(Boolean).join('\n'),
    );
  },
};

const review: Command = {
  summary: 'Stockfish review: accuracy, move labels, book depth, errors with clock info, turning points.',
  usage: '<ref|--moves "…"> [--user NAME] [--depth N (16)] [--color …]',
  async run(argv) {
    const { flags, args } = parse(argv, { ...FILTER_FLAGS, moves: { type: 'string', short: 'm' }, depth: { type: 'string' }, side: { type: 'string' } });
    let moves: string[];
    let clocks: number[] | undefined;
    let timeControl = '';
    let side: PlayerColor = (str(flags, 'side') as PlayerColor) ?? 'white';
    let label = 'game';
    if (str(flags, 'moves')) {
      moves = position(str(flags, 'moves')).moves;
    } else {
      const file = cachedGames(userOf(str(flags, 'user')));
      if (!file) throw new UserError(404, 'No cached games: run games fetch');
      const game = findGame(file, args[0] ?? '#1', filterOf(flags));
      ({ moves, clocks, timeControl } = game);
      side = game.playerColor;
      label = `${game.white.name}–${game.black.name} ${game.result} (${game.url})`;
    }
    const depth = num(flags, 'depth') ?? DEFAULT_REVIEW_DEPTH;
    const service = new GameReviewService({ depth: () => depth });
    try {
      let done = 0;
      await service.evaluate(moves, new AbortController().signal, () => {
        if (++done % 20 === 0) note(`evaluated ${done}/${moves.length + 1}`);
      });
      const summary = service.summary(moves, clocks, timeControl);
      const full = service.cachedReview(moves);
      if (!summary || !full) throw new Error('Review incomplete');
      const points = turningPoints(moves, full, side).map(p => ({ move: numberedMove(p.index, p.played), best: p.best, quality: p.review.quality.id, chances: `${Math.round(p.review.before)}% → ${Math.round(p.review.after)}%`, before: moves.slice(0, p.index) }));
      emit(flags, { ...summary, side, turningPoints: points }, () =>
        [
          label,
          `${summary.engine}; book until ${summary.bookUntil ?? '-'}`,
          `White accuracy ${summary.white.accuracy ?? '?'} | Black accuracy ${summary.black.accuracy ?? '?'}`,
          summary.great.length ? `Great: ${summary.great.join(', ')}` : '',
          'Errors:',
          ...summary.errors.map(e => `  ${e}`),
          `Turning points for ${side}:`,
          ...points.map(p => `  ${p.move} (${p.quality}, ${p.chances}); engine ${p.best}`),
        ].filter(Boolean).join('\n'),
      );
    } finally {
      service.dispose();
    }
  },
};

export const gamesCommands: Record<string, Command> = { fetch, list: listCmd, show, review };

export const games = (argv: string[]) => dispatch('games', gamesCommands, argv);
