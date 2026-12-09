/**
 * Quiz widget: a deck of chess quizzes as one self-contained HTML page for T3 Code's
 * `html_render`. It takes the chess.frk.gg `quizzes` payload (`rules quiz --board`,
 * `drill due --board`, or one written by hand), so a deck runs the same in the chat as on the
 * shared board.
 *
 * The student plays moves on a board that feels like chess.frk.gg's (tap a piece then a dot, or
 * drag). Each move is checked against the step's answers: correct and good moves stay (and the
 * opponent's reply is played), wrong and unprepared ones are shown and taken back. Hints come one
 * at a time, "Show answer" plays the solution. Copy gives the coach the results as text,
 * including every move that wasn't a prepared answer and where it was played, to be checked.
 *
 * The answers are in the page's data; nothing shows them before an attempt or a reveal.
 */
import { Chess, type Move } from 'chess.js';
import { BOARD_SQUARES, parseMovesString, pieceSymbolDefs, resolveColor } from './board-render.ts';
import {
  BOARD_CSS,
  KIT_CSS,
  KIT_JS,
  escapeHtml,
  inlineChessJs,
  scriptJson,
  widgetColors,
  widgetId,
} from './widget-kit.ts';

export type QuizVerdict = 'correct' | 'good' | 'wrong';
/**
 * Drawn on the board while a note is shown (a T3-widget extension: the shared board ignores it).
 * Arrows are `"g1f3"` or `"g1-f3"`, squares `"e5"` or `"d4,e5"`, each optionally `:color`
 * (a palette name such as red, green, blue, yellow, orange, purple, or `#hex`). Arrows default
 * to green and squares to yellow. In the note's text, `{red:the knight on d4}` tints those
 * words with that colour, to tie them to an arrow.
 */
export type QuizDrawing = { arrows?: string[]; highlights?: string[] };
export type QuizAnswerInput = { san: string; verdict?: QuizVerdict; feedback?: string; reply?: string } & QuizDrawing;
/** One quiz, as in chess.frk.gg's `quizzes` payload. */
export type QuizInput = {
  prompt: string;
  /** The position: moves from `startFen` (or the initial position), or a `fen`. */
  moves?: string | string[];
  startFen?: string;
  fen?: string;
  /** Shorthand for single-line quizzes: `[yourMove, reply, yourMove, …]`. */
  solution?: string[];
  /** More graded moves for the first step of a `solution`. */
  alternatives?: QuizAnswerInput[];
  /** Each step is one move by the student; a correct or good answer may carry the opponent's reply. */
  steps?: { answers: QuizAnswerInput[]; hint?: string; hints?: string[] }[];
  hints?: string[];
  solutionNote?: string;
  /** Drawn with the solution note, once the quiz is solved or its answer shown. */
  solutionArrows?: string[];
  solutionHighlights?: string[];
  /** Board orientation; the side to move by default. */
  orientation?: 'white' | 'black';
};
export type QuizDeck = { quizTitle?: string; quizzes: QuizInput[] };

/** Text with `{color:words}` spans resolved: plain runs, and runs with a colour name. */
type Part = { t: string; c?: string };
type Mark = { kind: 'arrow'; from: string; to: string; color: string } | { kind: 'square'; sq: string; color: string };
type Answer = { san: string; verdict: QuizVerdict; feedback?: string; parts?: Part[]; draw?: Mark[]; reply?: string };
type Step = { fen: string; main: string; answers: Answer[]; hints: string[] };
type Quiz = {
  prompt: string;
  baseFen: string;
  lastMove: { from: string; to: string } | null;
  flipped: boolean;
  steps: Step[];
  hints: string[];
  solutionNote: string;
  solutionParts: Part[];
  solutionDraw: Mark[];
};

/** Colour names used by the deck's notes → hex, for the page's palette. */
type Palette = Record<string, string>;

function colorName(raw: string | undefined, fallback: string, palette: Palette, where: string): string {
  const name = (raw ?? fallback).trim().toLowerCase();
  const hex = resolveColor(name, true);
  if (!hex) throw new Error(`${where}: unknown colour "${raw}"`);
  palette[name] = hex;
  return name;
}

/** `{red:words}` → coloured parts; the plain text is the same words without the markup. */
function noteParts(text: string, palette: Palette, where: string): { plain: string; parts: Part[] } {
  const parts: Part[] = [];
  let last = 0;
  for (const m of text.matchAll(/\{([#\w]+):([^{}]+)\}/g)) {
    if (m.index > last) parts.push({ t: text.slice(last, m.index) });
    parts.push({ t: m[2], c: colorName(m[1], m[1], palette, where) });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ t: text.slice(last) });
  return { plain: parts.map(p => p.t).join(''), parts };
}

function drawing(arrows: string[] = [], highlights: string[] = [], palette: Palette, where: string): Mark[] {
  const marks: Mark[] = [];
  for (const spec of arrows) {
    const m = /^([a-h][1-8])-?([a-h][1-8])(?::(.+))?$/.exec(spec.trim());
    if (!m) throw new Error(`${where}: arrow "${spec}" should be like "g1f3" or "g1-f3:red"`);
    marks.push({ kind: 'arrow', from: m[1], to: m[2], color: colorName(m[3], 'green', palette, where) });
  }
  for (const spec of highlights) {
    const m = /^([a-h][1-8](?:,[a-h][1-8])*)(?::(.+))?$/.exec(spec.trim());
    if (!m) throw new Error(`${where}: square "${spec}" should be like "e5" or "d4,e5:red"`);
    const color = colorName(m[2], 'yellow', palette, where);
    for (const sq of m[1].split(',')) marks.push({ kind: 'square', sq, color });
  }
  return marks;
}

/** Plays one SAN or UCI move; throws with `what` when it is not legal. */
function play(chess: Chess, token: string, what: string): Move {
  try {
    return chess.move(token);
  } catch {
    const uci = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(token);
    if (uci) {
      try {
        return chess.move({ from: uci[1], to: uci[2], promotion: uci[3] });
      } catch {}
    }
    throw new Error(`${what}: "${token}" is not legal in ${chess.fen()}`);
  }
}

function normalizeQuiz(input: QuizInput, index: number, palette: Palette): Quiz {
  const label = `Quiz ${index + 1}`;
  if (!input.prompt) throw new Error(`${label} has no prompt`);
  const moves = input.moves === undefined ? [] : Array.isArray(input.moves) ? input.moves : parseMovesString(input.moves);
  const chess = new Chess(input.startFen ?? input.fen);
  let last: Move | undefined;
  for (const move of moves) last = play(chess, move, `${label}, position`);
  const baseFen = chess.fen();

  let rawSteps = input.steps;
  if (!rawSteps) {
    if (!input.solution?.length) throw new Error(`${label} has neither steps nor a solution`);
    const sol = input.solution;
    rawSteps = [];
    for (let i = 0; i < sol.length; i += 2) {
      rawSteps.push({
        answers: [
          { san: sol[i], verdict: 'correct', ...(sol[i + 1] && { reply: sol[i + 1] }) },
          ...(i === 0 ? (input.alternatives ?? []) : []),
        ],
      });
    }
  }
  if (!rawSteps.length) throw new Error(`${label} has no steps`);

  const steps: Step[] = [];
  let fen = baseFen;
  rawSteps.forEach((raw, s) => {
    const where = `${label}, step ${s + 1}`;
    const answers: Answer[] = raw.answers.map(a => {
      const board = new Chess(fen);
      const san = play(board, a.san, `${where}, answer`).san;
      const reply = a.reply ? play(board, a.reply, `${where}, reply to ${san}`).san : undefined;
      const note = a.feedback ? noteParts(a.feedback, palette, `${where}, feedback on ${san}`) : undefined;
      const draw = drawing(a.arrows, a.highlights, palette, `${where}, drawing for ${san}`);
      return {
        san,
        verdict: a.verdict ?? 'correct',
        ...(note && { feedback: note.plain, parts: note.parts }),
        ...(draw.length && { draw }),
        ...(reply && { reply }),
      };
    });
    const main = answers.find(a => a.verdict === 'correct') ?? answers.find(a => a.verdict === 'good');
    if (!main) throw new Error(`${where} has no correct answer`);
    steps.push({ fen, main: main.san, answers, hints: raw.hints ?? (raw.hint ? [raw.hint] : []) });
    const board = new Chess(fen);
    board.move(main.san);
    if (main.reply) board.move(main.reply);
    fen = board.fen();
  });

  const side = baseFen.split(' ')[1] === 'b' ? 'black' : 'white';
  return {
    prompt: input.prompt,
    baseFen,
    lastMove: last ? { from: last.from, to: last.to } : null,
    flipped: (input.orientation ?? side) === 'black',
    steps,
    hints: input.hints ?? [],
    ...(() => {
      const note = noteParts(input.solutionNote ?? '', palette, `${label}, solution note`);
      return { solutionNote: note.plain, solutionParts: note.parts };
    })(),
    solutionDraw: drawing(input.solutionArrows, input.solutionHighlights, palette, `${label}, solution drawing`),
  };
}

/** Reads a deck: `{ quizTitle, quizzes }`, a bare list of quizzes, or one quiz. */
export function readQuizDeck(value: unknown): QuizDeck {
  if (Array.isArray(value)) return { quizzes: value as QuizInput[] };
  const obj = value as Partial<QuizDeck> & Partial<QuizInput>;
  if (obj && Array.isArray(obj.quizzes)) return obj as QuizDeck;
  if (obj && typeof obj.prompt === 'string') return { quizzes: [obj as QuizInput] };
  throw new Error('Expected a quiz deck: { "quizTitle", "quizzes": [...] }, a list of quizzes, or one quiz');
}

export function renderQuizWidget(deck: QuizDeck, options: { title?: string } = {}): { html: string; quizzes: number } {
  if (!deck.quizzes.length) throw new Error('The deck has no quizzes');
  const palette: Palette = {};
  const quizzes = deck.quizzes.map((q, i) => normalizeQuiz(q, i, palette));
  const title = options.title ?? deck.quizTitle ?? 'Quiz';
  const data = { id: widgetId(), title, quizzes, squares: BOARD_SQUARES, colors: { ...palette, ...widgetColors() } };

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>${KIT_CSS}${BOARD_CSS}
  .cc-count { font-size: 12.5px; color: var(--muted-foreground, #aba190); font-variant-numeric: tabular-nums; }
  .cc-dots { display: flex; flex-wrap: wrap; gap: 5px; }
  .cc-qdot { width: 16px; height: 16px; border-radius: 50%; padding: 0; cursor: pointer;
             border: 2px solid var(--border, #5a5246); background: transparent; }
  .cc-qdot.cur { border-color: var(--foreground, #f3efe6); }
  .cc-qdot.pass { background: #16a34a; border-color: #16a34a; }
  .cc-qdot.late { background: #d97706; border-color: #d97706; }
  .cc-qdot.shown { background: #6b7280; border-color: #6b7280; }
  .cc-qdot.tried { border-color: #dc2626; }
  .cc-qdot.cur.pass, .cc-qdot.cur.late, .cc-qdot.cur.shown { box-shadow: 0 0 0 2px var(--foreground, #f3efe6); }
  .cc-prompt { font-size: 14px; line-height: 1.45; }
  .cc-fb { font-size: 13px; line-height: 1.45; padding: 8px 10px; border-radius: var(--radius, 6px);
           border-left: 3px solid; background: color-mix(in srgb, currentColor 9%, transparent); }
  .cc-fb:empty { display: none; }
  /* Feedback, hints and the note share one box whose height is fixed when the page loads, so the
     page never grows: T3 sizes the inline frame once, and anything taller scrolls inside it. */
  .cc-panel { display: flex; flex-direction: column; gap: 6px; overflow-y: auto; min-height: 0; }
  .cc-idle { font-size: 12.5px; line-height: 1.45; color: var(--muted-foreground, #aba190); }
  .cc-idle:empty { display: none; }
  .cc-measure { position: absolute; visibility: hidden; left: -9999px; top: 0; }
  .cc-status { min-height: 1.45em; }
  .cc-fb.correct { color: #22c55e; } .cc-fb.good { color: #38bdf8; } .cc-fb.wrong { color: #ef4444; }
  .cc-fb.unexpected { color: #f59e0b; } .cc-fb.shown { color: var(--muted-foreground, #aba190); }
  .cc-fb .note { color: var(--foreground, #f3efe6); margin-top: 4px; }
  .cc-tint { color: var(--foreground, #f3efe6); background: color-mix(in srgb, var(--c) 30%, transparent);
             box-shadow: inset 0 -2px 0 var(--c); border-radius: 3px; padding: 0 2px; }
  .cc-hints { font-size: 13px; line-height: 1.45; display: flex; flex-direction: column; gap: 4px; }
  .cc-hints:empty { display: none; }
  .cc-note { width: 100%; box-sizing: border-box; font: inherit; font-size: 13px; line-height: 1.4; resize: vertical;
             min-height: 34px; padding: 7px 9px; border-radius: var(--radius, 6px); border: 1px solid var(--border, #3a342a);
             background: var(--card, transparent); color: var(--foreground, #f3efe6); }
  .cc-note.hidden { display: none; }
  .cc-btn:disabled { opacity: 0.45; cursor: default; }
  .cc-btn.hidden { display: none; }
</style>
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${pieceSymbolDefs()}</defs></svg>
<div class="cc">
  <div class="cc-head"><div class="cc-title">${escapeHtml(title)}</div><span class="cc-count" id="count"></span></div>
  <div class="cc-dots" id="dots"></div>
  <div class="cc-prompt" id="prompt"></div>
  <div class="cc-board" id="board"></div>
  <div class="cc-bar">
    <button class="cc-btn" id="prev" title="Previous quiz">◀</button>
    <button class="cc-btn" id="next" title="Next quiz">▶</button>
    <button class="cc-btn" id="hint">Hint</button>
    <button class="cc-btn" id="reveal">Show answer</button>
    <button class="cc-btn primary" id="copy">Copy results</button>
  </div>
  <div class="cc-panel" id="panel">
    <div class="cc-idle" id="idle"></div>
    <div class="cc-fb" id="fb"></div>
    <div class="cc-hints" id="hints"></div>
    <textarea class="cc-note hidden" id="note" rows="1" placeholder="Note for your coach (copied with the results)"></textarea>
  </div>
  <div class="cc-hint cc-status" id="status"></div>
  <textarea class="cc-out hidden" id="out" rows="6" readonly></textarea>
</div>
<script>${inlineChessJs()}</script>
<script>${KIT_JS}</script>
<script>
(() => {
  const D = ${scriptJson(data)};
  const { Chess } = ChessLib;
  const $ = id => document.getElementById(id);
  const NL = String.fromCharCode(10);
  const TOUCH = navigator.maxTouchPoints > 0;
  const Q = D.quizzes;
  // Per quiz: status, the step reached, moves on the board (yours and the replies), every attempt.
  const S = Q.map(() => ({ status: 'active', step: 0, played: [], mine: [], attempts: [], hintsShown: 0, hintsUsed: 0, feedback: null, retry: false, note: '' }));
  let cur = 0;
  const saved = Kit.store('quiz:' + D.id);
  function apply(restored) {
    if (!restored || !restored.S || restored.S.length !== Q.length) return;
    cur = Math.min(restored.cur || 0, Q.length - 1);
    restored.S.forEach((r, i) => {
      // The board is rebuilt from the moves you chose, so a reload in the middle of a reply is safe.
      const q = Q[i], s = Object.assign(S[i], r);
      s.played = [];
      const upTo = s.status === 'revealed' ? q.steps.length : s.mine.length;
      for (let k = 0; k < upTo && k < q.steps.length; k++) {
        const san = s.status === 'revealed' && k >= s.mine.length ? q.steps[k].main : s.mine[k];
        const ans = q.steps[k].answers.find(a => a.san === san);
        s.played.push(san);
        if (ans && ans.reply) s.played.push(ans.reply);
      }
    });
  }
  apply(saved.load());
  let busy = false;
  let selected = null, targets = [], items = [];
  let shown = null; // a position shown for a moment (a wrong move before it is taken back)

  function game(i) {
    const g = new Chess(Q[i].baseFen);
    for (const san of S[i].played) g.move(san);
    return g;
  }
  function boardOf(g) {
    const board = {};
    for (const row of g.board()) for (const p of row) if (p) board[p.square] = p.color + p.type.toUpperCase();
    return board;
  }
  function lastOf(g, i) {
    const h = g.history({ verbose: true });
    return h.length ? { from: h[h.length - 1].from, to: h[h.length - 1].to } : Q[i].lastMove;
  }

  const view = Kit.boardView($('board'), {
    squares: D.squares,
    colors: D.colors,
    canDrag: sq => canMove(sq),
    onDragStart: sq => { select(sq); view.render({ selected, targets }); },
    onDrop: (from, to) => (to && to !== from ? attempt(from, to, false) : (select(null), render())),
    onTap: tap,
    onDraw: (from, to, color) => {
      const i = items.findIndex(x => (to === from ? x.kind === 'square' && x.sq === from : x.kind === 'arrow' && x.from === from && x.to === to));
      if (i >= 0) items.splice(i, 1);
      else items.push(to === from ? { kind: 'square', sq: from, color } : { kind: 'arrow', from, to, color });
      render();
    },
  });

  function canMove(sq) {
    if (busy || S[cur].status !== 'active') return false;
    const g = game(cur), p = g.get(sq);
    return !!p && p.color === g.turn();
  }
  function select(sq) {
    selected = sq;
    targets = sq ? game(cur).moves({ square: sq, verbose: true }).map(m => m.to) : [];
  }
  function tap(sq) {
    if (selected && sq !== selected && targets.includes(sq)) return attempt(selected, sq, true);
    select(sq !== selected && canMove(sq) ? sq : null);
    render();
  }

  function attempt(from, to, slide) {
    const q = Q[cur], s = S[cur];
    select(null);
    if (busy || s.status !== 'active') return render();
    const g = game(cur), fen = g.fen();
    let m = null;
    for (const promotion of [undefined, 'q']) {
      try { m = g.move(promotion ? { from, to, promotion } : { from, to }); break; } catch {}
    }
    if (!m) return render();
    const step = q.steps[s.step];
    const ans = step.answers.find(a => a.san === m.san);
    const verdict = ans ? ans.verdict : 'unexpected';
    s.attempts.push({ step: s.step, san: m.san, verdict, fen });
    items = [];
    if (verdict === 'wrong' || verdict === 'unexpected') {
      s.feedback = { kind: verdict, text: (ans && ans.feedback) || (verdict === 'wrong'
        ? 'Not this one. Try again.'
        : m.san + " isn't one of the prepared answers. Try again; your coach will look at it."),
        parts: ans && ans.parts, draw: ans && ans.draw };
      busy = true;
      shown = { board: boardOf(g), lastMove: { from: m.from, to: m.to } };
      render(slide ? { from: m.from, to: m.to } : null);
      setTimeout(() => { busy = false; shown = null; render(); }, 750);
      return;
    }
    s.played.push(m.san);
    s.mine.push(m.san);
    s.step++;
    s.hintsShown = 0;
    if (m.san !== step.main || s.step >= q.steps.length) s.status = 'solved';
    s.retry = verdict === 'good';
    s.feedback = { kind: verdict, text: ans.feedback || (verdict === 'good' ? 'Good, but there is a better move.' : 'Correct.'),
                   parts: ans.parts, draw: ans.draw };
    render(slide ? { from: m.from, to: m.to } : null);
    if (ans.reply) {
      busy = true;
      setTimeout(() => {
        const r = game(cur).move(ans.reply);
        s.played.push(r.san);
        busy = false;
        render({ from: r.from, to: r.to });
      }, 380);
    }
  }

  function retry() {
    const q = Q[cur], s = S[cur];
    if (!s.retry || busy) return;
    const step = q.steps[s.step - 1];
    const san = s.mine.pop();
    const ans = step.answers.find(a => a.san === san);
    s.played.splice(s.played.length - (ans && ans.reply ? 2 : 1));
    s.step--;
    s.status = 'active';
    s.retry = false;
    s.feedback = null;
    render();
  }

  function reveal() {
    const q = Q[cur], s = S[cur];
    if (s.status !== 'active' || busy) return;
    s.status = 'revealed';
    select(null);
    const queue = [];
    for (let i = s.step; i < q.steps.length; i++) {
      const step = q.steps[i], main = step.answers.find(a => a.san === step.main);
      queue.push(step.main);
      if (main.reply) queue.push(main.reply);
    }
    const others = q.steps[s.step].answers.filter(a => a.verdict !== 'wrong' && a.san !== q.steps[s.step].main).map(a => a.san);
    const main = q.steps[s.step].answers.find(a => a.san === q.steps[s.step].main);
    s.feedback = { kind: 'shown', text: 'Answer: ' + queue.join(' ') + (others.length ? ' (also accepted: ' + others.join(', ') + ')' : ''),
                   draw: main.draw };
    s.step = q.steps.length;
    busy = true;
    const here = cur;
    const next = () => {
      if (cur !== here || !queue.length) { busy = false; return render(); }
      const m = game(here).move(queue.shift());
      S[here].played.push(m.san);
      render({ from: m.from, to: m.to });
      setTimeout(next, 450);
    };
    render();
    setTimeout(next, 200);
  }

  function hintsFor(i) {
    const s = S[i], q = Q[i];
    const step = q.steps[Math.min(s.step, q.steps.length - 1)];
    return step.hints.length ? step.hints : q.hints;
  }
  function showHint() {
    const s = S[cur];
    if (s.status !== 'active' || s.hintsShown >= hintsFor(cur).length) return;
    s.hintsShown++;
    s.hintsUsed++;
    render();
  }

  function go(i) {
    if (i < 0 || i >= Q.length) return;
    cur = i;
    busy = false;
    shown = null;
    items = [];
    select(null);
    render();
  }

  function outcome(i) {
    const s = S[i];
    const missed = s.attempts.some(a => a.verdict === 'wrong' || a.verdict === 'unexpected');
    if (s.status === 'solved') return missed ? 'late' : 'pass';
    if (s.status === 'revealed') return 'shown';
    return s.attempts.length ? 'tried' : 'new';
  }

  /** Whether the solution note already says what this feedback says (rule quizzes repeat it). */
  const repeats = (q, text) => !!q.solutionNote && q.solutionNote.includes(text.trim().replace(/[.!]+$/, ''));

  /** A note's text, with its {color:words} runs tinted to match the arrows. */
  function appendParts(el, parts, text) {
    if (!parts) return el.append(text);
    for (const p of parts) {
      if (!p.c) { el.append(p.t); continue; }
      const span = document.createElement('span');
      span.className = 'cc-tint';
      span.style.setProperty('--c', D.colors[p.c]);
      span.textContent = p.t;
      el.append(span);
    }
  }

  function render(slide) {
    const q = Q[cur], s = S[cur];
    const g = game(cur);
    // The coach's drawings for the note on screen, then the student's own arrows.
    const drawn = ((s.feedback && s.feedback.draw) || []).concat(s.status !== 'active' ? q.solutionDraw : [], items);
    view.render(Object.assign({ board: boardOf(g), flipped: q.flipped, lastMove: lastOf(g, cur), selected, targets, items: drawn },
                              shown || {}), slide || null);
    $('count').textContent = (cur + 1) + ' / ' + Q.length;
    $('dots').innerHTML = Q.map((_, i) => '<button class="cc-qdot ' + outcome(i) + (i === cur ? ' cur' : '') +
      '" data-i="' + i + '" title="Quiz ' + (i + 1) + '"></button>').join('');
    const toMove = g.turn() === 'w' ? 'White' : 'Black';
    $('prompt').textContent = q.prompt + (s.status === 'active' && s.step > 0 ? '  (' + toMove + ' to move: keep going.)' : '');
    const fb = $('fb');
    fb.className = 'cc-fb' + (s.feedback ? ' ' + s.feedback.kind : '');
    fb.replaceChildren();
    if (s.feedback) {
      if (s.status !== 'active' && repeats(q, s.feedback.text)) {
        appendParts(fb, q.solutionParts, q.solutionNote);
      } else {
        appendParts(fb, s.feedback.parts, s.feedback.text);
        if (s.status !== 'active' && q.solutionNote) {
          const n = document.createElement('div');
          n.className = 'note';
          appendParts(n, q.solutionParts, q.solutionNote);
          fb.append(n);
        }
      }
    }
    const hs = hintsFor(cur);
    $('hints').replaceChildren(...hs.slice(0, s.status === 'active' ? s.hintsShown : 0).map((h, k) => {
      const d = document.createElement('div');
      d.textContent = (hs.length > 1 ? 'Hint ' + (k + 1) + ': ' : 'Hint: ') + h;
      return d;
    }));
    $('hint').disabled = s.status !== 'active' || s.hintsShown >= hs.length;
    $('hint').textContent = hs.length ? 'Hint (' + Math.max(0, hs.length - s.hintsShown) + ')' : 'Hint';
    // One button for both, so the bar never changes width: Try again after a good-not-best move.
    $('reveal').textContent = s.retry ? 'Try again' : 'Show answer';
    $('reveal').title = s.retry ? 'Take the move back and look for a better one' : '';
    $('reveal').disabled = !s.retry && s.status !== 'active';
    $('prev').disabled = cur === 0;
    $('next').disabled = cur === Q.length - 1;
    $('next').classList.toggle('on', s.status !== 'active' && cur < Q.length - 1);
    $('status').textContent = '';
    // The note box appears once a quiz has been tried; its text follows the quiz on screen.
    const noteEl = $('note');
    noteEl.classList.toggle('hidden', s.status === 'active' && !s.attempts.length && !s.note);
    $('idle').textContent = !s.feedback && !s.hintsShown && noteEl.classList.contains('hidden')
      ? (TOUCH ? 'Tap a piece, then a dot, or drag it.' : 'Click a piece then a dot, or drag it. Right-drag draws arrows to think with.')
      : '';
    if (document.activeElement !== noteEl && noteEl.value !== s.note) noteEl.value = s.note;
    $('out').value = summary();
    saved.save({ cur, S });
  }

  function summary() {
    const counts = { pass: 0, late: 0, shown: 0, tried: 0, new: 0 };
    Q.forEach((_, i) => counts[outcome(i)]++);
    const parts = [counts.pass + ' solved first try'];
    if (counts.late) parts.push(counts.late + ' solved after a miss');
    if (counts.shown) parts.push(counts.shown + ' answer shown');
    if (counts.tried) parts.push(counts.tried + ' tried, unsolved');
    if (counts.new) parts.push(counts.new + ' not tried');
    const lines = ['Quiz results (' + D.title + '): ' + Q.length + ' quizzes, ' + parts.join(', ')];
    const unprepared = [];
    const name = { wrong: 'wrong', unexpected: 'not a prepared answer', good: 'good', correct: 'correct' };
    Q.forEach((q, i) => {
      const s = S[i], o = outcome(i);
      const misses = s.attempts.filter(a => a.verdict === 'wrong' || a.verdict === 'unexpected')
        .map(a => a.san + ' (' + name[a.verdict] + ')');
      // One line per position: several tries in the same spot share a FEN.
      const byFen = {};
      for (const a of s.attempts) if (a.verdict === 'unexpected') (byFen[a.fen] = byFen[a.fen] || []).push(a.san);
      for (const [fen, sans] of Object.entries(byFen)) unprepared.push((i + 1) + '. ' + sans.join(', ') + ' in ' + fen);
      let text = o === 'pass' ? 'solved first try: ' + s.mine.join(' ')
        : o === 'late' ? 'solved after ' + misses.join(', ') + ', then ' + s.mine.join(' ')
        : o === 'shown' ? 'answer shown' + (misses.length ? ' after ' + misses.join(', ') : ' without a try')
        : o === 'tried' ? 'tried ' + misses.join(', ') + ', not solved'
        : 'not tried';
      if (o === 'pass' || o === 'late') {
        const good = s.attempts.filter(a => a.verdict === 'good').map(a => a.san);
        if (good.length) text += ' (good, not best: ' + good.join(', ') + ')';
      }
      if (s.hintsUsed) text += '; ' + s.hintsUsed + ' hint' + (s.hintsUsed > 1 ? 's' : '');
      lines.push((i + 1) + '. ' + q.prompt + ' — ' + text);
      const note = s.note.trim();
      if (note) lines.push('   My note: ' + note.split(NL).join(NL + '   '));
    });
    if (unprepared.length) {
      lines.push("Moves that weren't prepared answers, to check:");
      for (const u of unprepared) lines.push('  ' + u);
    }
    return lines.join(NL);
  }

  $('dots').addEventListener('click', ev => {
    const b = ev.target.closest('[data-i]');
    if (b) go(Number(b.dataset.i));
  });
  $('prev').addEventListener('click', () => go(cur - 1));
  $('next').addEventListener('click', () => go(cur + 1));
  $('hint').addEventListener('click', showHint);
  $('reveal').addEventListener('click', () => (S[cur].retry ? retry() : reveal()));
  $('copy').addEventListener('click', () => Kit.copyText(summary(), $('out'), $('status')));
  $('note').addEventListener('input', ev => {
    S[cur].note = ev.target.value;
    $('out').value = summary();
  });
  document.addEventListener('keydown', ev => {
    if (ev.target.closest && ev.target.closest('textarea, input')) return;
    if (ev.key === 'ArrowRight') go(cur + 1);
    if (ev.key === 'ArrowLeft') go(cur - 1);
  });
  /**
   * Fixes the prompt's and the panel's heights to the most any quiz in the deck needs: the
   * longest prompt, and the longest feedback with the solution note plus a step's hints and the
   * note box. Measured at the page's width, again whenever the width changes.
   */
  function reserveSpace() {
    const box = document.createElement('div');
    box.className = 'cc-measure';
    box.style.width = $('panel').clientWidth + 'px';
    document.body.appendChild(box);
    const heightOf = node => { box.replaceChildren(node); return node.getBoundingClientRect().height; };
    const div = (cls, text) => { const d = document.createElement('div'); d.className = cls; d.textContent = text; return d; };
    const tallest = nodes => nodes.reduce((h, n) => Math.max(h, heightOf(n)), 0);
    const GAP = 6, NOTE_BOX = 36;
    let promptH = 0, panelH = 0;
    for (const q of Q) {
      promptH = Math.max(promptH, heightOf(div('cc-prompt', q.prompt + (q.steps.length > 1 ? '  (White to move: keep going.)' : ''))));
      // While solving: a wrong move's feedback, the step's hints, the note box.
      const misses = q.steps.flatMap(st => st.answers.filter(a => a.verdict === 'wrong').map(a => a.feedback || 'Not this one. Try again.'))
        .concat([q.steps[0].main + " isn't one of the prepared answers. Try again; your coach will look at it."]);
      let hintsH = 0;
      for (const st of q.steps) {
        const hs = st.hints.length ? st.hints : q.hints;
        if (!hs.length) continue;
        const list = div('cc-hints', '');
        hs.forEach((h, k) => list.append(div('', 'Hint ' + (k + 1) + ': ' + h)));
        hintsH = Math.max(hintsH, heightOf(list));
      }
      const solving = tallest(misses.map(t => div('cc-fb', t))) + (hintsH ? GAP + hintsH : 0) + GAP + NOTE_BOX;
      // Once done: the move's feedback (or the answer) with the solution note, and the note box.
      const ends = q.steps.flatMap(st => st.answers.filter(a => a.verdict !== 'wrong').map(a => a.feedback || 'Correct.'))
        .concat(['Answer: ' + q.steps.map(st => st.main).join(' ')]);
      const done = tallest(ends.map(t => {
        if (repeats(q, t)) return div('cc-fb', q.solutionNote);
        const fb = div('cc-fb', t);
        if (q.solutionNote) fb.append(div('note', q.solutionNote));
        return fb;
      })) + GAP + NOTE_BOX;
      panelH = Math.max(panelH, solving, done);
    }
    box.remove();
    $('prompt').style.minHeight = Math.ceil(promptH) + 'px';
    // Rare long notes scroll inside the box instead of making every quiz tall.
    $('panel').style.height = Math.ceil(Math.min(Math.max(panelH, 40), 200)) + 'px';
  }
  let measuredWidth = 0;
  const reserve = () => {
    const w = $('panel').clientWidth;
    if (w && w !== measuredWidth) { measuredWidth = w; reserveSpace(); }
  };
  reserve();
  window.addEventListener('resize', reserve);

  saved.onChange(r => { apply(r); busy = false; shown = null; items = []; select(null); render(); });
  render();
})();
</script>
</body>
</html>`;
  return { html, quizzes: quizzes.length };
}
