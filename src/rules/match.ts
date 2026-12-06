/**
 * Matching positions against JSON rulesets (see `schema.ts`), quiz decks, and validation.
 */
import { Chess, type Square } from 'chess.js';
import { positionKey } from '../core/repertoire.ts';
import { sanKey } from '../core/san.ts';
import type {
  Condition,
  MatchCase,
  RepertoireRule,
  RuleExample,
  RuleMatch,
  RuleQuizItem,
  RuleSection,
  SideRuleset,
} from './schema.ts';

/** Returns the normalized SAN of `san` if it is legal in `game`, else undefined. */
export function legalSan(game: Chess, san: string | undefined): string | undefined {
  if (!san) return undefined;
  try {
    return new Chess(game.fen()).move(san).san;
  } catch {
    return undefined;
  }
}

const PIECE_TOKEN = /^([PNBRQKpnbrqk])([a-h][1-8])$/;
const SQUARE = /^[a-h][1-8]$/;

function pieceAt(game: Chess, token: string): boolean {
  const match = token.match(PIECE_TOKEN);
  if (!match) return false;
  const piece = game.get(match[2] as Square);
  const color = match[1] === match[1].toUpperCase() ? 'w' : 'b';
  return !!piece && piece.type === match[1].toLowerCase() && piece.color === color;
}

const asList = (value: string | string[] | undefined) =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

/** Evaluates a declarative `Condition` against the position reached by `moves`. */
export function conditionHolds(cond: Condition, game: Chess, moves: readonly string[]): boolean {
  const ply = moves.length;
  if (cond.plies !== undefined) {
    const [min, max] = Array.isArray(cond.plies) ? cond.plies : [cond.plies, cond.plies];
    if (ply < min || ply > max) return false;
  }
  if (cond.prefix) {
    if (cond.prefix.length > ply) return false;
    if (cond.prefix.some((san, i) => sanKey(san) !== sanKey(moves[i]))) return false;
  }
  const last = moves.length ? sanKey(moves[moves.length - 1]) : undefined;
  if (cond.last !== undefined) {
    if (!last || !asList(cond.last).some(san => sanKey(san) === last)) return false;
  }
  if (cond.notLast && last && cond.notLast.some(san => sanKey(san) === last)) return false;
  if (cond.pieces && !cond.pieces.every(token => pieceAt(game, token))) return false;
  if (cond.absent && cond.absent.some(token => pieceAt(game, token))) return false;
  if (cond.empty && cond.empty.some(sq => game.get(sq as Square))) return false;
  if (cond.legal && !cond.legal.every(san => legalSan(game, san))) return false;
  if (cond.playedBefore) {
    const parity = ply % 2;
    const own = new Set(moves.filter((_, i) => i % 2 === parity).map(sanKey));
    if (!cond.playedBefore.every(san => own.has(sanKey(san)))) return false;
  }
  if (cond.inCheck !== undefined && game.inCheck() !== cond.inCheck) return false;
  if (cond.all && !cond.all.every(sub => conditionHolds(sub, game, moves))) return false;
  if (cond.any && !cond.any.some(sub => conditionHolds(sub, game, moves))) return false;
  if (cond.not && conditionHolds(cond.not, game, moves)) return false;
  return true;
}

type IndexedExample = { rule: RepertoireRule; section: RuleSection; example: RuleExample };
const exampleIndexCache = new WeakMap<SideRuleset, Map<string, IndexedExample[]>>();

/** `positionKey -> examples` once per ruleset so repeated audits are O(1) lookups. */
function exampleIndexFor(ruleset: SideRuleset): Map<string, IndexedExample[]> {
  const cached = exampleIndexCache.get(ruleset);
  if (cached) return cached;
  const index = new Map<string, IndexedExample[]>();
  for (const section of ruleset.sections) {
    for (const rule of section.rules) {
      for (const example of rule.examples) {
        const probe = new Chess();
        try {
          for (let i = 0; i < example.decisionPly; i++) probe.move(example.moves[i]);
        } catch {
          continue;
        }
        const key = positionKey(probe.fen());
        const bucket = index.get(key);
        const entry = { rule, section, example };
        if (bucket) bucket.push(entry);
        else index.set(key, [entry]);
      }
    }
  }
  exampleIndexCache.set(ruleset, index);
  return index;
}

/** The first case whose condition holds, resolved to legal moves; null when none applies. */
function firstCase(
  cases: readonly MatchCase[],
  game: Chess,
  moves: readonly string[],
): { rec: string; avoid?: string; reason?: string } | null {
  for (const item of cases) {
    if (!conditionHolds(item.when, game, moves)) continue;
    // Like an if/else-if chain: the first applicable case decides, even if its move is illegal.
    const rec = asList(item.play)
      .map(san => legalSan(game, san))
      .find(Boolean);
    if (!rec) return null;
    const last = moves.at(-1) ?? '';
    return {
      rec,
      avoid: legalSan(game, item.avoid),
      reason: item.reason?.replaceAll('{last}', last),
    };
  }
  return null;
}

/**
 * Matches the position reached via `moves` against a ruleset: exact example positions
 * first (transposition-aware), then structural `match` detectors. Detectors only run when
 * it is the ruleset side's turn. Each rule appears at most once.
 */
export function matchRulesForPosition(ruleset: SideRuleset, moves: readonly string[]): RuleMatch[] {
  if (!ruleset.sections.length) return [];
  const game = new Chess();
  try {
    for (const san of moves) game.move(san);
  } catch {
    return [];
  }
  const matches: RuleMatch[] = [];
  const seen = new Set<string>();

  for (const { rule, section, example } of exampleIndexFor(ruleset).get(positionKey(game.fen())) ??
    []) {
    if (seen.has(rule.id)) continue;
    seen.add(rule.id);
    matches.push({
      rule,
      section,
      recommendedMove: legalSan(game, example.moves[example.decisionPly]),
      avoidMove: legalSan(game, example.avoid),
      example,
      via: 'example',
      reason: example.note ?? rule.summary,
    });
  }

  const sideToMove = game.turn() === 'w' ? 'white' : 'black';
  if (sideToMove !== ruleset.side) return matches;
  for (const section of ruleset.sections) {
    for (const rule of section.rules) {
      if (!rule.match?.length || seen.has(rule.id)) continue;
      const hit = firstCase(rule.match, game, moves);
      if (!hit) continue;
      seen.add(rule.id);
      matches.push({
        rule,
        section,
        recommendedMove: hit.rec,
        avoidMove: hit.avoid,
        via: 'detector',
        reason: hit.reason ?? rule.summary,
      });
    }
  }
  return matches;
}

/** Collects every quiz-enabled rule example into an ordered quiz deck. */
export function buildRuleQuiz(ruleset: SideRuleset): RuleQuizItem[] {
  const items: RuleQuizItem[] = [];
  for (const section of ruleset.sections) {
    for (const rule of section.rules) {
      for (const example of rule.examples) {
        if (!example.quiz) continue;
        const primary = example.moves[example.decisionPly];
        if (!primary) continue;
        items.push({
          id: example.id,
          rule,
          section,
          example,
          prompt: example.quizPrompt ?? `${rule.trigger} — play your rule move.`,
          acceptedMoves: example.quizAccept ?? [primary],
        });
      }
    }
  }
  return items;
}

/** Finds a rule (and its section) by id. */
export function findRule(
  ruleset: SideRuleset,
  ruleId: string,
): { rule: RepertoireRule; section: RuleSection } | null {
  for (const section of ruleset.sections) {
    const rule = section.rules.find(item => item.id === ruleId);
    if (rule) return { rule, section };
  }
  return null;
}

const CONDITION_KEYS = new Set([
  'plies',
  'prefix',
  'last',
  'notLast',
  'pieces',
  'absent',
  'empty',
  'legal',
  'playedBefore',
  'inCheck',
  'any',
  'all',
  'not',
]);

function validateCondition(cond: Condition, where: string, problems: string[]) {
  if (!cond || typeof cond !== 'object') {
    problems.push(`${where}: condition must be an object`);
    return;
  }
  for (const key of Object.keys(cond)) {
    if (!CONDITION_KEYS.has(key)) problems.push(`${where}: unknown condition key "${key}"`);
  }
  for (const token of [...(cond.pieces ?? []), ...(cond.absent ?? [])]) {
    if (!PIECE_TOKEN.test(token)) {
      problems.push(`${where}: bad piece token "${token}" (use e.g. "Pc4" white / "pc5" black)`);
    }
  }
  for (const sq of cond.empty ?? []) {
    if (!SQUARE.test(sq)) problems.push(`${where}: bad square "${sq}"`);
  }
  cond.any?.forEach((sub, i) => validateCondition(sub, `${where}.any[${i}]`, problems));
  cond.all?.forEach((sub, i) => validateCondition(sub, `${where}.all[${i}]`, problems));
  if (cond.not) validateCondition(cond.not, `${where}.not`, problems);
}

/** Replays `moves` and reports the first illegal one. */
function replayProblem(moves: readonly string[]): string | null {
  const game = new Chess();
  for (let i = 0; i < moves.length; i++) {
    try {
      game.move(moves[i]);
    } catch {
      return `illegal move ${i + 1} "${moves[i]}" (after ${moves.slice(0, i).join(' ') || 'start'})`;
    }
  }
  return null;
}

/** Structural checks for a ruleset file: unique ids, legal examples, well-formed detectors. */
export function validateRuleset(ruleset: SideRuleset): string[] {
  const problems: string[] = [];
  if (ruleset.side !== 'white' && ruleset.side !== 'black') problems.push('side must be white|black');
  if (!Array.isArray(ruleset.sections)) return [...problems, 'sections must be an array'];
  const ids = new Set<string>();
  const unique = (id: string, what: string) => {
    if (ids.has(id)) problems.push(`duplicate id "${id}" (${what})`);
    ids.add(id);
  };
  for (const section of ruleset.sections) {
    unique(section.id, 'section');
    for (const rule of section.rules) {
      unique(rule.id, 'rule');
      for (const example of rule.examples ?? []) {
        unique(example.id, 'example');
        const where = `rule ${rule.id} example ${example.id}`;
        const bad = replayProblem(example.moves);
        if (bad) problems.push(`${where}: ${bad}`);
        if (example.decisionPly < 0 || example.decisionPly >= example.moves.length) {
          problems.push(`${where}: decisionPly ${example.decisionPly} out of range`);
        } else {
          const mover = example.decisionPly % 2 === 0 ? 'white' : 'black';
          if (mover !== ruleset.side) {
            problems.push(`${where}: decisionPly ${example.decisionPly} is ${mover}'s move`);
          }
        }
      }
      rule.match?.forEach((item, i) => {
        const where = `rule ${rule.id} match[${i}]`;
        if (!item.play || !asList(item.play).length) problems.push(`${where}: missing play`);
        validateCondition(item.when, `${where}.when`, problems);
      });
    }
  }
  for (const item of ruleset.syncChecklist ?? []) {
    unique(item.id, 'sync item');
    const bad = replayProblem(item.moves);
    if (bad) problems.push(`sync ${item.id}: ${bad}`);
  }
  return problems;
}
