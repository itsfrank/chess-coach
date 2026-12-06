/** End-to-end CLI smoke tests on an isolated data dir (no network, no engine). */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const BIN = new URL('../bin/chess-coach', import.meta.url).pathname;
const FIXTURE = new URL('./fixtures/repertoire-white.pgn', import.meta.url).pathname;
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
});
