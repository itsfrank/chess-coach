import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { DrillCardInput } from '../src/core/drills.ts';
import {
  addDrillCards,
  appendDrillAttempts,
  findDrillCard,
  loadDrillAttempts,
  loadDrillCards,
  removeDrillCards,
  verifyDrillCards,
} from '../src/store/drills.ts';

const dir = mkdtempSync(join(tmpdir(), 'chess-coach-drills-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const card: DrillCardInput = { id: 'open-1', moves: '1. e4 e5 2. Nf3 Nc6', accept: ['Bb5', 'Bc4'], answer: 'Develop.' };
const other: DrillCardInput = { id: 'open-2', moves: '1. d4 d5', accept: ['c4'], answer: 'Queen\'s Gambit.' };

describe('drill bank', () => {
  it('starts empty', () => {
    expect(loadDrillCards(dir)).toEqual([]);
    expect(loadDrillAttempts(dir)).toEqual([]);
  });

  it('adds cards unverified unless someone says how they were checked', () => {
    const result = addDrillCards([card, other], { dir });
    expect(result).toEqual({ added: ['open-1', 'open-2'], updated: [], unchanged: [], unverified: ['open-1', 'open-2'] });
    expect(loadDrillCards(dir).every(stored => !stored.verified)).toBe(true);
    expect(verifyDrillCards(['open-1'], 'eval --depth 20', { dir, by: 'coach' })).toEqual(['open-1']);
    expect(loadDrillCards(dir)[0].verified).toMatchObject({ how: 'eval --depth 20', by: 'coach' });
    expect(() => verifyDrillCards(['open-2'], ' ', { dir })).toThrow(/how/);
  });

  it('keeps a verification while the answers stand, and drops it when they change', () => {
    const added = loadDrillCards(dir)[0].addedAt;
    expect(addDrillCards([card], { dir })).toMatchObject({ unchanged: ['open-1'], unverified: [] });
    expect(addDrillCards([{ ...card, hints: ['Which piece is still at home?'] }], { dir })).toMatchObject({ updated: ['open-1'], unverified: [] });
    expect(loadDrillCards(dir)[0]).toMatchObject({ addedAt: added, hints: ['Which piece is still at home?'], verified: { how: 'eval --depth 20' } });
    expect(addDrillCards([{ ...card, accept: ['Bb5'] }], { dir })).toMatchObject({ updated: ['open-1'], unverified: ['open-1'] });
    expect(addDrillCards([{ ...card, accept: ['Bb5'] }], { dir, verified: 'eval again' })).toMatchObject({ updated: ['open-1'], unverified: [] });
  });

  it('writes nothing when one card of a file is bad', () => {
    const before = readFileSync(join(dir, 'bank.json'), 'utf8');
    expect(() => addDrillCards([{ ...other, id: 'open-3' }, { ...other, id: 'bad', accept: ['Ke2'] }], { dir })).toThrow(/Card bad/);
    expect(() => addDrillCards([other, other], { dir })).toThrow(/appears twice: open-2/);
    expect(readFileSync(join(dir, 'bank.json'), 'utf8')).toBe(before);
  });

  it('finds a card by the start of its id', () => {
    const cards = loadDrillCards(dir);
    expect(findDrillCard(cards, 'open-2').id).toBe('open-2');
    expect(() => findDrillCard(cards, 'open')).toThrow(/matches 2 cards/);
    expect(() => findDrillCard(cards, 'nope')).toThrow(/No drill card/);
  });

  it('only ever appends to the attempts log, which outlives its cards', () => {
    appendDrillAttempts([{ card: 'open-1', at: '2026-01-10', result: 'pass' }], dir);
    appendDrillAttempts([], dir);
    appendDrillAttempts([{ card: 'open-2', at: '2026-01-11T09:00:00.000Z', result: 'fail', move: 'e4', note: 'guessed' }], dir);
    expect(readFileSync(join(dir, 'attempts.jsonl'), 'utf8').split('\n')).toHaveLength(3);
    expect(removeDrillCards(['open-2'], dir)).toEqual(['open-2']);
    expect(loadDrillCards(dir).map(stored => stored.id)).toEqual(['open-1']);
    expect(loadDrillAttempts(dir).map(attempt => attempt.card)).toEqual(['open-1', 'open-2']);
  });
});
