# Workflows

The `C` in the examples is `chess-coach`. Show positions on the user's board (chess.frk.gg) when they have it open, or as `C shot` PNGs on mobile.

## 1. Consolidation pass (shrink a repertoire without losing soundness)

1. `C rep show <ref>`. If engine or Lichess coverage is incomplete, run `C rep analyze <ref> --budget 300`. Repeat until it's complete, or run it in the background.
2. **Easy sweeps (ask first).**
   - `C rep findings <ref> --evaluated` and look at the deltas.
   - Offer `C rep dismiss <ref> --unsound 50`.
   - Offer to dismiss move-1 switches the user obviously doesn't want.
3. **The big fork.** Look for the proposal under the most-played branch with the largest `saved`. `C rep line <ref> "<that position>"` shows the stakes.
   - Present the options as a small table: decisions saved, open lines, eval delta, reach, and what it means in practice.
   - Put each option's lines on the board. Let the user choose.
4. **Free wins:** `C rep findings <ref> --zero-open --max-loss 15 --rule-safe`. Offer them as a batch, and offer to show any of them first.
5. Habits: `C rep habits <ref>` then `C rep findings <ref> --source habit`. These are moves the user already plays, so adopting them is cheap.
6. After each round: accept or dismiss only what the user approved. Re-run `rep findings` (handles change). Report the new decision count.
7. Finish:
   - `C rep changes <ref>` gives the Chessbook to-do list.
   - `C rep export <ref> --out …` if they'd rather re-import.
   - Update the rulebook `rulesets/<side>-<name>.json` in the data dir (rules and `syncChecklist`) so the written rules match the new book.

## 2. Pattern → rule

1. Hypothesis, e.g. "whenever White plays d4 against my c5 pawn, take": `C rep scan black --when '{"last":"d4","pieces":["pc5","Pd4"]}' --candidate cxd4`.
2. Read the X-of-Y result:
   - **All already play it:** it's a rule. Write it down.
   - **A few exceptions:** check each with `C eval "<pos>" --only cxd4,<book move> --depth 20`. Keep real tactical exceptions. Encode them as an earlier `match` case, or as `not` in the condition.
3. Add the rule, examples and `match` to the rulebook (`rulesets/<side>-<name>.json` in the data dir). Run `C rules validate`, then `C rules audit <rulebook> --rule <id>`.

## 3. Coverage-gap audit

1. Run `C rep analyze <ref>` until Lichess coverage is complete.
2. `C rep gaps <ref> --one-in 150`. Each gap comes with the move the rules suggest and the engine's choice.
3. For each gap, sorted by frequency:
   - Prefer the rule-consistent reply. `C eval` confirms it isn't losing.
   - Propose it to the user.
   - The user adds it in Chessbook. Track it in the ruleset `syncChecklist`.

## 4. Chessbook re-import check

1. The user exports a PGN (it may arrive as an attachment).
2. `C rep diff <ref> new.pgn`. Every decision that differs should be an intended change: compare with `C rep changes <ref>` and `C rules audit <rulebook>` sync items.
3. `C rep update <ref> new.pgn`. Accepted changes that the new PGN already contains go inactive, and the output says so.
4. `C rules audit <rulebook>` should now show those sync items as `synced`.

## 5. Game debrief

1. `C games fetch`, then `C games list --limit 10`.
2. `C games review '#N'` gives accuracy, errors with clock notes, and turning points.
3. For each turning point, `C diagnose "<moves before>" --move <played>` explains what was missed from the board and the engine, not from your own eye.
4. Opening adherence:
   - `C rules check-game <side|rulebook> "<moves>"` for one game.
   - `C rules check-game <side|rulebook> --last 30` for recent habits.
5. Use `C facts` before you claim anything about attacked or loose pieces.
6. Compare the turning points with the leaks in `student.md`. A mistake that repeats an old one is worth more of the conversation than a new one, and a new one that shows up twice belongs in that file.

The commands find the moments. What the user was thinking at each one is something only they can tell you, and it usually decides what is worth saying about it.

On the shared board, give each turning point its own short line that starts at that move (`"from": { "ply": N }`, where N is the number of half-moves played before the line's first move). See "Shared board" in `SKILL.md`.

## 6. Shared-board helpers (chess.frk.gg)

- Talk to the board with `C board …`, which uses the stored key (no `$CHESS_API_KEY`). Read the session first (`C board get sessions/$SESSION_ID`) to get `version` and the user's board position. Run `C rep line` / `C rules match` on `state.moves`.
- Rule lines: `C rules show white spec-qga --board-lines --from "<state.moves>"` → JSON `lines` that continue from the board's position, for `C board post sessions/$SESSION_ID/state --data @file` (put `expectedVersion` in the body, or pass `--expected-version N`). Without `--from` they replay from move 1, and a note on stderr tells you when that is too long to read on hover (see "Shared board" in `SKILL.md`).
- Drill deck: `C rules quiz black --section b-move-2 --board` → `{quizTitle, quizzes}` for the same endpoint. The payload keeps answers out of prompts and hints; keep them out of the notes and chat you send with it too.

## 7. Two sources → one rule-based repertoire (e.g. a course plus your own edits)

1. Import both sources (`C rep import … --name "X source: …"`), then `C rep merge <a> <b> --name X`.
2. Start `C rep analyze X` in the background. Lichess is the slow part, at roughly 4s per position.
3. Mine the system with `C rep rules X`: what the book already does consistently, such as "…c5 against everything" or "after d5 → …b5". Read the source's annotations too; they are usually rules stated in words.
4. `C rep conflicts X`, then settle each one with `C rep choose`. For each conflict:
   - Prefer the move a simple rule explains and that leaves fewer unanswered replies.
   - Break ties with `C eval … --depth 20+ --only a,b`.
   - Check the frequency of what each choice leaves uncovered with `C explore` / `C rep line`.
5. `C rep findings X --evaluated`. Only accept findings that don't break a rule you intend to keep.
6. Write `rulesets/<side>-<name>.json` in the data dir, with `repertoire: "X"`, examples and detectors. Iterate `C rules validate` and `C rules audit <rulebook>` until there are zero exceptions.
7. Use the gaps to test the rules: for each `C rep gaps X` entry, compare the rule's move with the engine. A rule that answers gaps soundly is worth more than another memorized line.
8. Add a `syncChecklist` with what to change or add in Chessbook. Offer `C rules quiz <rulebook> --board` for drilling.
