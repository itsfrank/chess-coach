/** Positions from human/agent input: moves text (SAN/UCI/PGN fragment) and/or a FEN. */
import { Chess } from 'chess.js';
import { UserError } from '../errors.ts';
import { parseMovesString } from '../render/board-render.ts';
import { formatPath } from './repertoire.ts';

export type Position = {
  /** FEN the moves start from. */
  startFen: string;
  /** The moves as normalized SAN. */
  moves: string[];
  /** FEN after the moves. */
  fen: string;
  /** A chess.js game at the final position (history includes `moves`). */
  game: Chess;
};

/**
 * Builds a position from a moves string (`"1. d4 d5 2. c4"`, `"d4 d5 c4"`, UCI, or a PGN
 * fragment with comments/variations) and/or a starting FEN. Throws a readable error naming
 * the first illegal move.
 */
export function position(movesText?: string | readonly string[], fen?: string): Position {
  const game = new Chess(fen);
  const startFen = game.fen();
  const moves: string[] = [];
  const tokens = Array.isArray(movesText)
    ? movesText
    : movesText
      ? parseMovesString(movesText as string)
      : [];
  for (const token of tokens) {
    try {
      moves.push(game.move(token).san);
    } catch {
      throw new UserError(
        400,
        `Illegal move "${token}" after ${moves.length ? formatPath(moves) : 'the start'}`,
      );
    }
  }
  return { startFen, moves, fen: game.fen(), game };
}

/** SAN moves → numbered notation (`1. d4 d5 2. c4`), honoring a Black-to-move start ply. */
export function numbered(moves: readonly string[], startPly = 0): string {
  return moves
    .map((san, i) => {
      const ply = startPly + i;
      const n = Math.floor(ply / 2) + 1;
      if (ply % 2 === 0) return `${n}. ${san}`;
      return i === 0 ? `${n}...${san}` : san;
    })
    .join(' ');
}
