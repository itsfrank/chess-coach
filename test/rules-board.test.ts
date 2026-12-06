/** Board payloads from rulebooks: lines that start where the board stands, quizzes that keep their answers. */
import { describe, expect, it } from 'vitest';
import { movesNamedIn, quizCardText, quizSpoilers, ruleBoardLines, ruleQuizBoard } from '../src/rules/board.ts';
import { buildRuleQuiz, findRule } from '../src/rules/match.ts';
import type { RuleQuizItem, SideRuleset } from '../src/rules/schema.ts';
import { listRulesetFiles, loadRuleset } from '../src/rules/store.ts';

const white = loadRuleset('white-catalan');

describe('ruleBoardLines', () => {
  const rule = findRule(white, 'trig-bg4')!.rule;

  it('replays from move 1 without a board position and reports the shared opening', () => {
    const { lines, skipped, shared } = ruleBoardLines([rule]);
    expect(skipped).toEqual([]);
    expect(lines.length).toBe(rule.examples.length);
    for (const [i, line] of lines.entries()) {
      expect(line.from).toBe('start');
      expect(line.moves).toEqual(rule.examples[i].moves);
    }
    expect(shared).toEqual(['d4', 'd5', 'c4', 'c6', 'Nf3']);
  });

  it('keeps every rule move in the line when trimming to the shared opening', () => {
    const { lines } = ruleBoardLines([rule], ['d4', 'd5', 'c4', 'c6', 'Nf3']);
    expect(lines.length).toBe(rule.examples.length);
    for (const [i, line] of lines.entries()) {
      const example = rule.examples[i];
      expect(line.from).toBe('current');
      expect(line.moves).toEqual(example.moves.slice(5));
      expect(line.moves).toContain(example.moves[example.decisionPly]);
    }
  });

  it('finds the board position by transposition and leaves out lines that never reach it', () => {
    // 1. Nf3 d5 2. d4 c6 3. c4 Nf6 reaches the Slav position of the second example by another order.
    const { lines, skipped } = ruleBoardLines([rule], ['Nf3', 'd5', 'd4', 'c6', 'c4', 'Nf6']);
    expect(lines.map(line => line.id)).toEqual(['trig-bg4-slav4']);
    expect(lines[0].moves).toEqual(['g3', 'Bg4', 'Ne5', 'Bf5', 'cxd5']);
    expect(skipped).toEqual(['trig-bg4-slav3']);
  });

  it('returns no lines from a position no example reaches', () => {
    expect(ruleBoardLines([rule], ['e4']).lines).toEqual([]);
  });
});

describe('movesNamedIn', () => {
  it('recognises a move however it is written in prose', () => {
    expect(movesNamedIn('4…Bg7 or 4…e6?', ['Bg7'])).toEqual(['Bg7']);
    expect(movesNamedIn('punish with Nxe4!', ['Nxe4+'])).toEqual(['Nxe4+']);
    expect(movesNamedIn('…Nf6 vs …Ne7', ['Nge7'])).toEqual(['Nge7']);
    expect(movesNamedIn('8…O-O or 8…h6?', ['O-O'])).toEqual(['O-O']);
    expect(movesNamedIn('4. e3 or 4. g3?', ['e3'])).toEqual(['e3']);
  });

  it('does not mistake a different move for the answer', () => {
    expect(movesNamedIn('after 4. cxd5 exd5', ['d5'])).toEqual([]);
    expect(movesNamedIn('White castles O-O-O', ['O-O'])).toEqual([]);
    expect(movesNamedIn('2. Nf3 Nc6 3. c3 Nf6 4. d4', ['cxd4'])).toEqual([]);
    expect(movesNamedIn('Where does the g8-knight go?', ['Nf6'])).toEqual([]);
  });
});

describe('quiz cards', () => {
  const item = (prompt: string, trigger: string): RuleQuizItem => {
    const example = { id: 'x', label: 'x', moves: ['e4', 'c5', 'Bc4', 'e6'], decisionPly: 3, quiz: true, quizPrompt: prompt };
    const rule = { id: 'r', trigger, action: '…e6', summary: 's', examples: [example] } as RuleQuizItem['rule'];
    return { id: 'x', rule, section: { id: 'sec', rules: [rule] } as RuleQuizItem['section'], example, prompt, acceptedMoves: ['e6'] };
  };

  it('replaces a prompt that names the answer and drops a hint that does', () => {
    const text = quizCardText(item('2. Bc4: 2…e6 or 2…Nc6?', 'Bc4 → …e6'));
    expect(text.promptNamed).toEqual(['e6']);
    expect(text.prompt).toBe('After 1. e4 c5 2. Bc4: your move.');
    expect(text.hints).toEqual([]);
  });

  it('keeps a clean prompt and uses the trigger as the hint', () => {
    const text = quizCardText(item('The Bowdler. Your move 2?', 'White plays Bc4'));
    expect(text.promptNamed).toEqual([]);
    expect(text.prompt).toBe('The Bowdler. Your move 2?');
    expect(text.hints).toEqual(['White plays Bc4']);
  });

  it('drops a hint that only repeats the prompt', () => {
    expect(quizCardText(item('White plays Bc4. Your move?', 'White plays Bc4')).hints).toEqual([]);
  });

  it('reports spoiling prompts for `rules validate`', () => {
    const spoiled = item('2…e6 or 2…Nc6?', 'White plays Bc4');
    const ruleset = { side: 'black', sections: [spoiled.section] } as SideRuleset;
    expect(quizSpoilers(ruleset)).toEqual(['rule r example x: quiz prompt names the answer (e6); reword quizPrompt']);
  });

  it('never shows an answer before the attempt, in any rulebook', () => {
    for (const { id } of listRulesetFiles()) {
      const ruleset = loadRuleset(id);
      // The shipped rulebooks should need no rescue: their authored prompts are clean.
      expect(quizSpoilers(ruleset), id).toEqual([]);
      const deck = buildRuleQuiz(ruleset);
      const { payload, replaced } = ruleQuizBoard(ruleset.name, deck);
      expect(replaced, id).toEqual([]);
      expect(payload.quizzes.length).toBe(deck.length);
      for (const [i, quiz] of payload.quizzes.entries()) {
        const step = quiz.steps[0];
        const shown = [quiz.prompt, ...(step.hints ?? [])].join(' | ');
        expect(movesNamedIn(shown, deck[i].acceptedMoves), `${id} ${deck[i].id}: ${shown}`).toEqual([]);
      }
    }
  });
});
