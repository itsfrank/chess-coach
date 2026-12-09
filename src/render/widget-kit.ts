/**
 * Shared parts of the interactive board pages (`board-widget.ts`, `board-editor.ts`): inlined
 * chess.js, the palette, base styles, and client-side code that draws arrows, names them as
 * moves, and copies text to the clipboard.
 *
 * The client code is plain JavaScript inside a TS template string: it must not contain
 * backticks or dollar-brace sequences.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { resolveColor } from './board-render.ts';

/** Colours offered in the widgets' palette (first is the default). */
export const WIDGET_COLORS = ['blue', 'red'] as const;

export function widgetColors(): Record<string, string> {
  return Object.fromEntries(WIDGET_COLORS.map(name => [name, resolveColor(name, true)!]));
}

export function swatchButtons(colors: Record<string, string>): string {
  return WIDGET_COLORS.map(
    (name, i) =>
      `<button class="cc-swatch${i === 0 ? ' on' : ''}" data-color="${name}" style="--c:${colors[name]}" title="${name}" aria-label="${name}"></button>`,
  ).join('');
}

let chessSource: string | undefined;

/** chess.js as a plain script that defines `ChessLib.Chess` (the page has no module loader). */
export function inlineChessJs(): string {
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

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * A fresh id for each generated page, so a page restores its own saved state (see `Kit.store`)
 * and a page made later from the same position or deck starts clean.
 */
export const widgetId = () => randomBytes(8).toString('hex');

/** JSON for a `<script>` block. */
export const scriptJson = (data: unknown) => JSON.stringify(data).replaceAll('<', '\\u003c');

export const KIT_CSS = `
  /* No grey flash over the board or buttons on a phone tap. */
  * { -webkit-tap-highlight-color: transparent; }
  .cc { max-width: 520px; font-family: var(--font-sans, -apple-system, system-ui, sans-serif);
        color: var(--foreground, #f3efe6); display: flex; flex-direction: column; gap: 8px; }
  .cc-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .cc-title { font-weight: 700; font-size: 15px; }
  .cc-sub { font-size: 12.5px; color: var(--muted-foreground, #aba190); }
  .cc-turn { flex-shrink: 0; display: inline-flex; align-items: center; gap: 6px; font: inherit; font-size: 12px;
             font-weight: 600; padding: 2px 9px; border-radius: 999px; background: none;
             border: 1px solid var(--border, #3a342a); color: var(--muted-foreground, #cfc6b4); }
  button.cc-turn { cursor: pointer; }
  .cc-dot { width: 9px; height: 9px; border-radius: 50%; border: 1px solid #6b6152; }
  .cc-dot.white { background: #f3efe6; } .cc-dot.black { background: #1c1a17; }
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
`;

/**
 * `Kit.boardView(host, opts)`: a board that feels like chess.frk.gg's. It draws squares, marks
 * (last move, gold selection, move dots and capture rings, marked squares), pieces that slide
 * when a move is tapped, arrows, and the piece being dragged. The page owns the position: it
 * calls `view.render({ board, flipped, lastMove, selected, targets, items }, slide?)` and gets
 * the user's gestures back through callbacks:
 * - `onTap(sq)`: a press and release on one square without dragging.
 * - `canDrag(sq)`, `onDragStart(sq)`, `onDrop(from, to)`: `to` is null off the board.
 * - `onDraw(from, to, color)`: right-drag, or any drag while `drawMode()` is true; `to === from`
 *   for a square. Leave `onDraw` out for a board without arrows.
 * `board` maps squares to pieces like `wN`; `items` are `{ kind: 'arrow', from, to, color, step? }`
 * and `{ kind: 'square', sq, color }` with colours named in `opts.colors`. Needs the piece
 * symbols (`pieceSymbolDefs`) in the page.
 */
const BOARD_VIEW_JS = `
  function boardView(host, opts) {
    const FILES = 'abcdefgh', GOLD = '#d6aa3c', SLIDE_MS = 85;
    const svg = el('svg', { viewBox: '0 0 800 800' }, host);
    const gSquares = el('g', {}, svg), gMarks = el('g', {}, svg), gPieces = el('g', {}, svg), gInk = el('g', {}, svg);
    const floatEl = document.createElement('div');
    floatEl.className = 'cc-float';
    floatEl.innerHTML = '<svg viewBox="0 0 45 45"><use href="#pc-wK"></use></svg>';
    document.body.appendChild(floatEl);
    const floatUse = floatEl.querySelector('use');
    let st = { board: {}, flipped: false, lastMove: null, selected: null, targets: [], items: [] };
    let gesture = null;

    const center = sq => {
      const f = sq.charCodeAt(0) - 97, r = Number(sq[1]) - 1;
      return [(st.flipped ? 7 - f : f) * 100 + 50, (st.flipped ? r : 7 - r) * 100 + 50];
    };
    const squareAt = (x, y) => {
      const box = host.getBoundingClientRect();
      const col = Math.floor(((x - box.left) / box.width) * 8);
      const row = Math.floor(((y - box.top) / box.height) * 8);
      if (col < 0 || col > 7 || row < 0 || row > 7) return null;
      const f = st.flipped ? 7 - col : col, r = st.flipped ? row : 7 - row;
      return FILES[f] + (r + 1);
    };

    let squaresFlip = null;
    function drawSquares() {
      if (squaresFlip === st.flipped) return;
      squaresFlip = st.flipped;
      gSquares.replaceChildren();
      for (let row = 0; row < 8; row++) {
        for (let col = 0; col < 8; col++) {
          const f = st.flipped ? 7 - col : col, r = st.flipped ? row : 7 - row;
          const x = col * 100, y = row * 100, light = (f + r) % 2 === 1;
          el('rect', { x, y, width: 100, height: 100, fill: light ? opts.squares.light : opts.squares.dark }, gSquares);
          const font = { 'font-size': 15, 'font-weight': 600, fill: light ? opts.squares.dark : opts.squares.light,
                         'font-family': 'system-ui, sans-serif' };
          if (col === 0) el('text', Object.assign({ x: x + 5, y: y + 17 }, font), gSquares).textContent = String(r + 1);
          if (row === 7) el('text', Object.assign({ x: x + 94, y: y + 94, 'text-anchor': 'end' }, font), gSquares).textContent = FILES[f];
        }
      }
    }
    function drawMarks() {
      gMarks.replaceChildren();
      const fill = (sq, color, opacity) => {
        const [cx, cy] = center(sq);
        el('rect', { x: cx - 50, y: cy - 50, width: 100, height: 100, fill: color, 'fill-opacity': opacity }, gMarks);
      };
      if (st.lastMove) { fill(st.lastMove.from, GOLD, 0.38); fill(st.lastMove.to, GOLD, 0.38); }
      for (const s of st.items.filter(i => i.kind === 'square')) fill(s.sq, opts.colors[s.color], 0.32);
      if (st.selected) fill(st.selected, GOLD, 0.53);
      for (const sq of st.targets) {
        const [cx, cy] = center(sq);
        if (st.board[sq]) el('circle', { cx, cy, r: 43.5, fill: 'none', stroke: 'rgba(0,0,0,0.18)', 'stroke-width': 8 }, gMarks);
        else el('circle', { cx, cy, r: 15.5, fill: 'rgba(0,0,0,0.18)' }, gMarks);
      }
      if (gesture && gesture.dragging && gesture.over) {
        const [cx, cy] = center(gesture.over);
        el('rect', { x: cx - 48, y: cy - 48, width: 96, height: 96, fill: 'none', stroke: '#ffffff',
                     'stroke-opacity': 0.75, 'stroke-width': 4 }, gMarks);
      }
    }
    // Piece elements persist between renders so a move can slide instead of redrawing the board.
    const pieceEls = {};
    function placeEl(e, sq, slide) {
      const [cx, cy] = center(sq);
      e.style.transition = slide ? 'transform ' + SLIDE_MS + 'ms ease-out' : 'none';
      e.style.transform = 'translate(' + (cx - 46) + 'px, ' + (cy - 46) + 'px)';
    }
    function setPiece(e, pc) {
      if (e.dataset.pc === pc) return;
      e.dataset.pc = pc;
      e.setAttribute('href', '#pc-' + pc);
    }
    function drawPieces(slide) {
      if (slide && pieceEls[slide.from] && st.board[slide.to]) {
        if (pieceEls[slide.to]) pieceEls[slide.to].remove();
        pieceEls[slide.to] = pieceEls[slide.from];
        delete pieceEls[slide.from];
        setPiece(pieceEls[slide.to], st.board[slide.to]);
        placeEl(pieceEls[slide.to], slide.to, true);
      }
      for (const sq of Object.keys(pieceEls)) {
        if (!st.board[sq]) { pieceEls[sq].remove(); delete pieceEls[sq]; }
      }
      const hidden = gesture && gesture.dragging ? gesture.from : null;
      for (const [sq, pc] of Object.entries(st.board)) {
        let e = pieceEls[sq];
        if (!e) e = pieceEls[sq] = el('use', { width: 92, height: 92 }, gPieces);
        setPiece(e, pc);
        if (!slide || sq !== slide.to) placeEl(e, sq, false);
        e.style.visibility = sq === hidden ? 'hidden' : '';
      }
    }
    function drawInk() {
      gInk.replaceChildren();
      const badges = [];
      for (const a of st.items.filter(i => i.kind === 'arrow')) {
        const at = drawArrow(gInk, center(a.from), center(a.to), opts.colors[a.color], false);
        if (a.step) badges.push([at, a]);
      }
      if (gesture && gesture.kind === 'draw' && gesture.to !== gesture.from)
        drawArrow(gInk, center(gesture.from), center(gesture.to), opts.colors[gesture.color], true);
      for (const [at, a] of badges) drawBadge(gInk, at, opts.colors[a.color], a.step);
    }
    function render(next, slide) {
      if (next) st = Object.assign({}, st, next);
      drawSquares();
      drawMarks();
      drawPieces(slide);
      drawInk();
    }

    function moveFloat(x, y) {
      const size = parseFloat(floatEl.style.width);
      floatEl.style.transform = 'translate(' + (x - size / 2) + 'px, ' + (y - size / 2) + 'px)';
    }
    host.addEventListener('contextmenu', ev => ev.preventDefault());
    host.addEventListener('pointerdown', ev => {
      const sq = squareAt(ev.clientX, ev.clientY);
      if (!sq || gesture) return;
      ev.preventDefault();
      if (opts.onDraw && (ev.button === 2 || (opts.drawMode && opts.drawMode()))) {
        const names = Object.keys(opts.colors);
        gesture = { kind: 'draw', id: ev.pointerId, from: sq, to: sq,
                    color: ev.shiftKey && names[1] ? names[1] : opts.drawColor ? opts.drawColor() : names[0] };
      } else if (ev.button === 0) {
        gesture = { kind: 'piece', id: ev.pointerId, from: sq, x: ev.clientX, y: ev.clientY, dragging: false,
                    pc: st.board[sq] && (!opts.canDrag || opts.canDrag(sq)) ? st.board[sq] : null };
      }
    });
    window.addEventListener('pointermove', ev => {
      if (!gesture || ev.pointerId !== gesture.id) return;
      const sq = squareAt(ev.clientX, ev.clientY);
      if (gesture.kind === 'draw') {
        if (sq && sq !== gesture.to) { gesture.to = sq; drawInk(); }
        return;
      }
      if (!gesture.dragging && gesture.pc && Math.hypot(ev.clientX - gesture.x, ev.clientY - gesture.y) > 6) {
        gesture.dragging = true;
        gesture.over = sq;
        floatUse.setAttribute('href', '#pc-' + gesture.pc);
        floatEl.style.width = floatEl.style.height = host.getBoundingClientRect().width / 8 + 'px';
        floatEl.style.display = 'block';
        if (opts.onDragStart) opts.onDragStart(gesture.from);
        render();
      }
      if (gesture.dragging) {
        moveFloat(ev.clientX, ev.clientY);
        if (sq !== gesture.over) { gesture.over = sq; drawMarks(); }
      }
    });
    function end(ev, ok) {
      if (!gesture || ev.pointerId !== gesture.id) return;
      const g = gesture;
      gesture = null;
      floatEl.style.display = 'none';
      const sq = squareAt(ev.clientX, ev.clientY);
      if (!ok) return render();
      if (g.kind === 'draw') return opts.onDraw(g.from, g.to, g.color);
      if (!g.dragging) return opts.onTap ? opts.onTap(g.from) : undefined;
      if (opts.onDrop) opts.onDrop(g.from, sq);
      render();
    }
    window.addEventListener('pointerup', ev => end(ev, true));
    window.addEventListener('pointercancel', ev => end(ev, false));

    return { render, center, squareAt };
  }
`;

/**
 * Client helpers. Expects `ChessLib` to be defined. Defines `Kit` with:
 * nameArrows(fen, arrows, numbered), drawArrow(layer, [ax, ay], [bx, by], fill, ghost) → badge point,
 * drawBadge(layer, [x, y], fill, label), el(name, attrs, parent), copyText(text, out, hint),
 * boardView(host, opts).
 */
export const KIT_JS = `
const Kit = (() => {
  const { Chess } = ChessLib;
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
  function nameArrows(fen, arrows, numbered) {
    let start, seq;
    try {
      start = new Chess(fen, { skipValidation: true });
      seq = new Chess(fen, { skipValidation: true });
    } catch {
      return arrows.map(() => 'on a position chess.js cannot read');
    }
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
      return describe(shown);
    });
  }

  const el = (name, attrs, parent) => {
    const node = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (parent) parent.appendChild(node);
    return node;
  };
  const textOn = hex => {
    const n = parseInt(hex.slice(1), 16);
    const lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
    return lum > 0.6 ? '#131110' : '#ffffff';
  };

  function drawArrow(layer, [ax, ay], [bx, by], fill, ghost) {
    const len = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / len, uy = (by - ay) / len;
    const px = -uy, py = ux;
    const sx = ax + ux * 16, sy = ay + uy * 16, tx = bx - ux * 10, ty = by - uy * 10;
    const hx = tx - ux * 36, hy = ty - uy * 36;
    const g = el('g', { opacity: ghost ? 0.55 : 0.92 }, layer);
    el('line', { x1: sx, y1: sy, x2: hx + ux * 4, y2: hy + uy * 4, stroke: fill, 'stroke-width': 15, 'stroke-linecap': 'round' }, g);
    el('polygon', { points: [tx, ty, hx + px * 18, hy + py * 18, hx - px * 18, hy - py * 18].join(' '), fill }, g);
    return [sx + (tx - sx) * 0.34, sy + (ty - sy) * 0.34];
  }
  function drawBadge(layer, [x, y], fill, label) {
    const g = el('g', { transform: 'translate(' + x + ' ' + y + ')' }, layer);
    el('circle', { r: 18, fill, stroke: '#131110', 'stroke-width': 3 }, g);
    const t = el('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 22,
                           'font-weight': 800, fill: textOn(fill), 'font-family': 'system-ui, sans-serif' }, g);
    t.textContent = label;
  }

  /**
   * Keeps a page's state across reloads and between copies of the page that are open at once:
   * T3 opens a second copy for full screen, beside the inline one. localStorage, else
   * sessionStorage; where both are blocked, load() gives null and save() does nothing. Other
   * pages' entries older than 30 days are dropped.
   */
  function store(key) {
    let area = null;
    for (const name of ['localStorage', 'sessionStorage']) {
      try {
        const s = window[name];
        s.setItem('cc:probe', '1');
        s.removeItem('cc:probe');
        area = s;
        break;
      } catch {}
    }
    const full = 'cc:' + key;
    try {
      for (let i = area ? area.length - 1 : -1; i >= 0; i--) {
        const k = area.key(i);
        if (!k || !k.startsWith('cc:') || k === full) continue;
        let v = null;
        try { v = JSON.parse(area.getItem(k)); } catch {}
        if (!v || !(Date.now() - v.t < 30 * 864e5)) area.removeItem(k);
      }
    } catch {}
    let lastJson = null; // the state this copy last saved or took in, so an echo is not saved again
    const read = () => {
      try {
        const v = JSON.parse(area.getItem(full));
        return v ? { s: v.s, json: JSON.stringify(v.s) } : null;
      } catch { return null; }
    };
    return {
      load() {
        const v = read();
        if (!v) return null;
        lastJson = v.json;
        return v.s;
      },
      save(s) {
        try {
          const json = JSON.stringify(s);
          if (!area || json === lastJson) return;
          lastJson = json;
          area.setItem(full, JSON.stringify({ t: Date.now(), s }));
        } catch {}
      },
      /**
       * Calls cb(state) when another copy saved something newer: on the storage event, and as a
       * fallback when this copy is shown, focused or touched again.
       */
      onChange(cb) {
        if (!area) return;
        const check = () => {
          const v = read();
          if (!v || v.json === lastJson) return;
          lastJson = v.json;
          cb(v.s);
        };
        window.addEventListener('storage', ev => { if (ev.key === full) check(); });
        window.addEventListener('focus', check);
        document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
        document.addEventListener('pointerdown', check, true);
      },
    };
  }

  async function copyText(text, out, hint) {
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
  }

${BOARD_VIEW_JS}
  return { SIDE, PIECE, nameArrows, drawArrow, drawBadge, el, copyText, boardView, store };
})();
`;

/** Markup for a `Kit.boardView` host: `<div class="cc-board" id="…"></div>` plus these styles. */
export const BOARD_CSS = `
  .cc-board { position: relative; width: 100%; aspect-ratio: 1; border-radius: 8px; overflow: hidden;
              user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: none; }
  .cc-board svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .cc-float { position: fixed; left: 0; top: 0; pointer-events: none; display: none; z-index: 10;
              filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.45)); }
  .cc-float svg { width: 100%; height: 100%; display: block; }
`;
