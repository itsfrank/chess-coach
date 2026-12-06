/**
 * Pattern scan with raw chess.js queries (beyond the ruleset DSL): in which of my decisions has the
 * opponent's queenside bishop left home while their b-pawn is undefended — and what do I play?
 *
 *   node scripts/examples/pattern-scan.ts [white|black]
 *
 * Engine-free and instant. Shows: openRepertoire, positions(), board queries, tallyBook.
 */
import { numbered, openRepertoire, positions, tallyBook, type Square } from 'chess-coach';

const rep = openRepertoire(process.argv[2] ?? 'white');
const them = rep.side === 'white' ? 'b' : 'w';
const [home, pawn] = them === 'b' ? (['c8', 'b7'] as Square[]) : (['c1', 'b2'] as Square[]);

const hits = [...positions(rep.graph)].filter(({ mine, board }) => {
  if (!mine) return false;
  const p = board.get(pawn);
  const bishopGone = board.get(home)?.type !== 'b';
  const pawnHome = p?.type === 'p' && p.color === them;
  return bishopGone && pawnHome && board.attackers(pawn, them).length === 0;
});

console.log(`${hits.length} decisions with the ${home} bishop out and ${pawn} undefended`);
console.log('book moves there:', tallyBook(hits));
for (const { node, book } of hits.slice(0, 10)) {
  console.log(`  ${numbered(node.path)}: ${book.join('/')}  (reach ${((rep.reach[node.key] ?? 0) * 100).toFixed(1)}%)`);
}
