/**
 * Engine check of a rule idea: wherever a condition holds in my repertoire, compare the book move
 * with a candidate move. Uses the shared eval cache, so reruns are instant.
 *
 *   node scripts/examples/compare-candidates.ts black '{"last":"Bc4","pieces":["pe7"]}' e6 [depth]
 *
 * Shows: positionsMatching (ruleset condition DSL), playMove, evaluateMany, scoreFor.
 */
import {
  evaluateMany,
  numbered,
  openRepertoire,
  playMove,
  positionKey,
  positionsMatching,
  scoreFor,
  type Condition,
} from 'chess-coach';

const [ref = 'black', when = '{"last":"Bc4"}', candidate = 'e6', depth = '14'] = process.argv.slice(2);
const rep = openRepertoire(ref);
const hits = positionsMatching(rep.graph, JSON.parse(when) as Condition);

// The positions to score: after each book move and after the candidate.
const rows = hits.map(({ node, book }) => ({
  path: node.path,
  book: book[0],
  bookFen: playMove(node.fen, book[0])!.fen,
  candidateFen: playMove(node.fen, candidate)?.fen ?? null,
}));
const evals = await evaluateMany(
  rows.flatMap(r => [r.bookFen, ...(r.candidateFen ? [r.candidateFen] : [])]),
  { depth: Number(depth), onProgress: (d, t) => process.stderr.write(`\r${d}/${t}`) },
);
process.stderr.write('\n');

for (const r of rows) {
  const bookCp = scoreFor(rep.side, evals.get(positionKey(r.bookFen))!.evaluation);
  if (!r.candidateFen) {
    console.log(`${numbered(r.path)}: ${candidate} illegal (book ${r.book} ${bookCp}cp)`);
    continue;
  }
  const candCp = scoreFor(rep.side, evals.get(positionKey(r.candidateFen))!.evaluation);
  const verdict = r.book === candidate ? 'same' : `${candCp - bookCp >= 0 ? '+' : ''}${candCp - bookCp}cp`;
  console.log(`${numbered(r.path)}: book ${r.book} ${bookCp}cp, ${candidate} ${candCp}cp → ${verdict}`);
}
