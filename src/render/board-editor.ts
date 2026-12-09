/**
 * Position editor: the interactive board with movable pieces, so the user can set up a position
 * (and draw on it) and paste it back into the chat as text. Made for T3 Code's `html_render`.
 *
 * Controls (taps feel like the chess.frk.gg board):
 * - Tap or click a piece: its square turns gold and its moves show as dots (capture rings on
 *   pieces). Tap a dot to play it, the piece slides there. Tapping anywhere else deselects.
 * - Drag a piece to put it on any square, legal or not; dragging it off the board removes it.
 * - Mouse: right-drag draws an arrow, right-click marks a square (Shift: second colour).
 *   Touch: a Pieces / Arrows switch; in Arrows, drag for an arrow and tap to mark a square.
 * - A legal move by the side to move is played like a game (turn, castling, en passant, SAN).
 *   Any other move is a free edit that still hands the turn to the other side. The turn pill
 *   switches the side to move.
 *
 * The copied text has the FEN, a piece list, the moves played (or that it was set up by hand),
 * warnings for impossible positions, the arrows named as moves, and `shot` flags to redraw it.
 */
import {
  BOARD_SQUARES,
  pieceSymbolDefs,
  renderBoardSvg,
  type BoardSpec,
  type ResolvedBoard,
} from './board-render.ts';
import {
  BOARD_CSS,
  KIT_CSS,
  KIT_JS,
  escapeHtml,
  inlineChessJs,
  scriptJson,
  swatchButtons,
  widgetColors,
  widgetId,
} from './widget-kit.ts';

export function renderBoardEditor(spec: BoardSpec): { html: string; resolved: ResolvedBoard } {
  const { resolved } = renderBoardSvg(spec);
  const colors = widgetColors();
  const names = Object.keys(colors);
  const colorName = (hex: string) => names.find(n => colors[n].toLowerCase() === hex.toLowerCase()) ?? names[0];
  const items = [
    ...resolved.arrows.map(a => ({ kind: 'arrow', from: a.from, to: a.to, color: colorName(a.color) })),
    ...resolved.highlights.map(h => ({ kind: 'square', sq: h.square, color: colorName(h.color) })),
  ];
  const data = {
    id: widgetId(),
    fen: resolved.fen,
    flipped: resolved.flipped,
    title: resolved.title ?? '',
    lastMove: resolved.lastMove,
    colors,
    squares: BOARD_SQUARES,
    items,
  };
  const title = resolved.title ? `<div class="cc-title">${escapeHtml(resolved.title)}</div>` : '<div></div>';
  const subtitle = resolved.subtitle ? `<div class="cc-sub">${escapeHtml(resolved.subtitle)}</div>` : '';

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>${KIT_CSS}${BOARD_CSS}
  .cc-seg { display: inline-flex; border: 1px solid var(--border, #3a342a); border-radius: var(--radius, 6px); overflow: hidden; }
  .cc-seg .cc-btn { border: 0; border-radius: 0; }
  .cc-seg .cc-btn.on { background: var(--primary, #60a5fa); color: var(--primary-foreground, #111); }
  .cc-hint.warn { color: #f59e0b; }
  .cc-measure { position: absolute; visibility: hidden; left: -9999px; top: 0; }
</style>
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${pieceSymbolDefs()}</defs></svg>
<div class="cc">
  <div class="cc-head">${title}<button class="cc-turn" id="turn" title="Switch the side to move"></button></div>
  ${subtitle}
  <div class="cc-board" id="board"></div>
  <div class="cc-bar">
    <span class="cc-seg"><button class="cc-btn on" id="modePieces">Pieces</button><button class="cc-btn" id="modeArrows">Arrows</button></span>
    ${swatchButtons(colors)}
    <button class="cc-btn on" id="num" title="Number arrows in the order you draw them">1 2 3</button>
  </div>
  <div class="cc-bar">
    <button class="cc-btn" id="flip">Flip</button>
    <button class="cc-btn" id="reset" title="Back to the position this board started from">Reset</button>
    <button class="cc-btn" id="undo">Undo</button>
    <button class="cc-btn" id="clear" title="Remove arrows and marked squares">Clear arrows</button>
    <button class="cc-btn primary" id="copy">Copy</button>
  </div>
  <div class="cc-hint" id="hint"></div>
  <textarea class="cc-out hidden" id="out" rows="6" readonly></textarea>
</div>
<script>${inlineChessJs()}</script>
<script>${KIT_JS}</script>
<script>
(() => {
  const D = ${scriptJson(data)};
  const { Chess } = ChessLib;
  const $ = id => document.getElementById(id);
  const boardEl = $('board'), out = $('out'), hint = $('hint');
  const NL = String.fromCharCode(10);
  const FILES = 'abcdefgh';
  const SIDE = Kit.SIDE;
  const COLORS = Object.keys(D.colors);
  const TOUCH = navigator.maxTouchPoints > 0;
  const clone = o => JSON.parse(JSON.stringify(o));

  function parseFen(fen) {
    const [placement, turn, castling, ep, half, full] = fen.split(' ').filter(Boolean);
    const board = {};
    placement.split('/').forEach((row, i) => {
      let f = 0;
      for (const ch of row) {
        if (ch >= '1' && ch <= '8') f += Number(ch);
        else { board[FILES[f] + (8 - i)] = (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase(); f++; }
      }
    });
    return { board, turn: turn || 'w', castling: !castling || castling === '-' ? '' : castling,
             ep: ep || '-', half: Number(half) || 0, full: Number(full) || 1 };
  }
  function toFen(p) {
    const rows = [];
    for (let r = 8; r >= 1; r--) {
      let row = '', empty = 0;
      for (const f of FILES) {
        const pc = p.board[f + r];
        if (!pc) { empty++; continue; }
        if (empty) { row += empty; empty = 0; }
        row += pc[0] === 'w' ? pc[1] : pc[1].toLowerCase();
      }
      if (empty) row += empty;
      rows.push(row);
    }
    return rows.join('/') + ' ' + p.turn + ' ' + (p.castling || '-') + ' ' + p.ep + ' ' + p.half + ' ' + p.full;
  }
  const RIGHTS = { K: ['e1', 'h1', 'wK', 'wR'], Q: ['e1', 'a1', 'wK', 'wR'], k: ['e8', 'h8', 'bK', 'bR'], q: ['e8', 'a8', 'bK', 'bR'] };
  /** Keeps castling rights whose king and rook are home; grants one when an edit puts them there. */
  function fixCastling(p, touched) {
    let rights = '';
    for (const r of 'KQkq') {
      const [ks, rs, kp, rp] = RIGHTS[r];
      const home = p.board[ks] === kp && p.board[rs] === rp;
      if (home && (p.castling.includes(r) || touched.includes(ks) || touched.includes(rs))) rights += r;
    }
    p.castling = rights;
  }

  const initial = parseFen(D.fen);
  let pos = clone(initial);
  let flipped = D.flipped;
  let lastMove = D.lastMove;
  let mode = 'pieces';
  let color = COLORS[0];
  let numbered = true;
  let items = clone(D.items);
  let actions = []; // { kind: 'move', san, fenBefore } | { kind: 'edit' }
  let selected = null;
  let targets = [];
  let history = [];
  const saved = Kit.store('edit:' + D.id);
  function apply(r) {
    if (r) ({ pos, flipped, lastMove, mode, color, numbered, items, actions, history } = r);
    document.getElementById('num').classList.toggle('on', numbered);
    document.querySelectorAll('.cc-swatch').forEach(x => x.classList.toggle('on', x.dataset.color === color));
    renumber();
  }
  apply(saved.load());

  function snapshot() {
    history.push(clone({ pos, items, actions, lastMove }));
    if (history.length > 300) history.shift();
  }

  // ── position changes ────────────────────────────────────────────────────
  /** A chess.js board where the piece on sq is the side to move. */
  function boardFor(sq) {
    const pc = pos.board[sq];
    const p = Object.assign({}, pos, pc && pc[0] !== pos.turn ? { turn: pc[0], ep: '-' } : {});
    return new Chess(toFen(p), { skipValidation: true });
  }
  /** Squares the piece on sq can move to, as if it were its side's turn. */
  function legalTargets(sq) {
    try { return boardFor(sq).moves({ square: sq, verbose: true }).map(m => m.to); } catch { return []; }
  }
  function tryMove(from, to) {
    const pc = pos.board[from];
    if (!pc || pc[0] !== pos.turn) return null;
    const fen = toFen(pos);
    for (const promotion of [undefined, 'q']) {
      try {
        const g = new Chess(fen, { skipValidation: true });
        const m = g.move(promotion ? { from, to, promotion } : { from, to });
        return { san: m.san, fen: g.fen(), fenBefore: fen };
      } catch {}
    }
    return null;
  }
  function edited(touched) {
    pos.ep = '-';
    fixCastling(pos, touched);
    actions.push({ kind: 'edit' });
  }
  function select(sq) {
    selected = sq;
    targets = sq ? legalTargets(sq) : [];
  }
  function movePiece(from, to, slide) {
    select(null);
    if (from === to || !pos.board[from]) return render();
    snapshot();
    const legal = tryMove(from, to);
    if (legal) {
      pos = parseFen(legal.fen);
      actions.push({ kind: 'move', san: legal.san, fenBefore: legal.fenBefore });
    } else {
      const fenBefore = toFen(pos);
      const pc = pos.board[from];
      let placed = pc;
      if (pc[1] === 'P' && to[1] === (pc[0] === 'w' ? '8' : '1')) placed = pc[0] + 'Q';
      // A legal move for the side not to move: play it on a turn-flipped board so castling and
      // en passant still work, but count it as an edit.
      let after = null;
      try {
        const g = boardFor(from);
        g.move(placed !== pc ? { from, to, promotion: 'q' } : { from, to });
        after = parseFen(g.fen());
      } catch {}
      if (after) {
        pos.board = after.board;
      } else {
        delete pos.board[from];
        pos.board[to] = placed;
      }
      // Moving a piece hands the turn to the other side, as a move would.
      pos.turn = pc[0] === 'w' ? 'b' : 'w';
      edited([from, to]);
      if (fenBefore === toFen(pos)) actions.pop();
    }
    lastMove = { from, to };
    render(slide ? { from, to } : null);
  }
  function removeAt(sq) {
    select(null);
    if (!pos.board[sq]) return render();
    snapshot();
    delete pos.board[sq];
    edited([]);
    lastMove = null;
    render();
  }
  /** Tap-to-move, as on chess.frk.gg: only the dots move the piece, anything else reselects. */
  function tap(sq) {
    if (selected && sq !== selected && targets.includes(sq)) return movePiece(selected, sq, true);
    select(sq !== selected && pos.board[sq] ? sq : null);
    render();
  }

  // ── arrows and squares ──────────────────────────────────────────────────
  function renumber() {
    let n = 0;
    for (const i of items) if (i.kind === 'arrow') i.step = numbered ? String(++n) : undefined;
  }
  function toggle(match, item) {
    snapshot();
    const i = items.findIndex(match);
    if (i >= 0 && items[i].color === item.color) items.splice(i, 1);
    else if (i >= 0) items[i].color = item.color;
    else items.push(item);
    renumber();
  }

  // ── drawing ─────────────────────────────────────────────────────────────
  const view = Kit.boardView(boardEl, {
    squares: D.squares,
    colors: D.colors,
    drawMode: () => mode === 'arrows',
    drawColor: () => color,
    onTap: tap,
    onDragStart: sq => { select(sq); view.render({ selected, targets }); },
    onDrop: (from, to) => (to ? movePiece(from, to, false) : removeAt(from)),
    onDraw: (from, to, c) => {
      if (to === from) toggle(x => x.kind === 'square' && x.sq === from, { kind: 'square', sq: from, color: c });
      else toggle(x => x.kind === 'arrow' && x.from === from && x.to === to, { kind: 'arrow', from, to, color: c });
      render();
    },
  });

  function render(slide) {
    view.render({ board: pos.board, flipped, lastMove, selected, targets, items }, slide);
    $('turn').innerHTML = '<span class="cc-dot ' + (pos.turn === 'w' ? 'white' : 'black') + '"></span>' + SIDE[pos.turn] + ' to move';
    $('modePieces').classList.toggle('on', mode === 'pieces');
    $('modeArrows').classList.toggle('on', mode === 'arrows');
    boardEl.style.cursor = mode === 'arrows' ? 'crosshair' : 'pointer';
    // Warnings take the instructions' place, so the page keeps one height (T3 sizes the frame once).
    const issues = problems();
    hint.classList.toggle('warn', issues.length > 0);
    hint.textContent = issues.length ? issues.map(p => '⚠ ' + p).join('  ') : hintText();
    out.value = summary();
    saved.save({ pos, flipped, lastMove, mode, color, numbered, items, actions, history: history.slice(-50) });
  }

  function hintText() {
    if (TOUCH && mode === 'arrows') return 'Drag for an arrow (start it sideways; up/down scrolls the chat), tap a square to mark it. Switch to Pieces to move pieces.';
    if (TOUCH) return 'Tap a piece, then a dot to move it, or drag it to any square (off the board removes it). Tap the turn pill to switch sides. Switch to Arrows to draw.';
    return 'Click a piece then a dot, or drag it to any square (off the board removes it). Right-drag: arrow, right-click: mark a square (Shift: red). Click the turn pill to switch sides.';
  }

  // ── text for the chat ───────────────────────────────────────────────────
  function pieceList(side) {
    const byFile = (a, b) => a < b ? -1 : 1;
    const pieces = [];
    for (const t of 'KQRBN') {
      for (const sq of Object.keys(pos.board).filter(s => pos.board[s] === side + t).sort(byFile)) pieces.push(t + sq);
    }
    const pawns = Object.keys(pos.board).filter(s => pos.board[s] === side + 'P').sort(byFile);
    return (pieces.join(' ') || 'no pieces') + (pawns.length ? ', pawns ' + pawns.join(' ') : ', no pawns');
  }
  function moveText(moves) {
    return moves.map((m, i) => {
      const [, turn, , , , full] = m.fenBefore.split(' ');
      return turn === 'w' ? full + '. ' + m.san : i === 0 ? full + '... ' + m.san : m.san;
    }).join(' ');
  }
  function problems() {
    const list = [];
    for (const side of ['w', 'b']) {
      const kings = Object.values(pos.board).filter(p => p === side + 'K').length;
      if (kings !== 1) list.push(SIDE[side] + (kings ? ' has ' + kings + ' kings' : ' has no king'));
    }
    const back = Object.keys(pos.board).filter(s => pos.board[s][1] === 'P' && (s[1] === '1' || s[1] === '8'));
    if (back.length) list.push('pawn on the first or last rank (' + back.join(', ') + ')');
    if (!list.length) {
      const other = pos.turn === 'w' ? 'b' : 'w';
      try {
        const g = new Chess(toFen(Object.assign({}, pos, { turn: other, ep: '-' })), { skipValidation: true });
        if (g.isCheck()) list.push(SIDE[other] + ' is in check but it is ' + SIDE[pos.turn] + ' to move');
      } catch {}
    }
    return list;
  }
  function summary() {
    const fen = toFen(pos);
    const lines = ['Board position' + (D.title ? ' (' + D.title + ')' : '')];
    lines.push('FEN: ' + fen);
    lines.push(SIDE[pos.turn] + ' to move' + (pos.castling ? ', castling rights ' + pos.castling : ', no castling rights'));
    lines.push('White: ' + pieceList('w'));
    lines.push('Black: ' + pieceList('b'));
    const lastEdit = actions.map(a => a.kind).lastIndexOf('edit');
    const moves = actions.slice(lastEdit + 1);
    if (lastEdit < 0 && moves.length) lines.push('Moves played from the given position (' + D.fen + '): ' + moveText(moves));
    else if (lastEdit >= 0) {
      lines.push('Set up by hand, starting from ' + D.fen);
      if (moves.length) lines.push('Then played from ' + moves[0].fenBefore + ': ' + moveText(moves));
    }
    const issues = problems();
    if (issues.length) lines.push('Not a legal position: ' + issues.join('; '));
    const arrows = items.filter(i => i.kind === 'arrow');
    const squares = items.filter(i => i.kind === 'square');
    if (arrows.length) {
      const names = Kit.nameArrows(fen, arrows, numbered);
      lines.push(numbered ? 'Arrows, in order (each move played on from the previous):' : 'Arrows:');
      arrows.forEach((a, i) => lines.push('  ' + (a.step ? a.step + '. ' : '- ') + a.from + '-' + a.to + ' ' + names[i] + ', ' + a.color));
    }
    if (squares.length) lines.push('Squares: ' + squares.map(s => s.sq + ' ' + s.color).join(', '));
    const flags = ['--fen "' + fen + '"'].concat(flipped ? ['--flip'] : [])
      .concat(arrows.map(a => '-a "' + a.from + a.to + ':' + a.color + '"'))
      .concat(squares.map(s => '-H "' + s.sq + ':' + s.color + '"'));
    lines.push('shot flags: ' + flags.join(' '));
    return lines.join(NL);
  }

  $('turn').addEventListener('click', () => {
    snapshot();
    pos.turn = pos.turn === 'w' ? 'b' : 'w';
    edited([]);
    select(null);
    render();
  });
  $('modePieces').addEventListener('click', () => { mode = 'pieces'; render(); });
  $('modeArrows').addEventListener('click', () => { mode = 'arrows'; select(null); render(); });
  for (const b of document.querySelectorAll('.cc-swatch')) {
    b.addEventListener('click', () => {
      color = b.dataset.color;
      document.querySelectorAll('.cc-swatch').forEach(x => x.classList.toggle('on', x === b));
    });
  }
  $('num').addEventListener('click', ev => {
    numbered = !numbered;
    ev.currentTarget.classList.toggle('on', numbered);
    renumber();
    render();
  });
  $('flip').addEventListener('click', () => { flipped = !flipped; render(); });
  $('reset').addEventListener('click', () => {
    snapshot();
    pos = clone(initial);
    actions = [];
    lastMove = D.lastMove;
    select(null);
    render();
  });
  $('undo').addEventListener('click', () => {
    const prev = history.pop();
    if (!prev) return;
    ({ pos, items, actions, lastMove } = prev);
    select(null);
    renumber();
    render();
  });
  $('clear').addEventListener('click', () => { snapshot(); items = []; render(); });
  $('copy').addEventListener('click', () => Kit.copyText(summary(), out, hint));

  /** Holds the instructions line at the height of its longest text, measured at the page's width. */
  let measuredWidth = 0;
  function reserve() {
    const w = hint.clientWidth;
    if (!w || w === measuredWidth) return;
    measuredWidth = w;
    const box = document.createElement('div');
    box.className = 'cc-hint cc-measure';
    box.style.width = w + 'px';
    document.body.appendChild(box);
    const keep = mode;
    let most = 0;
    for (const m of ['pieces', 'arrows']) {
      mode = m;
      box.textContent = hintText();
      most = Math.max(most, box.getBoundingClientRect().height);
    }
    box.textContent = '⚠ White is in check but it is Black to move  ⚠ pawn on the first or last rank (a1, h8)';
    most = Math.max(most, box.getBoundingClientRect().height);
    mode = keep;
    box.remove();
    hint.style.minHeight = Math.ceil(most) + 'px';
  }
  reserve();
  window.addEventListener('resize', reserve);

  saved.onChange(r => { apply(r); select(null); render(); });
  render();
})();
</script>
</body>
</html>`;
  return { html, resolved };
}
