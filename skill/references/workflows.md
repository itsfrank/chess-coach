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

For one game, start at step 3. For several (an evening's session, a week), read them together first. Explaining the biggest blunder of each game is the least a review can say, and the user has usually seen those moves already.

1. `C games fetch`, then `C games list --limit 10`. Dates are UTC, taken when the game ended, so an evening session can carry the next day's date. If the student hasn't spoken about a game yet, hear them first: `C games self-review '#N'` gives the questions and records the answers before anything from the engine is shown (section 9).
2. `C games profile --time-class rapid --since 2026-12-05` (or `--limit N`) reviews the set and prints what shows only across games. Read it before you open any single game:
   - **The session in order.** Results, the break before each game, average think, clock left. A game started seconds after a loss and played fast, or a loss with most of the clock unused, is a finding about the session and not about a position.
   - **Swing.** Wins that were lost positions and losses that were won. The record alone can flatter or hide.
   - **Where the errors fall**, by move number, think time, and standing before the move. Read each rate against the number of moves in its bucket. Long thinks come with hard positions, so a high error rate there says the thinking isn't finding the answer, not that thinking hurts.
   - **Chances handed back** after an opponent's error, and **moves the engine wanted more than once** in one game. A king left in the centre for six moves is one decision, however many errors it is counted as.
3. Choose one or two games to go deep on and say why those. The profile usually points at them, and they aren't always the worst losses: a win from a lost position or a quiet game that drifted can teach more.
4. In each chosen game, `C games review '#N'` lists every error in order with clock notes. Read it as a chain rather than a list:
   - Where did the game first get harder, and what decision led to the position in which the losing tactic existed? The final blow is the last link, and often the least instructive.
   - `C diagnose "<moves before>" --move <played>` on the links that matter explains what was missed from the board and the engine, not from your own eye. Its `Idea of …` lines say what the better move was for (its threat, and the follow-up that only works once it is played). Read them before you explain that move.
   - `C facts` before you claim anything about attacked or loose pieces.
5. Opening adherence:
   - `C rules check-game <side|rulebook> "<moves>"` for one game.
   - `C rules check-game <side|rulebook> --last 30` for recent habits.
6. Read `student.md` for who you are talking to, and let the games say what happened. When the set shows something the notes don't mention, that is the news. A leak the notes already name is worth a line, with what was different this time. Add to the notes only what showed up more than once, and correct a leak the games no longer support.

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

## 8. Drill cards

Format, grading and scheduling are in `drills.md`. In short:

1. **Build.** Write cards by hand (`drills.md` has the format), or get proposals: `C drill candidates --time-class rapid --since 2026-12-01 --sound 2 --quiet 2 --out scratch/candidates.json`.
2. **Check every card before it is used.** `C diagnose "<moves>" --move <the game move>` for what the move allowed, `C facts "<moves>"` for what is attacked or loose, `C eval "<moves>" --only a,b,c --depth 20` to compare the accepted moves with each other. Widen `accept` to every move that holds. Drop a card whose answer you can't state in a sentence.
3. `C drill add <file>`, then `C drill verify <id…> --how "diagnose + eval --depth 20"`. Unverified cards stay out of `drill due`.
4. **Session.** `C drill due --limit 5` and put the cards to the student one at a time (`C shot` for chat, `C drill due --board` for the shared board). Their answer comes first; `C drill grade <id> …` records it and shows you the answer to explain.
5. `C drill stats` now and then. A card passed at first sight and failed a week later is the finding; so is a tag whose re-tests keep failing.

## 9. The weekly numbers and the self-review

1. `C games fetch`, then `C games self-review --time-class rapid` lists the games not won that the student hasn't spoken about. For each one worth the time, ask the three questions (`C games self-review '#N'` prints them) and record the answers with `--turned`, `--saw`, `--check`. The engine's view comes back with the recording.
2. `C games scorecard --time-class rapid --since <start of the block>` prints the trend table. Read the player's row against the opponents' row for the same games: a rate that is high for both is what the level looks like, and a gap between them is the leak.
   - `--by 20` buckets by blocks of 20 games when weeks are uneven.
   - "Clearly won, not won" and "Handed straight back" list the games and moves; those are the ones to open with `C games review '#N'`.
3. Compare with the thresholds in `student.md`, and update it with the numbers and the date. Fractions first: 2 of 6 is not 33% of anything yet.

## 10. Quizzes and positions in the chat (T3 Code)

1. **Pick the deck.** Rules: `C rules quiz <rulebook> --board`. Due drill cards: `C drill due --board`. Or write one: `{ "quizTitle", "quizzes": [{ "prompt", "moves" or "fen", "steps": [{ "answers": [{ "san", "verdict", "feedback", "reply", "arrows", "highlights" }], "hints" }], "solutionNote" }] }` (`renderQuizWidget` in `library.md`). Engine-check every answer and every line a note draws.
2. `… | C shot --quiz - -t "Title" -o scratch/quiz.html`, `html_preview` it at about 390 px for the height, then `html_render` it. Say nothing about the answers in the same message.
3. When the paste comes back: read the summary first, then each miss. Check every move listed under "weren't prepared answers" (`C eval --fen "<fen>" --only <move>,<answer> --depth 20`) and say which held up. For drill cards, `C drill grade <id> … --mode widget` for each card, with the user's note as `--note`.
4. To see a position the user has in mind, send `C shot --edit -o scratch/pos.html` (with `-m`/`--fen` to start from somewhere). Their paste has the FEN and a piece list. Work from those, not from a description in words.
5. To have them point at an idea (a plan, the threat they feared), send the drawing board: `C shot -m "<moves>" --format html -o scratch/draw.html`.
