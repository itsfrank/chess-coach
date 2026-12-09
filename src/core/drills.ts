/**
 * Drill cards: any position with a hidden answer.
 *
 * A card asks for a move, and a set of moves counts as right. It may first ask for the
 * opponent's threat, and it may show a candidate move to be judged. Everything the student
 * sees before answering goes through the same spoiler check as the rule quizzes, so a prompt
 * or hint never names an answer.
 *
 * A card's schedule is not stored: it is worked out from the attempts log, which only grows.
 * This file is pure (no disk, no engine); the bank on disk is `src/store/drills.ts`.
 */
import { createHash } from 'node:crypto';
import { Chess } from 'chess.js';
import { UserError } from '../errors.ts';
import { movesNamedIn } from '../rules/board.ts';
import { passed } from './diagnosis.ts';
import { numbered, position } from './position.ts';
import type { PlayerColor } from './protocol.ts';
import { positionKey } from './repertoire.ts';

export type DrillResult = 'pass' | 'partial' | 'fail';
export const DRILL_RESULTS: readonly DrillResult[] = ['pass', 'partial', 'fail'];

export type DrillSource = {
  /** The game the position is from: a URL or any reference the coach uses. */
  game?: string;
  /** Full-move number in that game. */
  move?: number;
  /** The deck a card was imported from, and its number there. */
  deck?: string;
  n?: number;
  note?: string;
};

/** How a card's answer was checked. A card without this is unverified and is not served. */
export type DrillVerification = { how: string; at: string; by?: string };

export type DrillCard = {
  id: string;
  /** SAN moves from `startFen` (the initial position when absent) to the card's position. */
  moves: string[];
  /** Set when the card was given by FEN; equal to `fen` when there are no moves. */
  startFen?: string;
  /** The card's position. The student is the side to move. */
  fen: string;
  side: PlayerColor;
  /** Shown before the attempt, with `hints`. Neither names an answer. */
  prompt: string;
  hints: string[];
  /** A move shown to the student to judge: would they play it? */
  candidate?: { move: string; sound: boolean };
  /**
   * A first step: name the opponent's threat. The moves are the opponent's, played after the
   * candidate when there is one, else with the student passing. An empty list means the right
   * answer is that nothing is threatened.
   */
  threat?: { moves: string[]; note?: string };
  /** The moves that count as right. */
  accept: string[];
  /** Moves known to be wrong here, such as the one played in the game. */
  avoid: string[];
  /** The explanation, hidden until the attempt is graded. */
  answer: string;
  /** For the coach: never shown to the student, so they may say what kind of card it is. */
  tags: string[];
  source?: DrillSource;
  verified?: DrillVerification;
  addedAt: string;
};

/** A card as a coach writes it in a file. Moves may be SAN or UCI; the position is `moves` and/or `fen`. */
export type DrillCardInput = {
  id?: string;
  /** `"1. d4 d5 2. c4"` or a list of moves, from `fen` when given, else from the initial position. */
  moves?: string | string[];
  fen?: string;
  prompt?: string;
  hints?: string[];
  candidate?: string;
  /** Required with `candidate`: whether playing it is right. */
  sound?: boolean;
  /** The opponent's threatening moves; `[]` when nothing is threatened. */
  threat?: string[];
  threatNote?: string;
  accept?: string[];
  avoid?: string[];
  answer?: string;
  tags?: string[];
  source?: DrillSource;
  /** How the answer was checked; a string is taken as `how`. Leave it out for an unchecked card. */
  verified?: { how: string; at?: string; by?: string } | string;
};

/** One graded attempt at a card; a line of the attempts log. */
export type DrillAttempt = {
  card: string;
  /** When it was made: an ISO timestamp or a date. */
  at: string;
  result: DrillResult;
  /** What the student answered, as far as it was recorded. */
  move?: string;
  /** The threat they named; `none` when they said nothing was threatened. */
  threat?: string;
  /** For a card with a candidate: whether they said they would play it. */
  play?: boolean;
  hintsUsed?: number;
  /** How the card was put: "chat", "board", … */
  mode?: string;
  note?: string;
  /** Days until the card comes back, when the coach set it by hand. */
  nextInDays?: number;
};

const sideOf = (fen: string): PlayerColor => (fen.split(' ')[1] === 'b' ? 'black' : 'white');

/** `moves` as SAN in `fen`, each legal there on its own. Throws naming the first that is not. */
function legalIn(fen: string, moves: readonly string[], what: string, where = "the card's position"): string[] {
  const found: string[] = [];
  for (const move of moves) {
    try {
      const san = new Chess(fen).move(move).san;
      if (!found.includes(san)) found.push(san);
    } catch {
      throw new UserError(400, `${what} "${move}" is not legal in ${where}`);
    }
  }
  return found;
}

const fenAfter = (fen: string, san: string) => {
  const board = new Chess(fen);
  board.move(san);
  return board.fen();
};

/** The position the threat step is answered in: after the candidate, else with the student passing. */
export function threatFen(card: Pick<DrillCard, 'fen' | 'candidate'>): string | null {
  return card.candidate ? fenAfter(card.fen, card.candidate.move) : passed(card.fen);
}

/** Half-moves played before the card's position, for numbering its moves. */
const plyOf = (fen: string) => {
  const [, turn, , , , fullmove] = fen.split(' ');
  return (Number(fullmove) - 1) * 2 + (turn === 'b' ? 1 : 0);
};

/** A prompt for a card that has none: it says what is asked and nothing about the answer. */
function neutralPrompt(card: Pick<DrillCard, 'fen' | 'candidate' | 'threat'>): string {
  if (card.candidate) {
    const shown = numbered([card.candidate.move], plyOf(card.fen));
    return card.threat
      ? `Candidate: ${shown}. Name the opponent's most forcing reply, then say whether you would play it, and what you would play instead.`
      : `Candidate: ${shown}. Would you play it? If not, what instead?`;
  }
  return card.threat
    ? 'Is the opponent threatening anything? Name the move or say nothing is, then choose your move.'
    : 'Your move.';
}

/** The moves a card's prompt and hints must not name: every answer, but not the candidate it shows. */
function secrets(card: Pick<DrillCard, 'accept' | 'avoid' | 'threat' | 'candidate'>): string[] {
  const shown = card.candidate?.move;
  return [...card.accept, ...card.avoid, ...(card.threat?.moves ?? [])].filter(san => san !== shown);
}

/** Where a card's prompt or hints name one of its answers, as messages. Empty when it is clean. */
export function drillSpoilers(card: Pick<DrillCard, 'prompt' | 'hints' | 'accept' | 'avoid' | 'threat' | 'candidate'>): string[] {
  const hidden = secrets(card);
  const problems: string[] = [];
  const inPrompt = movesNamedIn(card.prompt, hidden);
  if (inPrompt.length) problems.push(`prompt names ${inPrompt.join(', ')}`);
  card.hints.forEach((hint, index) => {
    const named = movesNamedIn(hint, hidden);
    if (named.length) problems.push(`hint ${index + 1} names ${named.join(', ')}`);
  });
  // The threat note is shown once the threat is named, before the move is chosen.
  const shown = card.candidate?.move;
  const inNote = movesNamedIn(card.threat?.note ?? '', [...card.accept, ...card.avoid].filter(san => san !== shown));
  if (inNote.length) problems.push(`threat note names ${inNote.join(', ')}, the answer to the next step`);
  return problems;
}

/** A stable id for a card without one: the position, and the candidate when one is shown. */
function cardId(fen: string, candidate?: string): string {
  return `c-${createHash('sha1').update(`${positionKey(fen)}|${candidate ?? ''}`).digest('hex').slice(0, 8)}`;
}

/**
 * Checks a card and fills in what follows from the rest: the position, the side, a neutral
 * prompt, the candidate among the accepted or avoided moves. Throws a `UserError` that says
 * what is wrong, including a prompt or hint that names an answer.
 */
export function buildDrillCard(input: DrillCardInput, now = new Date()): DrillCard {
  const label = input.id ? `Card ${input.id}` : 'Card';
  const fail = (message: string): never => {
    throw new UserError(400, `${label}: ${message}`);
  };
  let pos;
  try {
    pos = position(input.moves, input.fen);
  } catch (error) {
    return fail((error as Error).message);
  }
  if (pos.game.isGameOver()) fail('the game is over in this position');
  const fen = pos.fen;
  const legal = (moves: readonly string[] | undefined, what: string, where?: string) => {
    try {
      return where ? legalIn(where, moves ?? [], what, 'the position the threat is named in') : legalIn(fen, moves ?? [], what);
    } catch (error) {
      return fail((error as Error).message);
    }
  };

  let candidate: DrillCard['candidate'];
  if (input.candidate !== undefined) {
    if (typeof input.sound !== 'boolean') fail('a card with a candidate needs "sound": true or false');
    candidate = { move: legal([input.candidate], 'candidate')[0], sound: input.sound! };
  } else if (input.sound !== undefined) {
    fail('"sound" only applies to a card with a candidate');
  }

  let accept = legal(input.accept, 'accepted move');
  let avoid = legal(input.avoid, 'avoided move');
  if (candidate?.sound) {
    if (avoid.includes(candidate.move)) fail(`${candidate.move} is the sound candidate and also listed in "avoid"`);
    if (!accept.includes(candidate.move)) accept = [candidate.move, ...accept];
  } else if (candidate) {
    if (accept.includes(candidate.move)) fail(`${candidate.move} is the unsound candidate and also listed in "accept"`);
    if (!avoid.includes(candidate.move)) avoid = [candidate.move, ...avoid];
  }
  if (!accept.length) fail('needs at least one accepted move in "accept"');
  const both = accept.filter(san => avoid.includes(san));
  if (both.length) fail(`${both.join(', ')} is in both "accept" and "avoid"`);

  let threat: DrillCard['threat'];
  if (input.threat !== undefined) {
    if (!Array.isArray(input.threat)) fail('"threat" is a list of the opponent\'s moves ([] when nothing is threatened)');
    const where = threatFen({ fen, candidate });
    if (!where) fail('the student is in check, so a threat can only be asked about after a candidate move');
    threat = { moves: legal(input.threat, 'threat move', where!), ...(input.threatNote && { note: input.threatNote }) };
  } else if (input.threatNote) {
    fail('"threatNote" needs "threat"');
  }

  const answer = (input.answer ?? '').trim();
  if (!answer) fail('needs an "answer": the explanation shown once the attempt is graded');
  const verified: DrillVerification | undefined =
    typeof input.verified === 'string'
      ? { how: input.verified, at: now.toISOString() }
      : input.verified && { ...input.verified, at: input.verified.at ?? now.toISOString() };
  if (verified && !verified.how?.trim()) fail('"verified" must say how the answer was checked');

  const card: DrillCard = {
    id: input.id?.trim() || cardId(fen, candidate?.move),
    moves: pos.moves,
    ...(input.fen && { startFen: pos.startFen }),
    fen,
    side: sideOf(fen),
    prompt: '',
    hints: (input.hints ?? []).map(hint => hint.trim()).filter(Boolean),
    ...(candidate && { candidate }),
    ...(threat && { threat }),
    accept,
    avoid,
    answer,
    tags: [...new Set((input.tags ?? []).map(tag => tag.trim()).filter(Boolean))],
    ...(input.source && { source: input.source }),
    ...(verified && { verified }),
    addedAt: now.toISOString(),
  };
  if (/\s/.test(card.id)) fail('the id must not contain spaces');
  card.prompt = input.prompt?.trim() || neutralPrompt(card);
  const spoilers = drillSpoilers(card);
  if (spoilers.length) fail(`${spoilers.join('; ')}. Reword it: this text is visible before the answer.`);
  return card;
}

/** What the student may see of a card before answering. */
export type DrillCardView = {
  id: string;
  side: PlayerColor;
  fen: string;
  moves: string[];
  startFen?: string;
  prompt: string;
  hints: string[];
  /** The move shown to be judged, without whether it is sound. */
  candidate?: string;
  /** What the card asks for, in order. */
  asks: ('threat' | 'verdict' | 'move')[];
};

/**
 * The student's view of a card. `buildDrillCard` already refuses text that names an answer;
 * this guards a bank file edited by hand the way the rule quizzes do: a prompt that names an
 * answer is swapped for a neutral one and such hints are dropped. `replaced` says whether that
 * happened.
 */
export function drillCardView(card: DrillCard): { view: DrillCardView; replaced: boolean } {
  const hidden = secrets(card);
  const promptNamed = movesNamedIn(card.prompt, hidden).length > 0;
  const hints = card.hints.filter(hint => !movesNamedIn(hint, hidden).length);
  return {
    view: {
      id: card.id,
      side: card.side,
      fen: card.fen,
      moves: card.moves,
      ...(card.startFen && { startFen: card.startFen }),
      prompt: promptNamed ? neutralPrompt(card) : card.prompt,
      hints,
      ...(card.candidate && { candidate: card.candidate.move }),
      asks: [...(card.threat ? (['threat'] as const) : []), ...(card.candidate ? (['verdict'] as const) : []), 'move'],
    },
    replaced: promptNamed || hints.length !== card.hints.length,
  };
}

/** What the student answered, to be checked against a card. */
export type DrillAnswer = { move?: string; threat?: string; play?: boolean };

/**
 * Checks an answer against a card, part by part. Only the parts that were given are judged.
 * A move counts as right when the card accepts it and as wrong when the card lists it under
 * `avoid`; any other move is `unlisted`, and then `result` is null: an accepted set is rarely
 * complete, so a coach has to look at the move before it is marked either way. Otherwise a
 * wrong move is `fail` whatever else was right, and a wrong part beside a right one is
 * `partial`. Moves must be legal where they are played: an illegal one throws a `UserError`.
 */
export function checkDrillAnswer(card: DrillCard, answer: DrillAnswer) {
  const parts: { threat?: boolean; verdict?: boolean; move?: boolean } = {};
  const said: DrillAnswer = {};
  let unlisted: string | undefined;
  if (answer.threat !== undefined) {
    if (!card.threat) throw new UserError(400, `Card ${card.id} has no threat step`);
    if (answer.threat.toLowerCase() === 'none') {
      said.threat = 'none';
      parts.threat = card.threat.moves.length === 0;
    } else {
      const where = threatFen(card);
      [said.threat] = where ? legalIn(where, [answer.threat], 'threat move', 'the position the threat is named in') : [answer.threat];
      parts.threat = card.threat.moves.includes(said.threat);
    }
  }
  if (answer.play !== undefined) {
    if (!card.candidate) throw new UserError(400, `Card ${card.id} shows no candidate to judge`);
    said.play = answer.play;
    parts.verdict = answer.play === card.candidate.sound;
  }
  // Saying "I would play it" is choosing the candidate.
  const move = answer.move ?? (answer.play && card.candidate ? card.candidate.move : undefined);
  if (move !== undefined) {
    [said.move] = legalIn(card.fen, [move], 'move');
    if (card.accept.includes(said.move)) parts.move = true;
    else if (card.avoid.includes(said.move)) parts.move = false;
    else unlisted = said.move;
  }
  const judged = Object.values(parts);
  const result: DrillResult | null =
    !judged.length || unlisted
      ? null
      : parts.move === false || judged.every(right => !right)
        ? 'fail'
        : judged.every(Boolean)
          ? 'pass'
          : 'partial';
  return { result, parts, said, ...(unlisted && { unlisted }) };
}

// ── Schedule ─────────────────────────────────────────────────────────────────

/**
 * Days until a card comes back, by how many passes in a row it has had. A fail starts again
 * at the first step; a partial repeats the step it was on. Fixed steps and no ease factor:
 * with tens of cards and a handful of attempts each there is nothing to fit one to.
 */
export const DRILL_STEPS = [1, 3, 7, 14, 30, 60];

const DAY_MS = 86_400_000;

export type DrillSchedule = {
  attempts: number;
  /** Passes in a row up to the last attempt. */
  streak: number;
  /** Times it was failed after having been passed. */
  lapses: number;
  last: DrillAttempt | null;
  /** Null for a card never attempted, which is due at once. */
  intervalDays: number | null;
  dueAt: string | null;
};

/** A card's schedule from its attempts (those of other cards are ignored), in any order. */
export function drillSchedule(cardId: string, attempts: readonly DrillAttempt[]): DrillSchedule {
  const own = attempts.filter(attempt => attempt.card === cardId).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let [streak, lapses, passedOnce] = [0, 0, false];
  let intervalDays: number | null = null;
  for (const attempt of own) {
    if (attempt.result === 'pass') {
      streak++;
      passedOnce = true;
    } else if (attempt.result === 'fail') {
      if (passedOnce) lapses++;
      streak = 0;
    }
    intervalDays = attempt.nextInDays ?? DRILL_STEPS[Math.min(streak, DRILL_STEPS.length - 1)];
  }
  const last = own.at(-1) ?? null;
  return {
    attempts: own.length,
    streak,
    lapses,
    last,
    intervalDays,
    dueAt: last && intervalDays !== null ? new Date(Date.parse(last.at) + intervalDays * DAY_MS).toISOString() : null,
  };
}

export type DueOptions = {
  now?: Date;
  limit?: number;
  /** Only cards carrying this tag. */
  tag?: string;
  /** Include cards whose answer nobody has checked. */
  unverified?: boolean;
  /** Every card, due or not, soonest first. */
  all?: boolean;
};

export type DueCard = { card: DrillCard; schedule: DrillSchedule; overdueDays: number | null };

/**
 * The cards to put to the student now: re-tests first, the longest overdue leading, then cards
 * never attempted in the order they were added. Unverified cards are left out unless asked for.
 */
export function dueDrillCards(cards: readonly DrillCard[], attempts: readonly DrillAttempt[], options: DueOptions = {}): DueCard[] {
  const now = (options.now ?? new Date()).getTime();
  const rows = cards
    .filter(card => options.unverified || card.verified)
    .filter(card => !options.tag || card.tags.includes(options.tag))
    .map(card => {
      const schedule = drillSchedule(card.id, attempts);
      const overdueDays = schedule.dueAt ? Number(((now - Date.parse(schedule.dueAt)) / DAY_MS).toFixed(1)) : null;
      return { card, schedule, overdueDays };
    })
    .filter(row => options.all || row.overdueDays === null || row.overdueDays >= 0);
  rows.sort((a, b) => {
    if ((a.overdueDays === null) !== (b.overdueDays === null)) return a.overdueDays === null ? 1 : -1;
    if (a.overdueDays !== null && b.overdueDays !== null && a.overdueDays !== b.overdueDays) return b.overdueDays - a.overdueDays;
    return a.card.addedAt.localeCompare(b.card.addedAt) || a.card.id.localeCompare(b.card.id);
  });
  return rows.slice(0, options.limit ?? rows.length);
}

export type DrillTally = { attempts: number; pass: number; partial: number; fail: number };

export type DrillStats = {
  cards: { total: number; verified: number; unverified: number; attempted: number; due: number; fresh: number };
  attempts: DrillTally;
  /** First attempts at a card, and attempts at a card seen before: the second is the one that shows retention. */
  first: DrillTally;
  retests: DrillTally;
  last7Days: DrillTally;
  /** Cards failed after having been passed. */
  lapsed: string[];
  byTag: ({ tag: string; cards: number } & DrillTally)[];
};

const emptyTally = (): DrillTally => ({ attempts: 0, pass: 0, partial: 0, fail: 0 });
const count = (tally: DrillTally, result: DrillResult) => {
  tally.attempts++;
  tally[result]++;
};

/** The bank in numbers. Attempts at cards no longer in the bank still count in the totals. */
export function drillStats(cards: readonly DrillCard[], attempts: readonly DrillAttempt[], now = new Date()): DrillStats {
  const ordered = [...attempts].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const [all, first, retests, last7Days] = [emptyTally(), emptyTally(), emptyTally(), emptyTally()];
  const seen = new Set<string>();
  const tags = new Map<string, { tag: string; cards: number } & DrillTally>();
  const byId = new Map(cards.map(card => [card.id, card]));
  for (const card of cards) {
    for (const tag of card.tags) {
      const row = tags.get(tag) ?? { tag, cards: 0, ...emptyTally() };
      row.cards++;
      tags.set(tag, row);
    }
  }
  for (const attempt of ordered) {
    count(all, attempt.result);
    count(seen.has(attempt.card) ? retests : first, attempt.result);
    seen.add(attempt.card);
    if (now.getTime() - Date.parse(attempt.at) <= 7 * DAY_MS) count(last7Days, attempt.result);
    for (const tag of byId.get(attempt.card)?.tags ?? []) count(tags.get(tag)!, attempt.result);
  }
  const served = cards.filter(card => card.verified);
  return {
    cards: {
      total: cards.length,
      verified: served.length,
      unverified: cards.length - served.length,
      attempted: cards.filter(card => seen.has(card.id)).length,
      due: dueDrillCards(cards, attempts, { now }).filter(row => row.overdueDays !== null).length,
      fresh: served.filter(card => !seen.has(card.id)).length,
    },
    attempts: all,
    first,
    retests,
    last7Days,
    lapsed: cards.filter(card => drillSchedule(card.id, attempts).lapses > 0).map(card => card.id),
    byTag: [...tags.values()].sort((a, b) => b.cards - a.cards || a.tag.localeCompare(b.tag)),
  };
}

// ── Shared board ─────────────────────────────────────────────────────────────

type BoardQuiz = {
  prompt: string;
  moves?: string[];
  startFen?: string;
  fen?: string;
  steps: { answers: { san: string; verdict: 'correct' | 'wrong'; feedback: string }[]; hints?: string[] }[];
  solutionNote: string;
};

/**
 * A `{ quizTitle, quizzes }` payload for the shared board. A card with a threat to name becomes
 * two quizzes: first the opponent's move, played from the position after the candidate (or
 * with the student passing), then the student's own move. Feedback on the first never mentions
 * the second. Each prompt starts with the card's id, so results sent back can be graded.
 * `replaced` lists cards whose stored text named an answer and was swapped out.
 */
export function drillBoard(title: string, cards: readonly DrillCard[]) {
  const replaced: string[] = [];
  const quizzes: BoardQuiz[] = [];
  for (const card of cards) {
    const { view, replaced: swapped } = drillCardView(card);
    if (swapped) replaced.push(card.id);
    /** Where a quiz starts: `extra` moves on from the card's position. */
    const from = (extra: string[] = []): Pick<BoardQuiz, 'moves' | 'startFen' | 'fen'> => {
      const moves = [...card.moves, ...extra];
      if (!card.startFen) return { moves };
      return moves.length ? { moves, startFen: card.startFen } : { fen: card.startFen };
    };
    const shown = card.candidate && numbered([card.candidate.move], plyOf(card.fen));
    const twoSteps = !!card.threat?.moves.length;
    if (card.threat && twoSteps) {
      const hidden = [...card.accept, ...card.avoid].filter(san => san !== card.candidate?.move);
      const feedback = card.threat.note && !movesNamedIn(card.threat.note, hidden).length ? card.threat.note : 'That is the move to see.';
      quizzes.push({
        prompt: card.candidate
          ? `${card.id}, step 1. Suppose ${shown} is played. Play the opponent's most forcing reply.`
          : `${card.id}, step 1. Suppose it were the opponent's move. Play what they are threatening.`,
        ...(card.candidate ? from([card.candidate.move]) : { fen: threatFen(card)! }),
        steps: [{ answers: card.threat.moves.map(san => ({ san, verdict: 'correct' as const, feedback })) }],
        solutionNote: feedback,
      });
    }
    const ask = card.candidate
      ? `Candidate: ${shown}. Play it if you would, or play what you would choose instead.`
      : twoSteps
        ? 'Your move.'
        : view.prompt;
    quizzes.push({
      prompt: `${card.id}${twoSteps ? ', step 2' : ''}. ${ask}`,
      ...from(),
      steps: [
        {
          answers: [
            ...card.accept.map(san => ({ san, verdict: 'correct' as const, feedback: card.answer })),
            ...card.avoid.map(san => ({ san, verdict: 'wrong' as const, feedback: 'Not this one. Look again at what it allows.' })),
          ],
          ...(view.hints.length ? { hints: view.hints } : {}),
        },
      ],
      solutionNote: card.answer,
    });
  }
  return { payload: { quizTitle: title, quizzes }, replaced };
}

// ── Coach-written decks ──────────────────────────────────────────────────────

/**
 * A deck as coaches have been writing them by hand: a candidate move shown on each card, the
 * opponent's reply and the better move described in prose.
 */
export type DrillDeck = {
  deck: string;
  built?: string;
  /** How the deck's answers were checked. Without it the cards come in unverified. */
  verified?: string;
  cards: DrillDeckCard[];
  attempts?: unknown[];
};
export type DrillDeckCard = {
  n: number;
  /** The moves up to the position. */
  before: string;
  side?: PlayerColor;
  candidate: string;
  sound: boolean;
  /** The opponent's reply to the candidate, in prose that starts with the move. */
  reply?: string;
  /** The opponent's replies that count, when the prose is not to be trusted for it. */
  reply_moves?: string[];
  /** The better move, in prose that starts with the move. */
  best?: string;
  /** Every move that counts as right, when more than the first one named in `best` does. */
  accept?: string[];
  game?: string;
  move?: number;
  [other: string]: unknown;
};

export const isDrillDeck = (value: unknown): value is DrillDeck =>
  !!value && typeof value === 'object' && typeof (value as DrillDeck).deck === 'string' && Array.isArray((value as DrillDeck).cards);

const SAN_TOKEN = /(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?)[+#]?/g;

/** The moves written in `text` that are legal in `fen`, in the order they appear. */
function movesWrittenIn(text: string, fen: string): string[] {
  const found: string[] = [];
  for (const [token] of text.matchAll(SAN_TOKEN)) {
    try {
      const san = new Chess(fen).move(token).san;
      if (!found.includes(san)) found.push(san);
    } catch {
      // Not a move here: a square or a move from later in the line.
    }
  }
  return found;
}

const DECK_VERDICT: [RegExp, DrillResult][] = [
  [/^correct\s*(\(|$)/i, 'pass'],
  [/^correct\b/i, 'partial'],
  [/^(partial|partly)\b/i, 'partial'],
  [/^(wrong|incorrect|fail|missed)\b/i, 'fail'],
];

/**
 * Turns a hand-written deck into card inputs and attempts. Prose is only trusted for its first
 * move: the reply and the better move are the first legal move written in `reply` and `best`,
 * unless the card lists `reply_moves` / `accept`. `notes` says what was read from each card
 * and what was left out, so the coach can check it and widen a set by hand.
 */
export function cardsFromDeck(deck: DrillDeck): { cards: DrillCardInput[]; attempts: DrillAttempt[]; notes: string[] } {
  const notes: string[] = [];
  const cards: DrillCardInput[] = [];
  const ids = new Map<number, string>();
  for (const raw of deck.cards) {
    const id = `${deck.deck}-${raw.n}`;
    const skip = (why: string) => notes.push(`${id}: left out, ${why}`);
    let pos;
    try {
      pos = position(raw.before);
    } catch (error) {
      skip((error as Error).message);
      continue;
    }
    if (raw.side && raw.side !== sideOf(pos.fen)) {
      skip(`"side" says ${raw.side} but it is ${sideOf(pos.fen)} to move after "before"`);
      continue;
    }
    let candidate: string;
    try {
      [candidate] = legalIn(pos.fen, [raw.candidate], 'candidate');
    } catch (error) {
      skip((error as Error).message);
      continue;
    }
    const after = fenAfter(pos.fen, candidate);
    const replies = raw.reply_moves ?? movesWrittenIn(raw.reply ?? '', after).slice(0, 1);
    const better = movesWrittenIn(raw.best ?? '', pos.fen).filter(san => raw.sound || san !== candidate);
    const accept = raw.accept ?? (raw.sound ? [candidate] : better.slice(0, 1));
    if (!accept.length) {
      skip('"best" names no legal move; add an "accept" list');
      continue;
    }
    if (raw.reply && !replies.length) notes.push(`${id}: "reply" names no legal move, so the card has no threat step; add "reply_moves"`);
    // Bare pawn moves are left out of these: in prose they are usually squares.
    const pieceMove = (san: string) => /^[KQRBNO]|x/.test(san);
    const alsoBetter = raw.accept ? [] : better.filter(san => !accept.includes(san) && pieceMove(san));
    const alsoReplies = raw.reply_moves ? [] : movesWrittenIn(raw.reply ?? '', after).filter(san => !replies.includes(san) && pieceMove(san));
    notes.push(
      `${id}: ${raw.sound ? 'sound' : 'unsound'} candidate ${candidate}; reply ${replies.join(', ') || '(none)'}; accepts ${accept.join(', ')}` +
        (alsoReplies.length ? `. "reply" also names ${alsoReplies.join(', ')}: list the replies that count in "reply_moves"` : '') +
        (alsoBetter.length ? `. "best" also names ${alsoBetter.join(', ')}: list the moves that count in "accept"` : ''),
    );
    const extra = (key: string, label: string) => (typeof raw[key] === 'string' && raw[key] ? `${label}: ${raw[key]}` : '');
    cards.push({
      id,
      moves: pos.moves,
      candidate,
      sound: raw.sound,
      // The reply prose often goes on to the verdict, so it stays in the answer and out of the threat step.
      ...(replies.length ? { threat: replies } : {}),
      accept,
      answer: [
        raw.sound ? `${candidate} is sound.` : `${candidate} is not sound.`,
        extra('reply', 'Reply'),
        extra('best', 'Best'),
        extra('swing', 'Winning chances'),
        extra('purpose', 'Note'),
      ].filter(Boolean).join('\n'),
      tags: [deck.deck, ...(typeof raw.standing === 'string' ? [`standing:${raw.standing}`] : [])],
      source: { deck: deck.deck, n: raw.n, ...(raw.game && { game: raw.game }), ...(raw.move && { move: raw.move }) },
      ...(deck.verified && { verified: { how: deck.verified, at: deck.built ?? new Date().toISOString() } }),
    });
    ids.set(raw.n, id);
  }

  const attempts: DrillAttempt[] = [];
  for (const entry of deck.attempts ?? []) {
    const session = entry as { date?: string; mode?: string; results?: { n?: number; verdict?: string; note?: string }[]; card?: number; result?: string };
    const at = session.date ?? deck.built;
    const rows = session.results ?? (session.card !== undefined ? [{ n: session.card, verdict: session.result, note: undefined }] : []);
    for (const row of rows) {
      const id = row.n === undefined ? undefined : ids.get(row.n);
      const result = DECK_VERDICT.find(([pattern]) => pattern.test(row.verdict?.trim() ?? ''))?.[1];
      if (!id || !at) {
        notes.push(`attempt on card ${row.n ?? '?'}: left out, ${id ? 'it has no date' : 'no such card'}`);
      } else if (!result) {
        notes.push(`attempt on ${id} (${at}): left out, it has no verdict. Record it with \`drill grade ${id} pass|partial|fail --at ${at}\``);
      } else {
        const note = [row.verdict?.trim() !== 'correct' ? row.verdict : '', row.note].filter(Boolean).join('. ');
        attempts.push({ card: id, at, result, ...(session.mode && { mode: session.mode }), ...(note && { note }) });
      }
    }
  }
  return { cards, attempts, notes };
}
