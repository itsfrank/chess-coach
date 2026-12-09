/**
 * The drill bank on disk, in `<data dir>/drills/`: `bank.json` holds the cards, and
 * `attempts.jsonl` every graded attempt, one JSON object per line, only ever appended to.
 * Schedules are worked out from the log (`drillSchedule`), so there is no state to keep in step.
 */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DRILLS_DIR } from '../config.ts';
import { buildDrillCard, type DrillAttempt, type DrillCard, type DrillCardInput } from '../core/drills.ts';
import { UserError } from '../errors.ts';
import { readJsonFile, writeJsonFile } from './json-cache.ts';

type BankFile = { version: 1; cards: DrillCard[] };

const bankFile = (dir: string) => join(dir, 'bank.json');
const attemptsFile = (dir: string) => join(dir, 'attempts.jsonl');

export function loadDrillCards(dir = DRILLS_DIR): DrillCard[] {
  return readJsonFile<BankFile>(bankFile(dir), { version: 1, cards: [] }).cards ?? [];
}

function saveDrillCards(cards: DrillCard[], dir: string) {
  writeJsonFile(bankFile(dir), { version: 1, cards } satisfies BankFile, true);
}

/** Every attempt in the log, oldest line first. */
export function loadDrillAttempts(dir = DRILLS_DIR): DrillAttempt[] {
  let text: string;
  try {
    text = readFileSync(attemptsFile(dir), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return text.split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as DrillAttempt);
}

/** Appends attempts to the log. Nothing in it is ever rewritten. */
export function appendDrillAttempts(attempts: readonly DrillAttempt[], dir = DRILLS_DIR) {
  if (!attempts.length) return;
  mkdirSync(dir, { recursive: true });
  appendFileSync(attemptsFile(dir), attempts.map(attempt => JSON.stringify(attempt) + '\n').join(''));
}

/** What a card's answer rests on: when this changes, an earlier check of it no longer holds. */
const substance = (card: DrillCard) =>
  JSON.stringify([card.fen, card.candidate, card.threat?.moves, card.accept, card.avoid]);
const content = (card: DrillCard) => JSON.stringify({ ...card, addedAt: '', verified: card.verified && { ...card.verified, at: '' } });

export type AddDrillOptions = {
  /** How the cards were checked, for those that don't say: without it they come in unverified. */
  verified?: string;
  dir?: string;
  now?: Date;
};

/**
 * Adds cards to the bank, replacing those with the same id (their attempts stay). Every card is
 * checked first and nothing is written if one fails. A card whose answers have not changed
 * keeps its verification; one whose answers have changed needs checking again.
 */
export function addDrillCards(inputs: readonly DrillCardInput[], options: AddDrillOptions = {}) {
  const dir = options.dir ?? DRILLS_DIR;
  const now = options.now ?? new Date();
  const built = inputs.map(input => buildDrillCard({ ...input, verified: input.verified ?? options.verified }, now));
  const repeated = built.map(card => card.id).filter((id, index, ids) => ids.indexOf(id) !== index);
  if (repeated.length) throw new UserError(400, `The same card id appears twice: ${[...new Set(repeated)].join(', ')}`);

  const cards = loadDrillCards(dir);
  const result = { added: [] as string[], updated: [] as string[], unchanged: [] as string[], unverified: [] as string[] };
  for (const card of built) {
    const index = cards.findIndex(existing => existing.id === card.id);
    const existing = cards[index];
    if (!existing) {
      cards.push(card);
      result.added.push(card.id);
    } else {
      const merged: DrillCard = {
        ...card,
        addedAt: existing.addedAt,
        ...(!card.verified && existing.verified && substance(card) === substance(existing) && { verified: existing.verified }),
      };
      (content(merged) === content(existing) ? result.unchanged : result.updated).push(card.id);
      cards[index] = content(merged) === content(existing) ? existing : merged;
    }
    if (!cards.find(stored => stored.id === card.id)!.verified) result.unverified.push(card.id);
  }
  if (result.added.length || result.updated.length) saveDrillCards(cards, dir);
  return result;
}

/** A card by its id, or by the start of it when only one card begins that way. */
export function findDrillCard(cards: readonly DrillCard[], ref: string): DrillCard {
  const exact = cards.find(card => card.id === ref);
  if (exact) return exact;
  const starting = cards.filter(card => card.id.startsWith(ref));
  if (starting.length === 1) return starting[0];
  throw new UserError(404, starting.length ? `"${ref}" matches ${starting.length} cards: ${starting.map(card => card.id).join(', ')}` : `No drill card "${ref}" (see \`drill list\`)`);
}

/** Marks cards as checked by a coach, saying how. */
export function verifyDrillCards(refs: readonly string[], how: string, options: { by?: string; dir?: string; now?: Date } = {}): string[] {
  const dir = options.dir ?? DRILLS_DIR;
  if (!how.trim()) throw new UserError(400, 'Say how the answers were checked');
  const cards = loadDrillCards(dir);
  const ids = refs.map(ref => findDrillCard(cards, ref).id);
  const verified = { how: how.trim(), at: (options.now ?? new Date()).toISOString(), ...(options.by && { by: options.by }) };
  saveDrillCards(cards.map(card => (ids.includes(card.id) ? { ...card, verified } : card)), dir);
  return ids;
}

/** Takes cards out of the bank. Their attempts stay in the log. */
export function removeDrillCards(refs: readonly string[], dir = DRILLS_DIR): string[] {
  const cards = loadDrillCards(dir);
  const ids = refs.map(ref => findDrillCard(cards, ref).id);
  saveDrillCards(cards.filter(card => !ids.includes(card.id)), dir);
  return ids;
}
