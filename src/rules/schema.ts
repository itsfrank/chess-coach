/**
 * Repertoire rulesets: human-authored "decision order" playbooks stored as JSON
 * (`<data dir>/rulesets/<side>-<name>.json`). Agents edit these files directly; `chess-coach rules validate`
 * checks them.
 *
 * A rule fires in a position when either
 *   1. one of its `examples` reaches that exact position at `decisionPly`
 *      (transposition-aware), or
 *   2. one of its `match` cases' `when` condition holds (structural detection, so
 *      arbitrary move orders still light up the rule).
 */
import type { PlayerColor } from '../core/protocol.ts';

/** An illustrative line demonstrating a rule at a specific decision ply. */
export type RuleExample = {
  id: string;
  /** Short label (e.g. "Slav 3…Bg4", "vs 3…b5 trap"). */
  label: string;
  /** Full SAN sequence from move 1 (includes the trigger, rule move, and follow-up). */
  moves: string[];
  /** Half-move index where the rule fires (0-based; `moves[decisionPly]` is the rule move). */
  decisionPly: number;
  /** Optional move to flag as the old/avoided move at `decisionPly`. */
  avoid?: string;
  /** Optional caption explaining this line. */
  note?: string;
  /** Include this example in `rules quiz`. */
  quiz?: boolean;
  /** Extra accepted moves in quiz/game checks (the rule move is always accepted). */
  quizAccept?: string[];
  quizPrompt?: string;
};

/**
 * A board condition. All present fields must hold (AND). Piece tokens use FEN letters:
 * uppercase = White, lowercase = Black, e.g. `"Pc4"` (white pawn c4), `"bg4"` (black bishop g4).
 */
export type Condition = {
  /** Half-moves already played: exact count or inclusive `[min, max]`. */
  plies?: number | [number, number];
  /** The game so far starts with these SAN moves. */
  prefix?: string[];
  /** The opponent's last move is (one of) these SAN moves (check/mate suffixes ignored). */
  last?: string | string[];
  /** The opponent's last move is none of these. */
  notLast?: string[];
  /** Every listed piece stands on its square. */
  pieces?: string[];
  /** None of the listed pieces stands on its square. */
  absent?: string[];
  /** Every listed square is empty. */
  empty?: string[];
  /** Every listed SAN move is legal now. */
  legal?: string[];
  /** The side to move already played each of these SAN moves earlier in the game. */
  playedBefore?: string[];
  /** The side to move is in check. */
  inCheck?: boolean;
  /** At least one sub-condition holds. */
  any?: Condition[];
  /** Every sub-condition holds. */
  all?: Condition[];
  /** The sub-condition does not hold. */
  not?: Condition;
};

/** One structural detector case. Cases are tried in order; the first whose `when` holds is used. */
export type MatchCase = {
  when: Condition;
  /** Recommended move, or candidates where the first legal one is used. */
  play: string | string[];
  /** Move to flag as wrong here (shown only if legal). */
  avoid?: string;
  /** Why the rule fires; `{last}` expands to the opponent's last move. */
  reason?: string;
};

/** One concrete decision rule inside a section. */
export type RepertoireRule = {
  id: string;
  /** Trigger / condition in words (what the opponent played or the board shape). */
  trigger: string;
  /** Headline response or plan (e.g. "2. c4", "Ne5 → Qb3"). */
  action: string;
  /** Concise explanation of why the rule works and how to follow up. */
  summary: string;
  details?: string[];
  tags?: string[];
  examples: RuleExample[];
  /** Structural detectors (see `MatchCase`). */
  match?: MatchCase[];
};

/** A stage in game-decision order (e.g. Move 2, Universal Triggers, Core Plan). */
export type RuleSection = {
  id: string;
  step: string;
  title: string;
  subtitle: string;
  rules: RepertoireRule[];
};

/** One pending/completed update to sync back to an external book (e.g. Chessbook). */
export type SyncItem = {
  id: string;
  title: string;
  /** Move sequence leading up to the position to update (plus optional follow-up). */
  moves: string[];
  /** Half-move index where the change occurs. */
  decisionPly: number;
  /** Old move being replaced (if this is a replacement rather than a verification). */
  fromMove?: string;
  /** New/verified move to have in book. */
  toMove: string;
  note: string;
  optional?: boolean;
};

/**
 * A ruleset ("rulebook"): one file `<data dir>/rulesets/<id>.json`, e.g. `black-benko`. Loading a bare side
 * (`white` / `black`) merges every file of that side into one ruleset (`sources` lists them).
 */
export type SideRuleset = {
  /** File id (`black-benko`); set by the loader. */
  id?: string;
  /** For merged rulesets: the file ids merged, in order. */
  sources?: string[];
  /** Name/id of the repertoire this rulebook describes (default target of `rules audit`). */
  repertoire?: string;
  side: PlayerColor;
  name: string;
  subtitle: string;
  status: 'consolidated' | 'pending';
  sections: RuleSection[];
  syncChecklist: SyncItem[];
};

/** Result of matching a position against a ruleset. */
export type RuleMatch = {
  rule: RepertoireRule;
  section: RuleSection;
  /** The specific move recommended in the current position (verified legal). */
  recommendedMove?: string;
  /** An alternative/old move to avoid here (verified legal). */
  avoidMove?: string;
  /** Matched illustrative example, if any. */
  example?: RuleExample;
  /** How the rule matched. */
  via: 'example' | 'detector';
  reason: string;
};

/** One quiz question derived from a rule example. */
export type RuleQuizItem = {
  id: string;
  rule: RepertoireRule;
  section: RuleSection;
  example: RuleExample;
  prompt: string;
  acceptedMoves: string[];
};
