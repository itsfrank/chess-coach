/**
 * Payloads for a shared board session (chess.frk.gg `POST /api/sessions/:id/state`) built from
 * rulebooks: sidebar `lines` for rule examples and `quizzes` for a quiz deck.
 *
 * Two properties of the board shape this file. A sidebar line draws one arrow per move when
 * hovered, so a line should start where the board stands rather than at move 1. And everything
 * in a quiz card is visible before the user answers, so its text must not name the answer.
 */
import { Chess } from 'chess.js';
import { numbered } from '../core/position.ts';
import { positionKey } from '../core/repertoire.ts';
import { buildRuleQuiz } from './match.ts';
import type { RepertoireRule, RuleQuizItem, SideRuleset } from './schema.ts';

export type RuleBoardLine = {
  id: string;
  label: string;
  note: string;
  /** `current` continues from the board's position; `start` replays from move 1. */
  from: 'start' | 'current';
  moves: string[];
};

export type RuleBoardLines = {
  lines: RuleBoardLine[];
  /** Example ids left out because they never reach the `from` position, or end on it. */
  skipped: string[];
  /** The moves every example begins with, stopping before the earliest rule move. */
  shared: string[];
};

/** How many of `moves` it takes to reach the position `key`, or null if the line never does. */
function pliesTo(moves: readonly string[], key: string): number | null {
  const game = new Chess();
  if (positionKey(game.fen()) === key) return 0;
  for (let i = 0; i < moves.length; i++) {
    try {
      game.move(moves[i]);
    } catch {
      return null;
    }
    if (positionKey(game.fen()) === key) return i + 1;
  }
  return null;
}

/**
 * Sidebar lines for the examples of `rules`.
 *
 * With `from` (the moves on the board), each example that reaches that position, by any move
 * order, becomes a `from: "current"` line holding only what comes after it. Without `from`
 * the lines replay from move 1, and `shared` says where the board could stand to shorten them.
 */
export function ruleBoardLines(rules: readonly RepertoireRule[], from?: readonly string[]): RuleBoardLines {
  const examples = rules.flatMap(rule => rule.examples.map(example => ({ rule, example })));
  let shared: string[] = [];
  if (examples.length) {
    const first = examples[0].example.moves;
    let length = Math.min(...examples.map(({ example }) => example.decisionPly));
    for (const { example } of examples) {
      let same = 0;
      while (same < length && example.moves[same] === first[same]) same++;
      length = same;
    }
    shared = first.slice(0, length);
  }

  let key: string | null = null;
  if (from) {
    const game = new Chess();
    for (const san of from) game.move(san);
    key = positionKey(game.fen());
  }

  const lines: RuleBoardLine[] = [];
  const skipped: string[] = [];
  for (const { rule, example } of examples) {
    const start = key === null ? 0 : pliesTo(example.moves, key);
    if (start === null || start >= example.moves.length) {
      skipped.push(example.id);
      continue;
    }
    lines.push({
      id: example.id,
      label: example.label,
      note: example.note ?? rule.summary,
      from: key === null ? 'start' : 'current',
      moves: example.moves.slice(start),
    });
  }
  return { lines, skipped, shared };
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A pattern for `san` as it would be written in prose, tolerant of disambiguation and capture marks. */
function sanPattern(san: string): RegExp {
  const bare = san.replace(/[+#!?]/g, '');
  const piece = bare.match(/^([KQRBN])[a-h]?[1-8]?x?([a-h][1-8])$/);
  // Castling must not match inside O-O-O, and `d5` must not match inside `cxd5` or `Nd5`.
  const body = piece ? `${piece[1]}[a-h]?[1-8]?x?${piece[2]}` : escapeRegExp(bare);
  return new RegExp(`(?<![A-Za-z0-9-])${body}(?![A-Za-z0-9-])`);
}

/** The moves in `sans` that `text` names outright. */
export function movesNamedIn(text: string, sans: readonly string[]): string[] {
  return sans.filter(san => sanPattern(san).test(text));
}

export type QuizCardText = {
  /** The prompt to show: the authored one, or a neutral one when the authored prompt names an answer. */
  prompt: string;
  /** Hints that don't name an answer and don't repeat the prompt. May be empty. */
  hints: string[];
  /** Accepted moves the authored prompt named. Non-empty means `prompt` was replaced. */
  promptNamed: string[];
};

/** What the user may see of a quiz item before they answer. */
export function quizCardText(item: RuleQuizItem): QuizCardText {
  const lead = item.example.moves.slice(0, item.example.decisionPly);
  const promptNamed = movesNamedIn(item.prompt, item.acceptedMoves);
  const prompt = !promptNamed.length
    ? item.prompt
    : lead.length
      ? `After ${numbered(lead)}: your move.`
      : 'Your first move.';
  const trigger = item.rule.trigger;
  const usable = !movesNamedIn(trigger, item.acceptedMoves).length && !prompt.includes(trigger);
  return { prompt, hints: usable ? [trigger] : [], promptNamed };
}

/** Quiz prompts in `ruleset` that name their own answer, as messages for `rules validate`. */
export function quizSpoilers(ruleset: SideRuleset): string[] {
  return buildRuleQuiz(ruleset).flatMap(item => {
    const named = movesNamedIn(item.prompt, item.acceptedMoves);
    if (!named.length) return [];
    const fix = item.example.quizPrompt ? 'reword quizPrompt' : 'add a quizPrompt (the rule trigger names it)';
    return [`rule ${item.rule.id} example ${item.id}: quiz prompt names the answer (${named.join(', ')}); ${fix}`];
  });
}

/**
 * A `{ quizTitle, quizzes }` payload for a quiz deck. Prompts and hints go through
 * `quizCardText`, so no card shows its answer before the attempt. `replaced` lists the ids
 * whose authored prompt had to be swapped for a neutral one.
 */
export function ruleQuizBoard(title: string, deck: readonly RuleQuizItem[]) {
  const replaced: string[] = [];
  const quizzes = deck.map(item => {
    const text = quizCardText(item);
    if (text.promptNamed.length) replaced.push(item.id);
    return {
      prompt: text.prompt,
      moves: item.example.moves.slice(0, item.example.decisionPly),
      steps: [
        {
          answers: [
            ...item.acceptedMoves.map(san => ({ san, verdict: 'correct', feedback: item.example.note ?? item.rule.summary })),
            ...(item.example.avoid ? [{ san: item.example.avoid, verdict: 'wrong', feedback: `Rule ${item.rule.id}: ${item.rule.action}` }] : []),
          ],
          ...(text.hints.length ? { hints: text.hints } : {}),
        },
      ],
      solutionNote: `${item.rule.trigger} → ${item.rule.action}: ${item.rule.summary}`,
    };
  });
  return { payload: { quizTitle: title, quizzes }, replaced };
}
