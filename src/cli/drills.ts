/** `chess-coach drill …` — the drill bank: cards with hidden answers, an attempts log, a spaced schedule. */
import { writeFileSync } from 'node:fs';
import { DEFAULT_REVIEW_DEPTH, DRILLS_DIR } from '../config.ts';
import { drillCandidates, type DrillCandidate } from '../core/drill-candidates.ts';
import {
  DRILL_RESULTS,
  cardsFromDeck,
  checkDrillAnswer,
  drillBoard,
  drillCardView,
  drillSchedule,
  drillStats,
  dueDrillCards,
  isDrillDeck,
  type DrillAttempt,
  type DrillCard,
  type DrillCardInput,
  type DrillResult,
  type DrillTally,
} from '../core/drills.ts';
import { search } from '../engine/stockfish.ts';
import { UserError } from '../errors.ts';
import {
  addDrillCards,
  appendDrillAttempts,
  findDrillCard,
  loadDrillAttempts,
  loadDrillCards,
  removeDrillCards,
  verifyDrillCards,
} from '../store/drills.ts';
import { selectGames } from '../store/games.ts';
import { FILTER_FLAGS, FILTER_USAGE, filterOf, gameFile, reviewGames } from './games.ts';
import { dispatch, emit, json, note, num, numbered, parse, readInput, str, table, type Command } from './util.ts';

/** The most quizzes chess.frk.gg takes in one `quizzes` payload. */
const BOARD_QUIZZES = 20;

const day = (timestamp: string) => timestamp.slice(0, 10);
const sideText = (card: DrillCard) => `${card.side === 'white' ? 'White' : 'Black'} to move`;
const whereText = (card: DrillCard) => {
  if (!card.startFen) return numbered(card.moves) || 'the starting position';
  return card.moves.length ? `${numbered(card.moves, card.startFen.split(' ')[1] === 'b' ? 1 : 0)} from FEN ${card.startFen}` : `FEN ${card.fen}`;
};

/** The cards in a file: a list of them, `{ cards }`, the output of `drill candidates`, or a hand-written deck. */
function readCards(path: string): { inputs: DrillCardInput[]; attempts: DrillAttempt[]; notes: string[]; unchecked: boolean } {
  let data: unknown;
  try {
    data = JSON.parse(readInput(path));
  } catch (error) {
    throw new UserError(400, `${path} is not valid JSON: ${(error as Error).message}`);
  }
  if (isDrillDeck(data)) {
    const deck = cardsFromDeck(data);
    return { inputs: deck.cards, attempts: deck.attempts, notes: deck.notes, unchecked: false };
  }
  const object = data as { cards?: unknown; candidates?: { card: DrillCardInput }[] };
  if (Array.isArray(object.candidates)) {
    return { inputs: object.candidates.map(candidate => candidate.card), attempts: [], notes: [], unchecked: true };
  }
  const inputs = Array.isArray(data) ? data : object.cards;
  if (!Array.isArray(inputs)) throw new UserError(400, `${path} holds no cards: expected a list, { "cards": [...] }, a deck, or the output of \`drill candidates\``);
  return { inputs: inputs as DrillCardInput[], attempts: [], notes: [], unchecked: false };
}

const add: Command = {
  summary: 'Add cards from a JSON file: a list of cards, a hand-written deck (with its attempts), or the output of `drill candidates`. Same id replaces.',
  usage:
    '<file|-> [--verified "how the answers were checked"]\n\n' +
    '  A card: { "moves": "1. e4 e5 …" and/or "fen", "accept": ["Nf3", …], "answer": "…",\n' +
    '            optional "id", "prompt", "hints", "candidate" + "sound", "threat": ["Qh4"] ([] = nothing is threatened),\n' +
    '            "threatNote", "avoid", "tags", "source", "verified": { "how": "…" } }\n' +
    '  A card without "verified" (and without --verified) is stored unverified and is not served by `drill due`.\n' +
    '  A prompt or hint that names an answer is refused. Format: skill/references/drills.md',
  run(argv) {
    const { flags, args } = parse(argv, { verified: { type: 'string' } });
    if (!args[0]) throw new UserError(400, 'Give a JSON file of cards (or - for stdin)');
    const { inputs, attempts, notes, unchecked } = readCards(args[0]);
    if (unchecked && str(flags, 'verified')) note('note: these are engine-made candidates. --verified records that a coach checked every one of them.');
    const result = addDrillCards(inputs, { verified: str(flags, 'verified') });
    // A deck's attempts are copied once: the log already holding one for that card and day means it was imported before.
    const logged = new Set(loadDrillAttempts().map(attempt => `${attempt.card}|${attempt.at}`));
    const fresh = attempts.filter(attempt => !logged.has(`${attempt.card}|${attempt.at}`));
    appendDrillAttempts(fresh);
    emit(flags, { ...result, attempts: fresh.length, notes }, () =>
      [
        `Cards: ${result.added.length} added, ${result.updated.length} updated, ${result.unchanged.length} unchanged.${fresh.length ? ` Attempts copied to the log: ${fresh.length}.` : ''}`,
        result.unverified.length ? `Unverified, so not served yet (${result.unverified.length}): ${result.unverified.join(', ')}. Check each, then \`drill verify <id…> --how "…"\`.` : '',
        ...notes.map(line => `  ${line}`),
      ].filter(Boolean).join('\n'),
    );
  },
};

const scheduleText = (card: DrillCard, attempts: readonly DrillAttempt[], now = Date.now()) => {
  const schedule = drillSchedule(card.id, attempts);
  if (!schedule.dueAt) return 'new';
  const days = Math.round((Date.parse(schedule.dueAt) - now) / 86_400_000);
  return days > 0 ? `in ${days}d` : days === 0 ? 'today' : `${-days}d overdue`;
};

const list: Command = {
  summary: 'Every card in the bank, for the coach: verification, attempts, last result, when it is due. No answers.',
  usage: '[--tag TAG] [--unverified]',
  run(argv) {
    const { flags } = parse(argv, { tag: { type: 'string' }, unverified: { type: 'boolean' } });
    const attempts = loadDrillAttempts();
    const cards = loadDrillCards()
      .filter(card => !str(flags, 'tag') || card.tags.includes(str(flags, 'tag')!))
      .filter(card => !flags.unverified || !card.verified);
    const rows = cards.map(card => {
      const schedule = drillSchedule(card.id, attempts);
      return { id: card.id, side: card.side, verified: !!card.verified, attempts: schedule.attempts, last: schedule.last, dueAt: schedule.dueAt, due: scheduleText(card, attempts), tags: card.tags, source: card.source };
    });
    emit(flags, rows, () =>
      rows.length
        ? table([
            ['id', 'side', 'checked', 'attempts', 'last', 'due', 'tags'],
            ...rows.map(row => [row.id, row.side, row.verified ? 'yes' : 'NO', row.attempts, row.last ? `${row.last.result} ${day(row.last.at)}` : '-', row.due, row.tags.join(' ')]),
          ])
        : `No cards (bank: ${DRILLS_DIR}). Add some with \`drill add <file>\`.`,
    );
  },
};

const due: Command = {
  summary: 'The cards to put to the student now, as they may see them: re-tests first, then new ones. --board gives a chess.frk.gg quizzes payload. Answers are never shown.',
  usage: '[--limit N (10)] [--tag TAG] [--all] [--unverified] [--board [--title TEXT]]',
  run(argv) {
    const { flags } = parse(argv, { limit: { type: 'string' }, tag: { type: 'string' }, all: { type: 'boolean' }, unverified: { type: 'boolean' }, board: { type: 'boolean' }, title: { type: 'string' } });
    const attempts = loadDrillAttempts();
    const rows = dueDrillCards(loadDrillCards(), attempts, { limit: num(flags, 'limit') ?? 10, tag: str(flags, 'tag'), all: !!flags.all, unverified: !!flags.unverified });
    if (flags.board) {
      if (!rows.length) throw new UserError(404, 'No cards are due');
      const { payload, replaced } = drillBoard(str(flags, 'title') ?? `Drill cards (${rows.length})`, rows.map(row => row.card));
      if (replaced.length) note(`note: the stored prompt or hints of ${replaced.join(', ')} named an answer and were swapped out. Fix the cards with \`drill add\`.`);
      if (payload.quizzes.length > BOARD_QUIZZES) {
        throw new UserError(400, `The board takes ${BOARD_QUIZZES} quizzes at most and these ${rows.length} cards make ${payload.quizzes.length} (a threat step is a quiz of its own): lower --limit`);
      }
      json(payload);
      return;
    }
    const views = rows.map(row => {
      const { view, replaced } = drillCardView(row.card);
      if (replaced) note(`note: the stored prompt or hints of ${row.card.id} named an answer and were swapped out.`);
      return { ...view, attempts: row.schedule.attempts, last: row.schedule.last && { at: row.schedule.last.at, result: row.schedule.last.result }, dueAt: row.schedule.dueAt };
    });
    emit(flags, views, () => {
      if (!rows.length) return 'No cards are due.';
      const retests = rows.filter(row => row.schedule.attempts).length;
      return [
        `${rows.length} card(s): ${retests} re-test(s), ${rows.length - retests} new. Answers stay hidden: \`drill grade <id> …\` records the attempt and shows them.`,
        ...rows.flatMap((row, index) => {
          const view = views[index];
          const last = row.schedule.last;
          return [
            '',
            `${view.id}  ${sideText(row.card)}  ${last ? `${scheduleText(row.card, attempts)}, last ${last.result} ${day(last.at)}` : 'new'}`,
            `  ${whereText(row.card)}`,
            `  ${view.prompt}`,
            view.hints.length ? `  Hints held back: ${view.hints.length} (\`drill show ${view.id}\`)` : '',
          ].filter((line, i) => i === 0 || line);
        }),
      ].join('\n');
    });
  },
};

const show: Command = {
  summary: 'One card as the student may see it, with its hints. --answer adds everything hidden and the attempts so far: for the coach, after the attempt.',
  usage: '<id> [--answer]',
  run(argv) {
    const { flags, args } = parse(argv, { answer: { type: 'boolean' } });
    if (!args[0]) throw new UserError(400, 'Give a card id (see `drill list`)');
    const card = findDrillCard(loadDrillCards(), args[0]);
    const attempts = loadDrillAttempts().filter(attempt => attempt.card === card.id);
    const { view } = drillCardView(card);
    emit(flags, flags.answer ? { ...card, attempts, schedule: drillSchedule(card.id, attempts) } : view, () =>
      [
        `${view.id}  ${sideText(card)}`,
        whereText(card),
        view.prompt,
        ...view.hints.map((hint, index) => `Hint ${index + 1}: ${hint}`),
        ...(flags.answer ? ['', ...answerText(card), '', `Checked: ${card.verified ? `${card.verified.how} (${day(card.verified.at)})` : 'NO, unverified'}`, card.tags.length ? `Tags: ${card.tags.join(' ')}` : '', card.source ? `Source: ${JSON.stringify(card.source)}` : '', ...attempts.map(attemptText)] : []),
      ].filter((line, i, all) => line || all[i - 1]).join('\n'),
    );
  },
};

const answerText = (card: DrillCard) => [
  ...(card.threat ? [`Threat: ${card.threat.moves.length ? card.threat.moves.join(' or ') : 'nothing is threatened'}${card.threat.note ? `. ${card.threat.note}` : ''}`] : []),
  ...(card.candidate ? [`Candidate ${card.candidate.move}: ${card.candidate.sound ? 'sound' : 'not sound'}`] : []),
  `Accepted: ${card.accept.join(', ')}${card.avoid.length ? `. Wrong: ${card.avoid.join(', ')}` : ''}`,
  ...card.answer.split('\n').map(line => `  ${line}`),
];

const attemptText = (attempt: DrillAttempt) =>
  `${day(attempt.at)} ${attempt.result}` +
  [attempt.threat && ` threat ${attempt.threat}`, attempt.play !== undefined && ` would${attempt.play ? '' : ' not'} play it`, attempt.move && ` move ${attempt.move}`, attempt.mode && ` (${attempt.mode})`, attempt.note && `: ${attempt.note}`]
    .filter(Boolean)
    .join('');

const grade: Command = {
  summary: 'Record an attempt in the log and reveal the answer. Give the verdict, or the student\'s answer to be checked against the card, or both (the verdict wins).',
  usage:
    '<id> [pass|partial|fail] [--move SAN] [--threat SAN|none] [--play yes|no] [--hints N] [--mode chat|board|…] [--note TEXT] [--at DATE] [--in DAYS]\n\n' +
    '  --move    the move they chose           --threat  the opponent\'s move they named, or none\n' +
    '  --play    for a card with a candidate: would they play it?\n' +
    '  --at      when the attempt was made, to record an old one (default now)\n' +
    '  --in      bring the card back in this many days instead of the next step (1, 3, 7, 14, 30, 60 days after passes in a row)',
  run(argv) {
    const { flags, args } = parse(argv, {
      move: { type: 'string', short: 'm' },
      threat: { type: 'string' },
      play: { type: 'string' },
      hints: { type: 'string' },
      mode: { type: 'string' },
      note: { type: 'string' },
      at: { type: 'string' },
      in: { type: 'string' },
    });
    const [ref, verdict] = args;
    if (!ref) throw new UserError(400, 'Give a card id (see `drill due`)');
    if (verdict && !DRILL_RESULTS.includes(verdict as DrillResult)) throw new UserError(400, `The verdict is one of: ${DRILL_RESULTS.join(', ')}`);
    const play = str(flags, 'play');
    if (play !== undefined && play !== 'yes' && play !== 'no') throw new UserError(400, '--play is yes or no');
    const at = str(flags, 'at');
    if (at !== undefined && Number.isNaN(Date.parse(at))) throw new UserError(400, '--at is a date like 2026-12-07');
    const nextInDays = num(flags, 'in');
    if (nextInDays !== undefined && nextInDays < 0) throw new UserError(400, '--in is a number of days');

    const card = findDrillCard(loadDrillCards(), ref);
    const checked = checkDrillAnswer(card, { move: str(flags, 'move'), threat: str(flags, 'threat'), ...(play && { play: play === 'yes' }) });
    const result = (verdict as DrillResult | undefined) ?? checked.result;
    if (!result && checked.unlisted) {
      throw new UserError(
        400,
        `${checked.unlisted} is neither accepted nor listed as wrong on ${card.id}, and the card's accepted moves may not be all the good ones. ` +
          `Check it (\`eval --only\` against an accepted move, after \`drill show ${card.id} --answer\`), then give the verdict: drill grade ${card.id} pass|partial|fail --move ${checked.unlisted}`,
      );
    }
    if (!result) throw new UserError(400, 'Give pass, partial or fail, or the student\'s answer (--move, --threat, --play) to be checked');
    const hintsUsed = num(flags, 'hints');
    const attempt: DrillAttempt = {
      card: card.id,
      at: at ?? new Date().toISOString(),
      result,
      ...checked.said,
      ...(hintsUsed !== undefined && { hintsUsed }),
      ...(str(flags, 'mode') && { mode: str(flags, 'mode') }),
      ...(str(flags, 'note') && { note: str(flags, 'note') }),
      ...(nextInDays !== undefined && { nextInDays }),
    };
    appendDrillAttempts([attempt]);
    const schedule = drillSchedule(card.id, loadDrillAttempts());
    emit(flags, { attempt, checked: checked.parts, schedule, card }, () => {
      const parts = [
        ...Object.entries(checked.parts).map(([part, right]) => `${part} ${right ? 'right' : 'wrong'}`),
        ...(checked.unlisted ? [`move ${checked.unlisted} not on the card`] : []),
      ];
      return [
        `${card.id}: ${result}${parts.length ? ` (${parts.join(', ')}${verdict && checked.result && verdict !== checked.result ? `; checked alone it would be ${checked.result}` : ''})` : ''}. Attempt ${schedule.attempts}; back in ${schedule.intervalDays} day(s), on ${day(schedule.dueAt!)}.`,
        ...(card.verified ? [] : ['This card is unverified: its answer below has not been checked by a coach.']),
        '',
        ...answerText(card),
      ].join('\n');
    });
  },
};

const tallyCells = (tally: DrillTally) => [tally.attempts, tally.pass, tally.partial, tally.fail, tally.attempts ? `${Math.round((tally.pass / tally.attempts) * 100)}%` : '-'];

const stats: Command = {
  summary: 'The bank in numbers: cards, what is due, results on first attempts against re-tests, lapses, results by tag.',
  usage: '',
  run(argv) {
    const { flags } = parse(argv, {});
    const result = drillStats(loadDrillCards(), loadDrillAttempts());
    emit(flags, result, () => {
      const { cards } = result;
      return [
        `Cards: ${cards.total} (${cards.verified} checked, ${cards.unverified} unverified). Attempted ${cards.attempted}; re-tests due ${cards.due}; never attempted ${cards.fresh}.`,
        '',
        table([
          ['', 'attempts', 'pass', 'partial', 'fail', 'passed'],
          ['all', ...tallyCells(result.attempts)],
          ['first attempts', ...tallyCells(result.first)],
          ['re-tests', ...tallyCells(result.retests)],
          ['last 7 days', ...tallyCells(result.last7Days)],
        ]),
        '',
        result.lapsed.length ? `Failed after having been passed: ${result.lapsed.join(', ')}` : '',
        '',
        result.byTag.length ? table([['tag', 'cards', 'attempts', 'pass', 'partial', 'fail', 'passed'], ...result.byTag.map(row => [row.tag, row.cards, ...tallyCells(row)])]) : '',
        '',
        'Re-tests are the number that says whether a card stuck: a first attempt is made with the question in front of them.',
      ].filter((line, i, all) => line || all[i - 1]).join('\n');
    });
  },
};

const verify: Command = {
  summary: 'Mark cards as checked by a coach, saying how, so `drill due` serves them.',
  usage: '<id…> --how "diagnose + eval --depth 20"',
  run(argv) {
    const { flags, args } = parse(argv, { how: { type: 'string' } });
    if (!args.length || !str(flags, 'how')) throw new UserError(400, 'Give the card ids and --how "how the answers were checked"');
    const ids = verifyDrillCards(args, str(flags, 'how')!);
    emit(flags, { verified: ids }, () => `Checked: ${ids.join(', ')}`);
  },
};

const remove: Command = {
  summary: 'Take cards out of the bank. Their attempts stay in the log.',
  usage: '<id…>',
  run(argv) {
    const { flags, args } = parse(argv, {});
    if (!args.length) throw new UserError(400, 'Give the card ids');
    const ids = removeDrillCards(args);
    emit(flags, { removed: ids }, () => `Removed: ${ids.join(', ')}`);
  },
};

const candidateText = (candidate: DrillCandidate) => {
  const { card, evidence } = candidate;
  const where = `${card.source?.note ?? ''} move ${card.source?.move ?? '?'}`.trim();
  const lines = evidence.lines.map(line => `${line.move} ${line.chance}%`).join(', ');
  return [
    `${candidate.kind}  ${where}${evidence.played ? `  ${candidate.kind === 'candidate' ? 'shows' : 'game move'} ${evidence.played.move} (${evidence.played.sound ? 'sound' : 'not sound'}, ${evidence.played.chance}% after)` : ''}`,
    `  accepts ${card.accept?.join(', ')}${card.threat ? `; threat ${card.threat.length ? card.threat.join(' or ') : 'none'}` : ''}`,
    `  searched (depth ${evidence.depth}): ${lines}`,
    ...candidate.check.map(line => `  check: ${line}`),
  ].join('\n');
};

const candidates: Command = {
  summary: 'Propose cards from reviewed games (the player\'s mistakes; on request sound moves and quiet positions to mix in). Proposals only: nothing goes into the bank, and none is verified.',
  usage:
    `${FILTER_USAGE} [--limit N games (10)] [--min-loss POINTS (20)] [--per-game N (2)] [--sound N (0)] [--quiet N (0)] [--margin POINTS (5)] [--lines N (5)] [--depth N (20)] [--out FILE]\n\n` +
    '  Accepted moves are every searched line within --margin points of winning chances of the best one.\n' +
    '  A quiet position is one where neither side has a move that wins material or mates.\n' +
    '  --out writes JSON that `drill add` takes (the cards come in unverified); check and edit it first.',
  async run(argv) {
    const { flags } = parse(argv, {
      ...FILTER_FLAGS,
      limit: { type: 'string' },
      'min-loss': { type: 'string' },
      'per-game': { type: 'string' },
      sound: { type: 'string' },
      quiet: { type: 'string' },
      margin: { type: 'string' },
      lines: { type: 'string' },
      depth: { type: 'string' },
      out: { type: 'string', short: 'o' },
    });
    const file = gameFile(flags);
    const games = selectGames(file, { ...filterOf(flags), limit: num(flags, 'limit') ?? 10 });
    if (!games.length) throw new UserError(404, 'No cached games match those filters');
    const entries = await reviewGames(file, games, DEFAULT_REVIEW_DEPTH);
    const depth = num(flags, 'depth') ?? 20;
    const found = await drillCandidates(entries, (fen, moves = [], multiPV) => search(fen, moves, { depth, multiPV }), {
      minLoss: num(flags, 'min-loss'),
      perGame: num(flags, 'per-game'),
      sound: num(flags, 'sound'),
      quiet: num(flags, 'quiet'),
      margin: num(flags, 'margin'),
      lines: num(flags, 'lines'),
      onProgress: note,
    });
    const result = { note: 'Engine-made candidates, unverified. Check each one before `drill add`.', candidates: found };
    const out = str(flags, 'out');
    if (out) writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
    emit(flags, out ? { out, candidates: found.length } : result, () =>
      [
        `${found.length} candidate(s) from ${games.length} game(s). None is in the bank, and none is verified.`,
        ...found.map(candidate => `\n${candidateText(candidate)}`),
        '',
        out ? `Written to ${out}. Check and edit it, then \`drill add ${out}\` and \`drill verify\`.` : 'Add --out FILE to get JSON that `drill add` takes.',
      ].join('\n'),
    );
  },
};

export const drillCommands: Record<string, Command> = { add, list, due, show, grade, stats, verify, remove, candidates };

export const drill = (argv: string[]) =>
  dispatch('drill', drillCommands, argv, 'Drill cards with hidden answers, an attempts log and a spaced schedule (data dir: drills/).');
