/** `chess-coach rules …` — human-authored decision-order rulebooks in `<data dir>/rulesets/<side>-<name>.json`. */
import { readFileSync } from 'node:fs';
import { formatPath } from '../core/repertoire.ts';
import { UserError } from '../errors.ts';
import { auditGameRules, auditRulesAgainstGraph, auditSyncChecklist } from '../rules/audit.ts';
import { movesNamedIn, quizSpoilers, ruleBoardLines, ruleQuizBoard } from '../rules/board.ts';
import { buildRuleQuiz, findRule, matchRulesForPosition, validateRuleset } from '../rules/match.ts';
import type { RepertoireRule, RuleExample, SideRuleset } from '../rules/schema.ts';
import { RULESETS_DIR } from '../config.ts';
import { listRulesetFiles, loadRuleset, loadRulesetIfAny } from '../rules/store.ts';
import { cachedGames, fetchGames, selectGames } from '../store/games.ts';
import { RepertoireStore } from '../store/repertoires.ts';
import { userOf } from './games.ts';
import { dispatch, emit, note, num, numbered, parse, position, str, type Command } from './util.ts';

/** First argument: a rulebook id (`black-benko`) or a side (`black` = all Black rulebooks merged). */
const rulesetArg = (raw: string | undefined): SideRuleset => {
  if (!raw) throw new UserError(400, 'First argument: a rulebook id (see `rules list`) or white/black');
  return loadRuleset(raw);
};

/** An example line with the decision move bracketed: `1. d4 d5 2. [c4] e6`. */
function exampleText(example: RuleExample) {
  const marked = example.moves.map((san, i) => (i === example.decisionPly ? `[${san}]` : san));
  return numbered(marked);
}

function ruleText(rule: RepertoireRule, verbose: boolean) {
  const head = `${rule.id}: ${rule.trigger} → ${rule.action} — ${rule.summary}`;
  if (!verbose) return head;
  return [
    head,
    ...(rule.details ?? []).map(detail => `    • ${detail}`),
    ...rule.examples.map(ex => `    ex ${ex.id}: ${exampleText(ex)}${ex.avoid ? ` (not ${ex.avoid})` : ''}${ex.note ? ` — ${ex.note}` : ''}`),
    ...(rule.match ?? []).map((item, i) => `    detect[${i}]: when ${JSON.stringify(item.when)} play ${JSON.stringify(item.play)}${item.avoid ? ` avoid ${item.avoid}` : ''}`),
  ].join('\n');
}

/** Sidebar lines longer than this from move 1 are hard to read: the board draws an arrow per move on hover. */
const LONG_LINE = 8;

/**
 * Emits board-session `lines` for the examples of `rules` (chess.frk.gg `POST /api/sessions/:id/state`).
 * With `from` they continue from that position; otherwise they replay from move 1, with a note
 * on stderr when that makes them long.
 */
function emitBoardLines(what: string, rules: RepertoireRule[], from: string | undefined) {
  const base = from === undefined ? undefined : position(from).moves;
  const { lines, skipped, shared } = ruleBoardLines(rules, base);
  if (base) {
    const where = base.length ? `the position after ${numbered(base)}` : 'the start position';
    if (!lines.length) throw new UserError(404, `No example of ${what} continues from ${where}`);
    if (skipped.length) note(`note: left out ${skipped.length} example(s) that don't continue from ${where}: ${skipped.join(', ')}`);
  } else {
    const long = lines.filter(line => line.moves.length > LONG_LINE);
    if (long.length) {
      const longest = Math.max(...long.map(line => line.moves.length));
      // Only point at the shared opening when starting there actually makes the lines short.
      const fix = shared.length && longest - shared.length <= LONG_LINE
        ? `They all begin ${numbered(shared)}: with the board there, --from "${numbered(shared)}" gives lines of at most ${longest - shared.length} moves.`
        : 'They branch at different positions, so show one position at a time: put the board on it and pass --from "<board moves>".';
      note(`note: ${long.length} of ${lines.length} lines run more than ${LONG_LINE} moves from move 1 (longest ${longest}), and the board draws an arrow for every move on hover. ${fix}`);
    }
  }
  emit({ json: true }, lines, () => '');
}

const listCmd: Command = {
  summary: 'List rulebooks (one file each) with their sections.',
  usage: '',
  run(argv) {
    const { flags } = parse(argv, {});
    const rows = listRulesetFiles().map(({ id, side, file }) => {
      const r = loadRuleset(id);
      return { id, side, name: r.name, status: r.status, repertoire: r.repertoire ?? null, file, sections: r.sections.map(s => ({ id: s.id, title: s.title, rules: s.rules.length })), sync: r.syncChecklist.length };
    });
    emit(flags, rows, () =>
      rows
        .map(r => `${r.id}: ${r.name} [${r.status}]${r.repertoire ? ` — repertoire "${r.repertoire}"` : ''}\n${r.sections.map(s => `  ${s.id}: ${s.title} (${s.rules} rules)`).join('\n')}\n  sync checklist: ${r.sync} items`)
        .join('\n') || `No rulebooks in ${RULESETS_DIR}.`,
    );
  },
};

const show: Command = {
  summary: 'Show a ruleset, one section, or one rule (with examples and detectors). --board-lines emits session lines; --from "<board moves>" starts them at that position.',
  usage: '<rulebook|side> [sectionId|ruleId] [--board-lines [--from "<moves>"]]',
  run(argv) {
    const { flags, args } = parse(argv, { 'board-lines': { type: 'boolean' }, from: { type: 'string' } });
    const ruleset = rulesetArg(args[0]);
    const id = args[1];
    if (id) {
      const found = findRule(ruleset, id);
      if (found) {
        if (flags['board-lines']) return void emitBoardLines(`rule ${id}`, [found.rule], str(flags, 'from'));
        return void emit(flags, found, () => `[${found.section.title}]\n${ruleText(found.rule, true)}`);
      }
      const section = ruleset.sections.find(s => s.id === id);
      if (!section) throw new UserError(404, `No rule or section "${id}"`);
      if (flags['board-lines']) return void emitBoardLines(`section ${id}`, section.rules, str(flags, 'from'));
      return void emit(flags, section, () => [`§${section.step} ${section.title} — ${section.subtitle}`, ...section.rules.map(r => ruleText(r, true))].join('\n'));
    }
    emit(flags, ruleset, () =>
      [
        `${ruleset.name} (${ruleset.side}, ${ruleset.status}) — ${ruleset.subtitle}`,
        ...ruleset.sections.flatMap(section => [`\n§${section.step} ${section.title} — ${section.subtitle}`, ...section.rules.map(rule => '  ' + ruleText(rule, false))]),
      ].join('\n'),
    );
  },
};

const match: Command = {
  summary: 'Which rules fire in a position, and what they recommend.',
  usage: '<rulebook|side> <moves>',
  run(argv) {
    const { flags, args } = parse(argv, {});
    const ruleset = rulesetArg(args[0]);
    const pos = position(args.slice(1).join(' '));
    const matches = matchRulesForPosition(ruleset, pos.moves);
    emit(flags, matches.map(m => ({ rule: m.rule.id, section: m.section.id, trigger: m.rule.trigger, action: m.rule.action, recommendedMove: m.recommendedMove, avoidMove: m.avoidMove, via: m.via, example: m.example?.id, reason: m.reason })), () =>
      matches.length
        ? matches.map(m => `${m.rule.id} [${m.via}]: play ${m.recommendedMove ?? '(n/a)'}${m.avoidMove ? `, not ${m.avoidMove}` : ''} — ${m.reason}`).join('\n')
        : `No rule fires after ${pos.moves.length ? formatPath(pos.moves) : 'the start'}.`,
    );
  },
};

function auditOne(ruleset: SideRuleset, repRef: string, only: string | undefined) {
  const s = new RepertoireStore();
  const stored = s.resolve(repRef);
  const computed = s.compute(stored);
  const { evals } = s.knowledge(computed);
  const compliance = auditRulesAgainstGraph(ruleset, computed.graph, evals);
  const sync = auditSyncChecklist(ruleset, computed.graph);
  const entries = Object.values(compliance).filter(c => !only || c.ruleId === only);
  const lines = [`${ruleset.id ?? ruleset.side}: ${ruleset.name} vs repertoire "${stored.name}"`];
  for (const entry of entries.sort((a, b) => b.exceptions.length - a.exceptions.length)) {
    lines.push(`${entry.ruleId}: followed ${entry.followed.length}, exceptions ${entry.exceptions.length}`);
    for (const ex of entry.exceptions.slice(0, only ? 100 : 8)) {
      lines.push(`    ${formatPath(ex.path) || '(start)'}: book ${ex.actual.join('/')} vs rule ${ex.recommended}${ex.deltaCp !== null ? ` (${ex.deltaCp >= 0 ? '+' : ''}${ex.deltaCp}cp)` : ''}`);
    }
  }
  const unused = ruleset.sections.flatMap(sec => sec.rules).filter(rule => !compliance[rule.id]).map(rule => rule.id);
  if (unused.length && !only) lines.push(`never fires in this repertoire: ${unused.join(', ')}`);
  const items = ruleset.syncChecklist.map(item => ({ item, audit: sync[item.id] }));
  const pending = items.filter(i => i.audit.status !== 'synced');
  lines.push('', `Sync checklist: ${items.length - pending.length}/${items.length} synced`);
  for (const { item, audit: a } of pending) lines.push(`  ${a.status.padEnd(7)} ${item.id}: ${item.title} — want ${item.toMove}${item.fromMove ? ` (not ${item.fromMove})` : ''}; book has ${a.actualMoves.join('/') || 'nothing'}`);
  return { json: { ruleset: ruleset.id ?? ruleset.side, repertoire: stored.name, compliance: entries, unused, sync }, text: lines.join('\n') };
}

const audit: Command = {
  summary: 'Check repertoires against rulebooks: per-rule compliance, exceptions (eval delta), unused rules, sync checklist.',
  usage: '<rulebook|side> [--rep REF] [--rule ID]   (a side audits each of its rulebooks against its own "repertoire")',
  run(argv) {
    const { flags, args } = parse(argv, { rep: { type: 'string' }, rule: { type: 'string' } });
    const ref = args[0];
    if (!ref) throw new UserError(400, 'Give a rulebook id or side');
    const books = (ref === 'white' || ref === 'black') && !str(flags, 'rep')
      ? listRulesetFiles().filter(entry => entry.side === ref).map(entry => loadRuleset(entry.id))
      : [loadRuleset(ref)];
    const results = books.map(book => auditOne(book, str(flags, 'rep') ?? book.repertoire ?? book.side, str(flags, 'rule')));
    emit(flags, results.map(r => r.json), () => results.map(r => r.text).join('\n\n'));
  },
};

const checkGame: Command = {
  summary: 'Check games against the ruleset: one game (moves) or a user\'s recent games (--user).',
  usage: '<rulebook|side> [moves] | [--user NAME (default: configured)] [--last N (30)] [--plies N (24)] [--refresh]',
  async run(argv) {
    const { flags, args } = parse(argv, {
      user: { type: 'string', short: 'u' },
      last: { type: 'string', short: 'n' },
      plies: { type: 'string' },
      refresh: { type: 'boolean' },
    });
    const ruleset = rulesetArg(args[0]);
    const side = ruleset.side;
    const maxPlies = num(flags, 'plies') ?? 24;
    const movesText = args.slice(1).join(' ');
    if (movesText) {
      const pos = position(movesText);
      const result = auditGameRules(pos.moves, ruleset, maxPlies);
      return void emit(flags, result, () =>
        result.checks.length
          ? result.checks.map(c => `${c.followed ? '✓' : '✗'} ${numbered([c.played], c.ply)} ${c.followed ? '' : `(rule ${c.ruleId}: ${c.recommended})`} ${c.followed ? c.ruleId : c.reason}`).join('\n')
          : 'No rule applied in this game\'s opening.',
      );
    }
    const user = userOf(str(flags, 'user'));
    const last = num(flags, 'last') ?? 30;
    let file = cachedGames(user);
    if (!file || flags.refresh) file = await fetchGames(user, Math.max(last * 2, 50), note);
    const games = selectGames(file, { color: side, limit: last });
    const broken = new Map<string, { count: number; recommended: string; played: Map<string, number>; example: string[]; urls: string[] }>();
    let followed = 0;
    let checks = 0;
    for (const game of games) {
      const result = auditGameRules(game.moves, ruleset, maxPlies);
      checks += result.checks.length;
      followed += result.followed.length;
      for (const c of result.broken) {
        const keyed = `${c.ruleId}|${game.moves.slice(0, c.ply).join(' ')}`;
        const entry = broken.get(keyed) ?? { count: 0, recommended: c.recommended, played: new Map<string, number>(), example: game.moves.slice(0, c.ply), urls: [] as string[] };
        entry.count++;
        entry.played.set(c.played, (entry.played.get(c.played) ?? 0) + 1);
        entry.urls.push(game.url);
        broken.set(keyed, entry);
      }
    }
    const rows = [...broken.entries()].map(([key, v]) => ({ rule: key.split('|')[0], at: v.example, recommended: v.recommended, played: Object.fromEntries(v.played), count: v.count, games: v.urls })).sort((a, b) => b.count - a.count);
    emit(flags, { games: games.length, checks, followed, broken: rows }, () =>
      [
        `${games.length} recent ${side} games of ${file!.username}: ${followed}/${checks} rule decisions followed`,
        ...rows.map(r => `  ${r.count}× ${formatPath(r.at) || '(start)'}: played ${Object.entries(r.played).map(([san, n]) => `${san}×${n}`).join(', ')} — rule ${r.rule} says ${r.recommended}`),
      ].join('\n'),
    );
  },
};

const quiz: Command = {
  summary: 'Quiz deck from rule examples. --board emits a chess.frk.gg `quizzes` payload whose prompts and hints never name the answer.',
  usage: '<rulebook|side> [--section ID] [--board] [--limit N]',
  run(argv) {
    const { flags, args } = parse(argv, { section: { type: 'string' }, board: { type: 'boolean' }, limit: { type: 'string' } });
    const ruleset = rulesetArg(args[0]);
    const section = str(flags, 'section');
    const deck = buildRuleQuiz(ruleset).filter(item => !section || item.section.id === section).slice(0, num(flags, 'limit') ?? 20);
    if (flags.board) {
      const { payload, replaced } = ruleQuizBoard(`${ruleset.name} rules`, deck);
      if (replaced.length) note(`note: ${replaced.length} prompt(s) named their own answer and were replaced with a neutral one: ${replaced.join(', ')}. Reword quizPrompt in the rulebook (\`rules validate\` lists them).`);
      return void emit({ json: true }, payload, () => '');
    }
    const spoiled = (item: (typeof deck)[number]) => movesNamedIn(item.prompt, item.acceptedMoves);
    emit(flags, deck.map(item => ({ id: item.id, rule: item.rule.id, prompt: item.prompt, lead: item.example.moves.slice(0, item.example.decisionPly), accepted: item.acceptedMoves, promptNames: spoiled(item) })), () =>
      deck.map(item => `${item.id}: ${item.prompt}\n    after ${numbered(item.example.moves.slice(0, item.example.decisionPly)) || '(start)'} — answer ${item.acceptedMoves.join(' / ')}${spoiled(item).length ? `\n    ! the prompt names the answer (${spoiled(item).join(', ')}); --board swaps in a neutral prompt` : ''}`).join('\n'),
    );
  },
};

const validate: Command = {
  summary: 'Validate ruleset JSON (ids, legal example lines, decision plies, detector syntax). Warns about quiz prompts that name their answer.',
  usage: '[rulebook|side|file.json]...',
  run(argv) {
    const { flags, args } = parse(argv, {});
    const targets: { label: string; ruleset: SideRuleset }[] = args.length
      ? args.map(arg =>
          arg.endsWith('.json')
            ? { label: arg, ruleset: JSON.parse(readFileSync(arg, 'utf8')) as SideRuleset }
            : { label: arg, ruleset: loadRuleset(arg) },
        )
      : [
          ...listRulesetFiles().map(({ id }) => ({ label: id, ruleset: loadRuleset(id) })),
          // Merged per side too, to catch duplicate ids across rulebooks.
          ...(['white', 'black'] as const).flatMap(side => {
            const merged = loadRulesetIfAny(side);
            return merged?.sources ? [{ label: `${side} (merged)`, ruleset: merged }] : [];
          }),
        ];
    const results = targets.map(t => {
      const problems = validateRuleset(t.ruleset);
      // Spoiler warnings need legal example lines, and the merged per-side view would repeat them.
      const warnings = problems.length || t.label.endsWith('(merged)') ? [] : quizSpoilers(t.ruleset);
      return { ruleset: t.label, problems, warnings };
    });
    emit(flags, results, () =>
      results
        .map(r => {
          const head = r.problems.length ? `${r.ruleset}: ${r.problems.length} problem(s)\n  ${r.problems.join('\n  ')}` : `${r.ruleset}: ok`;
          return r.warnings.length ? `${head}\n  ${r.warnings.length} warning(s)\n  ${r.warnings.join('\n  ')}` : head;
        })
        .join('\n'),
    );
    if (results.some(r => r.problems.length)) process.exitCode = 1;
  },
};

export const rulesCommands: Record<string, Command> = {
  list: listCmd,
  show,
  match,
  audit,
  'check-game': checkGame,
  quiz,
  validate,
};

export const rules = (argv: string[]) =>
  dispatch(
    'rules',
    rulesCommands,
    argv,
    `Rulebooks live in ${RULESETS_DIR}/<side>-<name>.json (edit them directly; see skill/references/rules-format.md). A bare white/black ref merges all of that side's rulebooks. Run \`rules validate\` after edits.`,
  );
