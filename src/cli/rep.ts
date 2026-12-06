/** `chess-coach rep …` — imported repertoires: inspect, consolidate, analyze, audit, export. */
import { writeFileSync } from 'node:fs';
import { Chess } from 'chess.js';
import { auditMoves } from '../core/soundness.ts';
import {
  exportGraphToPgn,
  isMine,
  positionKey,
  type Graph,
  type RepNode,
} from '../core/repertoire.ts';
import { alternatives, nodeAt, subtreeDecisions } from '../core/graph.ts';
import { UserError } from '../errors.ts';
import { simulateSingleMove } from '../rules/audit.ts';
import { conditionHolds, matchRulesForPosition } from '../rules/match.ts';
import type { Condition } from '../rules/schema.ts';
import { loadRulesetIfAny } from '../rules/store.ts';
import { RepertoireStore, type FindingView, type Report } from '../store/repertoires.ts';
import { evalText } from './analysis.ts';
import { userOf } from './games.ts';
import {
  cp,
  dispatch,
  emit,
  jsonArg,
  json,
  list,
  note,
  num,
  numbered,
  out,
  parse,
  pct,
  position,
  readInput,
  str,
  table,
  type Command,
} from './util.ts';

const store = (depth?: number) => new RepertoireStore({ depth });


const fmtPath = (path: readonly string[]) => (path.length ? numbered(path) : '(start)');

function findingLine(f: FindingView): string {
  const at = fmtPath(f.path);
  const delta = f.verdict ? `${f.verdict.delta >= 0 ? '+' : ''}${f.verdict.delta}cp` : 'unevaluated';
  const parts = [
    `${f.handle}`,
    `${f.saved >= 0 ? '-' : '+'}${Math.abs(f.saved)} dec`,
    `${f.openLines} open`,
    delta,
    f.reach !== null ? `reach ${pct(f.reach)}` : '',
  ].filter(Boolean);
  const why = f.source === 'habit' && f.habit
    ? ` [habit: played ${f.habit.count}× vs book ${f.habit.followed}×]`
    : f.peers
      ? ` [${f.peers.reason}: ${f.peers.count} peers play ${f.proposed}]`
      : f.direct
        ? ' [transposes]'
        : '';
  const rule = f.ruleCheck
    ? f.ruleCheck.verdict === 'agrees'
      ? ` ✓ matches rule ${f.ruleCheck.ruleId}`
      : f.ruleCheck.verdict === 'contradicts'
        ? ` ✗ contradicts rule ${f.ruleCheck.ruleId} (${f.ruleCheck.recommended})`
        : ` (rule ${f.ruleCheck.ruleId} says ${f.ruleCheck.recommended})`
    : '';
  return `${parts.join(' | ')}\n    ${at}: ${f.current} → ${f.proposed}${why}${rule}${f.dismissed ? ' (dismissed)' : ''}`;
}

/** Filters/sorts findings per CLI flags. */
function selectFindings(report: Report, flags: Record<string, unknown>) {
  const maxLoss = typeof flags['max-loss'] === 'string' ? Number(flags['max-loss']) : undefined;
  const under = typeof flags.under === 'string' ? position(flags.under).moves : undefined;
  return report.findings
    .filter(f => flags.all || !f.dismissed)
    .filter(f => !flags['zero-open'] || f.openLines === 0)
    .filter(f => !flags.source || f.source === flags.source)
    .filter(f => maxLoss === undefined || (f.verdict !== null && f.verdict.delta >= -maxLoss))
    .filter(f => !flags.evaluated || f.verdict !== null)
    .filter(f => !flags['rule-safe'] || f.ruleCheck?.verdict !== 'contradicts')
    .filter(f => !under || under.every((san, i) => f.path[i] === san))
    .sort(
      (a, b) =>
        Number(a.openLines > 0) - Number(b.openLines > 0) ||
        b.saved - a.saved ||
        (b.verdict?.delta ?? -1e9) - (a.verdict?.delta ?? -1e9),
    );
}

const list_: Command = {
  summary: 'List imported repertoires.',
  usage: '[--json]',
  run(argv) {
    const { flags } = parse(argv, {});
    const s = store();
    const rows = s.all().map(stored => {
      const report = s.report(stored.id);
      return { id: stored.id, name: stored.name, side: stored.side, decisions: report.decisions, positions: report.positions, changes: stored.changes.length, dismissed: stored.dismissed.length, importedAt: stored.importedAt };
    });
    emit(flags, rows, () =>
      rows.length
        ? table([['id', 'side', 'decisions', 'positions', 'changes', 'name'], ...rows.map(r => [r.id.slice(0, 8), r.side, r.decisions, r.positions, r.changes, r.name])])
        : 'No repertoires. Import one with `chess-coach rep import file.pgn`.',
    );
  },
};

const importCmd: Command = {
  summary: 'Import a PGN repertoire (variations allowed; e.g. a Chessbook export). `-` reads stdin.',
  usage: '<file.pgn|-> [--name NAME] [--side white|black]',
  run(argv) {
    const { flags, args } = parse(argv, { name: { type: 'string' }, side: { type: 'string' } });
    if (!args[0]) throw new UserError(400, 'Give a PGN file (or - for stdin)');
    const side = str(flags, 'side') as 'white' | 'black' | undefined;
    const stored = store().import(readInput(args[0]), { name: str(flags, 'name'), side });
    emit(flags, stored, () => `Imported ${stored.side} repertoire "${stored.name}" as ${stored.id.slice(0, 8)}`);
  },
};

const update: Command = {
  summary: 'Replace a repertoire\'s PGN in place (keeps id, dismissed, games; changes kept unless --reset-changes).',
  usage: '<ref> <file.pgn|-> [--reset-changes]',
  run(argv) {
    const { flags, args } = parse(argv, { 'reset-changes': { type: 'boolean' } });
    if (args.length < 2) throw new UserError(400, 'Usage: rep update <ref> <file.pgn>');
    const result = store().update(args[0], readInput(args[1]), { resetChanges: !!flags['reset-changes'] });
    emit(flags, result, () =>
      [
        `Updated "${result.stored.name}": ${result.before.decisions} → ${result.after.decisions} decisions (${result.before.positions} → ${result.after.positions} positions)`,
        result.inactiveChanges.length
          ? `${result.inactiveChanges.length} accepted change(s) no longer apply (likely already in the new PGN): ${result.inactiveChanges.map(c => `${c.from}→${c.to}`).join(', ')}`
          : '',
      ].filter(Boolean).join('\n'),
    );
  },
};

const remove: Command = {
  summary: 'Delete a repertoire file.',
  usage: '<ref>',
  run(argv) {
    const { flags, args } = parse(argv, {});
    const removed = store().remove(args[0]);
    emit(flags, { removed: removed.id }, () => `Removed ${removed.name} (${removed.id.slice(0, 8)})`);
  },
};

const show: Command = {
  summary: 'Summary: size, analysis coverage, top branches by decisions, proposal counts.',
  usage: '<ref> [--depth-branches N]',
  run(argv) {
    const { flags, args } = parse(argv, {});
    const s = store();
    const report = s.report(args[0]);
    const { graph } = s.compute(s.resolve(report.id));
    const active = report.findings.filter(f => !f.dismissed);
    const buckets = {
      zeroOpen: active.filter(f => f.openLines === 0).length,
      sound: active.filter(f => f.verdict && f.verdict.delta >= -25).length,
      unsound: active.filter(f => f.verdict && f.verdict.delta < -50).length,
      unevaluated: active.filter(f => !f.verdict).length,
      habits: active.filter(f => f.source === 'habit').length,
    };
    // Top branches: the opponent's replies to the player's first moves (or first moves for Black).
    const root = graph.nodes[graph.root];
    const branches: { line: string[]; decisions: number }[] = [];
    const visit = (node: RepNode, depth: number) => {
      for (const move of node.moves) {
        const child = graph.nodes[move.to];
        if (!child) continue;
        if (depth === 0 || isMine(graph, node)) {
          if (depth < 2) visit(child, depth + 1);
          continue;
        }
        branches.push({ line: [...node.path, move.san], decisions: subtreeDecisions(graph, move.to) });
      }
    };
    visit(root, 0);
    branches.sort((a, b) => b.decisions - a.decisions);
    const value = { ...report, rules: report.rules.length, findings: buckets, gaps: report.gaps.length, branches };
    emit(flags, value, () => {
      const c = report.coverage;
      return [
        `${report.name} (${report.side}, ${report.id.slice(0, 8)})`,
        `${report.decisions} decisions / ${report.positions} positions (imported ${report.imported.decisions}); ${report.changes.length} accepted change(s), ${report.findings.length - active.length} dismissed`,
        `engine: ${c.evalDone}/${c.evalTotal} positions evaluated${c.evalStale ? ` (${c.evalStale} below depth ${c.depth})` : ''}; lichess: ${c.frequencyDone}/${c.frequencyTotal} (ratings ${report.settings.ratings.join(',')})`,
        report.habits ? `games: ${report.habits.games} of ${report.habits.username}'s games as ${report.side} (fetched ${report.habits.fetchedAt.slice(0, 10)})` : 'games: none synced (rep habits <ref> --user NAME)',
        `proposals: ${active.length} active — ${buckets.zeroOpen} with 0 open lines, ${buckets.sound} sound (≥-25cp), ${buckets.unsound} unsound (<-50cp), ${buckets.unevaluated} unevaluated, ${buckets.habits} from habits`,
        `mined rules: ${report.rules.length}; coverage gaps (≥1/300 games): ${report.gaps.length}`,
        '',
        'Largest branches (decisions):',
        ...branches.slice(0, 12).map(b => `  ${String(b.decisions).padStart(4)}  ${fmtPath(b.line)}`),
      ].join('\n');
    });
  },
};

const tree: Command = {
  summary: 'Print the repertoire tree from a position (own moves + replies, with subtree decision counts).',
  usage: '<ref> [moves] [--plies N (default 6)]',
  run(argv) {
    const { flags, args } = parse(argv, { plies: { type: 'string', short: 'p' } });
    const s = store();
    const stored = s.resolve(args[0]);
    const { graph } = s.compute(stored);
    const from = position(args.slice(1).join(' '));
    const start = nodeAt(graph, from.moves);
    if (!start) throw new UserError(404, `${fmtPath(from.moves)} is not in the repertoire`);
    const maxPlies = num(flags, 'plies') ?? 6;
    type TreeNode = { san: string; decisions: number; mine: boolean; children: TreeNode[]; transposes?: boolean };
    const expanded = new Set<string>();
    const build = (node: RepNode, plies: number): TreeNode[] =>
      node.moves.map(move => {
        const child = graph.nodes[move.to];
        const seen = expanded.has(move.to);
        expanded.add(move.to);
        return {
          san: move.san,
          mine: isMine(graph, node),
          decisions: child ? subtreeDecisions(graph, move.to) : 0,
          ...(seen ? { transposes: true } : {}),
          children: child && !seen && plies > 1 ? build(child, plies - 1) : [],
        };
      });
    const nodes = build(start, maxPlies);
    emit(flags, { from: from.moves, tree: nodes }, () => {
      const lines = [`${fmtPath(from.moves)} — ${subtreeDecisions(graph, start.key)} decisions below`];
      const walk = (items: TreeNode[], ply: number, indent: string) => {
        for (const item of items) {
          const n = Math.floor(ply / 2) + 1;
          const label = ply % 2 === 0 ? `${n}. ${item.san}` : `${n}...${item.san}`;
          lines.push(`${indent}${label}  (${item.decisions})${item.transposes ? ' ↪ transposes' : ''}`);
          walk(item.children, ply + 1, indent + '  ');
        }
      };
      walk(nodes, from.moves.length, '  ');
      return lines.join('\n');
    });
  },
};

const line: Command = {
  summary: 'Inspect one position: book moves/replies, cached eval & frequencies, matching rules and proposals.',
  usage: '<ref> <moves>',
  run(argv) {
    const { flags, args } = parse(argv, {});
    const s = store();
    const stored = s.resolve(args[0]);
    const computed = s.compute(stored);
    const { graph } = computed;
    const pos = position(args.slice(1).join(' '));
    const node = nodeAt(graph, pos.moves);
    const key = positionKey(pos.fen);
    const knowledge = s.knowledge(computed);
    const evalHere = s.evaluator.cached(key) ?? null;
    const freq = knowledge.frequencies[key] ?? null;
    const ruleset = loadRulesetIfAny(stored.side);
    const rules = ruleset ? matchRulesForPosition(ruleset, pos.moves) : [];
    const report = s.report(stored.id);
    const findings = report.findings.filter(f => f.key === key);
    const mined = computed.rules.filter(rule => rule.moves.some(m => m.keys.includes(key)));
    const mine = pos.game.turn() === (stored.side === 'white' ? 'w' : 'b');
    const moves = node?.moves.map(move => ({
      san: move.san,
      eval: s.evaluator.cached(move.to)?.evaluation ?? null,
      share: freq?.[move.san] ?? null,
      decisions: subtreeDecisions(graph, move.to),
    })) ?? [];
    const uncovered = !mine && freq
      ? Object.entries(freq).filter(([san, share]) => share >= 0.02 && !node?.moves.some(m => m.san === san)).sort((a, b) => b[1] - a[1])
      : [];
    const value = { moves: pos.moves, fen: pos.fen, inRepertoire: !!node, toMove: mine ? 'you' : 'opponent', eval: evalHere, reach: knowledge.reach[key] ?? null, book: moves, uncovered, rules: rules.map(r => ({ id: r.rule.id, trigger: r.rule.trigger, action: r.rule.action, recommended: r.recommendedMove, avoid: r.avoidMove, via: r.via, reason: r.reason })), mined: mined.map(r => ({ kind: r.kind, setup: r.setup, description: r.description, moves: r.moves.map(m => `${m.san}×${m.keys.length}`) })), findings };
    emit(flags, value, () => {
      const lines = [
        `${fmtPath(pos.moves)} — ${node ? 'in repertoire' : 'NOT in repertoire'}, ${mine ? 'your move' : 'opponent to move'}`,
        `eval ${evalHere ? `${evalText(evalHere.evaluation)} (d${evalHere.depth}, best ${evalHere.best})` : 'not cached'}${value.reach !== null ? `; reach ${pct(value.reach)} of games` : ''}`,
      ];
      if (moves.length) {
        lines.push(mine ? 'Your move(s):' : 'Covered replies:');
        for (const m of moves) lines.push(`  ${m.san.padEnd(7)} ${m.eval ? evalText(m.eval).padEnd(6) : '?'.padEnd(6)} ${m.share !== null ? pct(m.share).padEnd(5) : ''} ${m.decisions} decisions`);
      }
      if (uncovered.length) lines.push(`Uncovered replies ≥2%: ${uncovered.map(([san, share]) => `${san} ${pct(share)}`).join(', ')}`);
      if (rules.length) {
        lines.push('Ruleset:');
        for (const r of rules) lines.push(`  ${r.rule.id}: ${r.rule.trigger} → ${r.recommendedMove ?? r.rule.action}${r.avoidMove ? ` (not ${r.avoidMove})` : ''} [${r.via}] ${r.reason}`);
      }
      if (mined.length) {
        lines.push('Mined rules covering this position:');
        for (const r of mined) lines.push(`  [${r.kind}] ${r.description || r.setup}`);
      }
      if (findings.length) {
        lines.push('Proposals here:');
        for (const f of findings) lines.push('  ' + findingLine(f).replace('\n', '\n  '));
      }
      return lines.join('\n');
    });
  },
};

const rules: Command = {
  summary: 'Mined consistency rules (setup / opponent pattern / opponent-move trigger) with exceptions.',
  usage: '<ref> [--kind setup|pattern|trigger] [--limit N]',
  run(argv) {
    const { flags, args } = parse(argv, { kind: { type: 'string' }, limit: { type: 'string' } });
    const s = store();
    const stored = s.resolve(args[0]);
    const computed = s.compute(stored);
    const kind = str(flags, 'kind');
    const selected = computed.rules.filter(r => !kind || r.kind === kind).slice(0, num(flags, 'limit') ?? 40);
    emit(flags, selected, () =>
      selected
        .map(r => {
          const [usual, ...others] = r.moves;
          const explained = Object.keys(r.explained ?? {}).length;
          return `[${r.kind}] ${r.setup} → ${usual.san} (${usual.keys.length}/${r.total})${others.length ? `; exceptions: ${others.map(m => `${m.san}×${m.keys.length}`).join(', ')}` : ''}${explained ? ` (${explained} explained by opponent rules)` : ''}\n    ${r.description}`;
        })
        .join('\n'),
    );
  },
};

const FINDING_FLAGS = {
  all: { type: 'boolean' as const },
  'zero-open': { type: 'boolean' as const },
  source: { type: 'string' as const },
  'max-loss': { type: 'string' as const },
  evaluated: { type: 'boolean' as const },
  'rule-safe': { type: 'boolean' as const },
  under: { type: 'string' as const },
  limit: { type: 'string' as const },
};

const findings: Command = {
  summary: 'Consolidation proposals (merges, consistency, habits) with decisions saved, open lines, eval delta.',
  usage: '<ref> [--zero-open] [--max-loss CP] [--evaluated] [--rule-safe] [--source consolidation|habit] [--under "1. d4 d5"] [--all] [--limit N]',
  run(argv) {
    const { flags, args } = parse(argv, FINDING_FLAGS);
    const report = store().report(args[0]);
    const selected = selectFindings(report, flags);
    const limited = selected.slice(0, num(flags, 'limit') ?? 30);
    emit(flags, limited, () =>
      [
        `${selected.length} proposal(s)${selected.length > limited.length ? `, showing ${limited.length}` : ''} — ${report.decisions} decisions now. Accept with \`rep accept ${report.id.slice(0, 8)} <handle…>\`.`,
        ...limited.map(findingLine),
      ].join('\n'),
    );
  },
};

const accept: Command = {
  summary: 'Accept proposals by handle (applied in order; later ones may stop applying).',
  usage: '<ref> <handle|id>...',
  run(argv) {
    const { flags, args } = parse(argv, {});
    const [ref, ...handles] = args;
    if (!handles.length) throw new UserError(400, 'Give at least one proposal handle');
    const s = store();
    const result = s.accept(ref, handles);
    const report = s.report(ref);
    emit(flags, { ...result, decisions: report.decisions }, () =>
      [
        `Accepted ${result.accepted.length}: ${result.accepted.map(c => `${c.from}→${c.to}`).join(', ') || '-'}`,
        ...result.failed.map(f => `  ! ${f.ref}: ${f.error}`),
        `Now ${report.decisions} decisions, ${report.findings.filter(f => !f.dismissed).length} active proposals.`,
      ].join('\n'),
    );
  },
};

const dismiss: Command = {
  summary: 'Dismiss proposals by handle, or in bulk with --unsound CP (delta worse than -CP); --undo restores.',
  usage: '<ref> [handle...] [--unsound CP] [--undo]',
  run(argv) {
    const { flags, args } = parse(argv, { unsound: { type: 'string' }, undo: { type: 'boolean' } });
    const [ref, ...handles] = args;
    const s = store();
    const threshold = num(flags, 'unsound');
    if (threshold !== undefined) {
      const report = s.report(ref);
      handles.push(...report.findings.filter(f => !f.dismissed && f.verdict && f.verdict.delta < -threshold).map(f => f.handle));
    }
    if (!handles.length) throw new UserError(400, 'Nothing to dismiss');
    const result = s.dismiss(ref, handles, !!flags.undo);
    emit(flags, result, () =>
      [`${flags.undo ? 'Restored' : 'Dismissed'} ${result.ids.length} proposal(s).`, ...result.failed.map(f => `  ! ${f.ref}: ${f.error}`)].join('\n'),
    );
  },
};

const changes: Command = {
  summary: 'Accepted changes (what differs from the imported PGN) — your sync-back-to-Chessbook list.',
  usage: '<ref>',
  run(argv) {
    const { flags, args } = parse(argv, {});
    const s = store();
    const stored = s.resolve(args[0]);
    const computed = s.compute(stored);
    const rows = stored.changes.map(change => ({
      ...change,
      active: !computed.skipped.has(change.id),
      path: computed.importedGraph.nodes[change.key]?.path ?? computed.graph.nodes[change.key]?.path ?? [],
    }));
    emit(flags, rows, () =>
      rows.length
        ? rows.map(r => `${r.id.slice(0, 8)} ${r.active ? '' : '(inactive) '}${fmtPath(r.path)}: ${r.from} → ${r.to}`).join('\n')
        : 'No accepted changes.',
    );
  },
};

const revert: Command = {
  summary: 'Undo an accepted change by id (prefix ok).',
  usage: '<ref> <changeId>',
  run(argv) {
    const { flags, args } = parse(argv, {});
    const removed = store().revert(args[0], args[1]);
    emit(flags, removed, () => `Reverted ${removed.from} → ${removed.to}`);
  },
};

const analyze: Command = {
  summary: 'Fill engine evals + Lichess frequencies for every position and proposal (resumable, cached).',
  usage: '<ref> [--depth N (18)] [--no-engine] [--no-lichess] [--budget SECONDS] [--ratings 1200,1400]',
  async run(argv) {
    const { flags, args } = parse(argv, {
      depth: { type: 'string' },
      'no-engine': { type: 'boolean' },
      'no-lichess': { type: 'boolean' },
      budget: { type: 'string' },
      ratings: { type: 'string' },
    });
    const s = store(num(flags, 'depth'));
    try {
      const ratings = list(flags, 'ratings');
      if (ratings) s.setRatings(args[0], ratings.map(Number));
      const result = await s.analyze(args[0], {
        engine: !flags['no-engine'],
        frequencies: !flags['no-lichess'],
        budgetSeconds: num(flags, 'budget'),
        onProgress: note,
      });
      const report = s.report(args[0]);
      emit(flags, { ...result, coverage: report.coverage }, () =>
        [
          `evaluated ${result.evaluated}, fetched ${result.fetched}${result.timedOut ? ' (budget reached; re-run to continue)' : ''}`,
          ...result.errors.map(e => `! ${e}`),
          `coverage: engine ${report.coverage.evalDone}/${report.coverage.evalTotal}, lichess ${report.coverage.frequencyDone}/${report.coverage.frequencyTotal}`,
        ].join('\n'),
      );
    } finally {
      s.dispose();
    }
  },
};

const gaps: Command = {
  summary: 'Opponent replies your repertoire doesn\'t answer, weighted by how often you\'d face them.',
  usage: '<ref> [--one-in N (300)] [--limit N]',
  run(argv) {
    const { flags, args } = parse(argv, { 'one-in': { type: 'string' }, limit: { type: 'string' } });
    const report = store().report(args[0], { minReach: 1 / (num(flags, 'one-in') ?? 300), maxGaps: num(flags, 'limit') ?? 40 });
    emit(flags, report.gaps, () =>
      [
        report.coverage.frequencyDone < report.coverage.frequencyTotal
          ? `note: lichess frequencies only for ${report.coverage.frequencyDone}/${report.coverage.frequencyTotal} positions — run \`rep analyze\` for complete gaps`
          : '',
        ...report.gaps.map(g => `1 in ${String(g.gamesOneIn).padEnd(5)} ${fmtPath(g.path)}  (${pct(g.frequency)} here)${g.ruleSuggestion ? ` → rule ${g.ruleSuggestion.ruleId}: ${g.ruleSuggestion.move}` : ''}${g.engineBest ? `; engine ${g.engineBest} ${g.evaluation ? evalText(g.evaluation) : ''}` : ''}`),
      ].filter(Boolean).join('\n') || 'No gaps above the threshold.',
    );
  },
};

const scan: Command = {
  summary: 'Find positions matching a board condition (rules DSL); X-for-Y book moves; --candidate tests a rule.',
  usage: `<ref> --when '<Condition JSON>|@file' [--candidate SAN] [--theirs] [--limit N]
  Condition keys: plies, prefix, last, notLast, pieces ["Pc4","pc5"], absent, empty, legal, playedBefore, inCheck, any, all, not
  e.g. --when '{"last":"d4","pieces":["pc5","Pd4"]}' --candidate cxd4`,
  run(argv) {
    const { flags, args } = parse(argv, {
      when: { type: 'string', short: 'w' },
      candidate: { type: 'string', short: 'c' },
      theirs: { type: 'boolean' },
      limit: { type: 'string' },
    });
    const raw = str(flags, 'when');
    if (!raw) throw new UserError(400, '--when is required');
    const cond = jsonArg<Condition>(raw, '--when');
    const s = store();
    const stored = s.resolve(args[0]);
    const computed = s.compute(stored);
    const { graph } = computed;
    const { evals, reach } = s.knowledge(computed);
    const candidate = str(flags, 'candidate');
    const matches: { path: string[]; key: string; book: string[]; reach: number | null; simulation?: unknown }[] = [];
    const tally = new Map<string, number>();
    let saved = 0;
    let open = 0;
    let already = 0;
    let worse = 0;
    for (const node of Object.values(graph.nodes)) {
      if (!node.moves.length) continue;
      if (isMine(graph, node) === !!flags.theirs) continue;
      const game = new Chess(node.fen);
      if (!conditionHolds(cond, game, node.path)) continue;
      const book = node.moves.map(m => m.san);
      for (const san of book) tally.set(san, (tally.get(san) ?? 0) + 1);
      const entry: (typeof matches)[number] = { path: node.path, key: node.key, book, reach: reach[node.key] ?? null };
      if (candidate && !flags.theirs) {
        const sim = simulateSingleMove(graph, evals, node.key, candidate);
        if (sim.alreadyPlayed) already++;
        if (sim.finding) {
          saved += sim.finding.decisionsBefore - sim.finding.decisionsAfter;
          open += sim.finding.openLines;
          if (sim.verdict && sim.verdict.delta < -30) worse++;
        }
        entry.simulation = sim.alreadyPlayed
          ? { already: true }
          : sim.finding
            ? { saved: sim.finding.decisionsBefore - sim.finding.decisionsAfter, openLines: sim.finding.openLines, delta: sim.verdict?.delta ?? null }
            : { illegal: true };
      }
      matches.push(entry);
    }
    matches.sort((a, b) => (b.reach ?? 0) - (a.reach ?? 0));
    const shown = matches.slice(0, num(flags, 'limit') ?? 40);
    const summary = { matched: matches.length, bookMoves: Object.fromEntries([...tally].sort((a, b) => b[1] - a[1])), ...(candidate ? { candidate, alreadyPlays: already, decisionsSaved: saved, openLines: open, worseBy30cp: worse } : {}) };
    emit(flags, { ...summary, positions: matches }, () =>
      [
        `${matches.length} matching ${flags.theirs ? 'opponent' : 'own'} decision position(s); book moves: ${[...tally].sort((a, b) => b[1] - a[1]).map(([san, n]) => `${san} ${n}/${matches.length}`).join(', ') || '-'}`,
        candidate ? `candidate ${candidate}: already played in ${already}, would save ${saved} decisions, ${open} open lines, ${worse} position(s) worse by >30cp` : '',
        ...shown.map(m => {
          const sim = m.simulation as { already?: boolean; saved?: number; openLines?: number; delta?: number | null; illegal?: boolean } | undefined;
          const simText = !sim ? '' : sim.already ? '  ✓ already' : sim.illegal ? '  (illegal)' : `  → save ${sim.saved}, open ${sim.openLines}, ${sim.delta === null || sim.delta === undefined ? 'unevaluated' : `${sim.delta >= 0 ? '+' : ''}${sim.delta}cp`}`;
          return `  ${fmtPath(m.path)}: ${m.book.join('/')}${m.reach !== null ? ` (${pct(m.reach)})` : ''}${simText}`;
        }),
      ].filter(Boolean).join('\n'),
    );
  },
};

const unsound: Command = {
  summary: 'Repertoire moves that lose ≥ CP centipawns vs the engine\'s choice (from cached evals).',
  usage: '<ref> [--threshold CP (50)]',
  run(argv) {
    const { flags, args } = parse(argv, { threshold: { type: 'string' } });
    const s = store();
    const stored = s.resolve(args[0]);
    const computed = s.compute(stored);
    const { evals } = s.knowledge(computed);
    const audits = auditMoves(computed.graph, evals, num(flags, 'threshold') ?? 50).map(a => ({ ...a, path: computed.graph.nodes[a.key]?.path ?? [] }));
    emit(flags, audits, () =>
      audits.length
        ? audits.map(a => `-${a.loss}cp  ${fmtPath(a.path)}: ${a.san} (engine ${a.best}; after ${cp(a.score)})`).join('\n')
        : 'No repertoire move loses that much (among evaluated positions).',
    );
  },
};

const habits: Command = {
  summary: 'Sync recent chess.com games and compare with the repertoire (habit proposals appear in findings).',
  usage: '<ref> [--user NAME (default: configured)] [--refresh]',
  async run(argv) {
    const { flags, args } = parse(argv, { user: { type: 'string', short: 'u' }, refresh: { type: 'boolean' } });
    const s = store();
    let stored = s.resolve(args[0]);
    const user = str(flags, 'user') ?? stored.games?.username ?? userOf(undefined);
    if (!stored.games || flags.refresh || user.toLowerCase() !== stored.games.username.toLowerCase()) {
      await s.syncGames(stored.id, user, note);
      stored = s.resolve(stored.id);
    }
    const computed = s.compute(stored);
    const h = computed.habits!;
    const report = s.report(stored.id);
    const views = report.findings.filter(f => f.source === 'habit');
    emit(flags, { games: h.games, exits: h.exits, habits: views }, () =>
      [
        `${h.games} games as ${stored.side}: left the book by deviation ${h.exits.deviation}, uncovered reply ${h.exits.uncovered}, line end ${h.exits['line-end']}, game end ${h.exits['game-end']}`,
        ...views.slice(0, 25).map(findingLine),
      ].join('\n'),
    );
  },
};

const exportCmd: Command = {
  summary: 'Export the repertoire (with accepted changes) as PGN for re-import into Chessbook etc.',
  usage: '<ref> [--out FILE]',
  run(argv) {
    const { flags, args } = parse(argv, { out: { type: 'string', short: 'o' } });
    const s = store();
    const stored = s.resolve(args[0]);
    const pgn = exportGraphToPgn(s.compute(stored).graph, stored.name);
    const file = str(flags, 'out');
    if (file) {
      writeFileSync(file, pgn);
      out(`Wrote ${file}`);
    } else if (flags.json) json({ pgn });
    else out(pgn);
  },
};

const diff: Command = {
  summary: 'Compare the repertoire with another PGN (e.g. a fresh export) at your decision positions.',
  usage: '<ref> <file.pgn>',
  run(argv) {
    const { flags, args } = parse(argv, {});
    const s = store();
    const stored = s.resolve(args[0]);
    const mineNow = s.compute(stored).graph;
    const other = new RepertoireStore().compute({ ...stored, pgn: readInput(args[1]), changes: [] }).graph;
    const rows: { path: string[]; before: string[]; after: string[] }[] = [];
    const keys = new Set([...Object.keys(mineNow.nodes), ...Object.keys(other.nodes)]);
    let added = 0;
    let removed = 0;
    for (const key of keys) {
      const a = mineNow.nodes[key];
      const b = other.nodes[key];
      if (!a) added++;
      if (!b) removed++;
      if (!a || !b || !isMine(mineNow, a)) continue;
      const before = a.moves.map(m => m.san).sort();
      const after = b.moves.map(m => m.san).sort();
      if (before.join() !== after.join()) rows.push({ path: a.path, before, after });
    }
    rows.sort((x, y) => x.path.length - y.path.length);
    emit(flags, { changedDecisions: rows, positionsAdded: added, positionsRemoved: removed }, () =>
      [
        `${rows.length} decision(s) differ; ${added} position(s) only in the file, ${removed} only in the stored repertoire.`,
        ...rows.map(r => `  ${fmtPath(r.path)}: ${r.before.join('/') || '-'} → ${r.after.join('/') || '-'}`),
      ].join('\n'),
    );
  },
};

const settings: Command = {
  summary: 'Set the Lichess rating buckets used to weight lines (frequencies, reach, gaps).',
  usage: '<ref> --ratings 1200,1400',
  run(argv) {
    const { flags, args } = parse(argv, { ratings: { type: 'string' } });
    const ratings = list(flags, 'ratings');
    if (!ratings) throw new UserError(400, '--ratings is required');
    const stored = store().setRatings(args[0], ratings.map(Number));
    emit(flags, stored.settings, () => `ratings: ${stored.settings.ratings.join(',')} (run rep analyze to fetch frequencies)`);
  },
};

const merge: Command = {
  summary: 'Merge two repertoires (e.g. two sources for the same opening) into a new one; disagreements become alternatives.',
  usage: '<refA> <refB> [--name NAME]   then: rep conflicts <new> / rep choose',
  run(argv) {
    const { flags, args } = parse(argv, { name: { type: 'string' } });
    if (args.length < 2) throw new UserError(400, 'Usage: rep merge <refA> <refB> [--name NAME]');
    const s = store();
    const stored = s.merge(args[0], args[1], str(flags, 'name'));
    const { graph } = s.compute(stored);
    const conflicts = alternatives(graph).length;
    emit(flags, { id: stored.id, name: stored.name, conflicts }, () =>
      `Merged into "${stored.name}" (${stored.id.slice(0, 8)}): ${conflicts} position(s) with competing moves — see \`rep conflicts ${stored.id.slice(0, 8)}\`.`,
    );
  },
};

const conflicts: Command = {
  summary: 'Your decisions with more than one move (alternatives), with cached evals and subtree sizes.',
  usage: '<ref>',
  run(argv) {
    const { flags, args } = parse(argv, {});
    const s = store();
    const stored = s.resolve(args[0]);
    const computed = s.compute(stored);
    const rows = alternatives(computed.graph).map(node => ({
      path: node.path,
      moves: node.moves.map(move => ({
        san: move.san,
        eval: s.evaluator.cached(move.to)?.evaluation ?? null,
        decisions: subtreeDecisions(computed.graph, move.to),
      })),
    }));
    emit(flags, rows, () =>
      rows.length
        ? rows.map(r => `${fmtPath(r.path)}: ${r.moves.map(m => `${m.san} ${m.eval ? evalText(m.eval) : '?'} (${m.decisions} dec)`).join('  |  ')}`).join('\n') +
            `\nSettle with \`rep choose ${stored.id.slice(0, 8)} "<moves>" <keep>\`. Evals are White's view.`
        : 'No competing moves: one move per decision.',
    );
  },
};

const choose: Command = {
  summary: 'At one of your decisions, keep one move and drop the alternatives (recorded as revertible changes).',
  usage: '<ref> "<moves to the position>" <keep>',
  run(argv) {
    const { flags, args } = parse(argv, {});
    if (args.length < 3) throw new UserError(400, 'Usage: rep choose <ref> "<moves>" <keep>');
    const keep = args[args.length - 1];
    const pos = position(args.slice(1, -1).join(' '));
    const result = store().choose(args[0], pos.moves, keep);
    emit(flags, result, () => `${fmtPath(result.path)}: kept ${result.kept}, dropped ${result.dropped.join(', ')}`);
  },
};

export const repCommands: Record<string, Command> = {
  list: list_,
  import: importCmd,
  update,
  remove,
  show,
  tree,
  line,
  rules,
  merge,
  conflicts,
  choose,
  findings,
  accept,
  dismiss,
  changes,
  revert,
  analyze,
  gaps,
  scan,
  unsound,
  habits,
  export: exportCmd,
  diff,
  settings,
};

export const rep = (argv: string[]) =>
  dispatch(
    'rep',
    repCommands,
    argv,
    'Repertoires are referenced by id prefix, side (white|black) or name substring.',
  );

