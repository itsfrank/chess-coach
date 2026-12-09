/**
 * chess-coach library — the public, stable API for one-off scripts.
 *
 *   import { openRepertoire, positionsMatching, tallyBook } from 'chess-coach';
 *
 * Works from any `.ts` file inside the repo (e.g. `scratch/foo.ts`, run with `node scratch/foo.ts`),
 * or from anywhere via the absolute path to this file (`<repo>/src/index.ts`).
 * Reference: skill/references/library.md. Anything not exported here is internal.
 *
 * Conventions:
 *  - Positions are keyed by `positionKey(fen)` (FEN without move counters).
 *  - Engine `Evaluation`s are from White's view; use `scoreFor(side, evaluation)` for a side's
 *    centipawns (mates become ±large numbers).
 *  - Anything that starts Stockfish must be disposed, or the script won't exit: prefer the
 *    `with…` helpers / `evaluate` / `evaluateMany`, which clean up for you.
 */
import { DEFAULT_REPERTOIRE_DEPTH, EVAL_CACHE_FILE } from './config.ts';
import { position } from './core/position.ts';
import type { PositionEval } from './core/protocol.ts';
import { positionKey } from './core/repertoire.ts';
import { Evaluator } from './engine/evaluator.ts';
import { search, type SearchOptions } from './engine/stockfish.ts';
import { loadRulesetIfAny as rulesetFor } from './rules/store.ts';
import { RepertoireStore } from './store/repertoires.ts';

// ── chess.js and positions ───────────────────────────────────────────────────
export { Chess } from 'chess.js';
export type { Square, PieceSymbol, Color } from 'chess.js';
export { position, numbered, type Position } from './core/position.ts';
export { parseMovesString } from './render/board-render.ts';
export {
  buildGraph,
  applyChanges,
  applyChange,
  decisionCount,
  exportGraphToPgn,
  formatPath,
  isMine,
  playMove,
  positionKey,
  reaches,
  turnOf,
  type Change,
  type Graph,
  type PlanLine,
  type RepMove,
  type RepNode,
} from './core/repertoire.ts';
export {
  alternatives,
  nodeAt,
  positions,
  positionsMatching,
  subtreeDecisions,
  tallyBook,
  type Visit,
} from './core/graph.ts';

// ── engine, explorer, board facts ────────────────────────────────────────────
export { search, analyze, type SearchOptions } from './engine/stockfish.ts';
export { Evaluator } from './engine/evaluator.ts';
export { explore, lichessToken, type ExplorerOptions } from './sources/lichess.ts';
export { boardRequest, boardUrl, chessApiKey, type BoardResponse } from './sources/board.ts';
export {
  positionFacts,
  positionalFacts,
  positionalChange,
  describeLine,
  lineFacts,
  attackedBy,
  pinnedPieces,
} from './core/facts.ts';
export { diagnoseMove, moveIdea, type Diagnosis, type MoveIdea } from './core/diagnosis.ts';
export { scoreFor, verdictOf, auditMoves, reachProbabilities, type Verdict } from './core/soundness.ts';
export type {
  Analysis,
  Candidate,
  Evaluation,
  ExplorerResult,
  PlayerColor,
  PositionEval,
  ArchivedGame,
} from './core/protocol.ts';

// ── repertoires and consolidation ────────────────────────────────────────────
export {
  RepertoireStore,
  handleOf,
  type StoredRepertoire,
  type Computed,
  type Report,
  type FindingView,
} from './store/repertoires.ts';
export {
  findConsolidations,
  findRules,
  proposeChange,
  type Finding,
  type Rule,
  type RuleKind,
} from './core/consolidation.ts';
export { describeRule } from './core/rule-description.ts';
export { traceGame, findHabits, type Trace, type Habit, type Habits } from './core/habits.ts';

// ── rulesets ─────────────────────────────────────────────────────────────────
export {
  loadRuleset,
  loadRulesetIfAny,
  saveRuleset,
  listRulesets,
  listRulesetFiles,
  rulesetFile,
} from './rules/store.ts';
export {
  matchRulesForPosition,
  conditionHolds,
  validateRuleset,
  buildRuleQuiz,
  findRule,
  legalSan,
} from './rules/match.ts';
export {
  ruleBoardLines,
  ruleQuizBoard,
  quizCardText,
  quizSpoilers,
  movesNamedIn,
  type RuleBoardLine,
  type RuleBoardLines,
  type QuizCardText,
} from './rules/board.ts';
export {
  auditRulesAgainstGraph,
  auditSyncChecklist,
  auditGameRules,
  findCoverageGaps,
  simulatePattern,
  simulateSingleMove,
  type CoverageGap,
  type GameRuleCheck,
  type RuleCompliance,
} from './rules/audit.ts';
export type * from './rules/schema.ts';

// ── games and review ─────────────────────────────────────────────────────────
export { listGames, parseGame } from './sources/chesscom.ts';
export {
  fetchGames,
  cachedGames,
  selectGames,
  findGame,
  defaultChesscomUser,
  type GameFilter,
} from './store/games.ts';
export {
  reviewGame,
  reviewMove,
  winChance,
  turningPoints,
  numberedMove,
  ERROR_LOSS,
  type GameReview,
  type MoveReview,
} from './core/quality.ts';
export { GameReviewService } from './review/game-review.ts';
export {
  profileGames,
  PROFILE_ERROR_LOSS,
  type GamesProfile,
  type ProfiledGame,
  type ProfileGameRow,
  type ProfileBucket,
  type ProfileError,
  type ProfileMoment,
} from './core/profile.ts';
export {
  scorecardGames,
  ratingTrend,
  performanceRating,
  SCORECARD_BLUNDER_LOSS,
  type Scorecard,
  type ScorecardBucket,
  type ScorecardSide,
  type ScorecardClock,
  type RatingTrend,
} from './core/profile.ts';
export {
  selfReview,
  revealSelfReview,
  selfReviewTally,
  SAW,
  type Saw,
  type SelfReview,
  type SelfReviewAnswers,
  type SelfReviewPoint,
  type SelfReviewTally,
} from './core/self-review.ts';
export { loadSelfReviews, appendSelfReview } from './store/self-reviews.ts';
export {
  parseTimeControl,
  moveThinkTimes,
  isTimeTrouble,
  isImpulsiveError,
  formatClock,
} from './core/clock.ts';

// ── drill cards ──────────────────────────────────────────────────────────────
export {
  buildDrillCard,
  drillCardView,
  drillSpoilers,
  checkDrillAnswer,
  threatFen,
  drillSchedule,
  dueDrillCards,
  drillStats,
  drillBoard,
  cardsFromDeck,
  isDrillDeck,
  DRILL_STEPS,
  DRILL_RESULTS,
  type DrillCard,
  type DrillCardInput,
  type DrillCardView,
  type DrillAnswer,
  type DrillAttempt,
  type DrillResult,
  type DrillSchedule,
  type DrillSource,
  type DrillVerification,
  type DrillStats,
  type DrillTally,
  type DueCard,
  type DueOptions,
  type DrillDeck,
  type DrillDeckCard,
} from './core/drills.ts';
export {
  candidateFromMove,
  quietCandidate,
  drillCandidates,
  type DrillAnalyze,
  type DrillCandidate,
  type DrillCandidateKind,
  type DrillCandidateOptions,
  type CandidateOptions,
} from './core/drill-candidates.ts';
export {
  loadDrillCards,
  loadDrillAttempts,
  addDrillCards,
  appendDrillAttempts,
  findDrillCard,
  verifyDrillCards,
  removeDrillCards,
  type AddDrillOptions,
} from './store/drills.ts';

// ── board images ─────────────────────────────────────────────────────────────
export { renderShots, type ShotOptions } from './render/board-shot.ts';
export { renderBoardWidget } from './render/board-widget.ts';
export { renderBoardEditor } from './render/board-editor.ts';
export {
  renderQuizWidget,
  readQuizDeck,
  type QuizDeck,
  type QuizInput,
  type QuizAnswerInput,
  type QuizVerdict,
} from './render/board-quiz.ts';
export {
  renderBoardSvg,
  LINE_COLORS,
  type BoardSpec,
  type ArrowSpec,
  type SequenceSpec,
} from './render/board-render.ts';

// ── config ───────────────────────────────────────────────────────────────────
export { DATA_DIR, RULESETS_DIR, REPERTOIRES_DIR, SHOTS_DIR, DRILLS_DIR, STUDENT_FILE, ROOT } from './config.ts';
export { UserError } from './errors.ts';

// ── convenience helpers for scripts ──────────────────────────────────────────

/**
 * Engine lines for a position given as moves and/or FEN.
 * `evaluate("1. d4 d5 2. c4 dxc4 3. e3 b5", { depth: 18, only: ['a4', 'Nf3'] })`
 */
export async function evaluate(
  moves?: string | readonly string[],
  options: Omit<SearchOptions, 'searchMoves'> & { fen?: string; only?: string[] } = {},
) {
  const { fen, only, ...rest } = options;
  const pos = position(moves, fen);
  return search(pos.fen, [], { depth: rest.movetimeMs ? undefined : 18, ...rest, searchMoves: only });
}

/**
 * Evaluates many positions (FENs) with parallel Stockfish workers, sharing the persistent eval
 * cache with `rep analyze`, so repeated runs are instant. Returns `positionKey → PositionEval`.
 */
export async function evaluateMany(
  fens: readonly string[],
  options: { depth?: number; onProgress?: (done: number, total: number) => void } = {},
): Promise<Map<string, PositionEval>> {
  const depth = options.depth ?? DEFAULT_REPERTOIRE_DEPTH;
  const evaluator = new Evaluator(EVAL_CACHE_FILE, () => depth);
  const unique = [...new Map(fens.map(fen => [positionKey(fen), fen])).values()];
  const results = new Map<string, PositionEval>();
  let next = 0;
  let done = 0;
  try {
    await Promise.all(
      Array.from({ length: evaluator.concurrency }, async () => {
        while (next < unique.length) {
          const fen = unique[next++];
          results.set(positionKey(fen), await evaluator.evaluate(fen));
          options.onProgress?.(++done, unique.length);
        }
      }),
    );
  } finally {
    evaluator.dispose();
  }
  return results;
}

/**
 * Runs `fn` with a repertoire store and always disposes it (engine workers, caches), so the
 * script exits. `store.compute(store.resolve('white'))` gives `{ graph, findings, rules, … }`.
 */
export async function withRepertoires<T>(
  fn: (store: RepertoireStore) => T | Promise<T>,
  options: { depth?: number } = {},
): Promise<T> {
  const store = new RepertoireStore(options);
  try {
    return await fn(store);
  } finally {
    store.dispose();
  }
}

/**
 * One repertoire, ready to query, with no engine started: the current graph (accepted changes
 * applied), mined rules, findings, cached evals / frequencies / reach, and its ruleset.
 * `ref` is `white`, `black`, an id prefix or a name substring.
 */
export function openRepertoire(ref: string) {
  const store = new RepertoireStore();
  const stored = store.resolve(ref);
  const computed = store.compute(stored);
  const { evals, frequencies, reach, coverage } = store.knowledge(computed);
  const ruleset = rulesetFor(stored.side);
  return { ...computed, evals, frequencies, reach, coverage, ruleset, side: stored.side };
}
