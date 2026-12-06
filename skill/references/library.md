# chess-coach library (for one-off scripts)

The CLI runs on top of a stable library: `src/index.ts`, importable as `'chess-coach'`. Write a script when a question doesn't fit a command, for example a custom board pattern, a cross-tab over games, or a batch of engine checks. Anything not exported from `src/index.ts` is internal and may change.

## Where scripts go and how they run

- Put scratch scripts in `scratch/` (git-ignored) at the repo root. Run them with `node scratch/foo.ts`. Node runs TypeScript directly, and top-level `await` works.
- Import with `import { … } from 'chess-coach'`. This works from any file inside the repo. From outside the repo, import the absolute path to `<repo>/src/index.ts`.
- Prefer files over `node -e`. If you must inline, use `node --input-type=module -e "import('chess-coach').then(async m => { … })"` from the repo root.
- Only erasable TypeScript works: no enums, and no constructor parameter properties.
- Set `CHESS_COACH_DATA=/tmp/x` to work on a copy of the data when experimenting with writes.
- Copy a pattern from `scripts/examples/` (all run against the real data):
  - `pattern-scan.ts`: a raw chess.js board query over your decisions, plus the X-of-Y tally.
  - `compare-candidates.ts`: a ruleset condition, then the engine comparing the book move against a candidate (uses the cache).
  - `opening-exits.ts`: where cached games leave the repertoire (`traceGame`).
  - `rule-gallery.ts`: PNG/SVG boards for a ruleset section (`renderShots`).
- If you write the same script twice, promote it to a CLI command.

## Conventions (the things that bit earlier agents)

- **Positions** are keyed by `positionKey(fen)`: the FEN without move counters, so transpositions share a key. Use it for every lookup into `graph.nodes`, `evals`, `reach` or `frequencies`.
- **Scores:** an `Evaluation` is `{type:'cp'|'mate', value}` from **White's view**. Use `scoreFor(side, evaluation)` to get centipawns for a side; mate becomes ±~100000.
- **Applying changes:** `applyChanges(graph, changes)` returns `{ graph, skipped }`, not a graph.
- **Clean up the engine:** anything that starts Stockfish must be disposed or the script never exits. `evaluate`, `evaluateMany` and `withRepertoires` clean up for you. If you construct `Evaluator` or `RepertoireStore` yourself, call `.dispose()` in `finally`.
- **Read before writing:** `openRepertoire` and the read-only helpers never write. Changing a repertoire (`store.accept/dismiss/update`) or a ruleset (`saveRuleset`) is the user's data, so get their approval first, as with the CLI.
- **Moves input:** `position(text | san[], fen?)` accepts `"1. d4 d5 2. c4"`, SAN/UCI lists, and PGN fragments, and throws a readable error at the first illegal move.

## API

### Positions and graphs
| export | what |
|---|---|
| `position(moves?, fen?)` | `{ startFen, moves (SAN), fen, game: Chess }` |
| `numbered(moves, startPly?)`, `formatPath(path)` | `"1. d4 d5 2. c4"` |
| `Chess`, `playMove(fen, san)` | chess.js; `playMove` returns `{ fen, move: { san, uci, to: key } }` or null |
| `buildGraph(pgn, side?)` | `Graph = { side, root, nodes: Record<key, { key, fen, path, moves: [{san, uci, to}] }> }` |
| `isMine(graph, node)`, `decisionCount(graph)`, `reaches(graph, from, to)` | graph basics |
| `nodeAt(graph, moves)` | node reached by a line (transposition-aware), or null |
| `subtreeDecisions(graph, key)` | your decisions under a node |
| `positions(graph)` | generator of `{ node, mine, board: Chess, book: san[] }` for every node with moves |
| `alternatives(graph)` | your decisions with more than one move (conflicts after a merge) |
| `positionsMatching(graph, condition, {theirs?})` | visits where a ruleset `Condition` holds (default: your decisions) |
| `tallyBook(visits)` | `{ san: count }`, most played first |

### A repertoire, ready to query
`openRepertoire(ref)` → `{ stored, side, importedGraph, graph, skipped, rules, findings, habits, evals, frequencies, reach, coverage, ruleset }`.
- `graph` has accepted changes applied.
- `evals`, `frequencies` and `reach` are keyed by position key and come from the caches (run `chess-coach rep analyze` to fill them).
- `rules` are the mined consistency rules (setup / pattern / trigger). `findings` are the raw consolidation proposals.
- `ruleset` is the side's JSON ruleset, or null.

For the CLI's annotated views (handles, verdicts, rule checks, gaps), use `withRepertoires(store => store.report(ref))`. The full store: `RepertoireStore` with `resolve`, `compute`, `knowledge`, `report`, `accept`, `dismiss`, `revert`, `update`, `merge`, `choose`, `analyze`, `syncGames`, `dispose`.

Lower-level functions:
- `findConsolidations(graph)`, `findRules(graph)`, `proposeChange(graph, key, from, to)`
- `verdictOf(graph, evals, finding)`, which gives `{ current, proposed, delta }` in cp for the repertoire side
- `auditMoves(graph, evals, cp)`, `reachProbabilities(graph, frequencies)`
- `traceGame(graph, sanMoves)`, `findHabits(graph, games)`
- `exportGraphToPgn(graph, name?)`, `describeRule(graph, rule)`

### Engine, explorer, facts
| export | what |
|---|---|
| `evaluate(moves?, { fen?, depth?=18, movetimeMs?, multiPV?, only? })` | `Analysis = { depth, evaluation, moves: [{ san, evaluation, continuation }] }` (White's view) |
| `evaluateMany(fens, { depth?, onProgress? })` | `Map<key, PositionEval>` using parallel workers and the shared persistent cache |
| `search(fen, moves?, options)` | the raw single search behind `evaluate` |
| `explore(fen, { ratings?, speeds?, moves? })` | Lichess explorer: `{ totalGames, opening, moves: [{ san, frequency, games, whiteWins, draws, blackWins }] }` (needs the token; rate-limited) |
| `lichessToken()`, `chessApiKey()` | the stored keys (env var first, then the 0600 file in the data dir); `''` when unset. Never log them |
| `boardRequest(method, path, body?, { base?, key?, timeoutMs? })` | chess.frk.gg API call with the stored key → `{ status, ok, contentType, body }`; `path` is relative to `/api` (`boardUrl(path)` shows the URL). Throws when no key is stored |
| `positionFacts(fen)`, `positionalFacts(fen)`, `describeLine(fen, sans)` | board truth computed by the rules of chess |
| `diagnoseMove(fen, san, analyzeFn)` | what a move missed; pass `(fen, moves, multiPV) => search(fen, moves, { movetimeMs: 2000, multiPV })` |

### Rulesets
- `loadRuleset(ref)` / `loadRulesetIfAny(ref)`: `ref` is a rulebook id (`black-benko`) or a side (all of that side's rulebooks merged).
- `saveRuleset(rulebook)` (a single rulebook only), `listRulesetFiles()` → `[{ id, side, file }]`, `listRulesets()` → sides
- `matchRulesForPosition(ruleset, moves)` gives `[{ rule, section, recommendedMove, avoidMove, via, reason }]`
- `conditionHolds(condition, board, moves)`, `validateRuleset(ruleset)`, `buildRuleQuiz(ruleset)`, `findRule(ruleset, id)`
- Board payloads (`src/rules/board.ts`):
  - `ruleBoardLines(rules, fromMoves?)` → `{ lines, skipped, shared }`. With `fromMoves` the lines are `from: "current"` continuations from that position (found by transposition too); without it they replay from move 1 and `shared` is the opening every example begins with.
  - `ruleQuizBoard(title, deck)` → `{ payload: { quizTitle, quizzes }, replaced }`. No prompt or hint in the payload names an accepted move; `replaced` lists the ids whose authored prompt was swapped for a neutral one.
  - `quizCardText(item)` → `{ prompt, hints, promptNamed }`, `quizSpoilers(ruleset)` → warnings, `movesNamedIn(text, sans)` → the moves a piece of prose names.
- `auditRulesAgainstGraph(ruleset, graph, evals?)`, `auditSyncChecklist(ruleset, graph)`, `auditGameRules(moves, ruleset, maxPlies?)`
- `findCoverageGaps(graph, frequencies, reach, evals, { minReach, ruleset })`, `simulateSingleMove(graph, evals, key, san)`
- Types: `SideRuleset`, `RepertoireRule`, `RuleExample`, `MatchCase`, `Condition` (see `rules-format.md`).

### Games
- `defaultChesscomUser()`, `fetchGames(user, max?)` (network), `cachedGames(user)` → `{ username, games: ArchivedGame[] }`
- `selectGames(file, { color, timeClass, opening, limit })`, `findGame(file, '#3' | url)`
- `ArchivedGame` = `{ url, playedAt, white, black, playerColor, result, timeClass, timeControl, opening, moves, clocks? }`
- `reviewGame(moves, evals, bookPlies)`, `turningPoints(moves, review, side)`, `winChance(evaluation)`, `GameReviewService` (cached engine review)
- Clock helpers: `parseTimeControl`, `moveThinkTimes`, `isTimeTrouble`, `isImpulsiveError`, `formatClock`

### Images
- `renderShots(specs: BoardSpec[], { outDir?, format?: 'png'|'svg', scale? })` returns `[{ path }]`. One Chrome session renders all the specs.
- A `BoardSpec` is `{ moves?, fen?, orientation?, title?, subtitle?, arrows?: [{ san | from,to, color?, label?, style?, step? }], line?, plan?, highlights?, badges?, eval?, out? }`. This is the same shape as `chess-coach shot --batch`.
- `line` and `plan` each take one `SequenceSpec` or a list of them. Both are numbered arrows played on from the shown position (after `moves`):
  - `line` alternates sides, coloured with `LINE_COLORS` (White `#3b82f6`, Black `#ea580c`), as on chess-app's hover preview.
  - `plan` is one side's consecutive moves with the opponent passing, such as a knight reroute.
  - A `SequenceSpec` is a string `"<moves>[:color[/style][:label]]"` or `{ moves, side?, color?, colors?: { white?, black? }, style?, label?, start?, numbers? }`.
  - The plan side defaults to a move-number hint (`"12... Nd7 Nf8"`), else the side to move, else the other side. An unplayable plan throws.
  - Numbers appear by default when a sequence has 2+ moves. `step` puts a number on a plain arrow.
- `renderBoardSvg(spec)` returns SVG text without needing Chrome.
- `renderBoardWidget(spec)` → `{ html }`: the interactive drawing board behind `shot --format html`, for T3's `html_render`. It is self-contained and embeds chess.js to name the user's arrows.

### Config
`DATA_DIR`, `RULESETS_DIR` (`<data dir>/rulesets`), `REPERTOIRES_DIR`, `SHOTS_DIR`, `STUDENT_FILE` (`<data dir>/student.md`), `ROOT`. `UserError` is for messages shown without a stack.
