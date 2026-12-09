/**
 * Interactive board widget: the `shot` board as a self-contained HTML page on which the user
 * draws arrows (drag) and square highlights (tap), then copies them as text to paste back into
 * the chat. Made for T3 Code's `html_render`; also works as a standalone file in a browser.
 *
 * Arrows are not limited to the side to move (a user may draw the opponent's threats). The
 * page carries chess.js so every arrow is named as a move by the piece on its start square;
 * numbered arrows replay as a sequence, so later arrows are named after earlier ones.
 * `board-editor.ts` is the same page with movable pieces.
 */
import { renderBoardSvg, type BoardSpec, type ResolvedBoard } from './board-render.ts';
import {
  KIT_CSS,
  KIT_JS,
  escapeHtml,
  inlineChessJs,
  scriptJson,
  swatchButtons,
  widgetColors,
  widgetId,
} from './widget-kit.ts';

export function renderBoardWidget(spec: BoardSpec): { html: string; resolved: ResolvedBoard } {
  const { svg, resolved } = renderBoardSvg(spec);
  const boardSvg = svg.replace(/ width="\d+" height="\d+"/, ' class="board-svg"');
  const colors = widgetColors();
  const data = { id: widgetId(), fen: resolved.fen, flipped: resolved.flipped, title: resolved.title ?? '', colors };
  const turn = resolved.turn === 'white' ? 'White' : 'Black';
  const title = resolved.title ? `<div class="cc-title">${escapeHtml(resolved.title)}</div>` : '<div></div>';
  const subtitle = resolved.subtitle
    ? `<div class="cc-sub">${escapeHtml(resolved.subtitle)}</div>`
    : '';

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>${KIT_CSS}
  .cc-board { position: relative; width: 100%; aspect-ratio: 1; border-radius: 8px; overflow: hidden;
              user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
              touch-action: none; cursor: crosshair; }
  .cc-board svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
</style>
</head>
<body>
<div class="cc">
  <div class="cc-head">${title}<span class="cc-turn"><span class="cc-dot ${resolved.turn}"></span>${turn} to move</span></div>
  ${subtitle}
  <div class="cc-board" id="board">${boardSvg}<svg id="ink" viewBox="0 0 800 800" xmlns="http://www.w3.org/2000/svg"></svg></div>
  <div class="cc-bar">
    ${swatchButtons(colors)}
    <button class="cc-btn on" id="num" title="Number arrows in the order you draw them">1 2 3</button>
    <button class="cc-btn" id="undo">Undo</button>
    <button class="cc-btn" id="clear">Clear</button>
    <button class="cc-btn primary" id="copy">Copy</button>
  </div>
  <div class="cc-hint" id="hint"></div>
  <textarea class="cc-out hidden" id="out" rows="4" readonly></textarea>
</div>
<script>${inlineChessJs()}</script>
<script>${KIT_JS}</script>
<script>
(() => {
  const D = ${scriptJson(data)};
  const ink = document.getElementById('ink');
  const board = document.getElementById('board');
  const out = document.getElementById('out');
  const hint = document.getElementById('hint');
  const NL = String.fromCharCode(10);
  let color = Object.keys(D.colors)[0];
  let numbered = true;
  let items = []; // { kind: 'arrow', from, to, color, step? } | { kind: 'square', sq, color }
  const saved = Kit.store('draw:' + D.id);
  function apply(r) {
    if (r) ({ items, numbered } = r);
    document.getElementById('num').classList.toggle('on', numbered);
  }
  apply(saved.load());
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

  function render() {
    ink.replaceChildren();
    for (const s of items.filter(i => i.kind === 'square')) {
      const [cx, cy] = center(s.sq);
      Kit.el('rect', { x: cx - 47, y: cy - 47, width: 94, height: 94, rx: 4, fill: D.colors[s.color],
                       'fill-opacity': 0.25, stroke: D.colors[s.color], 'stroke-width': 6 }, ink);
    }
    const badges = [];
    for (const a of items.filter(i => i.kind === 'arrow')) {
      const at = Kit.drawArrow(ink, center(a.from), center(a.to), D.colors[a.color], false);
      if (a.step) badges.push([at, a]);
    }
    if (drag && drag.to && drag.to !== drag.from) Kit.drawArrow(ink, center(drag.from), center(drag.to), D.colors[color], true);
    for (const [at, a] of badges) Kit.drawBadge(ink, at, D.colors[a.color], a.step);
    out.value = summary();
    saved.save({ items, numbered });
  }

  function summary() {
    if (!items.length) return '';
    const arrows = items.filter(i => i.kind === 'arrow');
    const squares = items.filter(i => i.kind === 'square');
    const names = Kit.nameArrows(D.fen, arrows, numbered);
    const lines = [
      'Board annotations' + (D.title ? ' (' + D.title + ')' : ''),
      'FEN: ' + D.fen + ' (' + Kit.SIDE[D.fen.split(' ')[1]] + ' to move)',
    ];
    if (arrows.length) {
      lines.push(numbered ? 'Arrows, in order (each move played on from the previous):' : 'Arrows:');
      arrows.forEach((a, i) => {
        lines.push('  ' + (a.step ? a.step + '. ' : '- ') + a.from + '-' + a.to + ' ' + names[i] + ', ' + a.color);
      });
    }
    if (squares.length) lines.push('Squares: ' + squares.map(s => s.sq + ' ' + s.color).join(', '));
    const flags = arrows.map(a => '-a "' + a.from + a.to + ':' + a.color + '"')
      .concat(squares.map(s => '-H "' + s.sq + ':' + s.color + '"'));
    lines.push('shot flags: ' + flags.join(' '));
    return lines.join(NL);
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
  document.getElementById('copy').addEventListener('click', () => {
    const text = summary();
    if (!text) { hint.textContent = 'Nothing drawn yet.'; return; }
    Kit.copyText(text, out, hint);
  });
  saved.onChange(r => { apply(r); drag = null; render(); });
  render();
})();
</script>
</body>
</html>`;
  return { html, resolved };
}
