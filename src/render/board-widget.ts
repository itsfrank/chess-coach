/**
 * Interactive board widget: the `shot` board as a self-contained HTML page on which the user
 * draws arrows (drag) and square highlights (tap), then copies them as text to paste back into
 * the chat. Made for T3 Code's `html_render`; also works as a standalone file in a browser.
 *
 * Arrows are not limited to the side to move (a user may draw the opponent's threats). The
 * page carries chess.js so every arrow is named as a move by the piece on its start square;
 * numbered arrows replay as a sequence, so later arrows are named after earlier ones.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { renderBoardSvg, resolveColor, type BoardSpec, type ResolvedBoard } from './board-render.ts';

/** Colours offered in the widget's palette (first is the default). */
const WIDGET_COLORS = ['blue', 'red'] as const;

let chessSource: string | undefined;

/** chess.js as a plain script that defines `ChessLib.Chess` (the page has no module loader). */
function inlineChessJs(): string {
  if (!chessSource) {
    const pkg = createRequire(import.meta.url).resolve('chess.js/package.json');
    const esm = fs.readFileSync(path.join(path.dirname(pkg), 'dist/esm/chess.js'), 'utf8');
    const body = esm
      .replace(/^export \{[^}]*\};?\s*$/m, '')
      .replace(/^\/\/# sourceMappingURL=.*$/m, '')
      .replaceAll('</script', '<\\/script');
    chessSource = `const ChessLib = (() => {\n${body}\nreturn { Chess };\n})();`;
  }
  return chessSource;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function renderBoardWidget(spec: BoardSpec): { html: string; resolved: ResolvedBoard } {
  const { svg, resolved } = renderBoardSvg(spec);
  const boardSvg = svg.replace(/ width="\d+" height="\d+"/, ' class="board-svg"');
  const colors = Object.fromEntries(WIDGET_COLORS.map(name => [name, resolveColor(name, true)!]));
  const data = { fen: resolved.fen, flipped: resolved.flipped, title: resolved.title ?? '', colors };
  const json = JSON.stringify(data).replaceAll('<', '\\u003c');
  const turn = resolved.turn === 'white' ? 'White' : 'Black';
  const title = resolved.title ? `<div class="cc-title">${escapeHtml(resolved.title)}</div>` : '<div></div>';
  const subtitle = resolved.subtitle
    ? `<div class="cc-sub">${escapeHtml(resolved.subtitle)}</div>`
    : '';
  const swatches = WIDGET_COLORS.map(
    (name, i) =>
      `<button class="cc-swatch${i === 0 ? ' on' : ''}" data-color="${name}" style="--c:${colors[name]}" title="${name}" aria-label="${name}"></button>`,
  ).join('');

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  .cc { max-width: 520px; font-family: var(--font-sans, -apple-system, system-ui, sans-serif);
        color: var(--foreground, #f3efe6); display: flex; flex-direction: column; gap: 8px; }
  .cc-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .cc-title { font-weight: 700; font-size: 15px; }
  .cc-sub { font-size: 12.5px; color: var(--muted-foreground, #aba190); }
  .cc-turn { flex-shrink: 0; display: inline-flex; align-items: center; gap: 6px; font-size: 12px;
             font-weight: 600; padding: 2px 9px; border-radius: 999px;
             border: 1px solid var(--border, #3a342a); color: var(--muted-foreground, #cfc6b4); }
  .cc-dot { width: 9px; height: 9px; border-radius: 50%; border: 1px solid #6b6152; }
  .cc-dot.white { background: #f3efe6; } .cc-dot.black { background: #1c1a17; }
  .cc-board { position: relative; width: 100%; aspect-ratio: 1; border-radius: 8px; overflow: hidden;
              user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
              touch-action: none; cursor: crosshair; }
  .cc-board svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .cc-bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .cc-swatch { width: 26px; height: 26px; border-radius: 50%; background: var(--c); cursor: pointer;
               border: 2px solid transparent; outline: none; padding: 0; }
  .cc-swatch.on { border-color: var(--foreground, #fff); box-shadow: 0 0 0 2px var(--background, #171614) inset; }
  .cc-btn { font: inherit; font-size: 12.5px; padding: 4px 10px; border-radius: var(--radius, 6px);
            border: 1px solid var(--border, #3a342a); background: var(--secondary, #25221d);
            color: var(--secondary-foreground, var(--foreground, #f3efe6)); cursor: pointer; }
  .cc-btn.on { border-color: var(--primary, #60a5fa); color: var(--primary, #60a5fa); }
  .cc-btn.primary { background: var(--primary, #60a5fa); color: var(--primary-foreground, #111);
                    border-color: transparent; font-weight: 600; margin-left: auto; }
  .cc-out { width: 100%; box-sizing: border-box; font-family: var(--font-mono, ui-monospace, monospace);
            font-size: 11.5px; line-height: 1.4; resize: none; border-radius: var(--radius, 6px);
            border: 1px solid var(--border, #3a342a); background: var(--code-background, #1e1c19);
            color: var(--foreground, #f3efe6); padding: 8px; }
  /* Kept off-screen for the execCommand copy fallback; shown only if every copy route fails. */
  .cc-out.hidden { position: fixed; left: -9999px; top: 0; }
  .cc-hint { font-size: 11.5px; color: var(--muted-foreground, #aba190); }
</style>
</head>
<body>
<div class="cc">
  <div class="cc-head">${title}<span class="cc-turn"><span class="cc-dot ${resolved.turn}"></span>${turn} to move</span></div>
  ${subtitle}
  <div class="cc-board" id="board">${boardSvg}<svg id="ink" viewBox="0 0 800 800" xmlns="http://www.w3.org/2000/svg"></svg></div>
  <div class="cc-bar">
    ${swatches}
    <button class="cc-btn on" id="num" title="Number arrows in the order you draw them">1 2 3</button>
    <button class="cc-btn" id="undo">Undo</button>
    <button class="cc-btn" id="clear">Clear</button>
    <button class="cc-btn primary" id="copy">Copy</button>
  </div>
  <div class="cc-hint" id="hint"></div>
  <textarea class="cc-out hidden" id="out" rows="4" readonly></textarea>
</div>
<script>${inlineChessJs()}</script>
<script>
(() => {
  const D = ${json};
  const { Chess } = ChessLib;
  const ink = document.getElementById('ink');
  const board = document.getElementById('board');
  const out = document.getElementById('out');
  const hint = document.getElementById('hint');
  const NS = 'http://www.w3.org/2000/svg';
  const SIDE = { w: 'White', b: 'Black' };
  const PIECE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
  const who = p => SIDE[p.color] + ' ' + PIECE[p.type];

  /** For an arrow that isn't a move but follows a rank, file or diagonal: what stands on the line. */
  function lineOf(board, from, to) {
    const df = to.charCodeAt(0) - from.charCodeAt(0), dr = Number(to[1]) - Number(from[1]);
    const straight = df === 0 || dr === 0, diagonal = Math.abs(df) === Math.abs(dr);
    const type = board.get(from).type;
    if (!((straight && (type === 'r' || type === 'q')) || (diagonal && (type === 'b' || type === 'q')))) return null;
    const n = Math.max(Math.abs(df), Math.abs(dr)), through = [];
    for (let i = 1; i < n; i++) {
      const sq = String.fromCharCode(from.charCodeAt(0) + Math.sign(df) * i) + (Number(from[1]) + Math.sign(dr) * i);
      const p = board.get(sq);
      if (p) through.push(sq + ' (' + who(p) + ')');
    }
    const target = board.get(to);
    const parts = [];
    if (through.length) parts.push('through ' + through.join(', '));
    if (target) parts.push('ends on ' + to + ' (' + who(target) + ')');
    return parts.length ? ': ' + parts.join('; ') : '';
  }
  let color = Object.keys(D.colors)[0];
  let numbered = true;
  let items = []; // { kind: 'arrow', from, to, color, step? } | { kind: 'square', sq, color }
  let drag = null;

  const HINT = navigator.maxTouchPoints > 0
    ? 'Drag for an arrow (start it sideways; up/down scrolls the chat), tap a square to mark it. Repeat one to remove it.'
    : 'Drag to draw an arrow (either side), click a square to mark it. Repeat one to remove it.';
  hint.textContent = HINT;

  const center = sq => {
    const f = sq.charCodeAt(0) - 97, r = Number(sq[1]) - 1;
    return [(D.flipped ? 7 - f : f) * 100 + 50, (D.flipped ? r : 7 - r) * 100 + 50];
  };
  const squareAt = ev => {
    const box = board.getBoundingClientRect();
    const col = Math.floor(((ev.clientX - box.left) / box.width) * 8);
    const row = Math.floor(((ev.clientY - box.top) / box.height) * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    const f = D.flipped ? 7 - col : col, r = D.flipped ? row : 7 - row;
    return String.fromCharCode(97 + f) + (r + 1);
  };
  const el = (name, attrs, parent) => {
    const node = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    parent.appendChild(node);
    return node;
  };
  const textOn = hex => {
    const n = parseInt(hex.slice(1), 16);
    const lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
    return lum > 0.6 ? '#131110' : '#ffffff';
  };
  const withTurn = (fen, turn) => {
    const f = fen.split(' ');
    f[1] = turn;
    f[3] = '-';
    return f.join(' ');
  };

  /** How arrow a reads on board: the move it makes, or what lies on its line. */
  function readArrow(board, a) {
    const piece = board.get(a.from);
    if (!piece) return { piece: null, san: null, after: null, line: null };
    for (const promotion of [undefined, 'q']) {
      try {
        const b = new Chess(withTurn(board.fen(), piece.color), { skipValidation: true });
        const san = b.move(promotion ? { from: a.from, to: a.to, promotion } : { from: a.from, to: a.to }).san;
        return { piece, san, after: b, line: null };
      } catch {}
    }
    return { piece, san: null, after: null, line: lineOf(board, a.from, a.to) };
  }
  const describe = r =>
    !r.piece ? 'from an empty square'
      : r.san ? SIDE[r.piece.color] + ' ' + r.san
      : who(r.piece) + (r.line === null ? ' (not a legal move)' : "'s line (not a move)" + r.line);

  /**
   * Names each arrow as a move by the piece on its start square, whichever side that is.
   * Arrows are always replayed in draw order. Numbered, each is read after the ones before it.
   * Unnumbered, each is read from the shown position first, and after the earlier arrows only
   * if that is what makes it a move (a line drawn without numbers still reads right).
   */
  function nameArrows(arrows) {
    const start = new Chess(D.fen, { skipValidation: true });
    let seq = new Chess(D.fen, { skipValidation: true });
    return arrows.map(a => {
      const inSeq = readArrow(seq, a);
      let shown = inSeq;
      if (!numbered) {
        const fromStart = readArrow(start, a);
        shown = fromStart.san ? fromStart
          : inSeq.san ? inSeq
          : fromStart.line !== null || inSeq.line === null ? fromStart : inSeq;
      }
      if (inSeq.after) seq = inSeq.after;
      else if (inSeq.piece && inSeq.line === null) {
        // Not a move and not a line of pressure: carry the piece along so later arrows can be named.
        seq.remove(a.from);
        seq.put(inSeq.piece, a.to);
      }
      return { text: describe(shown) };
    });
  }

  function drawArrow(a, layer, ghost) {
    const [ax, ay] = center(a.from), [bx, by] = center(a.to);
    const len = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / len, uy = (by - ay) / len;
    const px = -uy, py = ux;
    const sx = ax + ux * 16, sy = ay + uy * 16, tx = bx - ux * 10, ty = by - uy * 10;
    const hx = tx - ux * 36, hy = ty - uy * 36;
    const fill = D.colors[a.color];
    const g = el('g', { opacity: ghost ? 0.55 : 0.92 }, layer);
    el('line', { x1: sx, y1: sy, x2: hx + ux * 4, y2: hy + uy * 4, stroke: fill, 'stroke-width': 15, 'stroke-linecap': 'round' }, g);
    el('polygon', { points: [tx, ty, hx + px * 18, hy + py * 18, hx - px * 18, hy - py * 18].join(' '), fill }, g);
    return [sx + (tx - sx) * 0.34, sy + (ty - sy) * 0.34];
  }

  function render() {
    ink.replaceChildren();
    for (const s of items.filter(i => i.kind === 'square')) {
      const [cx, cy] = center(s.sq);
      el('rect', { x: cx - 47, y: cy - 47, width: 94, height: 94, rx: 4, fill: D.colors[s.color],
                   'fill-opacity': 0.25, stroke: D.colors[s.color], 'stroke-width': 6 }, ink);
    }
    const badges = [];
    for (const a of items.filter(i => i.kind === 'arrow')) {
      const at = drawArrow(a, ink, false);
      if (a.step) badges.push([at, a]);
    }
    if (drag && drag.to && drag.to !== drag.from) drawArrow({ from: drag.from, to: drag.to, color }, ink, true);
    for (const [[x, y], a] of badges) {
      const g = el('g', { transform: 'translate(' + x + ' ' + y + ')' }, ink);
      el('circle', { r: 18, fill: D.colors[a.color], stroke: '#131110', 'stroke-width': 3 }, g);
      const t = el('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 22,
                             'font-weight': 800, fill: textOn(D.colors[a.color]), 'font-family': 'system-ui, sans-serif' }, g);
      t.textContent = a.step;
    }
    out.value = summary();
  }

  function summary() {
    if (!items.length) return '';
    const arrows = items.filter(i => i.kind === 'arrow');
    const squares = items.filter(i => i.kind === 'square');
    const names = nameArrows(arrows);
    const lines = [
      'Board annotations' + (D.title ? ' (' + D.title + ')' : ''),
      'FEN: ' + D.fen + ' (' + SIDE[D.fen.split(' ')[1]] + ' to move)',
    ];
    if (arrows.length) {
      lines.push(numbered ? 'Arrows, in order (each move played on from the previous):' : 'Arrows:');
      arrows.forEach((a, i) => {
        const n = names[i];
        const what = n.text;
        lines.push('  ' + (a.step ? a.step + '. ' : '- ') + a.from + '-' + a.to + ' ' + what + ', ' + a.color);
      });
    }
    if (squares.length) lines.push('Squares: ' + squares.map(s => s.sq + ' ' + s.color).join(', '));
    const flags = arrows.map(a => '-a "' + a.from + a.to + ':' + a.color + '"')
      .concat(squares.map(s => '-H "' + s.sq + ':' + s.color + '"'));
    lines.push('shot flags: ' + flags.join(' '));
    return lines.join('\\n');
  }

  function renumber() {
    let n = 0;
    for (const i of items) if (i.kind === 'arrow') i.step = numbered ? String(++n) : undefined;
  }
  function toggle(match, item) {
    const i = items.findIndex(match);
    if (i >= 0 && items[i].color === color) items.splice(i, 1);
    else if (i >= 0) items[i].color = color;
    else items.push(item);
    renumber();
  }

  board.addEventListener('pointerdown', ev => {
    const sq = squareAt(ev);
    if (!sq) return;
    ev.preventDefault();
    try { board.setPointerCapture(ev.pointerId); } catch {}
    drag = { from: sq, to: sq };
  });
  board.addEventListener('pointermove', ev => {
    if (!drag) return;
    const sq = squareAt(ev);
    if (sq && sq !== drag.to) { drag.to = sq; render(); }
  });
  const finish = ev => {
    if (!drag) return;
    const { from, to } = drag;
    drag = null;
    if (ev.type === 'pointerup') {
      if (to === from) toggle(x => x.kind === 'square' && x.sq === from, { kind: 'square', sq: from, color });
      else toggle(x => x.kind === 'arrow' && x.from === from && x.to === to, { kind: 'arrow', from, to, color });
    }
    render();
  };
  board.addEventListener('pointerup', finish);
  board.addEventListener('pointercancel', finish);

  for (const b of document.querySelectorAll('.cc-swatch')) {
    b.addEventListener('click', () => {
      color = b.dataset.color;
      document.querySelectorAll('.cc-swatch').forEach(x => x.classList.toggle('on', x === b));
    });
  }
  document.getElementById('num').addEventListener('click', ev => {
    numbered = !numbered;
    ev.currentTarget.classList.toggle('on', numbered);
    renumber();
    render();
  });
  document.getElementById('undo').addEventListener('click', () => { items.pop(); renumber(); render(); });
  document.getElementById('clear').addEventListener('click', () => { items = []; render(); });
  document.getElementById('copy').addEventListener('click', async () => {
    const text = summary();
    if (!text) { hint.textContent = 'Nothing drawn yet.'; return; }
    try {
      await navigator.clipboard.writeText(text);
      hint.textContent = 'Copied. Paste it into the chat.';
      return;
    } catch {}
    out.value = text;
    out.focus();
    out.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    if (ok) hint.textContent = 'Copied. Paste it into the chat.';
    else {
      out.classList.remove('hidden');
      out.select();
      hint.textContent = 'Clipboard is blocked here: the text below is selected, copy it with ⌘C / long-press.';
    }
  });
  render();
})();
</script>
</body>
</html>`;
  return { html, resolved };
}
