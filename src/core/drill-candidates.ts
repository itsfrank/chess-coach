/**
 * Proposes drill cards from reviewed games. What comes out is a candidate, never a card in the
 * bank: it carries no verification, and `check` lists what a coach has to confirm first.
 *
 * Three things keep the proposals honest:
 *  - The accepted moves are every line of a multi-PV search within a margin of winning chances
 *    of the best one, not the engine's first choice alone. When every line searched is inside
 *    the margin the set may be wider still, and the candidate says so.
 *  - Whether a shown move is sound comes from that search, not from the shallower game review.
 *  - "Nothing is threatened" means the opponent, given a free move, has nothing that wins
 *    material or mates, and the student has no such shot either. A small gap between the top
 *    engine lines says nothing about that, so it is never taken as the sign of a quiet
 *    position. A large one does rule a position out: an only move is something to find.
 */
import { Chess, type Color } from 'chess.js';
import { balance, chances, goodMoves, mate, moveInWords, passed, playLine, winnings } from './diagnosis.ts';
import type { DrillCardInput } from './drills.ts';
import { numbered } from './position.ts';
import type { ProfiledGame } from './profile.ts';
import type { Analysis } from './protocol.ts';

/** The engine: `moves` are played from `fen` first; `multiPV` lines are returned. */
export type DrillAnalyze = (fen: string, moves?: string[], multiPV?: number) => Promise<Analysis>;

export type DrillCandidateKind = 'candidate' | 'threat' | 'quiet';

export type DrillCandidate = {
  /**
   * `candidate`: a move from the game is shown, to be judged after naming the reply to it.
   * `threat`: the opponent is threatening something; name it, then move.
   * `quiet`: the same question where nothing is threatened.
   */
  kind: DrillCandidateKind;
  /** Ready for `drill add`, which takes it in unverified. */
  card: DrillCardInput;
  /** What a coach must confirm before the card is used. */
  check: string[];
  evidence: {
    depth: number;
    /** Points of winning chances a move may give up and still be accepted. */
    margin: number;
    /** The student's winning chances after each line searched, best first. */
    lines: { move: string; chance: number; line: string[] }[];
    /** The move from the game, for a `candidate`. */
    played?: { move: string; chance: number; sound: boolean };
    /** The opponent's best replies to it. */
    replies?: { move: string; chance: number; line: string[] }[];
    /** What the opponent would do with a free move, when it wins something. */
    threat?: { move: string; wins: string };
  };
};

export type CandidateOptions = {
  /** Points of winning chances within which a move counts as right (5). */
  margin?: number;
  /** Lines searched for the accepted set (5). */
  lines?: number;
};

/** A first choice this many points of winning chances above the second is an only move, not a quiet position. */
const ONLY_MOVE_GAP = 10;
/** Positions outside this range of winning chances are decided: no use as a sound move or a quiet position. */
const UNDECIDED = [15, 85];

const enemy = (color: Color): Color => (color === 'w' ? 'b' : 'w');
const plyOf = (moves: readonly string[]) => moves.length;

function positionOf(moves: readonly string[]) {
  const board = new Chess();
  for (const san of moves) board.move(san);
  return board;
}

const linesOf = (analysis: Analysis, color: Color) =>
  analysis.moves.map(move => ({ move: move.san, chance: Math.round(chances(move.evaluation, color)), line: move.continuation.slice(0, 6) }));

/** What `color`'s opponent wins with a free move in `fen`: null when it is nothing, or when `color` is in check. */
async function freeMove(fen: string, color: Color, analyze: DrillAnalyze) {
  const pass = passed(fen);
  if (!pass) return { known: false as const };
  const analysis = await analyze(pass, [], 1);
  const first = analysis.moves[0];
  if (!first) return { known: true as const, threat: null };
  const line = playLine(pass, first.continuation);
  const mates = mate(analysis.evaluation, enemy(color));
  const gain = balance(line, enemy(color)) - balance(new Chess(pass), enemy(color));
  if (!mates && gain < 2) return { known: true as const, threat: null };
  return {
    known: true as const,
    threat: { san: first.san, move: moveInWords(pass, first.san), wins: mates ? 'a forced mate' : winnings(new Chess(pass), line, enemy(color)) },
  };
}

const acceptedSet = (analysis: Analysis, color: Color, margin: number, lines: number) => {
  const accept = goodMoves(analysis, color, margin);
  // Every line searched was good enough, so the search says nothing about the moves below them.
  const open = accept.length === analysis.moves.length && analysis.moves.length >= lines;
  return { accept, open };
};

const openNote = (count: number) =>
  `All ${count} lines searched are within the margin, so other moves may be as good: widen "accept" (search more lines) or drop the card.`;

/**
 * A card that shows the move `played` after `moves` and asks for the reply to it and a verdict.
 * When the move was a mistake and a threat was already on the board, a second card asks about
 * the same position without showing the move. Empty when the engine has no move there.
 */
export async function candidateFromMove(
  moves: readonly string[],
  played: string,
  analyze: DrillAnalyze,
  { margin = 5, lines = 5 }: CandidateOptions = {},
): Promise<DrillCandidate[]> {
  const board = positionOf(moves);
  const fen = board.fen();
  const color = board.turn();
  const san = new Chess(fen).move(played).san;
  const afterFen = (() => {
    const next = new Chess(fen);
    next.move(san);
    return next.fen();
  })();
  const [before, after, free] = await Promise.all([analyze(fen, [], lines), analyze(fen, [san], 3), freeMove(fen, color, analyze)]);
  if (!before.moves.length || !after.moves.length) return [];

  const best = chances(before.moves[0].evaluation, color);
  const inLines = before.moves.find(move => move.san === san);
  const is = chances((inLines ?? after).evaluation, color);
  const sound = best - is <= margin;
  const { accept: good, open } = acceptedSet(before, color, margin, lines);
  const accept = sound ? [san, ...good.filter(move => move !== san)] : good.filter(move => move !== san);
  const replies = goodMoves(after, enemy(color), margin);
  const shown = numbered([san], plyOf(moves));
  const threat = free.known ? free.threat : null;

  const base = ['Unverified: run `diagnose` on the position and compare the accepted moves with `eval --only` before using it.'];
  if (open) base.push(openNote(before.moves.length));
  const check = [...base];
  if (sound) check.push('The replies are the engine\'s best ones. For a sound move the reply worth naming is the most forcing one, which may be another move.');
  if (!accept.length) return [];

  const evidence: DrillCandidate['evidence'] = {
    depth: before.depth,
    margin,
    lines: linesOf(before, color),
    played: { move: san, chance: Math.round(is), sound },
    replies: linesOf(after, color),
    ...(threat && { threat: { move: threat.move, wins: threat.wins } }),
  };
  const bestText = before.moves
    .filter(move => accept.includes(move.san))
    .map(move => `${move.san} (${Math.round(chances(move.evaluation, color))}%)`)
    .join(', ');
  const found: DrillCandidate[] = [
    {
      kind: 'candidate',
      card: {
        moves: [...moves],
        candidate: san,
        sound,
        threat: replies,
        threatNote: moveInWords(afterFen, replies[0]),
        accept,
        answer: [
          `${shown} ${sound ? 'is sound' : 'is not sound'}: winning chances ${Math.round(best)}% before it, ${Math.round(is)}% after.`,
          `Reply: ${moveInWords(afterFen, after.moves[0].san)}, then ${after.moves[0].continuation.slice(1, 5).join(' ')}.`,
          `Moves that keep the position: ${bestText}.`,
          threat ? `Before ${san} the opponent was already threatening ${threat.move}, winning ${threat.wins}.` : '',
        ].filter(Boolean).join('\n'),
        tags: ['from-games', sound ? 'sound' : 'unsound', ...(threat ? ['threat-before'] : [])],
      },
      check,
      evidence,
    },
  ];
  if (threat && !sound) {
    // The same position without the move shown: is anything threatened, and what do you play?
    found.push({
      kind: 'threat',
      card: {
        moves: [...moves],
        threat: [threat.san],
        threatNote: `${threat.move}, winning ${threat.wins}.`,
        accept: good,
        avoid: [san],
        answer: [
          `The opponent threatens ${threat.move}, winning ${threat.wins}.`,
          `Moves that deal with it: ${bestText}.`,
          `The game went ${shown} (${Math.round(best)}% to ${Math.round(is)}%).`,
        ].join('\n'),
        tags: ['from-games', 'threat'],
      },
      check: [...base, 'Same position as the card that shows the game move: use one of the two.'],
      evidence,
    });
  }
  return found;
}

/**
 * A card for a position where nothing is going on: the opponent has no threat, the student
 * no shot, and no single move stands out. Null otherwise, or when the student is in check.
 */
export async function quietCandidate(
  moves: readonly string[],
  analyze: DrillAnalyze,
  { margin = 5, lines = 5 }: CandidateOptions = {},
): Promise<DrillCandidate | null> {
  const board = positionOf(moves);
  const fen = board.fen();
  const color = board.turn();
  if (board.isGameOver()) return null;
  const free = await freeMove(fen, color, analyze);
  if (!free.known || free.threat) return null;
  const before = await analyze(fen, [], lines);
  const first = before.moves[0];
  if (!first) return null;
  const gain = balance(playLine(fen, first.continuation), color) - balance(board, color);
  if (gain >= 2 || mate(before.evaluation, color)) return null;
  const second = before.moves[1];
  if (!second || chances(first.evaluation, color) - chances(second.evaluation, color) > ONLY_MOVE_GAP) return null;
  const { accept, open } = acceptedSet(before, color, margin, lines);
  return {
    kind: 'quiet',
    card: {
      moves: [...moves],
      threat: [],
      accept,
      answer: [
        'Nothing is threatened: given a free move the opponent wins no material and has no mate, and there is no shot for you either.',
        `Moves that keep the position: ${before.moves.filter(move => accept.includes(move.san)).map(move => `${move.san} (${Math.round(chances(move.evaluation, color))}%)`).join(', ')}.`,
      ].join('\n'),
      tags: ['from-games', 'quiet'],
    },
    check: [
      'Unverified: "quiet" rests on one search of the position with the opponent to move. Check it with `facts` (anything attacked by something cheaper, or loose) before using it.',
      ...(open ? [openNote(before.moves.length)] : []),
    ],
    evidence: { depth: before.depth, margin, lines: linesOf(before, color) },
  };
}

export type DrillCandidateOptions = CandidateOptions & {
  /** An own move that gave up at least this many points is a mistake worth a card (20). */
  minLoss?: number;
  /** Mistakes taken from one game, biggest first (2). */
  perGame?: number;
  /** How many cards to add whose shown move was fine: captures and checks the review rates as good (0). */
  sound?: number;
  /** How many positions with nothing threatened to add (0). */
  quiet?: number;
  /** Own moves before this move number are left alone (9). */
  fromMove?: number;
  onProgress?: (line: string) => void;
};

/** `count` items of `items`, spread evenly over it. */
const spread = <T>(items: readonly T[], count: number): T[] =>
  count >= items.length ? [...items] : Array.from({ length: count }, (_, index) => items[Math.floor(((index + 0.5) * items.length) / count)]);

/**
 * Candidates from a set of reviewed games: the player's biggest mistakes as cards that show
 * the game move, the same positions as threat cards where a threat was already there, and on
 * request sound moves and quiet positions to mix in, so that a set does not give itself away.
 */
export async function drillCandidates(
  entries: readonly ProfiledGame[],
  analyze: DrillAnalyze,
  options: DrillCandidateOptions = {},
): Promise<DrillCandidate[]> {
  const { minLoss = 20, perGame = 2, sound = 0, quiet = 0, fromMove = 9, onProgress = () => {} } = options;
  type Spot = { entry: ProfiledGame; ply: number };
  const mistakes: Spot[] = [];
  const fine: Spot[] = [];
  const any: Spot[] = [];
  for (const entry of entries) {
    const { game, review } = entry;
    const parity = game.playerColor === 'white' ? 0 : 1;
    const own = review.moves.flatMap((move, ply) => (move && ply % 2 === parity && move.quality.id !== 'book' ? [{ ply, move }] : []));
    mistakes.push(
      ...own
        .filter(({ move }) => move.loss >= minLoss)
        .sort((a, b) => b.move.loss - a.move.loss)
        .slice(0, perGame)
        .map(({ ply }) => ({ entry, ply })),
    );
    const later = own.filter(({ ply, move }) => Math.floor(ply / 2) + 1 >= fromMove && move.before >= UNDECIDED[0] && move.before <= UNDECIDED[1]);
    fine.push(...later.filter(({ ply, move }) => move.loss <= 2 && /[x+]/.test(game.moves[ply])).map(({ ply }) => ({ entry, ply })));
    any.push(...later.map(({ ply }) => ({ entry, ply })));
  }

  const found: DrillCandidate[] = [];
  const sourced = (candidates: DrillCandidate[], { entry, ply }: Spot) =>
    candidates.map(candidate => ({
      ...candidate,
      card: { ...candidate.card, source: { game: entry.game.url, move: Math.floor(ply / 2) + 1, ...(entry.ref && { note: entry.ref }) } },
    }));
  const picked = [...mistakes, ...spread(fine, sound)];
  for (const [index, spot] of picked.entries()) {
    onProgress(`searching ${index + 1}/${picked.length}: ${spot.entry.ref ?? spot.entry.game.url} move ${Math.floor(spot.ply / 2) + 1}`);
    found.push(...sourced(await candidateFromMove(spot.entry.game.moves.slice(0, spot.ply), spot.entry.game.moves[spot.ply], analyze, options), spot));
  }
  // Most positions have something in them, so more are tried than are wanted.
  let wanted = quiet;
  for (const spot of spread(any, quiet * 4)) {
    if (wanted <= 0) break;
    onProgress(`looking for a quiet position: ${spot.entry.ref ?? spot.entry.game.url} move ${Math.floor(spot.ply / 2) + 1}`);
    const candidate = await quietCandidate(spot.entry.game.moves.slice(0, spot.ply), analyze, options);
    if (!candidate) continue;
    found.push(...sourced([candidate], spot));
    wanted--;
  }
  return found;
}
