/**
 * Where do my real games leave the repertoire? Groups cached chess.com games by exit position.
 *
 *   node scripts/examples/opening-exits.ts [white|black] [lastN]
 *
 * Needs cached games (`chess-coach games fetch`). Engine- and network-free.
 * Shows: cachedGames/selectGames, traceGame, formatPath.
 */
import {
  cachedGames,
  defaultChesscomUser,
  formatPath,
  openRepertoire,
  selectGames,
  traceGame,
} from 'chess-coach';

const [side = 'white', last = '50'] = process.argv.slice(2);
const user = defaultChesscomUser();
const file = user ? cachedGames(user) : null;
if (!file) {
  console.log('No cached games: run `chess-coach games fetch` first.');
  process.exit(0);
}
const rep = openRepertoire(side);
const games = selectGames(file, { color: rep.side, limit: Number(last) });
const exits = new Map<string, { kind: string; at: string[]; played: Map<string, number>; expected: string[]; n: number }>();
for (const game of games) {
  const trace = traceGame(rep.graph, game.moves);
  if (trace.exit === 'game-end') continue;
  const at = game.moves.slice(0, trace.plies);
  const id = `${trace.exit}|${trace.key}`;
  const entry = exits.get(id) ?? { kind: trace.exit, at, played: new Map(), expected: trace.expected, n: 0 };
  entry.n++;
  if (trace.played) entry.played.set(trace.played, (entry.played.get(trace.played) ?? 0) + 1);
  exits.set(id, entry);
}
console.log(`${games.length} ${rep.side} games of ${file.username}`);
for (const e of [...exits.values()].sort((a, b) => b.n - a.n).slice(0, 15)) {
  const played = [...e.played].map(([san, n]) => `${san}×${n}`).join(', ');
  console.log(`${String(e.n).padStart(3)}× ${e.kind.padEnd(9)} ${formatPath(e.at) || '(start)'} → ${played}${e.expected.length ? ` (book: ${e.expected.join('/')})` : ''}`);
}
