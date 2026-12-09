/** End-to-end CLI smoke tests on an isolated data dir (no network, no engine). */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const BIN = new URL('../bin/chess-coach', import.meta.url).pathname;
const FIXTURE = new URL('./fixtures/repertoire-white.pgn', import.meta.url).pathname;
const DECK = new URL('./fixtures/drills/deck.json', import.meta.url).pathname;
const data = mkdtempSync(join(tmpdir(), 'chess-coach-test-'));
const run = (...args: string[]) =>
  execFileSync(BIN, args, { encoding: 'utf8', env: { ...process.env, CHESS_COACH_DATA: data } });
const keyEnv = { ...process.env, CHESS_COACH_DATA: data, CHESS_API_KEY: '', CHESS_BASE: 'http://127.0.0.1:9' };
const runKey = (input: string, ...args: string[]) =>
  execFileSync(BIN, args, { encoding: 'utf8', input, env: keyEnv });
const runJson = <T>(...args: string[]) => JSON.parse(run(...args, '--json')) as T;

afterAll(() => rmSync(data, { recursive: true, force: true }));

describe('chess-coach CLI', { timeout: 60_000 }, () => {
  it('imports a repertoire and reports it', () => {
    expect(run('rep', 'import', FIXTURE)).toMatch(/Imported white repertoire/);
    const list = runJson<{ side: string; decisions: number }[]>('rep', 'list');
    expect(list).toHaveLength(1);
    expect(list[0].decisions).toBeGreaterThan(100);
    expect(run('rep', 'show', 'white')).toMatch(/Largest branches/);
  });

  it('accepts and reverts a proposal by handle', () => {
    const findings = runJson<{ handle: string; saved: number }[]>('rep', 'findings', 'white', '--zero-open');
    expect(findings.length).toBeGreaterThan(0);
    const before = runJson<{ decisions: number }[]>('rep', 'list')[0].decisions;
    run('rep', 'accept', 'white', findings[0].handle);
    const after = runJson<{ decisions: number }[]>('rep', 'list')[0].decisions;
    expect(after).toBe(before - findings[0].saved);
    const changes = runJson<{ id: string }[]>('rep', 'changes', 'white');
    run('rep', 'revert', 'white', changes[0].id.slice(0, 8));
    expect(runJson<{ decisions: number }[]>('rep', 'list')[0].decisions).toBe(before);
  });

  it('scans positions with the condition DSL', () => {
    const result = runJson<{ matched: number; bookMoves: Record<string, number> }>(
      'rep', 'scan', 'white', '--when', '{"pieces":["Pc4","Pd4","pc5","pd5"]}',
    );
    expect(result.matched).toBeGreaterThan(0);
    expect(Object.keys(result.bookMoves)).toContain('cxd5');
  });

  it('matches and validates rulesets', () => {
    expect(run('rules', 'match', 'white', '1. d4 d5 2. c4 dxc4')).toMatch(/spec-qga.*e3/);
    expect(run('rules', 'validate')).toMatch(/white-catalan: ok/);
    const quiz = runJson<{ quizzes: unknown[] }>('rules', 'quiz', 'white', '--board');
    expect(quiz.quizzes.length).toBeGreaterThan(0);
    const lines = runJson<{ from: string; moves: string[] }[]>('rules', 'show', 'white', 'trig-bg4', '--board-lines', '--from', '1. d4 d5 2. c4 c6 3. Nf3');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.from).toBe('current');
      expect(line.moves[0]).not.toBe('d4');
    }
  });

  it('exports a PGN that round-trips with no decision differences', () => {
    const file = join(data, 'out.pgn');
    run('rep', 'export', 'white', '--out', file);
    expect(run('rep', 'diff', 'white', file)).toMatch(/^0 decision\(s\) differ/);
  });

  it('rejects illegal moves with a clear message', () => {
    expect(() => run('rules', 'match', 'white', '1. d4 d5 2. Ke3')).toThrow(/Illegal move "Ke3"/);
  });

  it('stores the chess.frk.gg key from stdin as a 0600 file and never prints it', () => {
    const saved = runKey('frk_k_test_secret\n', 'key', 'set', 'chess.frk.gg');
    expect(saved).toMatch(/Saved the chess\.frk\.gg API key/);
    expect(saved).not.toContain('frk_k_test_secret');
    const file = join(data, 'chess-api-key');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const status = JSON.parse(runKey('', 'key', 'status', '--json')) as { keys: { key: string; source: string }[] };
    expect(status.keys.find(k => k.key === 'chess')?.source).toBe('file');
    expect(runKey('', 'key', 'status')).not.toContain('frk_k_test_secret');
    expect(() => runKey('', 'key', 'set', 'chess', 'frk_k_on_argv')).toThrow(/stdin, not as an argument/);
    runKey('', 'key', 'remove', 'chess');
    expect(() => runKey('', 'board', 'get', 'me')).toThrow(/No chess\.frk\.gg API key/);
  });

  it('imports a hand-written deck into the drill bank, once', () => {
    const first = run('drill', 'add', DECK);
    expect(first).toMatch(/Cards: 3 added, 0 updated, 0 unchanged\. Attempts copied to the log: 3\./);
    expect(first).toMatch(/sample-deck-1: unsound candidate Nxe5; reply Qg5; accepts Nxd4/);
    expect(run('drill', 'add', DECK)).toMatch(/^Cards: 0 added, 0 updated, 3 unchanged\.\n/);
    expect(readFileSync(join(data, 'drills', 'attempts.jsonl'), 'utf8').trim().split('\n')).toHaveLength(3);
    const list = runJson<{ id: string; verified: boolean; attempts: number }[]>('drill', 'list');
    expect(list.map(card => [card.id, card.verified, card.attempts])).toEqual([['sample-deck-1', true, 1], ['sample-deck-2', true, 1], ['sample-deck-3', true, 1]]);
  });

  it('serves due cards without their answers, in text, JSON and as a board payload', () => {
    // Everything was attempted on 2026-01-11, so all three are overdue by now.
    const text = run('drill', 'due');
    expect(text).toMatch(/3 card\(s\): 3 re-test\(s\), 0 new/);
    expect(text).toMatch(/sample-deck-3 {2}Black to move/);
    expect(text).toMatch(/Candidate: 4\. Nxe5\. Name the opponent's most forcing reply/);
    const hidden = /Qg5|Nxd4|Bxf3|Qxf7|g6|not sound|is sound/;
    expect(text).not.toMatch(hidden);
    expect(run('drill', 'due', '--json')).not.toMatch(hidden);
    expect(run('drill', 'show', 'sample-deck-1')).not.toMatch(hidden);
    expect(run('drill', 'show', 'sample-deck-1', '--answer')).toMatch(/Threat: Qg5\nCandidate Nxe5: not sound\nAccepted: Nxd4\. Wrong: Nxe5/);
    const board = runJson<{ quizTitle: string; quizzes: { prompt: string; steps: { answers: { san: string }[] }[] }[] }>('drill', 'due', '--board', '--limit', '1', '--title', 'Today');
    expect(board.quizTitle).toBe('Today');
    expect(board.quizzes.map(quiz => quiz.steps[0].answers[0].san)).toHaveLength(2);
    expect(board.quizzes.map(quiz => quiz.prompt).join(' ')).not.toMatch(hidden);
  });

  it('grades an attempt into the log, reveals the answer and reschedules the card', () => {
    const graded = run('drill', 'grade', 'sample-deck-1', '--threat', 'Qg5', '--play', 'no', '--move', 'Nxd4', '--mode', 'chat');
    expect(graded).toMatch(/sample-deck-1: pass \(threat right, verdict right, move right\)\. Attempt 2; back in 7 day\(s\)/);
    expect(graded).toMatch(/Nxe5 is not sound\./);
    // A move the card does not list is the coach's call.
    expect(() => run('drill', 'grade', 'sample-deck-1', '--move', 'O-O')).toThrow(/O-O is neither accepted nor listed as wrong/);
    expect(run('drill', 'grade', 'sample-deck-1', 'pass', '--move', 'O-O', '--at', '2026-01-20', '--in', '10')).toMatch(/pass \(move O-O not on the card\)/);
    expect(() => run('drill', 'grade', 'sample-deck-1')).toThrow(/Give pass, partial or fail/);
    expect(() => run('drill', 'grade', 'sample-deck-1', 'maybe')).toThrow(/verdict is one of/);
    const log = readFileSync(join(data, 'drills', 'attempts.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line) as { card: string; result: string; move?: string });
    expect(log).toHaveLength(5);
    expect(log[3]).toMatchObject({ card: 'sample-deck-1', result: 'pass', threat: 'Qg5', play: false, move: 'Nxd4', mode: 'chat' });
    const stats = runJson<{ cards: { total: number }; first: { attempts: number }; retests: { attempts: number; pass: number } }>('drill', 'stats');
    expect(stats).toMatchObject({ cards: { total: 3 }, first: { attempts: 3 }, retests: { attempts: 2, pass: 2 } });
  });

  it('keeps cards nobody has checked out of what is served', () => {
    const file = join(data, 'cards.json');
    writeFileSync(file, JSON.stringify([{ id: 'open', moves: '1. e4 e5 2. Nf3 Nc6', accept: ['Bb5'], answer: 'Develop.' }]));
    expect(run('drill', 'add', file)).toMatch(/Unverified, so not served yet \(1\): open/);
    expect(run('drill', 'due', '--all')).not.toMatch(/^open /m);
    expect(run('drill', 'verify', 'open', '--how', 'eval --depth 20')).toMatch(/Checked: open/);
    expect(run('drill', 'due', '--all')).toMatch(/^open {2}White to move {2}new/m);
    writeFileSync(file, JSON.stringify([{ id: 'spoiled', moves: '1. e4 e5 2. Nf3 Nc6', prompt: 'Find Bb5.', accept: ['Bb5'], answer: 'x' }]));
    expect(() => run('drill', 'add', file)).toThrow(/Card spoiled: prompt names Bb5/);
    expect(run('drill', 'remove', 'open')).toMatch(/Removed: open/);
  });

  it('asks the self-review questions and lists what is pending without touching the engine', () => {
    const game = (id: number, result: string) => ({
      url: `https://example.com/game/${id}`, playedAt: `2026-01-0${id}T10:00:00.000Z`,
      white: { name: 'student', rating: 1400 }, black: { name: 'rival', rating: 1410 }, playerColor: 'white',
      result, termination: '', timeClass: 'rapid', timeControl: '600', opening: 'Italian Game', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'],
    });
    mkdirSync(join(data, 'games'), { recursive: true });
    writeFileSync(join(data, 'games', 'student.json'), JSON.stringify({ username: 'student', fetchedAt: '2026-01-09', games: [game(3, '0-1'), game(2, '1-0'), game(1, '1/2-1/2')] }));
    const pending = run('games', 'self-review', '--user', 'student');
    expect(pending).toMatch(/No self-reviews recorded yet\./);
    expect(pending).toMatch(/#1 {2}2026-01-03 {2}white {2}loss/);
    expect(pending).toMatch(/#3 {2}2026-01-01 {2}white {2}draw/);
    expect(pending).not.toMatch(/2026-01-02/);
    const questions = run('games', 'self-review', '#1', '--user', 'student');
    expect(questions).toMatch(/Nothing recorded yet/);
    expect(questions).toMatch(/--saw never \(never noticed it\) \| misjudged/);
    expect(() => run('games', 'self-review', '#1', '--user', 'student', '--turned', '2', '--saw', 'blind', '--check', 'no')).toThrow(/--saw is one of: never, misjudged, gambled/);
    expect(() => run('games', 'self-review', '#1', '--user', 'student', '--turned', '9', '--saw', 'never', '--check', 'no')).toThrow(/--turned is the move number/);
  });
});
