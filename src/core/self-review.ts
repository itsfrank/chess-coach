/**
 * Self-first review: what the student says about a game before they see the engine's view of
 * it. Three answers are recorded: where the game turned, what they saw of the danger there,
 * and whether their pre-move check ran. The engine's turning points are added afterwards, so
 * the two can be compared and tallied. Pure: the log on disk is `src/store/self-reviews.ts`.
 */
import type { ArchivedGame, PlayerColor } from './protocol.ts';
import { numberedMove, turningPoints, type GameReview } from './quality.ts';

/** What the student saw of the danger at the turning point. */
export const SAW = {
  never: 'never noticed it',
  misjudged: 'saw it and misjudged it',
  gambled: 'saw it and chose to gamble',
} as const;
export type Saw = keyof typeof SAW;

export type SelfReviewAnswers = {
  /** The full-move number where the student thinks the game turned. */
  turned: number;
  saw: Saw;
  /** Whether their pre-move check ran at that moment. */
  checkRan: boolean;
  note?: string;
};

/** One of the player's biggest errors in a game, as the engine review has it. */
export type SelfReviewPoint = {
  /** Full-move number. */
  move: number;
  /** "24… Rad8" */
  played: string;
  best: string | null;
  /** The player's winning chances around the move, and the points given up. */
  before: number;
  after: number;
  loss: number;
};

export type SelfReview = SelfReviewAnswers & {
  /** The game's URL. */
  game: string;
  /** When the answers were recorded. */
  at: string;
  playedAt: string;
  color: PlayerColor;
  outcome: 'win' | 'draw' | 'loss';
  /**
   * The engine's side, absent until the reveal: the player's biggest errors, biggest first, and
   * whether the move the student named is within one move of one of them.
   */
  engine?: { points: SelfReviewPoint[]; named: boolean; namedBiggest: boolean };
};

const outcomeOf = (game: ArchivedGame): SelfReview['outcome'] =>
  game.result === '1/2-1/2' ? 'draw' : (game.result === '1-0') === (game.playerColor === 'white') ? 'win' : 'loss';

/** The record of a student's answers about `game`, before anything from the engine. */
export function selfReview(game: ArchivedGame, answers: SelfReviewAnswers, now = new Date()): SelfReview {
  return {
    game: game.url,
    at: now.toISOString(),
    playedAt: game.playedAt,
    color: game.playerColor,
    outcome: outcomeOf(game),
    turned: answers.turned,
    saw: answers.saw,
    checkRan: answers.checkRan,
    ...(answers.note?.trim() && { note: answers.note.trim() }),
  };
}

/** How many of the player's errors a reveal compares the student's answer with. */
const POINTS = 3;

/** The record with the engine's turning points added and the student's move number compared with them. */
export function revealSelfReview(record: SelfReview, game: ArchivedGame, review: GameReview): SelfReview {
  const points = turningPoints(game.moves, review, game.playerColor, POINTS)
    .sort((a, b) => b.review.loss - a.review.loss)
    .map(point => ({
      move: Math.floor(point.index / 2) + 1,
      played: numberedMove(point.index, point.played),
      best: point.best,
      before: Math.round(point.review.before),
      after: Math.round(point.review.after),
      loss: Math.round(point.review.loss),
    }));
  const near = (point: SelfReviewPoint | undefined) => !!point && Math.abs(point.move - record.turned) <= 1;
  return { ...record, engine: { points, named: points.some(near), namedBiggest: near(points[0]) } };
}

export type SelfReviewTally = {
  reviews: number;
  /** Self-reviews where the pre-move check ran at the turning point. */
  checkRan: number;
  /** The same over lost games only. */
  losses: { reviews: number; checkRan: number };
  saw: Record<Saw, number>;
  /** Of the reviews that have been revealed: how many named one of the engine's turning points. */
  revealed: number;
  named: number;
  namedBiggest: number;
};

/** The running tally over self-reviews (one per game: pass the latest record of each). */
export function selfReviewTally(records: readonly SelfReview[]): SelfReviewTally {
  const tally: SelfReviewTally = {
    reviews: records.length,
    checkRan: 0,
    losses: { reviews: 0, checkRan: 0 },
    saw: { never: 0, misjudged: 0, gambled: 0 },
    revealed: 0,
    named: 0,
    namedBiggest: 0,
  };
  for (const record of records) {
    if (record.checkRan) tally.checkRan++;
    if (record.outcome === 'loss') {
      tally.losses.reviews++;
      if (record.checkRan) tally.losses.checkRan++;
    }
    tally.saw[record.saw]++;
    if (!record.engine) continue;
    tally.revealed++;
    if (record.engine.named) tally.named++;
    if (record.engine.namedBiggest) tally.namedBiggest++;
  }
  return tally;
}
