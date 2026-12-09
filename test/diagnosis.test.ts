import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import type { Analysis, Evaluation } from '../src/core/protocol.ts';
import { diagnoseMove, gist, moveIdea, passed, winnings } from '../src/core/diagnosis.ts';

const cp = (value: number): Evaluation => ({ type: 'cp', value });
const line = (fen: string, sans: string[], evaluation: Evaluation): Analysis['moves'][number] => {
  const move = new Chess(fen).move(sans[0]);
  return { move: move.lan, san: move.san, evaluation, continuation: sans, depth: 20 };
};
const analysis = (fen: string, moves: Analysis['moves']): Analysis => ({
  fen,
  perspective: 'white',
  depth: 20,
  evaluation: moves[0].evaluation,
  moves,
});

// White: Ke1, Rd2. Black: Ke8, Qd5. White to move can win the queen with Rxd5.
const FEN = '4k3/8/8/3q4/8/8/3R4/4K3 w - - 0 1';

/** A scripted engine for the three searches a diagnosis makes. */
async function engine(fen: string, moves: string[] = []): Promise<Analysis> {
  const board = new Chess(fen);
  for (const san of moves) board.move(san);
  const at = board.fen();
  if (moves.includes('Rd3')) return analysis(at, [line(at, ['Qxd3'], cp(-1500))]);
  if (board.turn() === 'b') return analysis(at, [line(at, ['Qxd2+', 'Kxd2'], cp(-1500))]);
  return analysis(at, [line(at, ['Rxd5'], cp(1500)), line(at, ['Ke2'], cp(-600))]);
}

describe('diagnosing a move', () => {
  it('finds the reply a move allowed and what it wins', async () => {
    const found = await diagnoseMove(FEN, 'Rd3', engine);
    expect(found.category).toBe('allowed');
    expect(found.reply?.wins).toBe('a rook');
    expect(found.finding).toContain('Qxd3 (queen d5 takes rook on d3');
    expect(found.better).toEqual(['Rxd5']);
    expect(found.best?.wins).toBe('a queen');
    // Qxd2+ would lose the queen to Kxd2, so there was no threat before the move.
    expect(found.threatBefore).toBeUndefined();
  });

  it('nets out what the blundered capture took', async () => {
    // White: Ke1, Qf3. Black: Ke8, pf7. Qxf7+ loses the queen for a pawn.
    const fen = '4k3/5p2/8/8/8/5Q2/8/4K3 w - - 0 1';
    const captureEngine = async (f: string, moves: string[] = []): Promise<Analysis> => {
      const board = new Chess(f);
      for (const san of moves) board.move(san);
      const at = board.fen();
      if (moves.includes('Qxf7+')) return analysis(at, [line(at, ['Kxf7'], cp(-100))]);
      if (board.turn() === 'b') return analysis(at, [line(at, ['f6'], cp(900))]);
      return analysis(at, [line(at, ['Qe4+'], cp(900))]);
    };
    const found = await diagnoseMove(fen, 'Qxf7+', captureEngine);
    expect(found.category).toBe('allowed');
    expect(found.reply?.wins).toBe('a queen for a pawn');
  });

  it('passes the move to the other side, and not while in check or stalemate', () => {
    expect(passed(FEN)?.split(' ')[1]).toBe('b');
    expect(passed('4k3/8/8/8/8/8/3q4/4K3 w - - 0 1')).toBeNull();
    // Stalemate: Black king on a8 with White queen on b6 and king on c7.
    expect(passed('k7/2K5/1Q6/8/8/8/8/8 b - - 0 1')).toBeNull();
  });

  it('nets out what is given back', () => {
    const before = new Chess('4k3/8/8/3q4/8/8/3R4/4K3 w - - 0 1');
    const after = new Chess('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
    expect(winnings(before, after, 'w')).toBe('a queen for a rook');
  });

  it('compares positional facts without the counts that change every move', () => {
    expect(gist('White pawns: a2 b2; 2 islands; 1 on light squares, 1 on dark')).toBe(
      'White pawns: 2 islands',
    );
    expect(gist('White pieces have 22 safe moves in all')).toBe('');
  });

  it('says what a move prepares: the follow-up that fails when played at once', async () => {
    // From a real game: 12...h6 drives the g5 bishop off the diagonal to d2, so that
    // ...Nxb2 and ...Qa5 pin the c3 knight with nothing to block the pin.
    const fen = 'r1bqk2r/p3ppbp/2p3p1/3p2B1/2n5/2N2P2/PPP1B1PP/R1Q1K2R b KQkq - 3 12';
    const script: Record<string, [string[], number][]> = {
      h6: [
        [['Bf4', 'g5', 'Bxc4', 'gxf4'], -437],
        [['Bh4', 'Nxb2', 'Qxb2', 'Qa5', 'O-O', 'Bxc3'], -539],
      ],
      Nxb2: [[['Qxb2', 'O-O', 'Qa3'], 0]],
      'Nxb2 Qxb2 Qa5': [[['Bd2', 'Be5', 'Rb1'], 83]],
      // Black to move again after ...h6, as if White had passed.
      pass: [[['hxg5', 'Bxc4', 'dxc4'], -900]],
    };
    const ideaEngine = async (f: string, moves: string[] = []): Promise<Analysis> => {
      const board = new Chess(f);
      for (const san of moves) board.move(san);
      const at = board.fen();
      const lines = script[f === fen ? moves.join(' ') : 'pass'];
      return analysis(at, lines.map(([sans, score]) => line(at, sans, cp(score))));
    };
    const idea = await moveIdea(fen, 'h6', ideaEngine);
    expect(idea.threat).toEqual({ move: expect.stringContaining('hxg5 (pawn h6 takes bishop on g5'), wins: 'a bishop' });
    // ...g5 follows 13. Bf4 but is not legal yet, so only ...Nxb2 is a plan to try at once.
    expect(idea.prepares.map(plan => plan.move)).toEqual(['Nxb2']);
    const [plan] = idea.prepares;
    expect(plan.atOnce.line.slice(0, 4)).toEqual(['Nxb2', 'Qxb2', 'Qa5', 'Bd2']);
    expect(plan.after.line.slice(0, 3)).toEqual(['h6', 'Bh4', 'Nxb2']);
    expect(plan.stopper).toMatchObject({ san: 'Bd2', availableAfter: false });
    expect(plan.stopper?.move).toContain('bishop g5 to d2');
  });

  it('prepares nothing when the follow-up does as well at once', async () => {
    const fen = 'r1bqk2r/p3ppbp/2p3p1/3p2B1/2n5/2N2P2/PPP1B1PP/R1Q1K2R b KQkq - 3 12';
    const quiet = async (f: string, moves: string[] = []): Promise<Analysis> => {
      const board = new Chess(f);
      for (const san of moves) board.move(san);
      const at = board.fen();
      if (f !== fen) return analysis(at, [line(at, ['O-O'], cp(-100))]);
      if (moves.join(' ') === 'a5') return analysis(at, [line(at, ['O-O', 'O-O', 'Re1'], cp(-100))]);
      return analysis(at, [line(at, ['O-O', 'a5'], cp(-95))]);
    };
    const idea = await moveIdea(fen, 'a5', quiet);
    expect(idea.threat).toBeUndefined();
    expect(idea.prepares).toEqual([]);
  });
});
