/** Single-position tools: engine eval, Lichess explorer, board facts, move diagnosis. */
import { ENGINE } from '../config.ts';
import { diagnoseMove } from '../core/diagnosis.ts';
import { describeLine, positionFacts, positionalFacts } from '../core/facts.ts';
import type { Analysis, Evaluation } from '../core/protocol.ts';
import { search } from '../engine/stockfish.ts';
import { UserError } from '../errors.ts';
import { explore, speeds as allSpeeds } from '../sources/lichess.ts';
import { cp, emit, list, num, numbered, parse, pct, position, str, table, type Command } from './util.ts';

const POSITION_FLAGS = { fen: { type: 'string' as const, short: 'f' } };
const POSITION_USAGE = '[moves] [--fen FEN]   (moves: "1. d4 d5 2. c4" or "d4 d5 c4", SAN/UCI)';

export const evalText = (evaluation: Evaluation) =>
  evaluation.type === 'mate'
    ? evaluation.value === 0
      ? `mate (${'winner' in evaluation ? evaluation.winner : '?'} wins)`
      : `M${evaluation.value}`
    : cp(evaluation.value);

function renderAnalysis(result: Analysis, plyOffset: number) {
  const rows = result.moves.map((move, i) => [
    `${i + 1}.`,
    evalText(move.evaluation),
    numbered(move.continuation, plyOffset),
  ]);
  return [`depth ${result.depth}, scores from White's view`, table(rows)].join('\n');
}

const plyOf = (fen: string) => {
  const [, turn, , , , fullmove] = fen.split(' ');
  return (Number(fullmove) - 1) * 2 + (turn === 'b' ? 1 : 0);
};

export const evalCommand: Command = {
  summary: 'Stockfish MultiPV analysis of a position (White-perspective scores).',
  usage: `${POSITION_USAGE} [--depth N | --time SECONDS] [--multipv K] [--only SAN,SAN]`,
  async run(argv) {
    const { flags, args } = parse(argv, {
      ...POSITION_FLAGS,
      depth: { type: 'string', short: 'd' },
      time: { type: 'string', short: 't' },
      multipv: { type: 'string', short: 'k' },
      only: { type: 'string' },
    });
    const pos = position(args.join(' '), str(flags, 'fen'));
    const depth = num(flags, 'depth');
    const time = num(flags, 'time');
    const result = await search(pos.fen, [], {
      depth: depth ?? (time ? undefined : 18),
      movetimeMs: time ? time * 1000 : undefined,
      multiPV: num(flags, 'multipv') ?? ENGINE.multiPV,
      searchMoves: list(flags, 'only'),
    });
    emit(flags, { ...result, moves: result.moves, line: pos.moves }, () =>
      [pos.moves.length ? `after ${numbered(pos.moves)}` : `fen ${pos.fen}`, renderAnalysis(result, plyOf(pos.fen))].join('\n'),
    );
  },
};

export const exploreCommand: Command = {
  summary: 'Lichess opening-explorer move frequencies (needs a Lichess token).',
  usage: `${POSITION_USAGE} [--ratings 1200,1400] [--speeds blitz,rapid,classical]`,
  async run(argv) {
    const { flags, args } = parse(argv, {
      ...POSITION_FLAGS,
      ratings: { type: 'string', short: 'r' },
      speeds: { type: 'string', short: 's' },
    });
    const pos = position(args.join(' '), str(flags, 'fen'));
    const speedList = list(flags, 'speeds') ?? ['blitz', 'rapid', 'classical'];
    for (const speed of speedList) {
      if (!allSpeeds.includes(speed)) throw new UserError(400, `Unknown speed ${speed}`);
    }
    const result = await explore(pos.fen, {
      ratings: list(flags, 'ratings')?.map(Number) ?? [1200, 1400],
      speeds: speedList,
    });
    emit(flags, result, () => {
      const head = `${result.opening ? `${result.opening.eco} ${result.opening.name} — ` : ''}${result.totalGames} games (ratings ${result.filters.ratings.join(',')}; ${result.filters.speeds.join(',')})`;
      const rows = result.moves.map(move => {
        const total = move.games || 1;
        return [
          move.san,
          move.frequency === null ? '-' : pct(move.frequency),
          `${move.games}`,
          `W${Math.round((move.whiteWins / total) * 100)} D${Math.round((move.draws / total) * 100)} B${Math.round((move.blackWins / total) * 100)}`,
        ];
      });
      return [head, table([['move', 'share', 'games', 'result%'], ...rows])].join('\n');
    });
  },
};

/** One `describeLine` step as prose: "4. Bxc6 — bishop b5 takes knight on c6; attacks pawn b7". */
function stepText(step: object): string {
  const { move, does, ...rest } = step as Record<string, unknown>;
  const extras = Object.entries(rest).map(
    ([key, value]) =>
      `${key.replace(/[A-Z]/g, c => ' ' + c.toLowerCase())} ${Array.isArray(value) ? value.join(', ') : String(value)}`,
  );
  return [`${move} — ${does}`, ...extras].join('; ');
}

export const factsCommand: Command = {
  summary: 'Board facts computed by rules: pieces, material, attacked/pinned, structure; optionally a line.',
  usage: `${POSITION_USAGE} [--line "Nf3 Nc6 Bb5"]`,
  run(argv) {
    const { flags, args } = parse(argv, { ...POSITION_FLAGS, line: { type: 'string', short: 'l' } });
    const pos = position(args.join(' '), str(flags, 'fen'));
    const facts = positionFacts(pos.fen);
    const structure = positionalFacts(pos.fen);
    const lineMoves = str(flags, 'line') ? position(str(flags, 'line'), pos.fen).moves : [];
    const line = lineMoves.length ? describeLine(pos.fen, lineMoves) : null;
    emit(flags, { fen: pos.fen, facts, structure, line }, () =>
      [
        `fen ${pos.fen}`,
        `${facts.toMove}${facts.check ? ' (in check)' : ''}`,
        `White: ${facts.white}`,
        `Black: ${facts.black}`,
        `Material: ${facts.material}`,
        facts.attacked.length ? `Attacked: ${facts.attacked.join('; ')}` : 'Nothing attacked',
        facts.pinned.length ? `Pinned: ${facts.pinned.join('; ')}` : '',
        structure.length ? `Structure:\n  - ${structure.join('\n  - ')}` : '',
        line ? `Line:\n  ${line.steps.map(stepText).join('\n  ')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    );
  },
};

export const diagnoseCommand: Command = {
  summary: 'What a move missed or allowed (engine + board facts), from the given position.',
  usage: `${POSITION_USAGE} --move SAN [--time SECONDS]`,
  async run(argv) {
    const { flags, args } = parse(argv, {
      ...POSITION_FLAGS,
      move: { type: 'string', short: 'm' },
      time: { type: 'string', short: 't' },
    });
    const move = str(flags, 'move');
    if (!move) throw new UserError(400, '--move is required');
    const pos = position(args.join(' '), str(flags, 'fen'));
    const movetimeMs = (num(flags, 'time') ?? 2) * 1000;
    const result = await diagnoseMove(pos.fen, move, (fen, moves = [], multiPV) =>
      search(fen, moves, { movetimeMs, multiPV }),
    );
    emit(flags, result, () =>
      [
        `${result.move}: winning chances ${result.chances.before}% → ${result.chances.after}% (lost ${result.chances.lost})`,
        result.finding ? `Finding: ${result.finding}` : '',
        result.better.length ? `Better: ${result.better.join(', ')}` : '',
        result.reply ? `Reply: ${result.reply.move} (${result.reply.line.join(' ')})${result.reply.wins ? ` wins ${result.reply.wins}` : ''}` : '',
        result.threatBefore ? `Threat before: ${result.threatBefore.move} wins ${result.threatBefore.wins}${result.threatBefore.stillThere ? ' (still there)' : ''}` : '',
        result.best ? `Engine: ${result.best.move} (${result.best.line.join(' ')})${result.best.wins ? ` wins ${result.best.wins}` : ''}` : '',
        result.positional ? `After move: ${result.positional.afterMove.join('; ')}\nAfter best: ${result.positional.afterBest.join('; ')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    );
  },
};
