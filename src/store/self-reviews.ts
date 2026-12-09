/**
 * Self-reviews on disk: `<data dir>/reviews/self-reviews.jsonl`, one record per line, only
 * ever appended to. A game answered again, or revealed, gets a new line; the last one counts.
 */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { SELF_REVIEWS_FILE } from '../config.ts';
import type { SelfReview } from '../core/self-review.ts';

/** The current record of every self-reviewed game, in the order the games were first answered. */
export function loadSelfReviews(file = SELF_REVIEWS_FILE): SelfReview[] {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const latest = new Map<string, SelfReview>();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const record = JSON.parse(line) as SelfReview;
    latest.set(record.game, record);
  }
  return [...latest.values()];
}

export function appendSelfReview(record: SelfReview, file = SELF_REVIEWS_FILE) {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify(record) + '\n');
}
