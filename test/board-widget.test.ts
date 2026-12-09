import { describe, expect, it } from 'vitest';
import { renderBoardEditor } from '../src/render/board-editor.ts';
import { readQuizDeck, renderQuizWidget } from '../src/render/board-quiz.ts';
import { renderBoardWidget } from '../src/render/board-widget.ts';

const scriptsOf = (html: string) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

type Kit = { nameArrows(fen: string, arrows: { from: string; to: string }[], numbered: boolean): string[] };
const kitOf = (scripts: string[]) => new Function(`${scripts[0]}\n${scripts[1]}\nreturn Kit;`)() as Kit;

describe('board widget', () => {
  it('shows whose move it is, offers blue and red, and carries a working chess.js', () => {
    const { html } = renderBoardWidget({ moves: '1. e4 e5 2. Nf3', title: 'Draw <here>' });
    expect(html).toContain('Black to move');
    expect(html).toContain('Draw &lt;here&gt;');
    expect([...html.matchAll(/data-color="(\w+)"/g)].map(m => m[1])).toEqual(['blue', 'red']);
    const scripts = scriptsOf(html);
    expect(scripts).toHaveLength(3);
    const lib = new Function(`${scripts[0]}\nreturn ChessLib;`)() as {
      Chess: new (fen?: string) => { move(m: string): { san: string } };
    };
    expect(new lib.Chess().move('Nf3').san).toBe('Nf3');
    expect(() => new Function(scripts[2])).not.toThrow(SyntaxError);
  });

  it('names arrows as moves for either side, in draw order when numbered', () => {
    const kit = kitOf(scriptsOf(renderBoardWidget({}).html));
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const line = [{ from: 'e2', to: 'e4' }, { from: 'e7', to: 'e5' }, { from: 'f1', to: 'c4' }];
    expect(kit.nameArrows(start, line, true)).toEqual(['White e4', 'Black e5', 'White Bc4']);
    expect(kit.nameArrows(start, [{ from: 'd1', to: 'd5' }], false)[0]).toMatch(/White queen's line .*through d2/);
  });
});

describe('position editor', () => {
  it('ships the pieces, the shared kit and the spec arrows', () => {
    const { html, resolved } = renderBoardEditor({ moves: '1. d4', arrows: ['d7d5:red'], title: 'Set <up>' });
    expect(resolved.turn).toBe('black');
    expect(html).toContain('Set &lt;up&gt;');
    expect([...html.matchAll(/<symbol id="pc-(\w\w)"/g)].map(m => m[1]).sort()).toHaveLength(12);
    expect(html).toContain('"items":[{"kind":"arrow","from":"d7","to":"d5","color":"red"}]');
    const scripts = scriptsOf(html);
    expect(scripts).toHaveLength(3);
    expect(kitOf(scripts).nameArrows(resolved.fen, [{ from: 'd7', to: 'd5' }], true)).toEqual(['Black d5']);
    expect(() => new Function(scripts[2])).not.toThrow(SyntaxError);
    // The client code lives in template strings, where a backslash escape would be silently eaten.
    expect(scripts[2].replace(/const D = .*;/, '')).not.toMatch(/\\/);
  });
});

describe('quiz widget', () => {
  const dataOf = (html: string) =>
    JSON.parse(/const D = (.*);/.exec(scriptsOf(html)[2])![1]) as {
      title: string;
      quizzes: { baseFen: string; flipped: boolean; steps: { fen: string; main: string; answers: { san: string; verdict: string; reply?: string }[] }[] }[];
    };

  it('reads the board quizzes payload, solution shorthand and explicit steps', () => {
    const deck = readQuizDeck({
      quizTitle: 'Deck',
      quizzes: [
        { prompt: 'Black to play.', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5'], solution: ['b5', 'cxb5', 'a6'] },
        {
          prompt: 'Win material.',
          moves: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4',
          steps: [{ answers: [{ san: 'Nxe5', verdict: 'wrong' }, { san: 'f3d4', reply: 'exd4' }] }, { answers: [{ san: 'c3' }] }],
        },
      ],
    });
    const { html, quizzes } = renderQuizWidget(deck);
    expect(quizzes).toBe(2);
    const data = dataOf(html);
    expect(data.title).toBe('Deck');
    const [benko, trap] = data.quizzes;
    expect(benko.flipped).toBe(true);
    expect(benko.steps.map(s => s.main)).toEqual(['b5', 'a6']);
    expect(benko.steps[0].answers[0]).toMatchObject({ san: 'b5', verdict: 'correct', reply: 'cxb5' });
    expect(trap.flipped).toBe(false);
    expect(trap.steps[0].answers.map(a => a.san)).toEqual(['Nxe5', 'Nxd4']);
    expect(trap.steps[1].fen).toMatch(/^r1bqkbnr\/pppp1ppp\/8\/8\/2BpP3\/8\/PPPP1PPP\/RNBQK2R w/);
    const scripts = scriptsOf(html);
    expect(() => new Function(scripts[2])).not.toThrow(SyntaxError);
    expect(scripts[2].replace(/const D = .*;/, '')).not.toMatch(/\\/);
  });

  it('carries drawings and colour-coded text on notes, and refuses bad ones', () => {
    const quiz = {
      prompt: 'Is Nxe5 safe?',
      moves: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4',
      steps: [
        {
          answers: [
            { san: 'Nxe5', verdict: 'wrong' as const, feedback: '{red:Qg5} forks {orange:e5} and g2.', arrows: ['d8g5:red', 'g5-e5:orange'], highlights: ['e5,g2'] },
            { san: 'Nxd4' },
          ],
        },
      ],
      solutionNote: 'Then {blue:castle}.',
      solutionArrows: ['e1g1:blue'],
    };
    const { html } = renderQuizWidget(readQuizDeck(quiz));
    const data = JSON.parse(/const D = (.*);/.exec(scriptsOf(html)[2])![1]);
    const wrong = data.quizzes[0].steps[0].answers[0];
    expect(wrong.feedback).toBe('Qg5 forks e5 and g2.');
    expect(wrong.parts).toEqual([{ t: 'Qg5', c: 'red' }, { t: ' forks ' }, { t: 'e5', c: 'orange' }, { t: ' and g2.' }]);
    expect(wrong.draw).toEqual([
      { kind: 'arrow', from: 'd8', to: 'g5', color: 'red' },
      { kind: 'arrow', from: 'g5', to: 'e5', color: 'orange' },
      { kind: 'square', sq: 'e5', color: 'yellow' },
      { kind: 'square', sq: 'g2', color: 'yellow' },
    ]);
    expect(data.quizzes[0].solutionDraw).toEqual([{ kind: 'arrow', from: 'e1', to: 'g1', color: 'blue' }]);
    expect(Object.keys(data.colors)).toEqual(expect.arrayContaining(['red', 'orange', 'yellow', 'blue']));
    const bad = (extra: object) => () => renderQuizWidget(readQuizDeck({ ...quiz, steps: [{ answers: [{ san: 'Nxd4', ...extra }] }] }));
    expect(bad({ arrows: ['Nf3:red'] })).toThrow(/arrow "Nf3:red" should be like/);
    expect(bad({ feedback: '{mauve:x}' })).toThrow(/unknown colour "mauve"/);
  });

  it('refuses an illegal answer or a step without a correct one', () => {
    expect(() => renderQuizWidget(readQuizDeck({ prompt: 'x', solution: ['e5'] }))).toThrow(/Quiz 1, step 1, answer: "e5" is not legal/);
    expect(() => renderQuizWidget(readQuizDeck([{ prompt: 'x', steps: [{ answers: [{ san: 'e4', verdict: 'wrong' }] }] }]))).toThrow(
      /no correct answer/,
    );
  });
});
