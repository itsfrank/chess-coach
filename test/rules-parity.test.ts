/**
 * The migrated JSON rulebooks (test/fixtures/rulesets/white-catalan.json, black-sicilian.json) must reproduce chess-app's hand-coded TS matcher
 * (test/legacy/legacy-rules.ts @ ab98bd2) on every position of the real repertoires and
 * every rule example / sync line prefix.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { buildGraph } from '../src/core/repertoire.ts';
import { matchRulesForPosition, validateRuleset } from '../src/rules/match.ts';
import { loadRuleset } from '../src/rules/store.ts';
import {
  REPERTOIRE_RULESETS,
  matchRulesForPosition as legacyMatch,
} from './legacy/legacy-rules.ts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

function probeLines(side: 'white' | 'black'): string[][] {
  const lines: string[][] = [];
  const graph = buildGraph(fixture(`repertoire-${side}.pgn`), side);
  for (const node of Object.values(graph.nodes)) {
    lines.push(node.path);
    // Also every reply/move from the node so opponent-turn positions are covered.
    for (const move of node.moves) lines.push([...node.path, move.san]);
  }
  const legacy = REPERTOIRE_RULESETS[side];
  for (const section of legacy.sections)
    for (const rule of section.rules)
      for (const example of rule.examples)
        for (let i = 0; i <= example.moves.length; i++) lines.push(example.moves.slice(0, i));
  for (const item of legacy.syncChecklist)
    for (let i = 0; i <= item.moves.length; i++) lines.push(item.moves.slice(0, i));
  // Every legal reply one ply past each probe, to exercise "everything else" buckets.
  const extra: string[][] = [];
  for (const line of lines.filter(l => l.length <= 3)) {
    const game = new Chess();
    for (const san of line) game.move(san);
    for (const san of game.moves()) extra.push([...line, san]);
  }
  return [...lines, ...extra];
}

const summarize = (matches: { rule: { id: string }; recommendedMove?: string; avoidMove?: string }[]) =>
  matches
    .map(m => `${m.rule.id}:${m.recommendedMove ?? '-'}:${m.avoidMove ?? '-'}`)
    .sort()
    .join(' ');

describe.each(['white', 'black'] as const)('%s ruleset', side => {
  const ruleset = loadRuleset(side === 'white' ? 'white-catalan' : 'black-sicilian');

  it('is valid', () => {
    expect(validateRuleset(ruleset)).toEqual([]);
  });

  it('matches the legacy TS matcher on every probe position', () => {
    const legacy = REPERTOIRE_RULESETS[side];
    const lines = probeLines(side);
    const diffs: string[] = [];
    for (const line of lines) {
      const before = summarize(legacyMatch(legacy, line));
      const after = summarize(matchRulesForPosition(ruleset, line));
      if (before !== after) diffs.push(`${line.join(' ')}\n  legacy: ${before}\n  json:   ${after}`);
    }
    expect(lines.length).toBeGreaterThan(500);
    expect(diffs.slice(0, 10)).toEqual([]);
  });
});
