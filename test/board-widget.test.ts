import { describe, expect, it } from 'vitest';
import { renderBoardWidget } from '../src/render/board-widget.ts';

describe('board widget', () => {
  it('shows whose move it is, offers blue and red, and carries a working chess.js', () => {
    const { html } = renderBoardWidget({ moves: '1. e4 e5 2. Nf3', title: 'Draw <here>' });
    expect(html).toContain('Black to move');
    expect(html).toContain('Draw &lt;here&gt;');
    expect([...html.matchAll(/data-color="(\w+)"/g)].map(m => m[1])).toEqual(['blue', 'red']);
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    expect(scripts).toHaveLength(2);
    const lib = new Function(`${scripts[0]}\nreturn ChessLib;`)() as {
      Chess: new (fen?: string) => { move(m: string): { san: string } };
    };
    expect(new lib.Chess().move('Nf3').san).toBe('Nf3');
    expect(() => new Function(scripts[1])).not.toThrow(SyntaxError);
  });
});
