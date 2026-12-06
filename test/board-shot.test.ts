import { describe, expect, it } from 'vitest';
import {
  parseEval,
  parseMovesString,
  renderBoardHtml,
  renderBoardSvg,
  resolveBoard,
} from '../src/render/board-render.ts';

describe('board-render', () => {
  it('parses PGN fragments with numbers, comments, variations, NAGs, and results', () => {
    const pgn = `[Event "Test"]
      1. d4 Nf6 (1... d5 2. c4 (2. Nf3 e6)) 2. Nf3! g6 {KID} 3. c4 Bg7 4. g3 d6 $1 5. Bg2 O-O 6. O-O c5 1-0`;
    expect(parseMovesString(pgn)).toEqual([
      'd4',
      'Nf6',
      'Nf3',
      'g6',
      'c4',
      'Bg7',
      'g3',
      'd6',
      'Bg2',
      'O-O',
      'O-O',
      'c5',
    ]);
  });

  it('resolves SAN arrows, UCI arrows, styles, and labels containing colons', () => {
    const resolved = resolveBoard({
      moves: '1. d4 Nf6 2. Nf3 g6 3. c4 Bg7 4. g3 d6 5. Bg2 O-O 6. O-O c5',
      arrows: [
        'Nc3:red:Remove: 7. Nc3 (+0.37)',
        '7. d5:green:Replace: 7. d5 (+0.40)',
        'c8->b7:blue/dashed:Pressure',
      ],
    });
    expect(resolved.turn).toBe('white');
    expect(resolved.lastMove).toEqual({ from: 'c7', to: 'c5' });
    expect(resolved.arrows).toEqual([
      {
        from: 'b1',
        to: 'c3',
        color: '#e03e4b',
        label: 'Remove: 7. Nc3 (+0.37)',
        style: 'solid',
      },
      {
        from: 'd4',
        to: 'd5',
        color: '#22b14c',
        label: 'Replace: 7. d5 (+0.40)',
        style: 'solid',
      },
      {
        from: 'c8',
        to: 'b7',
        color: '#60a5fa',
        label: 'Pressure',
        style: 'dashed',
      },
    ]);
  });

  it('draws a line as numbered arrows in side colours', () => {
    const { arrows } = resolveBoard({ moves: '1. e4 e5', line: 'Nf3 Nc6 Bb5::Ruy Lopez' });
    expect(arrows.map(a => [a.from, a.to, a.color, a.step, a.label])).toEqual([
      ['g1', 'f3', '#3b82f6', '1', 'Ruy Lopez'],
      ['b8', 'c6', '#ea580c', '2', undefined],
      ['f1', 'b5', '#3b82f6', '3', undefined],
    ]);
  });

  it('draws a plan as one side moving consecutively, inferring the side', () => {
    const ruy = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8 10. d4 Nbd7';
    const white = resolveBoard({ moves: ruy, plan: 'Nbd2 Nf1 Ng3:purple/dashed:Reroute' }).arrows;
    expect(white.map(a => `${a.from}${a.to}${a.step}`)).toEqual(['b1d21', 'd2f12', 'f1g33']);
    expect(white.every(a => a.color === '#c084fc' && a.style === 'dashed')).toBe(true);
    // Not White's turn and not playable by Black: falls back to White.
    const other = resolveBoard({ moves: `${ruy} 11. Nbd2`, plan: 'Nf1 Ng3' }).arrows;
    expect(other.map(a => a.color)).toEqual(['#3b82f6', '#3b82f6']);
    // A "12..." move number forces Black.
    const black = resolveBoard({ moves: ruy, plan: '10... Bb7 Re8 Bf8' }).arrows;
    expect(black.map(a => [a.from, a.to, a.color])).toEqual([
      ['c8', 'b7', '#ea580c'],
      ['f8', 'e8', '#ea580c'],
      ['e7', 'f8', '#ea580c'],
    ]);
    expect(() => resolveBoard({ plan: { moves: 'Nf3 Ng5', side: 'black' } })).toThrow(/not playable by black/);
  });

  it('numbers single arrows on request and fans reversed arrows apart', () => {
    const { arrows } = resolveBoard({ arrows: [{ san: 'e4', step: 1 }], line: { moves: 'e4 e5', numbers: false } });
    expect(arrows.map(a => a.step)).toEqual(['1', undefined, undefined]);
    const svg = renderBoardSvg({ moves: '1. e4 e5', line: 'Nf3 Nf6 Ng1' }).svg;
    expect(svg).toContain('>3</text>');
    const lines = [...svg.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)"/g)].map(m => `${m[1]},${m[2]}`);
    // Nf3 and Ng1 cover the same squares in opposite directions: they must not start on one track.
    expect(new Set(lines).size).toBe(3);
  });

  it('resolves multi-square highlights and auto-colored badges', () => {
    const resolved = resolveBoard({
      moves: 'd4 d5 c4 c6 Nf3 Bg4',
      highlights: ['d5,e5:blue:Center'],
      badges: ['g4:?!'],
      lastMove: false,
    });
    expect(resolved.lastMove).toBeNull();
    expect(resolved.highlights).toEqual([
      { square: 'd5', color: '#60a5fa', label: 'Center' },
      { square: 'e5', color: '#60a5fa', label: undefined },
    ]);
    expect(resolved.badges).toEqual([{ square: 'g4', glyph: '?!', color: '#f5dc50' }]);
  });

  it('parses centipawn and mate eval scores', () => {
    expect(parseEval('+0.86').label).toBe('+0.86');
    expect(parseEval('+0.86').whitePct).toBeGreaterThan(50);
    expect(parseEval(-1.5).label).toBe('-1.50');
    expect(parseEval(-1.5).whitePct).toBeLessThan(50);
    expect(parseEval('M3')).toEqual({ label: 'M3', whitePct: 100 });
    expect(parseEval('-m2')).toEqual({ label: '-M2', whitePct: 0 });
    expect(() => parseEval('not-an-eval')).toThrow(/Invalid eval/);
  });

  it('throws clear errors for illegal moves or unknown colors', () => {
    expect(() => resolveBoard({ moves: 'e4 e5 Qh9' })).toThrow(/Illegal move "Qh9"/);
    expect(() => resolveBoard({ moves: 'e4', arrows: ['e5:notacolor'] })).toThrow(/Unknown color/);
  });

  it('renders escaped HTML and suppresses duplicate "to move" pill', () => {
    const { html, resolved } = renderBoardHtml({
      moves: 'e4 c5',
      title: 'Sicilian <Test> — White to move',
      arrows: [{ san: 'Nf3', color: 'green', label: '2. Nf3 <main>' }],
      eval: '+0.20',
    });
    expect(resolved.showTurn).toBe(false);
    expect(html).toContain('Sicilian &lt;Test&gt; — White to move');
    expect(html).toContain('2. Nf3 &lt;main&gt;');
    expect(html).not.toContain('<span class="turn-pill">');
  });

  it('renders standalone SVG with pieces and arrows', () => {
    const { svg } = renderBoardSvg({
      moves: 'e4 e5',
      arrows: ['Nf3:green'],
      flip: true,
    });
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain('viewBox="0 0 800 800"');
    expect(svg).toContain('polygon points=');
  });
});
