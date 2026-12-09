import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildDrillCard,
  cardsFromDeck,
  checkDrillAnswer,
  drillBoard,
  drillCardView,
  drillSchedule,
  drillSpoilers,
  drillStats,
  dueDrillCards,
  isDrillDeck,
  threatFen,
  type DrillAttempt,
  type DrillCardInput,
} from '../src/core/drills.ts';

const NOW = new Date('2026-01-10T12:00:00.000Z');
const day = (offset: number) => new Date(NOW.getTime() + offset * 86_400_000).toISOString();

/** 3...Nd4 invites 4. Nxe5, which loses to 4...Qg5. */
const shilling: DrillCardInput = {
  id: 'shilling',
  moves: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4',
  candidate: 'Nxe5',
  sound: false,
  threat: ['Qg5'],
  accept: ['Nxd4', 'O-O', 'c3'],
  answer: 'Nxe5 Qg5 hits e5 and g2.',
  verified: 'eval --depth 20',
};
/** Black to move with mate on f7 threatened. */
const scholar: DrillCardInput = {
  id: 'scholar',
  moves: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4'],
  threat: ['Qxf7#'],
  threatNote: 'Queen takes f7, mate.',
  accept: ['g6', 'Qe7'],
  avoid: ['Nf6'],
  hints: ['Which square do the queen and bishop both look at?'],
  answer: 'Mate on f7 is threatened; g6 or Qe7 stops it.',
  verified: 'eval --depth 20',
};
const quiet: DrillCardInput = {
  id: 'quiet',
  moves: '1. e4 e5 2. Nf3 Nc6',
  threat: [],
  accept: ['Bb5', 'Bc4', 'd4', 'Nc3'],
  answer: 'Nothing is threatened.',
  verified: 'eval --depth 20',
};

describe('buildDrillCard', () => {
  it('works out the position, the side and a prompt that shows only the candidate', () => {
    const card = buildDrillCard(shilling, NOW);
    expect(card).toMatchObject({ id: 'shilling', side: 'white', accept: ['Nxd4', 'O-O', 'c3'], avoid: ['Nxe5'], addedAt: NOW.toISOString() });
    expect(card.fen).toMatch(/^r1bqkbnr\/pppp1ppp\/8\/4p3\/2BnP3\/5N2\/PPPP1PPP\/RNBQK2R w KQkq/);
    expect(card.prompt).toMatch(/^Candidate: 4\. Nxe5\. Name the opponent's most forcing reply/);
    expect(card.verified).toEqual({ how: 'eval --depth 20', at: NOW.toISOString() });
    expect(drillSpoilers(card)).toEqual([]);
  });

  it('accepts UCI, puts a sound candidate first among the accepted moves, and derives an id', () => {
    const card = buildDrillCard({ moves: 'e2e4 e7e5 g1f3 d7d6 d2d4 c8g4', candidate: 'd4e5', sound: true, accept: ['Be2'], answer: 'Fine.' }, NOW);
    expect(card.accept).toEqual(['dxe5', 'Be2']);
    expect(card.avoid).toEqual([]);
    expect(card.id).toMatch(/^c-[0-9a-f]{8}$/);
    expect(card.verified).toBeUndefined();
    expect(buildDrillCard({ moves: 'e2e4 e7e5 g1f3 d7d6 d2d4 c8g4', candidate: 'd4e5', sound: true, answer: 'Fine.' }).id).toBe(card.id);
  });

  it('takes a position by FEN, and asks about a threat with the student passing', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
    const card = buildDrillCard({ fen, threat: ['Qxf7#'], accept: ['g6'], answer: 'Mate on f7.' }, NOW);
    expect(card).toMatchObject({ moves: [], startFen: fen, fen, side: 'black' });
    expect(threatFen(card)).toMatch(/ w /);
    expect(card.prompt).toBe('Is the opponent threatening anything? Name the move or say nothing is, then choose your move.');
  });

  it('says what is wrong with a card', () => {
    const bad = (input: DrillCardInput) => () => buildDrillCard(input);
    expect(bad({ ...shilling, moves: '1. e4 e5 2. Ke3' })).toThrow(/Card shilling: Illegal move "Ke3"/);
    expect(bad({ ...shilling, accept: ['Nxe5'] })).toThrow(/unsound candidate and also listed in "accept"/);
    expect(bad({ ...shilling, sound: undefined })).toThrow(/needs "sound"/);
    expect(bad({ ...shilling, accept: [] })).toThrow(/at least one accepted move/);
    expect(bad({ ...shilling, accept: ['Qh5'] })).toThrow(/accepted move "Qh5" is not legal in the card's position/);
    expect(bad({ ...shilling, threat: ['Nxd4'] })).toThrow(/threat move "Nxd4" is not legal in the position the threat is named in/);
    expect(bad({ ...shilling, answer: ' ' })).toThrow(/needs an "answer"/);
    expect(bad({ ...scholar, avoid: ['g6'] })).toThrow(/g6 is in both/);
    // In check there is no position with the student passing.
    expect(bad({ moves: '1. e4 e5 2. Bc4 Nc6 3. Bxf7+', threat: [], accept: ['Kxf7'], answer: 'x' })).toThrow(/in check/);
    expect(bad({ moves: '1. e4 e5 2. Qh5 Ke7 3. Qxe5#', accept: ['Kf7'], answer: 'x' })).toThrow(/game is over/);
  });

  it('refuses a prompt, hint or threat note that names an answer', () => {
    const bad = (input: DrillCardInput) => () => buildDrillCard(input);
    expect(bad({ ...shilling, prompt: 'Is 4. Nxe5 safe, or should White take with Nxd4?' })).toThrow(/prompt names Nxd4/);
    expect(bad({ ...shilling, hints: ['Look at g5.', 'What does Qg5 attack?'] })).toThrow(/hint 2 names Qg5/);
    expect(bad({ ...scholar, prompt: 'Black often plays Nf6 here.' })).toThrow(/prompt names Nf6/);
    expect(bad({ ...scholar, threatNote: 'Mate on f7, so g6.' })).toThrow(/threat note names g6/);
    // The candidate itself is shown, so naming it is no spoiler.
    expect(buildDrillCard({ ...shilling, prompt: 'Would you play 4. Nxe5?' }).prompt).toBe('Would you play 4. Nxe5?');
  });
});

describe('drillCardView', () => {
  it('shows what is asked and none of the answers', () => {
    const { view, replaced } = drillCardView(buildDrillCard(shilling, NOW));
    expect(replaced).toBe(false);
    expect(view.asks).toEqual(['threat', 'verdict', 'move']);
    expect(view.candidate).toBe('Nxe5');
    expect(JSON.stringify(view)).not.toMatch(/Qg5|Nxd4|sound|answer|accept/);
    expect(drillCardView(buildDrillCard(quiet, NOW)).view.asks).toEqual(['threat', 'move']);
  });

  it('swaps out text that names an answer in a bank edited by hand', () => {
    const card = { ...buildDrillCard(scholar, NOW), prompt: 'Stop Qxf7#.', hints: ['Play g6.', 'Look at f7.'] };
    const { view, replaced } = drillCardView(card);
    expect(replaced).toBe(true);
    expect(view.prompt).toMatch(/^Is the opponent threatening anything/);
    expect(view.hints).toEqual(['Look at f7.']);
  });
});

describe('checkDrillAnswer', () => {
  const card = buildDrillCard(shilling, NOW);
  it('judges the parts that were given', () => {
    expect(checkDrillAnswer(card, { threat: 'Qg5', play: false, move: 'Nxd4' })).toMatchObject({ result: 'pass', parts: { threat: true, verdict: true, move: true } });
    expect(checkDrillAnswer(card, { threat: 'Qh4', play: false, move: 'c3' })).toMatchObject({ result: 'partial', parts: { threat: false, move: true } });
    expect(checkDrillAnswer(card, { threat: 'Qg5', play: true })).toMatchObject({ result: 'fail', said: { move: 'Nxe5', play: true } });
    expect(checkDrillAnswer(card, { play: false })).toMatchObject({ result: 'pass', parts: { verdict: true } });
    expect(checkDrillAnswer(card, {}).result).toBeNull();
  });

  it('leaves a move the card does not list to the coach', () => {
    const checked = checkDrillAnswer(card, { threat: 'Qg5', play: false, move: 'd3' });
    expect(checked).toMatchObject({ result: null, unlisted: 'd3', parts: { threat: true, verdict: true } });
    expect(checked.parts.move).toBeUndefined();
  });

  it('knows "none" as an answer to the threat step', () => {
    expect(checkDrillAnswer(buildDrillCard(quiet, NOW), { threat: 'none', move: 'Bb5' }).result).toBe('pass');
    expect(checkDrillAnswer(buildDrillCard(scholar, NOW), { threat: 'none', move: 'g6' }).result).toBe('partial');
    expect(() => checkDrillAnswer(card, { move: 'Qh5' })).toThrow(/not legal/);
    expect(() => checkDrillAnswer(buildDrillCard({ ...quiet, threat: undefined }, NOW), { threat: 'none' })).toThrow(/no threat step/);
  });
});

describe('schedule', () => {
  const attempt = (card: string, offset: number, result: DrillAttempt['result'], extra: Partial<DrillAttempt> = {}): DrillAttempt => ({ card, at: day(offset), result, ...extra });

  it('steps up on passes, repeats on a partial, starts again on a fail', () => {
    const interval = (...results: DrillAttempt['result'][]) => drillSchedule('a', results.map((result, index) => attempt('a', index, result))).intervalDays;
    expect(drillSchedule('a', [])).toMatchObject({ attempts: 0, dueAt: null, intervalDays: null });
    expect(interval('pass')).toBe(3);
    expect(interval('pass', 'pass')).toBe(7);
    expect(interval('pass', 'pass', 'partial')).toBe(7);
    expect(interval('pass', 'pass', 'fail')).toBe(1);
    expect(interval('partial')).toBe(1);
    expect(interval('pass', 'pass', 'pass', 'pass', 'pass', 'pass', 'pass')).toBe(60);
  });

  it('counts lapses, takes a hand-set interval, and ignores other cards and the order of the log', () => {
    const log = [attempt('a', 4, 'fail', { nextInDays: 2 }), attempt('b', 5, 'pass'), attempt('a', 0, 'pass')];
    expect(drillSchedule('a', log)).toMatchObject({ attempts: 2, streak: 0, lapses: 1, intervalDays: 2, dueAt: day(6) });
  });

  it('serves re-tests first, longest overdue leading, then new cards, and never an unverified one', () => {
    const cards = [
      buildDrillCard(shilling, NOW),
      buildDrillCard(scholar, new Date(NOW.getTime() + 1000)),
      buildDrillCard(quiet, new Date(NOW.getTime() + 2000)),
      buildDrillCard({ ...quiet, id: 'unchecked', verified: undefined }, NOW),
      buildDrillCard({ ...quiet, id: 'later' }, NOW),
    ];
    const log = [attempt('quiet', -10, 'pass'), attempt('scholar', -2, 'fail'), attempt('later', -1, 'pass')];
    const due = dueDrillCards(cards, log, { now: NOW });
    expect(due.map(row => row.card.id)).toEqual(['quiet', 'scholar', 'shilling']);
    expect(due[0].overdueDays).toBe(7);
    expect(dueDrillCards(cards, log, { now: NOW, limit: 1 })).toHaveLength(1);
    expect(dueDrillCards(cards, log, { now: NOW, all: true }).map(row => row.card.id)).toEqual(['quiet', 'scholar', 'later', 'shilling']);
    expect(dueDrillCards(cards, log, { now: NOW, unverified: true }).map(row => row.card.id)).toContain('unchecked');
    expect(dueDrillCards([buildDrillCard({ ...quiet, tags: ['x'] }, NOW), cards[0]], [], { tag: 'x' })).toHaveLength(1);
  });

  it('keeps first attempts apart from re-tests in the stats', () => {
    const cards = [buildDrillCard({ ...shilling, tags: ['own-games'] }, NOW), buildDrillCard(scholar, NOW), buildDrillCard({ ...quiet, verified: undefined }, NOW)];
    const log = [attempt('shilling', -9, 'pass'), attempt('shilling', -6, 'fail'), attempt('scholar', -1, 'partial'), attempt('gone', -20, 'pass')];
    const stats = drillStats(cards, log, NOW);
    expect(stats.cards).toEqual({ total: 3, verified: 2, unverified: 1, attempted: 2, due: 2, fresh: 0 });
    expect(stats.attempts).toEqual({ attempts: 4, pass: 2, partial: 1, fail: 1 });
    expect(stats.first).toEqual({ attempts: 3, pass: 2, partial: 1, fail: 0 });
    expect(stats.retests).toEqual({ attempts: 1, pass: 0, partial: 0, fail: 1 });
    expect(stats.last7Days.attempts).toBe(2);
    expect(stats.lapsed).toEqual(['shilling']);
    expect(stats.byTag).toEqual([{ tag: 'own-games', cards: 1, attempts: 2, pass: 1, partial: 0, fail: 1 }]);
  });
});

describe('drillBoard', () => {
  it('turns a threat step into a quiz of its own that says nothing about the next', () => {
    const { payload, replaced } = drillBoard('Today', [buildDrillCard(shilling, NOW), buildDrillCard(scholar, NOW), buildDrillCard(quiet, NOW)]);
    expect(replaced).toEqual([]);
    expect(payload.quizTitle).toBe('Today');
    const [reply, move, threat, own, calm] = payload.quizzes;
    expect(payload.quizzes).toHaveLength(5);
    // After the candidate, the opponent's reply is the answer.
    expect(reply.moves).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4', 'Nxe5']);
    expect(reply.steps[0].answers).toEqual([{ san: 'Qg5', verdict: 'correct', feedback: 'That is the move to see.' }]);
    expect(reply.prompt).toBe("shilling, step 1. Suppose 4. Nxe5 is played. Play the opponent's most forcing reply.");
    expect(JSON.stringify(reply)).not.toMatch(/Nxd4|hits e5/);
    expect(move.moves).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4']);
    expect(move.steps[0].answers.map(answer => [answer.san, answer.verdict])).toEqual([['Nxd4', 'correct'], ['O-O', 'correct'], ['c3', 'correct'], ['Nxe5', 'wrong']]);
    expect(move.steps[0].answers[3].feedback).not.toMatch(/Qg5/);
    // Without a candidate the threat is played from the position with the student passing.
    expect(threat.fen).toMatch(/ w /);
    expect(threat.moves).toBeUndefined();
    expect(threat.steps[0].answers[0]).toMatchObject({ san: 'Qxf7#', feedback: 'Queen takes f7, mate.' });
    expect(own.prompt).toBe('scholar, step 2. Your move.');
    expect(own.steps[0].hints).toEqual(['Which square do the queen and bishop both look at?']);
    // Nothing threatened: one quiz, with the question that does not give that away.
    expect(calm.prompt).toMatch(/^quiet\. Is the opponent threatening anything/);
  });
});

describe('cardsFromDeck', () => {
  const deck: unknown = JSON.parse(readFileSync(new URL('./fixtures/drills/deck.json', import.meta.url), 'utf8'));

  it('reads a hand-written deck, trusting the prose for its first move only', () => {
    expect(isDrillDeck(deck)).toBe(true);
    expect(isDrillDeck([shilling])).toBe(false);
    if (!isDrillDeck(deck)) return;
    const { cards, notes } = cardsFromDeck(deck);
    const built = cards.map(card => buildDrillCard(card, NOW));
    expect(built.map(card => card.id)).toEqual(['sample-deck-1', 'sample-deck-2', 'sample-deck-3']);
    expect(built[0]).toMatchObject({ side: 'white', candidate: { move: 'Nxe5', sound: false }, threat: { moves: ['Qg5'] }, accept: ['Nxd4'], avoid: ['Nxe5'] });
    expect(built[0].verified).toEqual({ how: 'diagnose + eval --depth 20 on 2026-01-10', at: '2026-01-10' });
    expect(built[0].answer).toMatch(/Nxe5 is not sound\.\nReply: Qg5 .*\nBest: Nxd4 .*\nWinning chances: 61% -> 46%/);
    expect(built[0].tags).toEqual(['sample-deck', 'standing:level']);
    expect(built[0].source).toEqual({ deck: 'sample-deck', n: 1, game: 'https://example.com/game/1', move: 4 });
    expect(built[1]).toMatchObject({ candidate: { move: 'dxe5', sound: true }, threat: { moves: ['Bxf3'] }, accept: ['dxe5'], avoid: [] });
    expect(built[2]).toMatchObject({ side: 'black', threat: { moves: ['Qxf7#'] }, accept: ['g6'] });
    expect(built[2].answer).toMatch(/Note: A threat that was on the board/);
    // The reply prose goes on to the verdict, so none of it is shown at the threat step.
    expect(built.every(card => card.threat?.note === undefined)).toBe(true);
    expect(notes[0]).toMatch(/sample-deck-1: unsound candidate Nxe5; reply Qg5; accepts Nxd4\. "reply" also names Qe7.*"best" also names O-O/);
    expect(notes[2]).toMatch(/"best" also names Qe7/);
  });

  it('copies the attempts that have a verdict and names the ones that do not', () => {
    if (!isDrillDeck(deck)) return;
    const { attempts, notes } = cardsFromDeck(deck);
    expect(attempts).toEqual([
      { card: 'sample-deck-1', at: '2026-01-11', result: 'pass', mode: 'chat, board images', note: 'Named Qg5 and Nxd4.' },
      { card: 'sample-deck-2', at: '2026-01-11', result: 'partial', mode: 'chat, board images', note: 'correct, reply not named. Judged dxe5 fine.' },
      { card: 'sample-deck-3', at: '2026-01-11', result: 'fail', mode: 'chat, board images', note: 'wrong. Would have played it.' },
    ]);
    expect(notes.at(-1)).toMatch(/attempt on sample-deck-3 \(2026-01-12\): left out, it has no verdict.*drill grade sample-deck-3/);
  });

  it('uses the lists a card gives over its prose, and leaves out a card it cannot read', () => {
    if (!isDrillDeck(deck)) return;
    const { cards, notes } = cardsFromDeck({
      ...deck,
      verified: undefined,
      attempts: [],
      cards: [
        { ...deck.cards[0], accept: ['Nxd4', 'O-O'], reply_moves: ['Qg5', 'Qe7'] },
        { ...deck.cards[1], side: 'black' },
        { ...deck.cards[2], best: 'see the eval run' },
      ],
    });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ accept: ['Nxd4', 'O-O'], threat: ['Qg5', 'Qe7'] });
    expect(cards[0].verified).toBeUndefined();
    expect(notes).toEqual([
      'sample-deck-1: unsound candidate Nxe5; reply Qg5, Qe7; accepts Nxd4, O-O',
      'sample-deck-2: left out, "side" says black but it is white to move after "before"',
      'sample-deck-3: left out, "best" names no legal move; add an "accept" list',
    ]);
  });
});
