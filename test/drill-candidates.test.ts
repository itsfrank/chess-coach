import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { candidateFromMove, drillCandidates, quietCandidate, type DrillAnalyze } from '../src/core/drill-candidates.ts';
import { buildDrillCard } from '../src/core/drills.ts';
import type { Analysis, ArchivedGame, Evaluation, PositionEval } from '../src/core/protocol.ts';
import { reviewGame } from '../src/core/quality.ts';

type Line = [line: string, score: number | 'mate'];

/**
 * An engine with scripted answers. A script is keyed by the moves that lead to the position
 * (`pass` appended when the side to move has passed) and lists lines with White's score.
 */
function engine(scripts: Record<string, Line[]>): DrillAnalyze & { asked: string[] } {
  const byFen = new Map<string, Line[]>();
  for (const [key, lines] of Object.entries(scripts)) {
    const board = new Chess();
    const moves = key.split(' ').filter(Boolean);
    const pass = moves.at(-1) === 'pass';
    for (const san of pass ? moves.slice(0, -1) : moves) board.move(san);
    const fields = board.fen().split(' ');
    if (pass) [fields[1], fields[3]] = [fields[1] === 'w' ? 'b' : 'w', '-'];
    byFen.set(fields.slice(0, 4).join(' '), lines);
  }
  const asked: string[] = [];
  const analyze = async (fen: string, moves: string[] = [], multiPV = 1): Promise<Analysis> => {
    const board = new Chess(fen);
    for (const san of moves) board.move(san);
    const key = board.fen().split(' ').slice(0, 4).join(' ');
    asked.push(key);
    const lines = byFen.get(key);
    if (!lines) throw new Error(`No script for ${key}`);
    const turn = board.turn();
    const found = lines.slice(0, multiPV).map(([line, score]) => {
      const continuation = line.split(' ');
      const evaluation: Evaluation = score === 'mate' ? { type: 'mate', value: turn === 'w' ? 1 : -1 } : { type: 'cp', value: score };
      return { move: '', san: continuation[0], evaluation, continuation, depth: 20 };
    });
    return { fen: board.fen(), perspective: 'white', depth: 20, evaluation: found[0].evaluation, moves: found };
  };
  return Object.assign(analyze, { asked });
}

const SHILLING = 'e4 e5 Nf3 Nc6 Bc4 Nd4';
const SCHOLAR = 'e4 e5 Qh5 Nc6 Bc4';

describe('candidateFromMove', () => {
  it('accepts every searched move within the margin, and takes soundness from that search', async () => {
    const analyze = engine({
      [SHILLING]: [['Nxd4 exd4', 60], ['O-O', 45], ['c3', 40], ['d3', -40], ['Nxe5 Qg5', -150]],
      [`${SHILLING} Nxe5`]: [['Qg5 Nxf7 Qxg2', -150], ['Qe7', 60], ['Nxc2+ Qxc2', 300]],
      [`${SHILLING} pass`]: [['Nxf3+ Qxf3', 0]],
    });
    const [found, ...rest] = await candidateFromMove(SHILLING.split(' '), 'Nxe5', analyze);
    expect(rest).toEqual([]);
    expect(found.kind).toBe('candidate');
    expect(found.card).toMatchObject({ candidate: 'Nxe5', sound: false, threat: ['Qg5'], accept: ['Nxd4', 'O-O', 'c3'], tags: ['from-games', 'unsound'] });
    expect(found.card.verified).toBeUndefined();
    expect(found.evidence.played).toEqual({ move: 'Nxe5', chance: 37, sound: false });
    expect(found.evidence.lines.map(line => [line.move, line.chance])).toEqual([['Nxd4', 56], ['O-O', 54], ['c3', 54], ['d3', 46], ['Nxe5', 37]]);
    expect(found.check).toHaveLength(1);
    // It builds as a card, and the card is unverified.
    const card = buildDrillCard(found.card);
    expect(card.verified).toBeUndefined();
    expect(card.answer).toMatch(/4\. Nxe5 is not sound: winning chances 56% before it, 37% after\.\nReply: Qg5 \(queen d8 to g5/);
  });

  it('says so when every line searched is good enough, and when the shown move is sound', async () => {
    const analyze = engine({
      [SHILLING]: [['Nxd4 exd4', 60], ['O-O', 55], ['c3', 50], ['d3', 45], ['Nc3', 40]],
      [`${SHILLING} O-O`]: [['Nxf3+ Qxf3', 55], ['d6', 60]],
      [`${SHILLING} pass`]: [['Nxf3+ Qxf3', 0]],
    });
    const [found] = await candidateFromMove(SHILLING.split(' '), 'O-O', analyze);
    expect(found.card).toMatchObject({ candidate: 'O-O', sound: true, accept: ['O-O', 'Nxd4', 'c3', 'd3', 'Nc3'], threat: ['Nxf3+', 'd6'] });
    expect(found.check.join('\n')).toMatch(/All 5 lines searched are within the margin/);
    expect(found.check.join('\n')).toMatch(/most forcing one/);
  });

  it('adds a threat card when the threat was on the board before the mistake', async () => {
    const analyze = engine({
      [SCHOLAR]: [['g6 Qf3', -20], ['Qe7', -10], ['Qf6', 15], ['Nh6', 120], ['d6 Qxf7+', 600]],
      [`${SCHOLAR} Nf6`]: [['Qxf7#', 'mate']],
      [`${SCHOLAR} pass`]: [['Qxf7#', 'mate']],
    });
    const [shown, threat] = await candidateFromMove(SCHOLAR.split(' '), 'Nf6', analyze);
    expect(shown.card).toMatchObject({ candidate: 'Nf6', sound: false, threat: ['Qxf7#'], accept: ['g6', 'Qe7', 'Qf6'], tags: ['from-games', 'unsound', 'threat-before'] });
    expect(shown.evidence.threat?.move).toMatch(/^Qxf7# \(queen h5 takes pawn on f7, with check/);
    expect(shown.evidence.threat?.wins).toBe('a forced mate');
    expect(threat.kind).toBe('threat');
    expect(threat.card).toMatchObject({ threat: ['Qxf7#'], accept: ['g6', 'Qe7', 'Qf6'], avoid: ['Nf6'] });
    expect(threat.card.candidate).toBeUndefined();
    expect(threat.check.at(-1)).toMatch(/use one of the two/);
    const card = buildDrillCard(threat.card);
    expect(card.prompt).toMatch(/^Is the opponent threatening anything/);
    expect(card.id).not.toBe(buildDrillCard(shown.card).id);
  });
});

describe('quietCandidate', () => {
  const OPEN = 'e4 e5 Nf3 Nc6';
  const calm: Line[] = [['Bb5', 30], ['Bc4', 25], ['d4 exd4 Nxd4', 20], ['Nc3', 15], ['Be2', -60]];

  it('is a position where neither side has anything, whatever the gap between the top lines', async () => {
    const found = await quietCandidate(OPEN.split(' '), engine({ [OPEN]: calm, [`${OPEN} pass`]: [['Nf6', 0]] }));
    expect(found?.kind).toBe('quiet');
    expect(found?.card).toMatchObject({ threat: [], accept: ['Bb5', 'Bc4', 'd4', 'Nc3'], tags: ['from-games', 'quiet'] });
    expect(found?.check).toHaveLength(1);
    expect(buildDrillCard(found!.card).prompt).toMatch(/^Is the opponent threatening anything/);
  });

  it('is not one when the opponent threatens something, however level the engine lines', async () => {
    // 3. Nxe5 is hanging to the knight on c6: level scores, and still not quiet.
    const hanging = 'e4 e5 Nf3 Nc6 Nxe5 a6';
    const analyze = engine({ [`${hanging} pass`]: [['Nxe5', -300]], [hanging]: [['Nxc6 dxc6', 30], ['Nf3', 25], ['Nc4', 22], ['Nd3', 20], ['d4', 18]] });
    expect(await quietCandidate(hanging.split(' '), analyze)).toBeNull();
    // The threat was enough to rule it out: the position itself was never searched.
    expect(analyze.asked).toHaveLength(1);
  });

  it('is not one when the student has a shot or an only move', async () => {
    // An only move: the first line stands far above the second.
    expect(await quietCandidate(OPEN.split(' '), engine({ [OPEN]: [['Bb5', 30], ['Bc4', -200]], [`${OPEN} pass`]: [['Nf6', 0]] }))).toBeNull();
    // A shot: the knight takes the rook on h8.
    const wins = 'e4 e5 Nf3 Nc6 Bc4 Nd4 Nxe5 Qg5 Nxf7 Qxg2 Rf1 Qxe4+ Be2 a6';
    expect(await quietCandidate(wins.split(' '), engine({ [`${wins} pass`]: [['a5', 400]], [wins]: [['Nxh8', 500], ['Nc3', 480]] }))).toBeNull();
  });

  it('is not one when the student is in check', async () => {
    expect(await quietCandidate(['e4', 'e5', 'Bc4', 'Nc6', 'Bxf7+'], engine({}))).toBeNull();
  });
});

describe('drillCandidates', () => {
  const cp = (value: number, best: string): PositionEval => ({ evaluation: { type: 'cp', value }, best, depth: 16 });
  const moves = [...SCHOLAR.split(' '), 'Nf6', 'Qxf7#'];
  const game: ArchivedGame = {
    url: 'https://example.com/game/9',
    playedAt: '2026-01-05T10:00:00.000Z',
    white: { name: 'rival', rating: 1400 },
    black: { name: 'student', rating: 1400 },
    playerColor: 'black',
    result: '1-0',
    termination: 'rival won by checkmate',
    timeClass: 'rapid',
    timeControl: '600',
    opening: null,
    moves,
  };
  const review = reviewGame(moves, [
    cp(20, 'e4'), cp(20, 'e5'), cp(20, 'Nf3'), cp(-20, 'Nc6'), cp(-20, 'Nf3'), cp(-20, 'g6'),
    { evaluation: { type: 'mate', value: 1 }, best: 'Qxf7#', depth: 16 },
    { evaluation: { type: 'mate', value: 0, winner: 'white' }, best: null, depth: 0 },
  ]);
  const analyze = () =>
    engine({
      [SCHOLAR]: [['g6 Qf3', -20], ['Qe7', -10], ['Qf6', 15], ['Nh6', 120], ['d6 Qxf7+', 600]],
      [`${SCHOLAR} Nf6`]: [['Qxf7#', 'mate']],
      [`${SCHOLAR} pass`]: [['Qxf7#', 'mate']],
    });

  it('proposes cards for the player\'s biggest mistakes, with where they came from and no verification', async () => {
    const progress: string[] = [];
    const found = await drillCandidates([{ game, review, ref: '#4' }], analyze(), { onProgress: line => progress.push(line) });
    expect(found.map(candidate => candidate.kind)).toEqual(['candidate', 'threat']);
    expect(found[0].card.source).toEqual({ game: game.url, move: 3, note: '#4' });
    expect(found.every(candidate => candidate.card.verified === undefined)).toBe(true);
    expect(progress).toEqual(['searching 1/1: #4 move 3']);
  });

  it('leaves alone moves under the loss threshold and the opponent\'s moves', async () => {
    expect(await drillCandidates([{ game, review }], analyze(), { minLoss: 60 })).toEqual([]);
    expect(await drillCandidates([{ game: { ...game, playerColor: 'white' }, review }], analyze())).toEqual([]);
  });
});
