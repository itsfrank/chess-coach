#!/usr/bin/env node
/**
 * chess-coach — agent-first chess toolkit CLI. `chess-coach --help` lists commands.
 */
import { UserError, errorMessage } from '../errors.ts';
import { diagnoseCommand, evalCommand, exploreCommand, factsCommand } from './analysis.ts';
import { drill } from './drills.ts';
import { games } from './games.ts';
import { board, key } from './keys.ts';
import { rep } from './rep.ts';
import { rules } from './rules.ts';
import { doctor, importChessApp } from './setup.ts';
import { out, type Command } from './util.ts';

const leaf = (command: Command) => async (argv: string[]): Promise<void> => {
  if (argv.includes('--help') || argv.includes('-h')) {
    out(`${command.summary}\n\nUsage: ${command.usage}`);
    return;
  }
  await command.run(argv);
};

const GROUPS: Record<string, { summary: string; run: (argv: string[]) => Promise<void> | void }> = {
  eval: { summary: evalCommand.summary, run: leaf({ ...evalCommand, usage: `chess-coach eval ${evalCommand.usage}` }) },
  explore: { summary: exploreCommand.summary, run: leaf({ ...exploreCommand, usage: `chess-coach explore ${exploreCommand.usage}` }) },
  facts: { summary: factsCommand.summary, run: leaf({ ...factsCommand, usage: `chess-coach facts ${factsCommand.usage}` }) },
  diagnose: { summary: diagnoseCommand.summary, run: leaf({ ...diagnoseCommand, usage: `chess-coach diagnose ${diagnoseCommand.usage}` }) },
  shot: {
    summary: 'Render board PNG/SVG screenshots with arrows, highlights, badges, eval (see --help).',
    run: async argv => {
      await (await import('../render/board-shot.ts')).main(argv);
    },
  },
  rep: { summary: 'Repertoires: import, inspect, consolidate (findings/accept/dismiss), analyze, gaps, scan, export.', run: rep },
  rules: { summary: 'Human-authored rulesets: show, match, audit vs repertoire, check games, quiz, validate.', run: rules },
  games: { summary: 'chess.com games: fetch/cache, list, show, engine review, profile, scorecard (trend numbers), self-review.', run: games },
  drill: { summary: 'Drill cards with hidden answers: add (cards, decks), due, grade, stats, candidates from games.', run: drill },
  board: { summary: board.summary, run: leaf(board) },
  key: { summary: 'Stored API keys (chess.frk.gg, Lichess): set once, then every conversation uses them.', run: key },
  doctor: { summary: doctor.summary, run: leaf({ ...doctor, usage: 'chess-coach doctor' }) },
  'import-chess-app': { summary: importChessApp.summary, run: leaf({ ...importChessApp, usage: `chess-coach import-chess-app ${importChessApp.usage}` }) },
};

async function main(argv: string[]) {
  const [group, ...rest] = argv;
  if (!group || group === '--help' || group === '-h' || group === 'help') {
    out(
      [
        'chess-coach — agent-first chess toolkit. Text output by default; add --json for structured output.',
        'Positions: moves like "1. d4 d5 2. c4" (SAN/UCI/PGN fragment) and/or --fen.',
        '',
        ...Object.entries(GROUPS).map(([name, g]) => `  ${name.padEnd(17)} ${g.summary}`),
        '',
        'Run `chess-coach <command> --help` for details. Docs: SKILL.md in the toolkit root.',
      ].join('\n'),
    );
    return;
  }
  const target = GROUPS[group];
  if (!target) throw new UserError(400, `Unknown command "${group}". Run chess-coach --help.`);
  await target.run(rest);
}

main(process.argv.slice(2)).then(
  () => process.exit(process.exitCode ?? 0),
  (error: unknown) => {
    process.stderr.write(`chess-coach: ${errorMessage(error, String(error))}\n`);
    if (!(error instanceof UserError) && process.env.CHESS_COACH_DEBUG) console.error(error);
    process.exit(1);
  },
);
