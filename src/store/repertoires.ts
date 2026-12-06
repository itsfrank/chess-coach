/**
 * File-backed repertoires (`.data/repertoires/<uuid>.json`, the same format chess-app used):
 * an imported PGN plus the consolidation changes accepted on top of it, dismissed proposals,
 * and the player's recent games. Reports are recomputed on demand; engine verdicts and Lichess
 * frequencies come from shared caches filled by `analyze`.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  DATA_DIR,
  DEFAULT_RATINGS,
  DEFAULT_REPERTOIRE_DEPTH,
  EVAL_CACHE_FILE,
  FREQUENCY_CACHE_FILE,
  FREQUENCY_SPACING_MS,
  FREQUENCY_SPEEDS,
  HABITS,
  REPERTOIRES_DIR,
} from '../config.ts';
import { findConsolidations, type Finding, type Rule } from '../core/consolidation.ts';
import { findHabits, type HabitGame, type Habits } from '../core/habits.ts';
import type {
  PlayerColor,
  PositionEval,
  RepertoireSettings,
} from '../core/protocol.ts';
import { nodeAt } from '../core/graph.ts';
import {
  applyChanges,
  buildGraph,
  decisionCount,
  exportGraphToPgn,
  formatPath,
  isMine,
  type Change,
  type Graph,
} from '../core/repertoire.ts';
import { reachProbabilities, verdictOf, type Verdict } from '../core/soundness.ts';
import { Evaluator } from '../engine/evaluator.ts';
import { errorMessage, UserError } from '../errors.ts';
import { findCoverageGaps, type CoverageGap } from '../rules/audit.ts';
import { matchRulesForPosition } from '../rules/match.ts';
import { loadRulesetIfAny } from '../rules/store.ts';
import { listGames } from '../sources/chesscom.ts';
import { explore, ratings as ratingBuckets } from '../sources/lichess.ts';
import { JsonCache, readJsonFile, writeJsonFile } from './json-cache.ts';

export type StoredRepertoire = {
  id: string;
  name: string;
  side: PlayerColor;
  pgn: string;
  importedAt: string;
  /** Set when the PGN was replaced in place (`rep update`). */
  updatedAt?: string;
  settings: RepertoireSettings;
  changes: Change[];
  dismissed: string[];
  /** The player's recent games as this repertoire's side, cut to their openings. */
  games?: { username: string; fetchedAt: string; list: HabitGame[] };
};

export type Frequencies = Record<string, number>;

/** Short, stable handle for a finding id (`<fenKey>|<from>|<to>`), e.g. `f3a9c1`. */
export const handleOf = (findingId: string) =>
  'f' + createHash('sha1').update(findingId).digest('hex').slice(0, 5);

export type FindingView = Finding & {
  handle: string;
  path: string[];
  saved: number;
  dismissed: boolean;
  verdict: Verdict | null;
  /** Probability of reaching the position per game (Lichess-weighted), when known. */
  reach: number | null;
  source: 'consolidation' | 'habit';
  habit?: { count: number; followed: number };
  /** What the side's ruleset says at this position, if any rule fires. */
  ruleCheck?: { ruleId: string; recommended: string; verdict: 'agrees' | 'contradicts' | 'neutral' };
};

export type Computed = {
  stored: StoredRepertoire;
  importedGraph: Graph;
  graph: Graph;
  skipped: Set<string>;
  rules: Rule[];
  findings: Finding[];
  habits: Habits | null;
};

export type Report = {
  id: string;
  name: string;
  side: PlayerColor;
  importedAt: string;
  updatedAt?: string;
  settings: RepertoireSettings;
  positions: number;
  decisions: number;
  imported: { positions: number; decisions: number };
  changes: (Change & { active: boolean })[];
  rules: Rule[];
  findings: FindingView[];
  gaps: CoverageGap[];
  habits: { username: string; fetchedAt: string; games: number } | null;
  coverage: {
    evalDone: number;
    evalStale: number;
    evalTotal: number;
    frequencyDone: number;
    frequencyTotal: number;
    depth: number;
  };
};

export type AnalyzeOptions = {
  depth?: number;
  engine?: boolean;
  frequencies?: boolean;
  /** Stop after this many seconds (work done so far is kept in the caches). */
  budgetSeconds?: number;
  onProgress?: (line: string) => void;
};

const CACHE_DIR = join(DATA_DIR, 'cache');
/** Changes whenever the code that produces findings changes. */
const CODE_VERSION = ['consolidation.ts', 'rule-description.ts', 'repertoire.ts']
  .map(file => readFileSync(new URL(`../core/${file}`, import.meta.url), 'utf8'))
  .join('\u0000');

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export class RepertoireStore {
  readonly dir: string;
  readonly depth: number;
  private evaluatorInstance: Evaluator | null = null;
  private frequencyCache: JsonCache<Frequencies> | null = null;

  constructor(options: { dir?: string; depth?: number } = {}) {
    this.dir = options.dir ?? REPERTOIRES_DIR;
    this.depth = options.depth ?? DEFAULT_REPERTOIRE_DEPTH;
  }

  get evaluator() {
    return (this.evaluatorInstance ??= new Evaluator(EVAL_CACHE_FILE, () => this.depth));
  }

  get frequencies() {
    return (this.frequencyCache ??= new JsonCache<Frequencies>(FREQUENCY_CACHE_FILE));
  }

  dispose() {
    this.evaluatorInstance?.dispose();
    this.frequencyCache?.flush();
  }

  private file = (id: string) => join(this.dir, `${id}.json`);

  private loadById(id: string): StoredRepertoire {
    const stored = readJsonFile<StoredRepertoire | null>(this.file(id), null);
    if (!stored) throw new UserError(404, `Repertoire ${id} not found`);
    return stored;
  }

  save(stored: StoredRepertoire) {
    writeJsonFile(this.file(stored.id), stored, true);
  }

  all(): StoredRepertoire[] {
    let files: string[] = [];
    try {
      files = readdirSync(this.dir).filter(file => file.endsWith('.json'));
    } catch {
      return [];
    }
    return files
      .map(file => this.loadById(file.slice(0, -5)))
      .sort((a, b) => a.importedAt.localeCompare(b.importedAt));
  }

  /**
   * Resolves a user reference: full id, id prefix, `white`/`black` (when only one repertoire
   * of that side exists), or a case-insensitive name substring.
   */
  resolve(ref: string | undefined): StoredRepertoire {
    const all = this.all();
    if (!all.length) throw new UserError(404, 'No repertoires yet: run `chess-coach rep import`');
    if (!ref) {
      if (all.length === 1) return all[0];
      throw new UserError(400, `Which repertoire? ${all.map(r => `${r.side}:${r.name}`).join(', ')}`);
    }
    const lower = ref.toLowerCase();
    const candidates = [
      all.filter(r => r.id === ref),
      all.filter(r => r.id.startsWith(ref)),
      all.filter(r => r.side === lower),
      all.filter(r => r.name.toLowerCase().includes(lower)),
    ];
    for (const found of candidates) {
      if (found.length === 1) return found[0];
      if (found.length > 1) {
        throw new UserError(400, `"${ref}" is ambiguous: ${found.map(r => `${r.id.slice(0, 8)} ${r.name}`).join(', ')}`);
      }
    }
    throw new UserError(404, `No repertoire matches "${ref}"`);
  }

  import(pgn: string, options: { name?: string; side?: PlayerColor } = {}): StoredRepertoire {
    if (!pgn.trim()) throw new UserError(400, 'Empty PGN');
    let graph: Graph;
    try {
      graph = buildGraph(pgn, options.side);
    } catch (error) {
      throw new UserError(400, errorMessage(error, 'Invalid PGN'));
    }
    const title = options.name?.trim() || pgn.match(/\[Event "([^"]+)"\]/)?.[1] || 'Repertoire';
    const stored: StoredRepertoire = {
      id: randomUUID(),
      name: title.slice(0, 100),
      side: graph.side,
      pgn,
      importedAt: new Date().toISOString(),
      settings: { ratings: DEFAULT_RATINGS },
      changes: [],
      dismissed: [],
    };
    this.save(stored);
    return stored;
  }

  /**
   * Replaces the PGN in place (e.g. a fresh Chessbook export) keeping the id, settings,
   * dismissed proposals and games. Accepted changes are kept unless `resetChanges`; changes
   * the new PGN already contains simply stop applying (reported as inactive).
   */
  update(ref: string, pgn: string, options: { resetChanges?: boolean } = {}) {
    const stored = this.resolve(ref);
    let graph: Graph;
    try {
      graph = buildGraph(pgn, stored.side);
    } catch (error) {
      throw new UserError(400, errorMessage(error, 'Invalid PGN'));
    }
    const before = this.compute(stored);
    stored.pgn = pgn;
    stored.updatedAt = new Date().toISOString();
    if (options.resetChanges) stored.changes = [];
    this.save(stored);
    const after = this.compute(stored);
    return {
      stored,
      before: { positions: Object.keys(before.graph.nodes).length, decisions: decisionCount(before.graph) },
      after: { positions: Object.keys(after.graph.nodes).length, decisions: decisionCount(after.graph) },
      imported: { positions: Object.keys(graph.nodes).length, decisions: decisionCount(graph) },
      inactiveChanges: stored.changes.filter(change => after.skipped.has(change.id)),
    };
  }

  /**
   * A new repertoire holding both repertoires' current lines (accepted changes applied). Where
   * they disagree you get both moves: list them with `alternatives()` and settle with `choose()`.
   */
  merge(refA: string, refB: string, name?: string): StoredRepertoire {
    const a = this.resolve(refA);
    const b = this.resolve(refB);
    if (a.side !== b.side) throw new UserError(400, `Can't merge a ${a.side} and a ${b.side} repertoire`);
    const pgn = [a, b]
      .map(stored => exportGraphToPgn(this.compute(stored).graph, stored.name))
      .join('\n\n');
    return this.import(pgn, { name: name ?? `${a.name} + ${b.name}`, side: a.side });
  }

  /**
   * At the decision reached by `moves`, keeps `keep` and drops every other move (with the lines
   * only they lead to), recorded as accepted changes so `rep changes`/`revert` see them.
   */
  choose(ref: string, moves: readonly string[], keep: string) {
    const stored = this.resolve(ref);
    const { graph } = this.compute(stored);
    const node = nodeAt(graph, moves);
    if (!node) throw new UserError(404, `${formatPath(moves) || 'The start'} is not in the repertoire`);
    if (!isMine(graph, node)) throw new UserError(400, 'That position is the opponent\'s move');
    const kept = node.moves.find(move => move.san === keep || move.san.replace(/[+#]$/, '') === keep);
    if (!kept) throw new UserError(400, `${keep} is not one of the moves here (${node.moves.map(m => m.san).join(', ')})`);
    const dropped = node.moves.filter(move => move !== kept);
    const now = new Date().toISOString();
    const changes: Change[] = dropped.map(move => ({
      id: randomUUID(),
      key: node.key,
      from: move.san,
      to: kept.san,
      plan: [],
      acceptedAt: now,
    }));
    stored.changes.push(...changes);
    this.save(stored);
    return { path: node.path, kept: kept.san, dropped: dropped.map(move => move.san) };
  }

  remove(ref: string) {
    const stored = this.resolve(ref);
    rmSync(this.file(stored.id));
    return stored;
  }

  compute(stored: StoredRepertoire): Computed {
    const importedGraph = buildGraph(stored.pgn, stored.side);
    const { graph, skipped } = applyChanges(importedGraph, stored.changes);
    return {
      stored,
      importedGraph,
      graph,
      skipped: new Set(skipped),
      ...this.consolidations(stored, graph),
      habits: stored.games ? findHabits(graph, stored.games.list) : null,
    };
  }

  /**
   * `findConsolidations` takes seconds on a real repertoire, so results are cached on disk per
   * repertoire, keyed by the PGN, accepted changes, and the consolidation code itself.
   */
  private consolidations(stored: StoredRepertoire, graph: Graph): { rules: Rule[]; findings: Finding[] } {
    const key = createHash('sha1')
      .update(CODE_VERSION)
      .update(stored.side)
      .update(stored.pgn)
      .update(JSON.stringify(stored.changes.map(c => [c.key, c.from, c.to])))
      .digest('hex');
    const file = join(CACHE_DIR, `consolidation-${stored.id}.json`);
    const cached = readJsonFile<{ key: string; rules: Rule[]; findings: Finding[] } | null>(file, null);
    if (cached?.key === key) return { rules: cached.rules, findings: cached.findings };
    const result = findConsolidations(graph);
    writeJsonFile(file, { key, ...result });
    return result;
  }

  private frequencyKey = (key: string, settings: RepertoireSettings) =>
    `${key}|${settings.ratings.join(',')}|${FREQUENCY_SPEEDS.join(',')}`;

  /** Positions the engine and explorer passes cover for the repertoire as it stands. */
  targets(computed: Computed) {
    const nodes = Object.values(computed.graph.nodes);
    const fens = new Map(nodes.map(node => [node.key, node.fen]));
    const proposals = [
      ...computed.findings,
      ...(computed.habits?.habits.map(habit => habit.finding) ?? []),
    ];
    for (const finding of proposals) fens.set(finding.after.key, finding.after.fen);
    return {
      evals: [...fens].map(([key, fen]) => ({ key, fen })),
      frequencies: nodes.filter(node => !isMine(computed.graph, node) && node.moves.length),
    };
  }

  /** Cached engine verdicts and Lichess frequencies relevant to `computed`. */
  knowledge(computed: Computed) {
    const targets = this.targets(computed);
    const evals: Record<string, PositionEval> = {};
    let evalStale = 0;
    for (const { key } of targets.evals) {
      const known = this.evaluator.cached(key);
      if (!known) continue;
      evals[key] = known;
      if (!this.evaluator.current(key)) evalStale++;
    }
    const frequencies: Record<string, Frequencies | undefined> = {};
    let frequencyDone = 0;
    for (const node of targets.frequencies) {
      const known = this.frequencies.get(this.frequencyKey(node.key, computed.stored.settings));
      if (known) frequencyDone++;
      frequencies[node.key] = known;
    }
    const reach = reachProbabilities(computed.graph, frequencies);
    return {
      targets,
      evals,
      frequencies,
      reach,
      coverage: {
        evalDone: Object.keys(evals).length,
        evalStale,
        evalTotal: targets.evals.length,
        frequencyDone,
        frequencyTotal: targets.frequencies.length,
        depth: this.depth,
      },
    };
  }

  report(ref: string, options: { minReach?: number; maxGaps?: number } = {}): Report {
    const stored = this.resolve(ref);
    const computed = this.compute(stored);
    const { evals, frequencies, reach, coverage } = this.knowledge(computed);
    const { graph } = computed;
    const dismissed = new Set(stored.dismissed);
    const ruleset = loadRulesetIfAny(stored.side);
    const ruleCheckOf = (finding: Finding): FindingView['ruleCheck'] => {
      if (!ruleset || ruleset.status !== 'consolidated') return undefined;
      const path = graph.nodes[finding.key]?.path;
      if (!path) return undefined;
      const match = matchRulesForPosition(ruleset, path).find(m => m.recommendedMove);
      if (!match?.recommendedMove) return undefined;
      const rec = match.recommendedMove;
      const verdict =
        finding.proposed === rec ? 'agrees' : finding.current === rec ? 'contradicts' : 'neutral';
      return { ruleId: match.rule.id, recommended: rec, verdict };
    };
    const view = (
      finding: Finding,
      source: FindingView['source'],
      habit?: FindingView['habit'],
    ): FindingView => ({
      ...finding,
      handle: handleOf(finding.id),
      path: graph.nodes[finding.key]?.path ?? [],
      saved: finding.decisionsBefore - finding.decisionsAfter,
      dismissed: dismissed.has(finding.id),
      verdict: verdictOf(graph, evals, finding),
      reach: reach[finding.key] ?? null,
      source,
      ...(habit ? { habit } : {}),
      ruleCheck: ruleCheckOf(finding),
    });
    const findings = [
      ...computed.findings.map(finding => view(finding, 'consolidation')),
      ...(computed.habits?.habits ?? []).map(h =>
        view(h.finding, "habit", { count: h.count, followed: h.followed }),
      ),
    ];
    const gaps = findCoverageGaps(graph, frequencies, reach, evals, {
      minReach: options.minReach ?? 1 / 300,
      maxResults: options.maxGaps ?? 60,
      ruleset,
    });
    return {
      id: stored.id,
      name: stored.name,
      side: stored.side,
      importedAt: stored.importedAt,
      ...(stored.updatedAt ? { updatedAt: stored.updatedAt } : {}),
      settings: stored.settings,
      positions: Object.keys(graph.nodes).length,
      decisions: decisionCount(graph),
      imported: {
        positions: Object.keys(computed.importedGraph.nodes).length,
        decisions: decisionCount(computed.importedGraph),
      },
      changes: stored.changes.map(change => ({ ...change, active: !computed.skipped.has(change.id) })),
      rules: computed.rules,
      findings,
      gaps,
      habits: stored.games
        ? { username: stored.games.username, fetchedAt: stored.games.fetchedAt, games: stored.games.list.length }
        : null,
      coverage,
    };
  }

  /** Finds a current proposal (consolidation or habit) by handle or full id. */
  private findFinding(computed: Computed, ref: string): Finding {
    const all = [
      ...computed.findings,
      ...(computed.habits?.habits.map(habit => habit.finding) ?? []),
    ];
    const found = all.find(item => item.id === ref || handleOf(item.id) === ref);
    if (!found) throw new UserError(404, `Proposal ${ref} no longer applies (re-run \`rep findings\`)`);
    return found;
  }

  /** Accepts proposals in order, recomputing between each (later ones may stop applying). */
  accept(ref: string, findingRefs: string[]) {
    const stored = this.resolve(ref);
    const accepted: Change[] = [];
    const failed: { ref: string; error: string }[] = [];
    for (const findingRef of findingRefs) {
      try {
        const finding = this.findFinding(this.compute(stored), findingRef);
        const change: Change = {
          id: randomUUID(),
          key: finding.key,
          from: finding.current,
          to: finding.proposed,
          plan: finding.plan,
          acceptedAt: new Date().toISOString(),
        };
        stored.changes.push(change);
        accepted.push(change);
      } catch (error) {
        failed.push({ ref: findingRef, error: errorMessage(error) });
      }
    }
    this.save(stored);
    return { accepted, failed };
  }

  dismiss(ref: string, findingRefs: string[], undo = false) {
    const stored = this.resolve(ref);
    const computed = this.compute(stored);
    const ids: string[] = [];
    const failed: { ref: string; error: string }[] = [];
    for (const findingRef of findingRefs) {
      // Undo may target a proposal that is dismissed (still current) or a raw id.
      const id = stored.dismissed.find(item => item === findingRef || handleOf(item) === findingRef);
      if (undo && id) {
        ids.push(id);
        continue;
      }
      try {
        ids.push(this.findFinding(computed, findingRef).id);
      } catch (error) {
        failed.push({ ref: findingRef, error: errorMessage(error) });
      }
    }
    const set = new Set(stored.dismissed);
    for (const id of ids) {
      if (undo) set.delete(id);
      else set.add(id);
    }
    stored.dismissed = [...set];
    this.save(stored);
    return { ids, failed };
  }

  revert(ref: string, changeRef: string) {
    const stored = this.resolve(ref);
    const index = stored.changes.findIndex(
      change => change.id === changeRef || change.id.startsWith(changeRef),
    );
    if (index < 0) throw new UserError(404, `Change ${changeRef} not found`);
    const [removed] = stored.changes.splice(index, 1);
    this.save(stored);
    return removed;
  }

  setRatings(ref: string, ratings: number[]) {
    const stored = this.resolve(ref);
    const chosen = [...new Set(ratings)].sort((a, b) => a - b);
    if (!chosen.length || chosen.some(rating => !ratingBuckets.includes(rating))) {
      throw new UserError(400, `Ratings must be among ${ratingBuckets.join(', ')}`);
    }
    stored.settings = { ratings: chosen };
    this.save(stored);
    return stored;
  }

  /** Fetches the player's recent chess.com games played as this repertoire's side. */
  async syncGames(ref: string, username: string, onProgress?: (line: string) => void) {
    const stored = this.resolve(ref);
    const list: HabitGame[] = [];
    let name = username;
    let before: number | undefined;
    for (let page = 0, seen = 0; page < HABITS.pages && seen < HABITS.games; page++) {
      const { username: spelled, games, older } = await listGames(username, before);
      name = spelled;
      seen += games.length;
      for (const game of games) {
        if (game.playerColor !== stored.side) continue;
        list.push({ url: game.url, playedAt: game.playedAt, moves: game.moves.slice(0, HABITS.plies) });
      }
      onProgress?.(`page ${page + 1}: ${seen} games seen, ${list.length} as ${stored.side}`);
      if (older === null) break;
      before = older;
    }
    stored.games = { username: name, fetchedAt: new Date().toISOString(), list };
    this.save(stored);
    return stored.games;
  }

  /**
   * Fills the eval cache (Stockfish, parallel workers) and the Lichess frequency cache for
   * every position of the repertoire and its proposals. Resumable: cached work is skipped.
   */
  async analyze(ref: string, options: AnalyzeOptions = {}) {
    const stored = this.resolve(ref);
    const computed = this.compute(stored);
    const { targets } = this.knowledge(computed);
    const deadline = options.budgetSeconds ? Date.now() + options.budgetSeconds * 1000 : Infinity;
    const progress = options.onProgress ?? (() => {});
    const errors: string[] = [];
    let evaluated = 0;
    let fetched = 0;

    const engine = async () => {
      const todo = targets.evals.filter(({ key }) => !this.evaluator.current(key));
      progress(`engine: ${todo.length}/${targets.evals.length} positions need depth ${this.depth}`);
      let next = 0;
      const worker = async () => {
        while (next < todo.length && Date.now() < deadline) {
          const { fen } = todo[next++];
          await this.evaluator.evaluate(fen);
          evaluated++;
          if (evaluated % 25 === 0) progress(`engine: ${evaluated}/${todo.length}`);
        }
      };
      await Promise.all(Array.from({ length: this.evaluator.concurrency }, worker));
    };

    const lichess = async () => {
      const todo = targets.frequencies.filter(
        node => !this.frequencies.get(this.frequencyKey(node.key, stored.settings)),
      );
      progress(`lichess: ${todo.length}/${targets.frequencies.length} positions need frequencies`);
      for (const node of todo) {
        if (Date.now() >= deadline) break;
        for (let attempt = 0; ; attempt++) {
          try {
            const result = await explore(node.fen, {
              ratings: stored.settings.ratings,
              speeds: FREQUENCY_SPEEDS,
            });
            this.frequencies.set(
              this.frequencyKey(node.key, stored.settings),
              Object.fromEntries(result.moves.map(move => [move.san, move.frequency ?? 0])),
            );
            fetched++;
            if (fetched % 10 === 0) {
              progress(`lichess: ${fetched}/${todo.length}`);
              this.frequencies.flush();
            }
            break;
          } catch (error) {
            const message = errorMessage(error);
            if (!/rate limit/i.test(message) || attempt >= 10 || Date.now() >= deadline) throw error;
            progress('lichess: rate limited, waiting 65s');
            await sleep(65_000);
          }
        }
        await sleep(FREQUENCY_SPACING_MS);
      }
    };

    const pass = async (label: string, work: () => Promise<void>) => {
      try {
        await work();
      } catch (error) {
        errors.push(`${label}: ${errorMessage(error)}`);
      }
    };
    await Promise.all([
      options.engine === false ? null : pass('engine', engine),
      options.frequencies === false ? null : pass('lichess', lichess),
    ]);
    this.frequencies.flush();
    return { evaluated, fetched, errors, timedOut: Date.now() >= deadline };
  }
}
