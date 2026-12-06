/** Walking and querying repertoire graphs (see `repertoire.ts` for the graph itself). */
import { Chess } from 'chess.js';
import { conditionHolds } from '../rules/match.ts';
import type { Condition } from '../rules/schema.ts';
import { isMine, positionKey, type Graph, type RepNode } from './repertoire.ts';

/** The node reached by `moves` from the start (transposition-aware), or null if not in the graph. */
export function nodeAt(graph: Graph, moves: readonly string[]): RepNode | null {
  const game = new Chess();
  try {
    for (const san of moves) game.move(san);
  } catch {
    return null;
  }
  return graph.nodes[positionKey(game.fen())] ?? null;
}

/** Distinct player decisions reachable from `key`, itself included (transpositions counted once). */
export function subtreeDecisions(graph: Graph, key: string): number {
  const seen = new Set<string>();
  const stack = [key];
  let count = 0;
  while (stack.length) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    const node = graph.nodes[current];
    if (!node) continue;
    if (isMine(graph, node) && node.moves.length) count++;
    for (const move of node.moves) stack.push(move.to);
  }
  return count;
}

export type Visit = {
  node: RepNode;
  /** True when the repertoire side is to move (a decision). */
  mine: boolean;
  /** A chess.js board at the node; query it with `.get()`, `.attackers()`, `.isAttacked()`. */
  board: Chess;
  /** The repertoire's moves here, in SAN. */
  book: string[];
};

/**
 * Every position of the graph that has moves, with a ready board. Filter on `mine` for
 * your decisions, or on the board for patterns. Boards are built lazily per node.
 */
export function* positions(graph: Graph): Generator<Visit> {
  for (const node of Object.values(graph.nodes)) {
    if (!node.moves.length) continue;
    yield {
      node,
      mine: isMine(graph, node),
      board: new Chess(node.fen),
      book: node.moves.map(move => move.san),
    };
  }
}

/** Positions where a ruleset `Condition` holds (default: only your decisions). */
export function positionsMatching(
  graph: Graph,
  condition: Condition,
  options: { theirs?: boolean } = {},
): Visit[] {
  const wanted = !options.theirs;
  return [...positions(graph)].filter(
    visit => visit.mine === wanted && conditionHolds(condition, visit.board, visit.node.path),
  );
}

/** Counts how often each book move is played across visits: `{ cxd4: 10, Nxe4: 1 }`. */
export function tallyBook(visits: readonly Visit[]): Record<string, number> {
  const tally: Record<string, number> = {};
  for (const visit of visits) for (const san of visit.book) tally[san] = (tally[san] ?? 0) + 1;
  return Object.fromEntries(Object.entries(tally).sort((a, b) => b[1] - a[1]));
}

/** Your decisions where the repertoire has more than one move (e.g. after merging two sources). */
export function alternatives(graph: Graph): RepNode[] {
  return Object.values(graph.nodes)
    .filter(node => isMine(graph, node) && node.moves.length > 1)
    .sort((a, b) => a.path.length - b.path.length);
}
