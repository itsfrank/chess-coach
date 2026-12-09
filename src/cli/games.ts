/** `chess-coach games …` — chess.com games: fetch/cache, list, engine review, profiles, trend numbers, self-review. */
import { DEFAULT_REVIEW_DEPTH } from '../config.ts';
import { formatClock, formatThinkTime } from '../core/clock.ts';
import { diagnoseMove } from '../core/diagnosis.ts';
import {
  PROFILE_ERROR_LOSS,
  SCORECARD_BLUNDER_LOSS,
  profileGames,
  ratingTrend,
  scorecardGames,
  type ProfileBucket,
  type ProfiledGame,
  type ScorecardBucket,
  type ScorecardClock,
  type ScorecardSide,
} from '../core/profile.ts';
import type { ArchivedGame, PlayerColor } from '../core/protocol.ts';
import { numberedMove, turningPoints } from '../core/quality.ts';
import { SAW, revealSelfReview, selfReview, selfReviewTally, type Saw, type SelfReviewTally } from '../core/self-review.ts';
import { search } from '../engine/stockfish.ts';
import { UserError } from '../errors.ts';
import { GameReviewService } from '../review/game-review.ts';
import { appendSelfReview, loadSelfReviews } from '../store/self-reviews.ts';
import { diagnosisText } from './analysis.ts';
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

export const FILTER_FLAGS = {
  user: { type: 'string' as const, short: 'u' },
  color: { type: 'string' as const },
  'time-class': { type: 'string' as const },
  opening: { type: 'string' as const },
  since: { type: 'string' as const },
  until: { type: 'string' as const },
};
export const FILTER_USAGE = '[--user NAME] [--color white|black] [--time-class blitz|rapid|…] [--opening TEXT] [--since 2026-12-05] [--until …]';
export const filterOf = (flags: Record<string, unknown>): GameFilter => ({
  color: flags.color as PlayerColor | undefined,
  timeClass: flags['time-class'] as string | undefined,
  opening: flags.opening as string | undefined,
  since: flags.since as string | undefined,
  until: flags.until as string | undefined,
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
  usage: `${FILTER_USAGE} [--limit N (20)]  (dates are UTC, when the game ended)`,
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
  usage: '<ref> [--user NAME] [--color …]  (#N counts within the filters given)',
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
      if (resultFor(game) !== 'win' && !loadSelfReviews().some(record => record.game === game.url)) {
        note(`note: no self-review on record for this game. To hear the student first: games self-review '${args[0] ?? '#1'}'`);
      }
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

type GameFile = NonNullable<ReturnType<typeof cachedGames>>;

/** The cached games of `--user`, or an error that says how to get them. */
export function gameFile(flags: Record<string, unknown>): GameFile {
  const user = userOf(flags.user as string | undefined);
  const file = cachedGames(user);
  if (!file) throw new UserError(404, `No cached games for ${user}: run \`games fetch --user ${user}\``);
  return file;
}

/**
 * Engine reviews of `games`, reusing every verdict already cached. Each game is named by its
 * place in the whole cache, so `games review '#N'` opens the same one whatever was filtered.
 */
export async function reviewGames(file: GameFile, games: readonly ArchivedGame[], depth: number): Promise<ProfiledGame[]> {
  const service = new GameReviewService({ depth: () => depth });
  const entries: ProfiledGame[] = [];
  try {
    for (const [i, game] of games.entries()) {
      const ref = `#${file.games.indexOf(game) + 1}`;
      note(`reviewing ${ref} (${i + 1}/${games.length})`);
      await service.evaluate(game.moves, new AbortController().signal, () => {});
      const review = service.cachedReview(game.moves);
      if (!review) throw new Error(`Review of ${ref} incomplete`);
      entries.push({ game, review, ref });
    }
  } finally {
    service.dispose();
  }
  return entries;
}

/** "45s", "12m" or "1h 5m" between two games. */
const gapText = (seconds: number | null) => {
  if (seconds === null) return '—';
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

const profile: Command = {
  summary: 'Several games read together: the session in order, where errors fall (move number, think time, standing), chances handed back, moves put off.',
  usage: `${FILTER_USAGE} [--limit N (10)] [--min-loss POINTS (${PROFILE_ERROR_LOSS})] [--errors N (10)] [--depth N (16)]`,
  async run(argv) {
    const { flags } = parse(argv, { ...FILTER_FLAGS, limit: { type: 'string' }, 'min-loss': { type: 'string' }, errors: { type: 'string' }, depth: { type: 'string' } });
    const user = userOf(str(flags, 'user'));
    const file = cachedGames(user);
    if (!file) throw new UserError(404, `No cached games for ${user}: run \`games fetch --user ${user}\``);
    const games = selectGames(file, { ...filterOf(flags), limit: num(flags, 'limit') ?? 10 });
    if (!games.length) throw new UserError(404, 'No cached games match those filters');
    const depth = num(flags, 'depth') ?? DEFAULT_REVIEW_DEPTH;
    const entries = await reviewGames(file, games, depth);
    const result = profileGames(entries, { errorLoss: num(flags, 'min-loss') ?? PROFILE_ERROR_LOSS });
    const shown = result.errors.slice(0, num(flags, 'errors') ?? 10);
    emit(flags, { username: file.username, engine: `Stockfish depth ${depth}`, ...result }, () => {
      const { record } = result;
      const bucketRows = (title: string, buckets: ProfileBucket[]) => [
        [title, 'moves', 'errors', 'rate', 'points lost'],
        ...buckets.map(b => [`  ${b.label}`, b.moves, b.errors, b.moves ? `${Math.round((b.errors / b.moves) * 100)}%` : '-', b.lost]),
      ];
      const swing = (g: (typeof result.games)[number]) => {
        // A win is only news for how bad it got, a loss or draw for how good it had been.
        const moment = g.outcome === 'win' ? g.trough : g.peak;
        if (!moment || (g.outcome === 'win' ? moment.chance > 30 : moment.chance < 70)) return '';
        return `was ${moment.chance}% after ${moment.move}`;
      };
      const returned = result.errors.filter(e => e.afterOpponentError).map(e => `${e.ref} ${e.move}`);
      const postponed = result.games.flatMap(g => g.postponed.map(p => `${g.ref} ${p.best} (${p.at.join(', ')})`));
      return [
        `${result.games.length} games of ${file.username} in the order played: ${record.wins}W-${record.draws}D-${record.losses}L. Stockfish depth ${depth}.`,
        `An error is one of ${file.username}'s moves that gave up ${result.errorLoss}+ points of winning chances. Times are UTC, when the game ended; gap is the break before the game started.`,
        '',
        table([
          ['game', 'ended', 'gap', 'color', 'result', 'opponent', 'moves', 'acc', 'errors', 'avg think', 'clock left', 'swing', 'opening'],
          ...result.games.map(g => [
            g.ref, g.playedAt.slice(5, 16).replace('T', ' '), gapText(g.gapBefore), g.color, g.outcome,
            `${g.opponent} (${g.opponentRating ?? '?'})`, g.moves, g.accuracy ?? '?', g.errors,
            g.avgThink === null ? '?' : formatThinkTime(g.avgThink), g.clockLeft === null ? '?' : formatClock(g.clockLeft),
            swing(g) || '-', g.opening ?? '',
          ]),
        ]),
        '',
        table([
          ...bucketRows('By move number', result.byMoveNumber),
          ...bucketRows('By think time', result.byThinkTime),
          ...bucketRows('By standing before the move', result.byStanding),
        ]),
        '',
        `After an opponent's error (${result.opponentErrors.chances}): answered well ${result.opponentErrors.kept}, handed it back ${result.opponentErrors.returned}${returned.length ? ` (${returned.join(', ')})` : ''}`,
        postponed.length ? `Engine wanted the same move more than once: ${postponed.join('; ')}` : '',
        '',
        `Biggest errors (${shown.length} of ${result.errors.length}):`,
        ...shown.map(e => {
          const clock = e.clock === null ? '' : ` (${e.think === null ? '' : `spent ${formatThinkTime(e.think)}, `}${formatClock(e.clock)} left)`;
          return `  ${e.ref} ${e.move}: ${e.before}% → ${e.after}%, engine ${e.best}${clock}`;
        }),
        '',
        "Buckets with few moves prove little, and hard positions draw both long thinks and errors. `games review '#N'` opens one game.",
      ].filter((line, i, all) => line || all[i - 1]).join('\n');
    });
  },
};

const percent = (value: number | null) => (value === null ? '-' : `${Math.round(value * 100)}%`);
/** "12/38 (32%)", or "-" when there was nothing to count. */
const share = (count: number, of: number) => (of ? `${count}/${of} (${Math.round((count / of) * 100)}%)` : '-');
const clockCell = (clock: ScorecardClock) => (clock.median === null ? '-' : `${formatClock(clock.median)} (${clock.games})`);

const scorecard: Command = {
  summary: 'Trend numbers by week or block of games, for the player and their opponents: won games not won, errors when ahead, blunders when level, fresh chances handed back, clock when winning, rating step and performance.',
  usage: `${FILTER_USAGE} [--by week|N (week)] [--limit N (200)] [--min-loss POINTS (${PROFILE_ERROR_LOSS})] [--blunder-loss POINTS (${SCORECARD_BLUNDER_LOSS})] [--window N (90)] [--depth N (16)]`,
  async run(argv) {
    const { flags } = parse(argv, {
      ...FILTER_FLAGS,
      by: { type: 'string' },
      limit: { type: 'string' },
      'min-loss': { type: 'string' },
      'blunder-loss': { type: 'string' },
      window: { type: 'string' },
      depth: { type: 'string' },
    });
    const file = gameFile(flags);
    const by = str(flags, 'by') ?? 'week';
    if (by !== 'week' && !/^[1-9]\d*$/.test(by)) throw new UserError(400, '--by is "week" or a number of games');
    const limit = num(flags, 'limit') ?? 200;
    const matching = selectGames(file, filterOf(flags));
    if (!matching.length) throw new UserError(404, 'No cached games match those filters');
    const games = matching.slice(0, limit);
    if (matching.length > games.length) note(`${matching.length} games match; taking the newest ${games.length} (raise --limit for more)`);
    const depth = num(flags, 'depth') ?? DEFAULT_REVIEW_DEPTH;
    const entries = await reviewGames(file, games, depth);
    const card = scorecardGames(entries, {
      by: by === 'week' ? 'week' : Number(by),
      errorLoss: num(flags, 'min-loss') ?? PROFILE_ERROR_LOSS,
      blunderLoss: num(flags, 'blunder-loss') ?? SCORECARD_BLUNDER_LOSS,
    });
    // A rating only means something within one pool, and its step needs every game of it in a row.
    const classes = [...new Set(games.map(game => game.timeClass))];
    const window = num(flags, 'window') ?? 90;
    const rating =
      classes.length === 1
        ? { timeClass: classes[0], ...ratingTrend(file.games.filter(game => game.timeClass === classes[0] && game.playedAt <= games[0].playedAt), { window }) }
        : null;
    emit(flags, { username: file.username, engine: `Stockfish depth ${depth}`, rating, ...card }, () => {
      const { total } = card;
      const rows = (pick: (bucket: ScorecardBucket) => ScorecardSide, withPerformance: boolean) =>
        table([
          ['', 'dates', 'games', 'W-D-L', ...(withPerformance ? ['perf'] : []), 'won, not won', 'errors when +2', 'blunders when level', 'handed back', 'clock at 30', 'clock at 40'],
          ...[...card.buckets, total].map(bucket => {
            const side = pick(bucket);
            const { record } = bucket;
            return [
              bucket.label, `${bucket.from.slice(5)}..${bucket.to.slice(5)}`, record.games, `${record.wins}-${record.draws}-${record.losses}`,
              ...(withPerformance ? [bucket.performance ?? '-'] : []),
              share(side.won.notWon, side.won.games), share(side.ahead.errors, side.ahead.moves), share(side.level.blunders, side.level.moves),
              share(side.fresh.returned, side.fresh.chances), clockCell(side.clock.move30), clockCell(side.clock.move40),
            ];
          }),
        ]);
      return [
        `${total.record.games} games of ${file.username}, ${total.from} to ${total.to}: ${total.record.wins}W-${total.record.draws}D-${total.record.losses}L. Stockfish depth ${depth}.`,
        rating
          ? `Rating (${rating.timeClass}): ${rating.current ?? '?'}. Step: ${rating.step.median === null ? '?' : `±${rating.step.median}`} a decisive game (median of the last ${rating.step.games}). Performance over the last ${rating.performance.games} games: ${rating.performance.rating ?? '?'}.`
          : `Rating: the games span ${classes.join(', ')}; give --time-class for the rating step and performance.`,
        '',
        `${file.username}:`,
        rows(bucket => bucket.player, true),
        '',
        'Opponents, in the same games:',
        rows(bucket => bucket.opponents, false),
        '',
        total.player.won.refs.length ? `Clearly won, not won: ${total.player.won.refs.join(', ')}` : '',
        total.player.fresh.at.length ? `Handed straight back: ${total.player.fresh.at.join(', ')}` : '',
        '',
        'won, not won: games with +3 or better after three own moves running that were drawn or lost, of all such games.',
        `errors when +2: own moves from +2 or better that gave up ${card.errorLoss}+ points of winning chances. blunders when level: own moves from move 13 on, inside two pawns either way, that gave up ${card.blunderLoss}+.`,
        'handed back: the other side\'s move took them from +1 or less to +3 or more, and the reply went back to +1 or less.',
        'clock at 30 / 40: median time left after that move, over the games (in brackets) where they stood +2 or better there. perf: performance rating.',
        'Small counts prove little: read a bucket\'s fractions before its percentages.',
      ].filter((line, i, all) => line || all[i - 1]).join('\n');
    });
  },
};

const tallyText = (tally: SelfReviewTally) =>
  tally.reviews
    ? [
        `Self-reviews: ${tally.reviews}. The check ran in ${share(tally.checkRan, tally.reviews)}; in lost games ${share(tally.losses.checkRan, tally.losses.reviews)}.`,
        `What they saw: ${(Object.keys(SAW) as Saw[]).map(saw => `${SAW[saw]} ${tally.saw[saw]}`).join(', ')}.`,
        tally.revealed ? `Named one of the engine's turning points in ${share(tally.named, tally.revealed)}; the biggest in ${share(tally.namedBiggest, tally.revealed)}.` : '',
      ].filter(Boolean).join('\n')
    : 'No self-reviews recorded yet.';

const selfReviewCmd: Command = {
  summary: 'Self-first review: record what the student says about a game (where it turned, what they saw, whether the check ran) before any engine output, then reveal and tally.',
  usage:
    `[<ref>] [--turned MOVE --saw never|misjudged|gambled --check yes|no] [--note TEXT] ${FILTER_USAGE} [--limit N (20)] [--depth N (16)] [--time SECONDS (2)]\n\n` +
    '  games self-review                 the tally, and the games not won that have no self-review yet\n' +
    "  games self-review '#3'            the questions to ask about a game; nothing from the engine\n" +
    "  games self-review '#3' --turned 24 --saw never --check no\n" +
    '                                    record the answers, then show the engine review and the diagnosis of the biggest error',
  async run(argv) {
    const { flags, args } = parse(argv, {
      ...FILTER_FLAGS,
      turned: { type: 'string' },
      saw: { type: 'string' },
      check: { type: 'string' },
      note: { type: 'string' },
      limit: { type: 'string' },
      depth: { type: 'string' },
      time: { type: 'string' },
    });
    const file = gameFile(flags);
    const records = loadSelfReviews();

    if (!args[0]) {
      const pending = selectGames(file, filterOf(flags))
        .filter(game => resultFor(game) !== 'win' && !records.some(record => record.game === game.url))
        .slice(0, num(flags, 'limit') ?? 20);
      const tally = selfReviewTally(records);
      const row = (game: ArchivedGame) => {
        const opponent = game.playerColor === 'white' ? game.black : game.white;
        return { ref: `#${file.games.indexOf(game) + 1}`, playedAt: game.playedAt, color: game.playerColor, outcome: resultFor(game), opponent: opponent.name, opponentRating: opponent.rating, opening: game.opening, url: game.url };
      };
      emit(flags, { tally, pending: pending.map(row) }, () =>
        [
          tallyText(tally),
          '',
          pending.length ? `Not won and not yet self-reviewed (${pending.length} shown, newest first):` : 'Every game not won in this selection has a self-review.',
          table(pending.map(row).map(g => [g.ref, g.playedAt.slice(0, 10), g.color, g.outcome, `${g.opponent} (${g.opponentRating ?? '?'})`, g.opening ?? ''])),
        ].filter((line, i, all) => line || all[i - 1]).join('\n'),
      );
      return;
    }

    const game = findGame(file, args[0], filterOf(flags));
    const ref = `#${file.games.indexOf(game) + 1}`;
    const opponent = game.playerColor === 'white' ? game.black : game.white;
    const header = `${ref}: ${game.playerColor} against ${opponent.name} (${opponent.rating ?? '?'}), ${resultFor(game)}, ${Math.ceil(game.moves.length / 2)} moves, ${game.playedAt.slice(0, 10)}${game.opening ? `, ${game.opening}` : ''}`;
    const [turned, saw, check] = [num(flags, 'turned'), str(flags, 'saw'), str(flags, 'check')];
    const existing = records.find(record => record.game === game.url);

    if (turned === undefined && saw === undefined && check === undefined) {
      emit(flags, { ref, url: game.url, recorded: existing ?? null, questions: ['turned', 'saw', 'check'], saw: SAW }, () =>
        [
          header,
          existing
            ? `Already recorded on ${existing.at.slice(0, 10)}: turned at move ${existing.turned}, ${SAW[existing.saw]}, check ran: ${existing.checkRan ? 'yes' : 'no'}.`
            : 'Nothing recorded yet. Ask the student, with the game in front of them and no engine:',
          '  1. On which move did the game turn?  → --turned MOVE',
          `  2. What did they see of the danger there?  → --saw ${(Object.keys(SAW) as Saw[]).map(key => `${key} (${SAW[key]})`).join(' | ')}`,
          '  3. Did their pre-move check run on that move?  → --check yes|no',
          `Then: games self-review '${args[0]}' --turned … --saw … --check … [--note "their words"]`,
          'Nothing from the engine is shown until the answers are recorded.',
        ].join('\n'),
      );
      return;
    }

    if (turned === undefined || !Number.isInteger(turned) || turned < 1 || turned > Math.ceil(game.moves.length / 2)) {
      throw new UserError(400, `--turned is the move number where the game turned (1 to ${Math.ceil(game.moves.length / 2)})`);
    }
    if (!saw || !(saw in SAW)) throw new UserError(400, `--saw is one of: ${Object.keys(SAW).join(', ')}`);
    if (check !== 'yes' && check !== 'no') throw new UserError(400, '--check is yes or no');
    // The answers go on record before the engine is asked anything.
    const record = selfReview(game, { turned, saw: saw as Saw, checkRan: check === 'yes', note: str(flags, 'note') });
    appendSelfReview(record);

    const depth = num(flags, 'depth') ?? DEFAULT_REVIEW_DEPTH;
    const [{ review: full }] = await reviewGames(file, [game], depth);
    const revealed = revealSelfReview(record, game, full);
    appendSelfReview(revealed);
    const biggest = turningPoints(game.moves, full, game.playerColor, 3).sort((a, b) => b.review.loss - a.review.loss)[0];
    const movetimeMs = (num(flags, 'time') ?? 2) * 1000;
    const diagnosis = biggest
      ? await diagnoseMove(position(game.moves.slice(0, biggest.index)).fen, biggest.played, (fen, moves = [], multiPV) => search(fen, moves, { movetimeMs, multiPV }))
      : null;
    const tally = selfReviewTally(loadSelfReviews());
    emit(flags, { ref, record: revealed, diagnosis, tally }, () => {
      const points = revealed.engine!.points;
      const near = (move: number) => Math.abs(move - turned) <= 1;
      return [
        header,
        `Recorded: turned at move ${turned}, ${SAW[record.saw]}, check ran: ${record.checkRan ? 'yes' : 'no'}.`,
        '',
        points.length ? `Engine (Stockfish depth ${depth}), their biggest errors:` : `Engine (Stockfish depth ${depth}): no move of theirs gave up real winning chances.`,
        ...points.map(point => `  ${point.played}: ${point.before}% → ${point.after}%, engine ${point.best ?? '?'}${near(point.move) ? '   ← the move they named' : ''}`),
        !points.length ? '' : revealed.engine!.namedBiggest ? 'They named the biggest one.' : revealed.engine!.named ? 'They named one of them, not the biggest.' : `Move ${turned} is not one of them.`,
        '',
        ...(diagnosis ? diagnosisText(diagnosis) : []),
        '',
        tallyText(tally),
      ].filter((line, i, all) => line || all[i - 1]).join('\n');
    });
  },
};

export const gamesCommands: Record<string, Command> = { fetch, list: listCmd, show, review, profile, scorecard, 'self-review': selfReviewCmd };

export const games = (argv: string[]) => dispatch('games', gamesCommands, argv);
