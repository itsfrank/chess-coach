/** The public library API (`chess-coach` / src/index.ts) and the example scripts keep working. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import * as lib from '../src/index.ts';

const ROOT = new URL('..', import.meta.url).pathname;
const data = mkdtempSync(join(tmpdir(), 'chess-coach-lib-'));
const env = { ...process.env, CHESS_COACH_DATA: data, CHESSCOM_USER: '' };
const node = (...args: string[]) => execFileSync('node', args, { cwd: ROOT, encoding: 'utf8', env });

afterAll(() => rmSync(data, { recursive: true, force: true }));

describe('library', { timeout: 60_000 }, () => {
  it('exports the documented entry points', () => {
    for (const name of [
      'position', 'numbered', 'buildGraph', 'nodeAt', 'positions', 'positionsMatching', 'tallyBook',
      'search', 'evaluate', 'evaluateMany', 'explore', 'boardRequest', 'boardUrl', 'chessApiKey', 'positionFacts', 'diagnoseMove', 'moveIdea', 'scoreFor',
      'RepertoireStore', 'withRepertoires', 'openRepertoire', 'findConsolidations', 'traceGame',
      'loadRuleset', 'listRulesetFiles', 'matchRulesForPosition', 'conditionHolds', 'auditRulesAgainstGraph',
      'ruleBoardLines', 'ruleQuizBoard', 'quizCardText', 'quizSpoilers', 'movesNamedIn',
      'fetchGames', 'cachedGames', 'selectGames', 'defaultChesscomUser', 'reviewGame', 'profileGames', 'renderShots', 'Chess',
      'scorecardGames', 'ratingTrend', 'performanceRating', 'selfReview', 'revealSelfReview', 'selfReviewTally', 'loadSelfReviews', 'appendSelfReview',
      'buildDrillCard', 'drillCardView', 'drillSpoilers', 'checkDrillAnswer', 'drillSchedule', 'dueDrillCards', 'drillStats', 'drillBoard',
      'cardsFromDeck', 'isDrillDeck', 'candidateFromMove', 'quietCandidate', 'drillCandidates',
      'loadDrillCards', 'loadDrillAttempts', 'addDrillCards', 'appendDrillAttempts', 'findDrillCard', 'verifyDrillCards', 'removeDrillCards', 'DRILLS_DIR',
    ]) {
      expect(lib, name).toHaveProperty(name);
    }
  });

  it('resolves `chess-coach` as a self-import from repo scripts', () => {
    const out = node('--input-type=module', '-e', "import('chess-coach').then(m => console.log(typeof m.openRepertoire))");
    expect(out.trim()).toBe('function');
  });

  it('parses positions and walks graphs', () => {
    const pos = lib.position('1. d4 d5 2. c4');
    expect(pos.moves).toEqual(['d4', 'd5', 'c4']);
    expect(lib.numbered(['e5', 'Nf3'], 1)).toBe('1...e5 2. Nf3');
    const graph = lib.buildGraph('1. d4 d5 2. c4 (2. Nf3 Nf6 3. c4) e6 3. Nf3 Nf6 *', 'white');
    // Transposition-aware: a different move order reaches the same node.
    expect(lib.nodeAt(graph, ['d4', 'd5', 'Nf3', 'Nf6', 'c4'])).not.toBeNull();
    expect(lib.nodeAt(graph, ['e4'])).toBeNull();
    expect(lib.subtreeDecisions(graph, graph.root)).toBe(4);
    const hits = lib.positionsMatching(graph, { last: 'd5' });
    expect(lib.tallyBook(hits)).toEqual({ c4: 1, Nf3: 1 });
  });

  it('runs the engine-free example scripts', () => {
    node('bin/../src/cli/main.ts', 'rep', 'import', 'test/fixtures/repertoire-white.pgn');
    expect(node('scripts/examples/pattern-scan.ts', 'white')).toMatch(/decisions with the c8 bishop out/);
    expect(node('scripts/examples/opening-exits.ts', 'white')).toMatch(/No cached games/);
  });

  it('selects cached games by the UTC date they ended', () => {
    const game = (playedAt: string) => ({ url: playedAt, playedAt, timeClass: 'rapid' }) as lib.ArchivedGame;
    const file = {
      username: 'x',
      fetchedAt: '',
      games: ['2026-12-06T02:00:00.000Z', '2026-12-05T23:00:00.000Z', '2026-12-05T01:00:00.000Z', '2026-12-04T20:00:00.000Z'].map(game),
    };
    const days = (filter: lib.GameFilter) => lib.selectGames(file, filter).map(g => g.playedAt.slice(8, 13));
    expect(days({ since: '2026-12-05' })).toEqual(['06T02', '05T23', '05T01']);
    expect(days({ until: '2026-12-05' })).toEqual(['05T23', '05T01', '04T20']);
    expect(days({ since: '2026-12-05', until: '2026-12-05' })).toEqual(['05T23', '05T01']);
    expect(days({ since: '2026-12-05T12:00', limit: 1 })).toEqual(['06T02']);
  });

  it('resolves board API paths against the base', () => {
    const base = 'https://chess.frk.gg';
    expect(lib.boardUrl('sessions/abc', base)).toBe(`${base}/api/sessions/abc`);
    expect(lib.boardUrl('/api/sessions/abc/state', base)).toBe(`${base}/api/sessions/abc/state`);
    expect(lib.boardUrl(`${base}/api/help`, base)).toBe(`${base}/api/help`);
    expect(() => lib.boardUrl('https://evil.example/api/me', base)).toThrow(/not on/);
  });
});
