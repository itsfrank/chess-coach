import { describe, expect, it } from 'vitest';
import type { ArchivedGame, PositionEval } from '../src/core/protocol.ts';
import { reviewGame } from '../src/core/quality.ts';
import {
  buildPlayerProfile,
  performanceRating,
  profileDigest,
  profileGames,
  ratingTrend,
  scorecardGames,
} from '../src/core/profile.ts';

const cp = (value: number, best: string | null = 'e4'): PositionEval => ({
  evaluation: { type: 'cp', value },
  best,
  depth: 16,
});

function makeGame(overrides: Partial<ArchivedGame> = {}): ArchivedGame {
  return {
    url: 'https://www.chess.com/game/live/1',
    playedAt: '2026-01-01T00:00:00.000Z',
    white: { name: 'Frk', rating: 1400 },
    black: { name: 'rival', rating: 1400 },
    playerColor: 'white',
    result: '1-0',
    termination: 'Frk won by resignation',
    timeClass: 'rapid',
    timeControl: '600',
    opening: 'Italian Game',
    moves: ['e4', 'e5', 'Nf3', 'Nc6'],
    ...overrides,
  };
}

describe('buildPlayerProfile', () => {
  it('aggregates W/D/L, color splits, timeout losses, and struggling openings', () => {
    const games: ArchivedGame[] = [
      makeGame({
        url: 'g1',
        playerColor: 'white',
        result: '1-0',
        opening: 'Italian Game',
      }),
      makeGame({
        url: 'g2',
        playerColor: 'black',
        result: '1-0',
        termination: 'rival won on time',
        opening: 'Sicilian Defense',
      }),
      makeGame({
        url: 'g3',
        playerColor: 'black',
        result: '1-0',
        termination: 'rival won by checkmate',
        opening: 'Sicilian Defense',
      }),
      makeGame({
        url: 'g4',
        playerColor: 'white',
        result: '1/2-1/2',
        opening: 'Italian Game',
      }),
    ];

    const profile = buildPlayerProfile('Frk', games);
    expect(profile.gamesAnalyzed).toBe(4);
    expect(profile.overall).toEqual({ games: 4, wins: 1, draws: 1, losses: 2 });
    expect(profile.white).toEqual({ games: 2, wins: 1, draws: 1, losses: 0 });
    expect(profile.black).toEqual({ games: 2, wins: 0, draws: 0, losses: 2 });
    expect(profile.timeoutLosses).toBe(1);
    expect(profile.weakestOpenings).toEqual([
      { name: 'Sicilian Defense', color: 'black', games: 2, wins: 0, draws: 0, losses: 2 },
    ]);
  });

  it('tracks accuracy, phase errors, and clock habits from reviewed games', () => {
    const moves = ['e4', 'e5', 'Qh5', 'Nc6'];
    const evals: PositionEval[] = [
      cp(20, 'e4'),
      cp(20, 'e5'),
      cp(20, 'Nf3'),
      cp(-350, 'Nc6'), // White's 2. Qh5 drops heavily
      cp(-350, 'Bc4'),
    ];
    const review = reviewGame(moves, evals, 2);
    const game = makeGame({
      url: 'reviewed-1',
      playerColor: 'white',
      moves,
      // White plays 1.e4 in 2s (598), then 2.Qh5 in 1s (597) — impulsive error!
      clocks: [598, 595, 597, 590],
      timeControl: '600',
    });

    const profile = buildPlayerProfile('Frk', [game], new Map([[game.url, review]]));
    expect(profile.reviewedGames).toBe(1);
    expect(profile.avgAccuracy.overall).not.toBeNull();
    expect(profile.errorCounts.blunders).toBe(1);
    expect(profile.phaseErrors.opening).toBe(1);
    expect(profile.clockHabits).toEqual({
      timedErrors: 1,
      timeTroubleErrors: 0,
      impulsiveErrors: 1,
      deepThinkErrors: 0,
    });

    const digest = profileDigest(profile);
    expect(digest?.recentGames).toBe(1);
    expect(digest?.clockHabits?.impulsiveErrors).toBe(1);
  });
});

describe('profileGames', () => {
  // White's 2. Qh5 and 3. Qf3 both pass over Nf3; the first is an error, the second a smaller slip.
  const lostMoves = ['e4', 'e5', 'Qh5', 'Nc6', 'Qf3', 'Nf6'];
  const lost = makeGame({
    url: 'lost',
    playedAt: '2026-01-01T00:10:00.000Z',
    result: '0-1',
    moves: lostMoves,
    clocks: [598, 595, 597, 590, 590, 588],
  });
  const lostReview = reviewGame(lostMoves, [
    cp(20, 'e4'),
    cp(20, 'e5'),
    cp(20, 'Nf3'),
    cp(-350, 'Nc6'),
    cp(-350, 'Nf3'),
    cp(-500, 'Nf6'),
    cp(-500, 'd4'),
  ]);
  // Black is handed 2. Ke2 and answers with the engine's move after a long think.
  const wonMoves = ['e4', 'e5', 'Ke2', 'Nc6'];
  const won = makeGame({
    url: 'won',
    playedAt: '2026-01-01T00:11:00.000Z',
    playerColor: 'black',
    white: { name: 'rival', rating: 1410 },
    black: { name: 'Frk', rating: 1400 },
    result: '0-1',
    moves: wonMoves,
    clocks: [598, 590, 590, 560],
  });
  const wonReview = reviewGame(wonMoves, [
    cp(20, 'e4'),
    cp(20, 'e5'),
    cp(20, 'Nf3'),
    cp(-300, 'Nc6'),
    cp(-300, 'd4'),
  ]);
  // Newest first, as the cache has them: the profile puts them back in the order played.
  const profile = profileGames([
    { game: won, review: wonReview, ref: '#1' },
    { game: lost, review: lostReview, ref: '#2' },
  ]);

  it('lists the games in the order played with clock use and the break before each', () => {
    expect(profile.record).toEqual({ games: 2, wins: 1, draws: 0, losses: 1 });
    expect(profile.games.map(g => [g.ref, g.outcome, g.opponent, g.errors])).toEqual([
      ['#2', 'loss', 'rival', 1],
      ['#1', 'win', 'rival', 0],
    ]);
    const [first, second] = profile.games;
    expect(first.gapBefore).toBeNull();
    expect(first.clockLeft).toBe(590);
    expect(first.avgThink).toBe(3.3); // 2s, 1s and 7s
    expect(first.peak?.move).toBe('1. e4');
    expect(first.trough?.move).toBe('3. Qf3');
    // 60s between the two endings, of which the second game took 2 + 10 + 8 + 30.
    expect(second.gapBefore).toBe(10);
    expect(second.opponentRating).toBe(1410);
  });

  it('buckets the player\'s own moves by move number, think time and standing', () => {
    expect(profile.byMoveNumber[0]).toMatchObject({ label: 'moves 1–8', moves: 5, errors: 1 });
    expect(profile.byThinkTime.map(b => [b.moves, b.errors])).toEqual([
      [2, 1], // 1. e4 and 2. Qh5
      [2, 0], // 3. Qf3 in 7s, and Black's 1… e5 in 10s
      [0, 0],
      [1, 0], // 2… Nc6 in 30s
    ]);
    expect(profile.byStanding.map(b => b.moves)).toEqual([1, 3, 1]);
    expect(profile.byStanding[1].errors).toBe(1);
  });

  it('reports errors, replies to opponent errors and moves put off', () => {
    expect(profile.errors).toHaveLength(1);
    expect(profile.errors[0]).toMatchObject({
      ref: '#2',
      ply: 2,
      move: '2. Qh5',
      best: 'Nf3',
      think: 1,
      clock: 597,
      afterOpponentError: false,
    });
    expect(profile.opponentErrors).toEqual({ chances: 1, kept: 1, returned: 0 });
    expect(profile.games[0].postponed).toEqual([{ best: 'Nf3', at: ['2. Qh5', '3. Qf3'] }]);
    expect(profile.games[1].postponed).toEqual([]);
  });

  it('takes its own error threshold', () => {
    const loose = profileGames([{ game: lost, review: lostReview }], { errorLoss: 6 });
    expect(loose.errors.map(e => e.move)).toEqual(['2. Qh5', '3. Qf3']);
    expect(loose.games[0].ref).toBe('#1');
  });
});

describe('scorecardGames', () => {
  /** Knights going out and back: legal for as long as needed, so only the evals matter. */
  const shuffle = (plies: number) => Array.from({ length: plies }, (_, index) => ['Nf3', 'Nf6', 'Ng1', 'Ng8'][index % 4]);
  const evals = (values: number[]) => values.map(value => cp(value, 'a3'));

  // White is handed +3.5 on move 1 and holds it for three moves (clearly won), errs from ahead on
  // move 5, is handed +4 again and gives it straight back on move 6, then blunders from a level
  // position on move 13 and loses.
  const thrownMoves = shuffle(28);
  const thrown = makeGame({
    url: 'thrown',
    playedAt: '2026-01-05T10:00:00.000Z',
    result: '0-1',
    black: { name: 'rival', rating: 1500 },
    moves: thrownMoves,
  });
  const thrownReview = reviewGame(
    thrownMoves,
    evals([20, 20, 350, 350, 350, 350, 350, 320, 320, 50, 400, ...Array<number>(14).fill(60), -300, -300, -300, -300]),
  );
  // Black stands +2.5 from start to finish and wins, with two minutes left after move 30.
  const heldMoves = shuffle(62);
  const held = makeGame({
    url: 'held',
    playedAt: '2026-01-14T10:00:00.000Z',
    playerColor: 'black',
    result: '0-1',
    white: { name: 'rival', rating: 1300 },
    black: { name: 'Frk', rating: 1400 },
    moves: heldMoves,
    clocks: heldMoves.map((_, index) => (index === 59 ? 123 : 400)),
  });
  const heldReview = reviewGame(heldMoves, evals(Array<number>(63).fill(-250)));
  const entries = [
    { game: held, review: heldReview, ref: '#1' },
    { game: thrown, review: thrownReview, ref: '#2' },
  ];

  it('counts won games not won, errors when ahead, blunders when level and chances handed back', () => {
    const { total, errorLoss, blunderLoss } = scorecardGames([entries[1]]);
    expect([errorLoss, blunderLoss]).toEqual([10, 20]);
    expect(total.record).toEqual({ games: 1, wins: 0, draws: 0, losses: 1 });
    expect(total.player.won).toEqual({ games: 1, notWon: 1, drawn: 0, lost: 1, rate: 1, refs: ['#2'] });
    expect(total.player.ahead).toEqual({ moves: 5, errors: 2, rate: 0.4 });
    expect(total.player.level).toEqual({ moves: 1, blunders: 1, rate: 1 });
    expect(total.player.fresh).toEqual({ chances: 2, returned: 1, rate: 0.5, at: ['#2 6. Ng1'] });
    expect(total.player.clock.move30).toEqual({ games: 0, median: null, lowest: null });
  });

  it('gives the opponents the same numbers from their side', () => {
    const { opponents } = scorecardGames([entries[1]]).total;
    // Two moves at +3 are not three running, so this is no clearly won game for Black.
    expect(opponents.won).toMatchObject({ games: 0, notWon: 0, rate: null });
    expect(opponents.ahead).toEqual({ moves: 2, errors: 0, rate: 0 });
    expect(opponents.level).toEqual({ moves: 0, blunders: 0, rate: null });
    expect(opponents.fresh).toEqual({ chances: 1, returned: 0, rate: 0, at: [] });
  });

  it('reads the clock after moves 30 and 40 only where the side stood +2 or better', () => {
    const { total } = scorecardGames([entries[0]]);
    // Ahead all game, but +2.5 is not the +3 of a clearly won one.
    expect(total.player.won).toMatchObject({ games: 0, notWon: 0, rate: null });
    expect(total.player.ahead).toEqual({ moves: 31, errors: 0, rate: 0 });
    expect(total.player.clock.move30).toEqual({ games: 1, median: 123, lowest: 123 });
    expect(total.player.clock.move40.games).toBe(0);
    expect(total.opponents.clock.move30.games).toBe(0);
  });

  it('buckets by ISO week or by blocks of games, oldest first, with a performance rating each', () => {
    const weekly = scorecardGames(entries);
    expect(weekly.by).toBe('week');
    expect(weekly.buckets.map(bucket => [bucket.label, bucket.from, bucket.to, bucket.record.games, bucket.performance])).toEqual([
      ['2026-W02', '2026-01-05', '2026-01-05', 1, 702],
      ['2026-W03', '2026-01-14', '2026-01-14', 1, 2098],
    ]);
    expect(weekly.total).toMatchObject({ label: 'all', from: '2026-01-05', to: '2026-01-14', performance: 1400 });
    expect(weekly.total.player.ahead).toEqual({ moves: 36, errors: 2, rate: 0.056 });

    const three = [...entries, { game: { ...held, url: 'again', playedAt: '2026-01-15T10:00:00.000Z' }, review: heldReview, ref: '#0' }];
    // The newest block is full; the oldest takes what is left over.
    expect(scorecardGames(three, { by: 2 }).buckets.map(bucket => [bucket.label, bucket.record.games])).toEqual([['games 1–1', 1], ['games 2–3', 2]]);
    expect(scorecardGames(three, { by: 3 }).buckets.map(bucket => bucket.label)).toEqual(['games 1–3']);
    expect(() => scorecardGames(entries, { by: 0 })).toThrow(/number of games/);
  });

  it('takes its thresholds as options', () => {
    const { player } = scorecardGames([entries[1]], { errorLoss: 25, blunderLoss: 40 }).total;
    expect(player.ahead.errors).toBe(1);
    expect(player.level.blunders).toBe(0);
  });
});

describe('rating', () => {
  const rated = (index: number, own: number, result: ArchivedGame['result'], opponent: number | null = 1400) =>
    makeGame({ url: `r${index}`, playedAt: `2026-01-0${index}T00:00:00.000Z`, white: { name: 'Frk', rating: own }, black: { name: 'rival', rating: opponent }, result });

  it('works out a performance rating from results and opponents', () => {
    expect(performanceRating([rated(1, 1400, '1-0', 1500), rated(2, 1400, '0-1', 1300)])).toBe(1400);
    expect(performanceRating([rated(1, 1400, '1-0', 1500), rated(2, 1400, '1-0', 1500), rated(3, 1400, '1/2-1/2', 1500), rated(4, 1400, '0-1', 1500)])).toBe(1589);
    expect(performanceRating([rated(1, 1400, '1-0', null)])).toBeNull();
    expect(performanceRating([])).toBeNull();
  });

  it('takes the rating step from decisive games only, between consecutive games', () => {
    // Given newest first, as the cache has them.
    const games = [rated(5, 1409, '1-0'), rated(4, 1400, '1/2-1/2'), rated(3, 1400, '0-1'), rated(2, 1408, '1-0'), rated(1, 1400, '1-0')];
    expect(ratingTrend(games)).toEqual({ current: 1409, step: { median: 8, games: 3 }, performance: { rating: 1547, games: 5 } });
    expect(ratingTrend(games, { stepGames: 1, window: 2 })).toEqual({ current: 1409, step: { median: 9, games: 1 }, performance: { rating: 1591, games: 2 } });
    expect(ratingTrend([])).toEqual({ current: null, step: { median: null, games: 0 }, performance: { rating: null, games: 0 } });
  });
});
