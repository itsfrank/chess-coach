/** Cross-game player profile aggregation and compact digest formatting for the coach. */
import { Chess } from 'chess.js';
import {
  isDeepThinkError,
  isImpulsiveError,
  isTimeTrouble,
  moveThinkTimes,
  parseTimeControl,
} from './clock.ts';
import type {
  ArchivedGame,
  ClockHabits,
  OpeningStat,
  PhaseErrors,
  PlayerColor,
  PlayerProfile,
  RecordSplit,
} from './protocol.ts';
import { ERROR_LOSS, numberedMove, winChance, type GameReview } from './quality.ts';

const PIECE_VALUES: Record<string, number> = { n: 3, b: 3, r: 5, q: 9 };
/** Non-pawn material threshold (both sides combined) below which a position counts as endgame. */
const ENDGAME_MATERIAL = 26;
/** Half-moves up to which non-endgame positions count as the opening phase. */
const OPENING_PLIES = 16;

const emptySplit = (): RecordSplit => ({ games: 0, wins: 0, draws: 0, losses: 0 });

function recordOutcome(split: RecordSplit, game: ArchivedGame): 'win' | 'draw' | 'loss' {
  split.games++;
  if (game.result === '1/2-1/2') {
    split.draws++;
    return 'draw';
  }
  const won = (game.result === '1-0') === (game.playerColor === 'white');
  if (won) {
    split.wins++;
    return 'win';
  }
  split.losses++;
  return 'loss';
}

function scoreRate(split: RecordSplit): number {
  return split.games ? (split.wins + split.draws * 0.5) / split.games : 0;
}

function nonPawnMaterial(board: Chess): number {
  let total = 0;
  for (const row of board.board()) {
    for (const square of row) {
      if (square) total += PIECE_VALUES[square.type] ?? 0;
    }
  }
  return total;
}

function phaseForMove(ply: number, board: Chess, isBook: boolean): keyof PhaseErrors {
  if (isBook || ply < OPENING_PLIES) return 'opening';
  if (nonPawnMaterial(board) <= ENDGAME_MATERIAL) return 'endgame';
  return 'middlegame';
}

const average = (values: number[]): number | null =>
  values.length ? Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(1)) : null;

/**
 * Aggregates recent games and any cached Stockfish reviews into a cross-game player profile.
 * `reviews` maps `game.url` to its finished `GameReview`.
 */
export function buildPlayerProfile(
  username: string,
  games: ArchivedGame[],
  reviews: Map<string, GameReview> = new Map(),
): PlayerProfile {
  const overall = emptySplit();
  const white = emptySplit();
  const black = emptySplit();
  const openingMap = new Map<string, OpeningStat>();
  let timeoutLosses = 0;

  const accuracyAll: number[] = [];
  const accuracyWhite: number[] = [];
  const accuracyBlack: number[] = [];
  const errorCounts = { inaccuracies: 0, mistakes: 0, blunders: 0 };
  const phaseErrors: PhaseErrors = { opening: 0, middlegame: 0, endgame: 0 };
  const clockHabits: ClockHabits = {
    timedErrors: 0,
    timeTroubleErrors: 0,
    impulsiveErrors: 0,
    deepThinkErrors: 0,
  };
  let reviewedGames = 0;

  for (const game of games) {
    const outcome = recordOutcome(overall, game);
    recordOutcome(game.playerColor === 'white' ? white : black, game);
    if (outcome === 'loss' && /\bon time\b/i.test(game.termination)) {
      timeoutLosses++;
    }
    if (game.opening) {
      const key = `${game.playerColor}:${game.opening}`;
      let stat = openingMap.get(key);
      if (!stat) {
        stat = { name: game.opening, color: game.playerColor, ...emptySplit() };
        openingMap.set(key, stat);
      }
      recordOutcome(stat, game);
    }

    const review = reviews.get(game.url);
    if (!review) continue;
    reviewedGames++;

    const sideReview = review[game.playerColor];
    if (sideReview.accuracy !== null) {
      accuracyAll.push(sideReview.accuracy);
      (game.playerColor === 'white' ? accuracyWhite : accuracyBlack).push(sideReview.accuracy);
    }
    errorCounts.inaccuracies += sideReview.counts.inaccuracy;
    errorCounts.mistakes += sideReview.counts.mistake;
    errorCounts.blunders += sideReview.counts.blunder;

    const thinkTimes = moveThinkTimes(game.clocks, game.timeControl);
    const base = parseTimeControl(game.timeControl)?.base ?? null;
    const board = new Chess();
    for (let ply = 0; ply < game.moves.length; ply++) {
      const mover: PlayerColor = ply % 2 === 0 ? 'white' : 'black';
      const move = review.moves[ply];
      if (mover === game.playerColor && move && move.loss > ERROR_LOSS) {
        const phase = phaseForMove(ply, board, move.quality.id === 'book');
        phaseErrors[phase]++;
        const remaining = game.clocks?.[ply];
        if (remaining !== undefined) {
          clockHabits.timedErrors++;
          const spent = thinkTimes[ply] ?? null;
          if (isTimeTrouble(remaining, base)) clockHabits.timeTroubleErrors++;
          else if (isImpulsiveError(spent, remaining, base)) clockHabits.impulsiveErrors++;
          else if (isDeepThinkError(spent, base)) clockHabits.deepThinkErrors++;
        }
      }
      try {
        board.move(game.moves[ply]);
      } catch {
        break;
      }
    }
  }

  const allOpenings = [...openingMap.values()];
  const openings = [...allOpenings].sort((a, b) => b.games - a.games).slice(0, 5);
  const weakestOpenings = allOpenings
    .filter(stat => stat.games >= 2 && scoreRate(stat) < 0.5)
    .sort((a, b) => scoreRate(a) - scoreRate(b) || b.games - a.games)
    .slice(0, 4);

  return {
    username,
    generatedAt: new Date().toISOString(),
    gamesAnalyzed: games.length,
    overall,
    white,
    black,
    timeoutLosses,
    openings,
    weakestOpenings,
    reviewedGames,
    avgAccuracy: {
      overall: average(accuracyAll),
      white: average(accuracyWhite),
      black: average(accuracyBlack),
    },
    errorCounts,
    phaseErrors,
    clockHabits,
  };
}

const formatSplit = (split: RecordSplit) => `${split.wins}W-${split.draws}D-${split.losses}L`;

/** Compact summary of `profile` for injecting into the coach's prompt without bloating context. */
export function profileDigest(profile: PlayerProfile) {
  if (!profile.gamesAnalyzed) return null;
  const totalLosses = profile.overall.losses;
  return {
    username: profile.username,
    recentGames: profile.gamesAnalyzed,
    record: {
      overall: formatSplit(profile.overall),
      white: formatSplit(profile.white),
      black: formatSplit(profile.black),
    },
    ...(totalLosses > 0 && {
      timeoutLosses: `${profile.timeoutLosses}/${totalLosses} losses (${Math.round((profile.timeoutLosses / totalLosses) * 100)}%)`,
    }),
    ...(profile.weakestOpenings.length > 0 && {
      strugglingOpenings: profile.weakestOpenings.map(
        stat => `${stat.name} (${stat.color}, ${formatSplit(stat)})`,
      ),
    }),
    ...(profile.reviewedGames > 0 && {
      reviewedGames: profile.reviewedGames,
      avgAccuracy: profile.avgAccuracy,
      errorCounts: profile.errorCounts,
      errorsByPhase: profile.phaseErrors,
      ...(profile.clockHabits.timedErrors > 0 && { clockHabits: profile.clockHabits }),
    }),
  };
}

// ── A set of games read together ─────────────────────────────────────────────

/** One reviewed game handed to `profileGames`; `ref` is how the caller names it ("#3"). */
export type ProfiledGame = { game: ArchivedGame; review: GameReview; ref?: string };

/** The player's moves that fall in one bucket: how many, how many were errors, and what they cost. */
export type ProfileBucket = {
  label: string;
  moves: number;
  errors: number;
  /** Points of winning chances given up by every move in the bucket, errors or not. */
  lost: number;
};

/** One error by the player, with what the clock and the previous move looked like. */
export type ProfileError = {
  ref: string;
  /** 0-based half-move index in the game. */
  ply: number;
  /** "12. Nxe5" */
  move: string;
  best: string | null;
  /** The player's winning chances around the move, 0 to 100. */
  before: number;
  after: number;
  loss: number;
  /** Seconds spent on the move and left after it; null without clock data. */
  think: number | null;
  clock: number | null;
  /** The opponent's previous move was itself an error, so this one gave a chance back. */
  afterOpponentError: boolean;
};

/** A moment in a game, by the player's winning chances once the move was played. */
export type ProfileMoment = { chance: number; move: string };

export type ProfileGameRow = {
  ref: string;
  url: string;
  /** When the game ended. */
  playedAt: string;
  color: PlayerColor;
  outcome: 'win' | 'draw' | 'loss';
  opponent: string;
  opponentRating: number | null;
  opening: string | null;
  /** Full moves played. */
  moves: number;
  accuracy: number | null;
  errors: number;
  lost: number;
  /** The player's best and worst standing in the game. */
  peak: ProfileMoment | null;
  trough: ProfileMoment | null;
  /** Average seconds per move, and seconds left at the end; null without clock data. */
  avgThink: number | null;
  clockLeft: number | null;
  /** Seconds between the end of the game before it in the set and this one's start; null for the first or without clocks. */
  gapBefore: number | null;
  /** Engine moves preferred on more than one of the player's slips in this game: a move being put off. */
  postponed: { best: string; at: string[] }[];
};

/** What a set of games shows when read together, in the order they were played. */
export type GamesProfile = {
  record: RecordSplit;
  /** A move that gave up at least this many points of winning chances is an error here. */
  errorLoss: number;
  /** Oldest first. */
  games: ProfileGameRow[];
  byMoveNumber: ProfileBucket[];
  byThinkTime: ProfileBucket[];
  byStanding: ProfileBucket[];
  /** The player's replies to opponent errors: kept the gain (a good move) or handed it back (an error). */
  opponentErrors: { chances: number; kept: number; returned: number };
  /** Biggest first. */
  errors: ProfileError[];
};

/** Points of winning chances a move must give up to count as an error in a profile. */
export const PROFILE_ERROR_LOSS = 10;

/** Buckets as `[label, from, below]`: a value belongs to the one with `from <= value < below`. */
type BucketDef = [label: string, from: number, below: number];
const MOVE_BUCKETS: BucketDef[] = [
  ['moves 1–8', 1, 9],
  ['moves 9–14', 9, 15],
  ['moves 15–20', 15, 21],
  ['moves 21–30', 21, 31],
  ['moves 31+', 31, Infinity],
];
const THINK_BUCKETS: BucketDef[] = [
  ['under 5s', 0, 5],
  ['5–15s', 5, 15],
  ['15–30s', 15, 30],
  ['30s or more', 30, Infinity],
];
const STANDING_BUCKETS: BucketDef[] = [
  ['losing (under 30%)', 0, 30],
  ['even (30–70%)', 30, 70],
  ['winning (70% or more)', 70, Infinity],
];

const round1 = (value: number) => Number(value.toFixed(1));

/**
 * Reads reviewed games together: the session in the order played, where the
 * player's errors fall by move number, think time and standing, what they did
 * with the opponent's errors, and the engine moves they kept putting off.
 * Every figure is about the player's own moves. Games may come in any order.
 */
export function profileGames(
  entries: ProfiledGame[],
  { errorLoss = PROFILE_ERROR_LOSS }: { errorLoss?: number } = {},
): GamesProfile {
  const ordered = [...entries].sort((a, b) => a.game.playedAt.localeCompare(b.game.playedAt));
  const buckets = (defs: BucketDef[]) =>
    defs.map(([label]): ProfileBucket => ({ label, moves: 0, errors: 0, lost: 0 }));
  const byMoveNumber = buckets(MOVE_BUCKETS);
  const byThinkTime = buckets(THINK_BUCKETS);
  const byStanding = buckets(STANDING_BUCKETS);
  const tally = (into: ProfileBucket[], defs: BucketDef[], value: number, loss: number) => {
    const bucket = into[defs.findIndex(([, from, below]) => value >= from && value < below)];
    if (!bucket) return;
    bucket.moves++;
    bucket.lost += loss;
    if (loss >= errorLoss) bucket.errors++;
  };

  const record = emptySplit();
  const errors: ProfileError[] = [];
  const opponentErrors = { chances: 0, kept: 0, returned: 0 };
  const games: ProfileGameRow[] = [];
  let previousEnd: number | null = null;

  for (const [position, { game, review, ref = `#${position + 1}` }] of ordered.entries()) {
    const outcome = recordOutcome(record, game);
    const parity = game.playerColor === 'white' ? 0 : 1;
    const thinkTimes = moveThinkTimes(game.clocks, game.timeControl);
    const own = (index: number) => index % 2 === parity;
    let [gameErrors, gameLost] = [0, 0];
    let peak: ProfileMoment | null = null;
    let trough: ProfileMoment | null = null;
    const slips = new Map<string, string[]>();

    for (const [index, move] of review.moves.entries()) {
      if (!move) continue;
      const named = numberedMove(index, game.moves[index]);
      const chance = own(index) ? move.after : 100 - move.after;
      if (!peak || chance > peak.chance) peak = { chance, move: named };
      if (!trough || chance < trough.chance) trough = { chance, move: named };
      if (!own(index)) continue;

      const think = thinkTimes[index] ?? null;
      tally(byMoveNumber, MOVE_BUCKETS, Math.floor(index / 2) + 1, move.loss);
      tally(byStanding, STANDING_BUCKETS, move.before, move.loss);
      if (think !== null) tally(byThinkTime, THINK_BUCKETS, think, move.loss);
      gameLost += move.loss;

      const gifted = (review.moves[index - 1]?.loss ?? 0) >= errorLoss;
      if (gifted) {
        opponentErrors.chances++;
        if (move.loss <= ERROR_LOSS) opponentErrors.kept++;
        else if (move.loss >= errorLoss) opponentErrors.returned++;
      }
      if (move.loss > ERROR_LOSS && move.best && move.quality.id !== 'book') {
        slips.set(move.best, [...(slips.get(move.best) ?? []), named]);
      }
      if (move.loss < errorLoss) continue;
      gameErrors++;
      errors.push({
        ref,
        ply: index,
        move: named,
        best: move.best,
        before: Math.round(move.before),
        after: Math.round(move.after),
        loss: round1(move.loss),
        think,
        clock: game.clocks?.[index] ?? null,
        afterOpponentError: gifted,
      });
    }

    const ownThinks = thinkTimes.filter((spent, index): spent is number => own(index) && spent !== null);
    const ownClocks = (game.clocks ?? []).filter((_, index) => own(index));
    const end = Date.parse(game.playedAt);
    // Both clocks only run during the game, so the time spent on every move is how long it lasted.
    const lasted = thinkTimes.reduce<number>((sum, spent) => sum + (spent ?? 0), 0);
    const timed = !!game.clocks?.length;
    games.push({
      ref,
      url: game.url,
      playedAt: game.playedAt,
      color: game.playerColor,
      outcome,
      opponent: (parity === 0 ? game.black : game.white).name,
      opponentRating: (parity === 0 ? game.black : game.white).rating,
      opening: game.opening,
      moves: Math.ceil(game.moves.length / 2),
      accuracy: review[game.playerColor].accuracy === null ? null : round1(review[game.playerColor].accuracy!),
      errors: gameErrors,
      lost: Math.round(gameLost),
      peak: peak && { ...peak, chance: Math.round(peak.chance) },
      trough: trough && { ...trough, chance: Math.round(trough.chance) },
      avgThink: average(ownThinks),
      clockLeft: ownClocks.at(-1) ?? null,
      gapBefore:
        timed && previousEnd !== null ? Math.max(0, Math.round((end - previousEnd) / 1000 - lasted)) : null,
      postponed: [...slips].filter(([, at]) => at.length > 1).map(([best, at]) => ({ best, at })),
    });
    previousEnd = end;
  }

  const rounded = (list: ProfileBucket[]) => list.map(bucket => ({ ...bucket, lost: Math.round(bucket.lost) }));
  return {
    record,
    errorLoss,
    games,
    byMoveNumber: rounded(byMoveNumber),
    byThinkTime: rounded(byThinkTime),
    byStanding: rounded(byStanding),
    opponentErrors,
    errors: errors.sort((a, b) => b.loss - a.loss),
  };
}

// ── Trend numbers: the same few rates, bucket by bucket ──────────────────────

/** A side's winning chances when it stands `pawns` up, the unit the thresholds below are given in. */
const standing = (pawns: number) => winChance({ type: 'cp', value: pawns * 100 });
/** Clearly won: this much or better after each of this many of a side's own moves running. */
const WON = standing(3);
const WON_RUN = 3;
/** Ahead: a move played from this much or better. Level: strictly inside it on both sides. */
const AHEAD = standing(2);
const BEHIND = standing(-2);
/** Level positions are counted from this move number on, past the opening. */
const LEVEL_FROM_MOVE = 13;
/** A fresh winning chance: the other side's move takes a side from `FRESH_FROM` or less to `WON` or more. */
const FRESH_FROM = standing(1);
/** Points of winning chances a move must give up to count as a blunder in a scorecard. */
export const SCORECARD_BLUNDER_LOSS = 20;

/** Clock left after a given own move, over the games where the side stood +2 or better there. */
export type ScorecardClock = { games: number; median: number | null; lowest: number | null };

/** One side's numbers over a set of games. `rate` fields are null when there was nothing to count. */
export type ScorecardSide = {
  /** Games that reached a clearly won position (+3 or better after three own moves running), and how many were not won. */
  won: { games: number; notWon: number; drawn: number; lost: number; rate: number | null; refs: string[] };
  /** Own moves played from +2 or better, and the errors among them. */
  ahead: { moves: number; errors: number; rate: number | null };
  /** Own moves from move 13 on in level positions (inside two pawns either way), and the blunders among them. */
  level: { moves: number; blunders: number; rate: number | null };
  /**
   * Fresh winning chances: the other side's move took this side from +1 or less to +3 or more.
   * `returned` counts the replies that went straight back to +1 or less; `at` names them.
   */
  fresh: { chances: number; returned: number; rate: number | null; at: string[] };
  /** Seconds left after own moves 30 and 40, in games where the side stood +2 or better at that move. */
  clock: { move30: ScorecardClock; move40: ScorecardClock };
};

export type ScorecardBucket = {
  /** An ISO week ("2026-W49") or a block of games ("games 41–60", counted from the oldest). */
  label: string;
  /** UTC dates of the first and last game in the bucket. */
  from: string;
  to: string;
  record: RecordSplit;
  /** Performance rating over the bucket's games; null without opponent ratings. */
  performance: number | null;
  player: ScorecardSide;
  opponents: ScorecardSide;
};

export type Scorecard = {
  by: 'week' | number;
  /** Points of winning chances a move must give up to be an error, and to be a blunder. */
  errorLoss: number;
  blunderLoss: number;
  /** Every game together. */
  total: ScorecardBucket;
  /** Oldest first. */
  buckets: ScorecardBucket[];
};

type SideFacts = {
  ref: string;
  outcome: 'win' | 'draw' | 'loss';
  won: boolean;
  aheadMoves: number;
  aheadErrors: number;
  levelMoves: number;
  levelBlunders: number;
  fresh: number;
  returned: string[];
  clock30: number | null;
  clock40: number | null;
};

/** One side's part in one game. `parity` is 0 for White's moves, 1 for Black's. */
function sideFacts(
  { game, review }: ProfiledGame,
  ref: string,
  parity: number,
  errorLoss: number,
  blunderLoss: number,
): SideFacts {
  const score = game.result === '1/2-1/2' ? 'draw' : (game.result === '1-0') === (parity === 0) ? 'win' : 'loss';
  const facts: SideFacts = {
    ref, outcome: score, won: false,
    aheadMoves: 0, aheadErrors: 0, levelMoves: 0, levelBlunders: 0,
    fresh: 0, returned: [], clock30: null, clock40: null,
  };
  let run = 0;
  for (let index = parity; index < review.moves.length; index += 2) {
    const move = review.moves[index];
    if (!move) {
      run = 0;
      continue;
    }
    run = move.after >= WON ? run + 1 : 0;
    if (run >= WON_RUN) facts.won = true;
    if (move.before >= AHEAD) {
      facts.aheadMoves++;
      if (move.loss >= errorLoss) facts.aheadErrors++;
    } else if (move.before > BEHIND && Math.floor(index / 2) + 1 >= LEVEL_FROM_MOVE) {
      facts.levelMoves++;
      if (move.loss >= blunderLoss) facts.levelBlunders++;
    }
    // The other side's last move: where this side stood before it is the rest of what they had.
    const gift = review.moves[index - 1];
    if (gift && 100 - gift.before <= FRESH_FROM && move.before >= WON) {
      facts.fresh++;
      if (move.after <= FRESH_FROM) facts.returned.push(`${ref} ${numberedMove(index, game.moves[index])}`);
    }
  }
  const clockAfter = (moveNumber: number) => {
    const index = (moveNumber - 1) * 2 + parity;
    const move = review.moves[index];
    return move && move.after >= AHEAD ? (game.clocks?.[index] ?? null) : null;
  };
  facts.clock30 = clockAfter(30);
  facts.clock40 = clockAfter(40);
  return facts;
}

const rate = (count: number, of: number) => (of ? Number((count / of).toFixed(3)) : null);
const median = (values: number[]) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(1));
};

function sumSide(games: SideFacts[]): ScorecardSide {
  const total = (pick: (facts: SideFacts) => number) => games.reduce((sum, facts) => sum + pick(facts), 0);
  const won = games.filter(facts => facts.won);
  const notWon = won.filter(facts => facts.outcome !== 'win');
  const clock = (pick: (facts: SideFacts) => number | null): ScorecardClock => {
    const left = games.map(pick).filter((seconds): seconds is number => seconds !== null);
    return { games: left.length, median: median(left), lowest: left.length ? Math.min(...left) : null };
  };
  const [aheadMoves, levelMoves, fresh] = [total(f => f.aheadMoves), total(f => f.levelMoves), total(f => f.fresh)];
  const returned = games.flatMap(facts => facts.returned);
  return {
    won: {
      games: won.length,
      notWon: notWon.length,
      drawn: notWon.filter(facts => facts.outcome === 'draw').length,
      lost: notWon.filter(facts => facts.outcome === 'loss').length,
      rate: rate(notWon.length, won.length),
      refs: notWon.map(facts => facts.ref),
    },
    ahead: { moves: aheadMoves, errors: total(f => f.aheadErrors), rate: rate(total(f => f.aheadErrors), aheadMoves) },
    level: { moves: levelMoves, blunders: total(f => f.levelBlunders), rate: rate(total(f => f.levelBlunders), levelMoves) },
    fresh: { chances: fresh, returned: returned.length, rate: rate(returned.length, fresh), at: returned },
    clock: { move30: clock(f => f.clock30), move40: clock(f => f.clock40) },
  };
}

/**
 * The rating a set of results amounts to: the opponents' average rating, moved by the score
 * along the Elo curve. Games without an opponent rating are left out; null when none has one.
 * A clean sweep either way is capped at 800 points from the average.
 */
export function performanceRating(games: readonly ArchivedGame[]): number | null {
  let [count, ratings, points] = [0, 0, 0];
  for (const game of games) {
    const opponent = (game.playerColor === 'white' ? game.black : game.white).rating;
    if (opponent === null) continue;
    count++;
    ratings += opponent;
    points += game.result === '1/2-1/2' ? 0.5 : (game.result === '1-0') === (game.playerColor === 'white') ? 1 : 0;
  }
  if (!count) return null;
  const share = Math.min(0.99, Math.max(0.01, points / count));
  return Math.round(ratings / count + 400 * Math.log10(share / (1 - share)));
}

/** ISO 8601 week of a timestamp, in UTC: "2026-W49". */
function isoWeek(timestamp: string): string {
  const date = new Date(timestamp);
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  // The week belongs to the year its Thursday falls in.
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const week = Math.ceil(((day.getTime() - Date.UTC(day.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/**
 * The trend numbers for a set of reviewed games, by ISO week or by blocks of `by` games (the
 * newest block is always full; the oldest takes what is left over). The opponents get the
 * same numbers, which is what the player's are worth comparing with. Games may come in any order.
 */
export function scorecardGames(
  entries: readonly ProfiledGame[],
  { by = 'week', errorLoss = PROFILE_ERROR_LOSS, blunderLoss = SCORECARD_BLUNDER_LOSS }: { by?: 'week' | number; errorLoss?: number; blunderLoss?: number } = {},
): Scorecard {
  if (by !== 'week' && !(Number.isInteger(by) && by > 0)) throw new Error('`by` is "week" or a number of games');
  const ordered = [...entries].sort((a, b) => a.game.playedAt.localeCompare(b.game.playedAt));
  const rows = ordered.map((entry, position) => {
    const parity = entry.game.playerColor === 'white' ? 0 : 1;
    const ref = entry.ref ?? `#${position + 1}`;
    return {
      game: entry.game,
      player: sideFacts(entry, ref, parity, errorLoss, blunderLoss),
      opponent: sideFacts(entry, ref, 1 - parity, errorLoss, blunderLoss),
    };
  });
  const bucket = (label: string, games: typeof rows): ScorecardBucket => {
    const record = emptySplit();
    for (const { game } of games) recordOutcome(record, game);
    return {
      label,
      from: games[0]?.game.playedAt.slice(0, 10) ?? '',
      to: games.at(-1)?.game.playedAt.slice(0, 10) ?? '',
      record,
      performance: performanceRating(games.map(row => row.game)),
      player: sumSide(games.map(row => row.player)),
      opponents: sumSide(games.map(row => row.opponent)),
    };
  };
  const groups = new Map<string, typeof rows>();
  if (by === 'week') {
    for (const row of rows) {
      const week = isoWeek(row.game.playedAt);
      groups.set(week, [...(groups.get(week) ?? []), row]);
    }
  } else {
    for (let start = rows.length % by ? rows.length % by - by : 0; start < rows.length; start += by) {
      const from = Math.max(0, start);
      groups.set(`games ${from + 1}–${start + by}`, rows.slice(from, start + by));
    }
  }
  return {
    by,
    errorLoss,
    blunderLoss,
    total: bucket('all', rows),
    buckets: [...groups].map(([label, games]) => bucket(label, games)),
  };
}

export type RatingTrend = {
  /** The player's rating after the newest game that has one. */
  current: number | null;
  /** The rating step: the median absolute change over the last decisive games, and how many that was. */
  step: { median: number | null; games: number };
  /** Performance rating over the newest `games` games. */
  performance: { rating: number | null; games: number };
};

/**
 * Where a rating stands and how fast it moves, from every game of one rating pool (one time
 * class: the change is measured between consecutive games, so nothing may be left out). The
 * archive gives ratings after each game, so a game's change is its rating less the one before.
 */
export function ratingTrend(
  games: readonly ArchivedGame[],
  { stepGames = 30, window = 90 }: { stepGames?: number; window?: number } = {},
): RatingTrend {
  const ordered = [...games].sort((a, b) => a.playedAt.localeCompare(b.playedAt));
  const own = (game: ArchivedGame) => (game.playerColor === 'white' ? game.white : game.black).rating;
  const changes: number[] = [];
  for (let index = 1; index < ordered.length; index++) {
    const [was, is] = [own(ordered[index - 1]), own(ordered[index])];
    if (was === null || is === null || ordered[index].result === '1/2-1/2') continue;
    changes.push(Math.abs(is - was));
  }
  const recent = changes.slice(-stepGames);
  const last = ordered.slice(-window);
  return {
    current: ordered.map(own).findLast(rating => rating !== null) ?? null,
    step: { median: median(recent), games: recent.length },
    performance: { rating: performanceRating(last), games: last.length },
  };
}
