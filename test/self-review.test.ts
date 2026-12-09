import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ArchivedGame, PositionEval } from '../src/core/protocol.ts';
import { reviewGame } from '../src/core/quality.ts';
import { revealSelfReview, selfReview, selfReviewTally } from '../src/core/self-review.ts';
import { appendSelfReview, loadSelfReviews } from '../src/store/self-reviews.ts';

const cp = (value: number, best: string): PositionEval => ({ evaluation: { type: 'cp', value }, best, depth: 16 });

// White slips a little on move 2 and badly on move 4.
const moves = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6', 'Qf3', 'Nd4'];
const game: ArchivedGame = {
  url: 'https://example.com/game/1',
  playedAt: '2026-01-05T10:00:00.000Z',
  white: { name: 'student', rating: 1400 },
  black: { name: 'rival', rating: 1400 },
  playerColor: 'white',
  result: '0-1',
  termination: 'rival won by resignation',
  timeClass: 'rapid',
  timeControl: '600',
  opening: null,
  moves,
};
const review = reviewGame(moves, [
  cp(20, 'e4'), cp(20, 'e5'), cp(20, 'Nf3'), cp(-40, 'Nc6'), cp(-40, 'Bc4'), cp(-40, 'g6'), cp(-40, 'Qd1'), cp(-400, 'Nd4'), cp(-400, 'Qd1'),
]);
const NOW = new Date('2026-01-06T08:00:00.000Z');

describe('self-review', () => {
  it('records the answers with nothing from the engine in them', () => {
    const record = selfReview(game, { turned: 4, saw: 'never', checkRan: false, note: ' did not look at d4 ' }, NOW);
    expect(record).toEqual({
      game: game.url, at: NOW.toISOString(), playedAt: game.playedAt, color: 'white', outcome: 'loss',
      turned: 4, saw: 'never', checkRan: false, note: 'did not look at d4',
    });
  });

  it('compares the move named with the engine\'s turning points, within a move either way', () => {
    const reveal = (turned: number) => revealSelfReview(selfReview(game, { turned, saw: 'misjudged', checkRan: true }, NOW), game, review).engine!;
    expect(reveal(4).points.map(point => point.played)).toEqual(['4. Qf3', '2. Qh5']);
    expect(reveal(4).points[0]).toMatchObject({ move: 4, best: 'Qd1', before: 46, after: 19, loss: 28 });
    expect(reveal(4)).toMatchObject({ named: true, namedBiggest: true });
    expect(reveal(3)).toMatchObject({ named: true, namedBiggest: true });
    expect(reveal(1)).toMatchObject({ named: true, namedBiggest: false });
    expect(revealSelfReview(selfReview({ ...game, moves: [...moves, 'Qd1', 'Nxc2+', 'Kf1', 'Nxa1', 'd3', 'd6', 'h3', 'h6'] }, { turned: 12, saw: 'gambled', checkRan: false }, NOW), game, review).engine).toMatchObject({ named: false, namedBiggest: false });
  });

  it('tallies whether the check ran, what was seen, and how often the turning point was named', () => {
    const lost = revealSelfReview(selfReview(game, { turned: 4, saw: 'never', checkRan: false }, NOW), game, review);
    const drawn = selfReview({ ...game, url: 'g2', result: '1/2-1/2' }, { turned: 20, saw: 'gambled', checkRan: true }, NOW);
    const other = revealSelfReview(selfReview({ ...game, url: 'g3' }, { turned: 1, saw: 'never', checkRan: true }, NOW), game, review);
    expect(selfReviewTally([lost, drawn, other])).toEqual({
      reviews: 3, checkRan: 2, losses: { reviews: 2, checkRan: 1 },
      saw: { never: 2, misjudged: 0, gambled: 1 }, revealed: 2, named: 2, namedBiggest: 1,
    });
    expect(selfReviewTally([]).reviews).toBe(0);
  });
});

describe('self-review log', () => {
  const dir = mkdtempSync(join(tmpdir(), 'chess-coach-reviews-'));
  const file = join(dir, 'reviews', 'self-reviews.jsonl');
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('appends, and the last record of a game is the one that counts', () => {
    expect(loadSelfReviews(file)).toEqual([]);
    const first = selfReview(game, { turned: 4, saw: 'never', checkRan: false }, NOW);
    appendSelfReview(first, file);
    appendSelfReview(selfReview({ ...game, url: 'g2' }, { turned: 9, saw: 'gambled', checkRan: true }, NOW), file);
    appendSelfReview(revealSelfReview(first, game, review), file);
    const records = loadSelfReviews(file);
    expect(records.map(record => record.game)).toEqual([game.url, 'g2']);
    expect(records[0].engine?.namedBiggest).toBe(true);
  });
});
