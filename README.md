# chess-coach

An agent-first chess coaching toolkit. A coding agent (Claude Code, Codex, pi, …) runs it to coach you: Stockfish evals, Lichess explorer frequencies, board facts and move diagnosis, board images, opening-repertoire consolidation, written opening rules that it checks your games against, and chess.com game reviews. Everything is one CLI with compact text output (or `--json`), plus a TypeScript library for one-off scripts. It grew out of [chess-app](https://github.com/itsfrank/chess-app).

## Setup

Needs Node ≥ 23.6 (it runs TypeScript directly) and Stockfish on PATH (or `STOCKFISH_PATH`). Chrome or Chromium is needed for PNG board images (`shot`).

```bash
npm install
ln -s "$PWD/bin/chess-coach" ~/.local/bin/chess-coach   # optional: put it on PATH
pbpaste | chess-coach key set lichess   # a Lichess token (lichess.org/account/oauth/token, no scopes needed) for explorer data
mkdir -p .data && echo '{ "chesscomUsername": "your-name" }' > .data/config.json   # whose chess.com games to review
chess-coach rep import white.pgn     # your repertoires, e.g. Chessbook PGN exports (optional)
chess-coach doctor                   # checks all of the above
```

Then open an agent in this folder and ask it to coach you. It reads `skill/SKILL.md` (Claude Code picks it up as a project skill; other agents via `AGENTS.md`).

## Your data

Everything about you lives in the data dir: `.data/` in the repo (git-ignored), or wherever `CHESS_COACH_DATA` points.

| Path | What |
|---|---|
| `student.md` | the coach's notes on you: level, goals, how you learn, current leaks. The first coach starts it from `skill/references/student-template.md` and every later one keeps it up to date |
| `config.json` | `chesscomUsername` |
| `rulesets/<side>-<name>.json` | your opening rulebooks, written with your coach (format: `skill/references/rules-format.md`, full examples in `test/fixtures/rulesets/`) |
| `repertoires/`, `games/` | imported repertoires and fetched chess.com games |
| `drills/` | drill cards (`bank.json`), the log of every attempt (`attempts.jsonl`), and any decks your coach wrote by hand |
| `reviews/self-reviews.jsonl` | what you said about a game before seeing the engine's view of it |
| `lichess-token`, `chess-api-key` | stored keys (0600; `LICHESS_TOKEN` / `CHESS_API_KEY` override) |
| everything else | caches (engine evals, explorer frequencies) and board images; safe to delete |

The data dir is worth backing up, or keeping in its own private git repo. Point `CHESS_COACH_DATA` at a copy (`CHESS_COACH_DATA=/tmp/x chess-coach …`) to try things without touching it.

**Optional:** the shared board at chess.frk.gg needs an API key there (`chess-coach key set chess`). Without one, coaches show positions as `shot` images. Coming from chess-app? `chess-coach import-chess-app --from <chess-app>/.data` copies its repertoires, caches, token and username.

## Layout

| Path | What |
|---|---|
| `bin/chess-coach` | entry point (symlink-safe) |
| `src/index.ts` | public library API for scripts (`import … from 'chess-coach'`); see `skill/references/library.md` |
| `scripts/examples/` | runnable library examples; `scratch/` (git-ignored) is for one-off scripts |
| `src/cli/` | commands: `analysis` (eval/explore/facts/diagnose), `rep`, `rules`, `games`, `drills`, `setup`, `keys` (key, board) |
| `src/core/` | pure chess logic: repertoire graph, consolidation (setup + opponent-aware rules), rule descriptions, soundness, habits, move quality, clocks, board facts, diagnosis, game profiles and trend numbers, drill cards, self-reviews |
| `src/rules/` | JSON rulesets: schema, matcher and condition DSL, validation, audits (compliance, sync, gaps, what-if) |
| `src/engine/` | Stockfish: single search (depth / movetime / searchmoves) and the cached parallel batch evaluator |
| `src/sources/` | Lichess explorer, chess.com archive, chess.frk.gg board API |
| `src/store/` | file stores: repertoires, games, the drill bank and its attempts log, self-reviews, JSON caches (atomic, merge-on-flush), stored API keys |
| `src/render/` | board-shot PNG/SVG renderer (headless Chrome), and the interactive HTML widgets for T3 Code: drawing board, position editor and quiz deck (`widget-kit.ts` holds their shared board) |
| `skill/` | the agent skill (`SKILL.md` + references); read by agents run from this repo (AGENTS.md / `.claude/skills`) |
| `test/fixtures/` | frozen sample repertoires and rulebooks the tests run against |
| `.data/` | your data (above; git-ignored) |

## Where the code came from

| Here | chess-app source |
|---|---|
| `src/core/consolidation.ts` | `main` @ `f037aff` (opponent-aware patterns and triggers), plus `describeRule` from `v2` |
| `src/rules/*`, `test/fixtures/rulesets/*.json` | `shared/repertoire-rules.ts` / `repertoire-audit.ts` @ `ab98bd2` (last version before `v2-frkgg` removed them). The hand-coded TS detectors became declarative JSON `match` conditions; `test/rules-parity.test.ts` proves the outputs are identical on every repertoire position. |
| everything else in `src/core`, `src/engine`, `src/sources`, `src/review`, `src/render` | `v2-frkgg` lineage @ `c297fcf` (`shared/`, `server/`, `scripts/board-*`) |
| `src/store/repertoires.ts` | `server/repertoires.ts` (`RepertoireService`), with HTTP and background jobs replaced by a resumable foreground `analyze` |

## Develop

`npm run check` runs typecheck and tests. Some engine tests are skipped unless Stockfish integration is enabled (see `test/stockfish.test.ts`).
