# chess-coach

**Coaching the user (repertoire, rules, games, positions)?** Read `skill/SKILL.md` first. Use `./bin/chess-coach`, or write scripts in `scratch/` that `import … from 'chess-coach'` (see `skill/references/library.md` and `scripts/examples/`). Recipes and the ruleset format are in `skill/references/`.

## Working on the toolkit

- Agent-facing usage docs live in `skill/` (also exposed to Claude Code as a project skill via `.claude/skills/chess-coach`). Keep `skill/SKILL.md` in sync when commands or flags change.
- Node runs the TypeScript directly (type stripping): only erasable syntax (no enums, no constructor parameter properties), and relative imports keep the `.ts` extension.
- `src/index.ts` is the public library API: scripts depend on it. Keep exports stable (add rather than rename), document every change in `skill/references/library.md`, and keep `test/library.test.ts` and `scripts/examples/` passing. Shared logic belongs in the library (e.g. `src/core/graph.ts`, `src/core/position.ts`), with the CLI as a thin layer over it.
- CLI conventions: compact text by default, `--json` for structured output, progress on stderr, `UserError` for messages shown without a stack.
- Rulesets are data (`<data dir>/rulesets/*.json`); never hard-code rules in TS. Tests run against frozen copies in `test/fixtures/rulesets/` (vitest sets `CHESS_COACH_RULESETS`), and `test/rules-parity.test.ts` pins those detectors to chess-app's original matcher (`test/legacy/legacy-rules.ts`).
- Nothing about one student belongs in the repo: their notes (`student.md`), `config.json`, rulebooks, repertoires and games all live in the data dir. Keep `skill/` and the README written for any student.
- `.data/` is user data (student notes, rulebooks, repertoires, caches, tokens): don't commit it to this repo, and don't print the Lichess token or chess.frk.gg key (`src/store/secrets.ts`).
- Verify with `npm run check`; exercise commands against a copy of the data with `CHESS_COACH_DATA=/tmp/x chess-coach …` before mutating real repertoires.
