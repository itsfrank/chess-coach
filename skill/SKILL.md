---
name: chess-coach
description: "Agent toolkit for chess study via the `chess-coach` CLI: Stockfish eval, Lichess explorer frequencies, board facts and move diagnosis, board PNG screenshots, opening-repertoire consolidation (find/accept/dismiss simplifications, coverage gaps, pattern scans, PGN export/diff), human-authored repertoire rulesets (match, audit against the repertoire, check real games, quizzes), chess.com game fetch/review with trend numbers and a self-first review flow, and a drill-card bank with hidden answers, an attempts log and spaced re-tests. Use whenever the user wants to work on their opening repertoire or rules, check a position/line with an engine or the explorer, review their games, drill positions, or needs a chess board image — including while driving the chess.frk.gg shared board."
version: 0.1.0
---

# chess-coach

Two first-class routes over the same code:
- **CLI**: `./bin/chess-coach` from the repo root (also `chess-coach` if linked on PATH). Text output is compact and made for you to read; add `--json` when you need to compute on the result. Every command has `--help`. Progress goes to stderr, results to stdout.
- **Library**: `import { … } from 'chess-coach'` in a `.ts` script under `scratch/` (git-ignored), run with `node scratch/foo.ts`. See `references/library.md` and the runnable `scripts/examples/`.

Positions are moves (`"1. d4 d5 2. c4"`, `"d4 d5 c4"`, UCI, or a PGN fragment) and/or `--fen`. **Engine scores are from White's view**; repertoire deltas (`-43cp`) are from the repertoire side's view.

Run `chess-coach doctor` first if anything fails (Stockfish, Lichess token, chess.frk.gg key, Chrome, data dir). Never print or paste the Lichess token or the chess.frk.gg key.

## Coaching

The commands below produce evidence. This section is about what the evidence is for. None of it is a format to follow: how you coach is your call, and a good session with one coach won't look like a good session with another.

**Know the student.** Before you coach, read `student.md` in the data dir (`chess-coach doctor` prints the path). It holds the user's level and goal, how they learn, the thresholds they've set, and where they currently leak. When you learn something durable about them, update it. The next coach starts with none of your conversation, and that file is how they pick up where you left off. If it's missing, ask the user a few questions and start one from `references/student-template.md`. Everything else about this student lives next to it in the data dir: `config.json` (chess.com username), `rulesets/` (their rulebooks), `repertoires/` and `games/`.

**What the user is after.** They want to play better games, which means knowing what to do at the board with nobody to ask. So what a session should leave behind is something they can recall: a rule with a reason, a pattern they'd recognise, a habit of thought. An accurate analysis they can't reproduce next week hasn't helped them.

Several things follow from that:

- **Their ideas come first.** A rule the user came up with is one they already remember. When they offer a pattern or question a move, test it against the book (`rep scan`, `rules match`) and tell them how it holds up, including where it breaks. Adopt it when it's sound, even if your own proposal would save more decisions.
- **Reasons live on the board.** Explain a move by what it does: the square, the piece, the line that punishes the alternative. The engine and the explorer tell you whether a reason is true and whether it matters. They aren't the reason. A user who asks "why" and gets a table of evals hasn't been answered.
- **Know what a move is for before you teach it.** The piece a move touches is often not the point. A pawn that hits a bishop may be there to drive it off the one square from which it could answer a tactic somewhere else. Two checks tell you whether you have the idea:
  - The explanation accounts for the size of the gap. Stopping a plan the engine rates at one pawn doesn't explain a move that is worth three.
  - The follow-up fails without the move. `diagnose` prints this as "prepares X … At once: …", and `eval "<position> <follow-up>"` shows it for any line you want to try.

  The engine's first line is the opponent's best defence, so it is often the line where the idea shows least. Look at what the other replies run into. Settle this before you name a pattern, tie the moment to the student's notes, or go looking for a rule. The rulebooks describe openings, and what a rule says about its own position isn't evidence about a middlegame.
- **Practical weight counts as much as eval.** How often a position comes up at their level, how much there is to memorise, and what they already play all bear on a choice. A line they'd meet once in thousands of games doesn't earn a place in the book however sound it is. Small eval gaps are preference, and it helps to say so.
- **Recall beats explanation.** People remember what they retrieve. Asking what they were thinking before you say what went wrong, quizzing what was just decided, and choosing the few moments that decided a game over annotating all of it are all ways to get them retrieving.
- **Carry the session.** You can see the whole book and all their games; they can't. So say what you'd do next and why, hold an opinion, and tell them when you think they're working on the wrong thing. They decide.
- **Meet them where they are.** The shared board when a session is open, `shot` images when they're on mobile, a short reply when they're mid-drill. In T3 Code, the interactive widgets below let them answer on a board in the chat: a quiz deck to drill, the position editor when they want to show you something, the drawing board to point at ideas.

**Where coaching has gone wrong.** Each of these happened in a real session:

- Answering exactly the question asked and stopping, or ending on an admin question ("should I dismiss X?") when the user needed the next step in their learning.
- Leading with evals and search depth, or starting an engine sweep nobody asked for while the user wanted to talk about rules.
- Delivering a finished report and never asking the user anything.
- Calling a rule universal, or showing an example line, before checking it. The user caught it each time, and nothing costs trust faster.
- Explaining the piece a move touches and missing what the move was for. A missed …h6 was explained as trapping a bishop, then as a rulebook idea (stopping Bh6), before the user pointed at the real point: it drove the bishop away from the square that blocked a pin. The right line was in the first engine output, listed second. A general pattern and a rule change had already been built on the wrong readings.
- Reviewing a batch of games by explaining the biggest blunder in each, and concluding with a leak the notes already named. Every claim was correct and the user learned nothing new. How the session went, where in the game the errors clustered, and a win that had been a lost position were all in the data, unread.
- Praise that wasn't true, such as celebrating a quiz in which most cards had errors. Warmth is welcome. The user also needs to know where they stand.
- Setup talk inside a coaching reply: ports, backups, file paths.
- Preparing rare lines in full, or treating a rule without exceptions as worth any eval cost.

**A few things don't bend**, because there's no good version of the alternative:

- Every eval and frequency you state comes from a command you ran, and every line you show has been engine-checked to its last move. Illustrative lines are where blunders hide.
- Claims about the board (what is attacked, pinned, defended, loose) come from `facts` or `diagnose`, not from reading the position yourself.
- Before calling one of two close moves better, compare them directly (`eval --only a,b --depth 20` or deeper). Gaps of a few centipawns at shallow depth are noise.
- A quiz never shows its answer before the attempt: not in the prompt, the hints, the notes posted with it, or your chat message. A hint directs attention (what changed, which piece, what idea) without naming the move. Explanations belong in the feedback and the debrief.
- Nothing is accepted, dismissed or written to a repertoire or rulebook until the user has approved it.
- When you were wrong, say so plainly and say what it changes.

## CLI or script?

- **Use the CLI** for anything a command already answers, and for every write to repertoires or rulesets: accept, dismiss, update, ruleset edits followed by `rules validate`.
- **Write a script** when the question doesn't fit a command: a custom board pattern (chess.js `board.get/attackers`), a cross-tab over games, or a batch of engine comparisons.
  - Start from `openRepertoire(ref)`, `positions` / `positionsMatching`, `evaluateMany` (cached) and `cachedGames`.
  - Copy the closest file in `scripts/examples/`.
- **Mixing:** pipe `--json` output into a short script.
- **Promote:** if you write the same script twice, suggest turning it into a command.

## Command map

| Need | Command |
|---|---|
| Engine lines | `chess-coach eval "<moves>" [--depth 20] [--multipv 3] [--only a4,Nc3]` |
| What people play | `chess-coach explore "<moves>" [--ratings 1200,1400] [--speeds blitz,rapid,classical]` |
| Board truth (no hallucinated geometry) | `chess-coach facts "<moves>" [--line "Nf3 Nc6 Bb5"]` |
| Why a move is bad, and what the better one is for | `chess-coach diagnose "<moves before>" --move Nd4`. The `Idea of …` lines are about the engine's move (or the played move when it was the best one): the threat it makes, and any follow-up it prepares, shown next to the same follow-up played at once and the reply that stops it there |
| Board image for chat/mobile | `chess-coach shot -m "<moves>" -a "e4:green:4. e4" -t "Title" [--flip]` → PNG path; embed with `![alt](/abs/path.png)`. Many boards: `--batch` JSON on stdin |
| Numbered arrows for a line or plan | `shot -m "<position>" -l "Nf3 Nc6 Bb5"` draws the line played on from the shown position as numbered arrows (White blue, Black orange). `-p "Nbd2 Nf1 Ng3::Knight reroute"` draws one side's manoeuvre with the opponent passing. The side is taken from a `12...` hint, else the side to move, else the other side. Both flags take `<moves>[:color[/dashed][:label]]` and can be repeated, e.g. both sides' plans on one board. Engine-check a line before you draw it |
| Let the user draw on a board | `shot … --format html -o <file>.html`, then `html_render` that path: an interactive board (whose move it is, blue/red arrows and squares, numbered in draw order unless the user turns 1 2 3 off) with a Copy button. The user pastes back text naming each arrow as a move by the piece on its start square, for either side (threats too). Arrows are replayed in draw order, so a line reads as moves. A bishop, rook or queen arrow that isn't a move comes back as a line listing the pieces on it. The paste ends with `shot` flags that redraw it. On a phone, arrows start with a sideways swipe, and up/down scrolls the chat |
| Let the user set up a position | `shot --edit [-m … / --fen …] -o <file>.html`, then `html_render` that path (no position: the starting one). Same page with movable pieces: tap a piece then one of its dots to play a move (as on chess.frk.gg), or drag it to any square (off the board removes it). A turn pill switches sides, and there are Flip/Reset/Undo buttons. Right-drag draws on a desktop; a Pieces/Arrows switch does it on a phone. Legal moves play like a game. The paste gives the FEN, a piece list, the moves played (or that it was set up by hand), any reason the position is illegal, the arrows named, and `shot` flags. Offer it when the user wants to show you a position |
| Quiz the user in the chat | `shot --quiz <deck.json|-> [-t Title] -o <file>.html`, then `html_render` that path. The deck is the chess.frk.gg quizzes payload, so `rules quiz <rulebook> --board \| chess-coach shot --quiz - -o …` and `drill due --board \| …` work as they are, and you can write one (`skill/references/library.md`, `renderQuizWidget`). The user plays moves on the board: correct and good moves stay and the reply is played, wrong ones and unprepared ones are taken back, hints come one at a time, and Show answer plays the line. They paste back the results: per quiz, solved first try / after which misses / answer shown, hints used, and every move that wasn't a prepared answer with its FEN. Check those before you call them wrong; for drill cards, record each with `drill grade`. In a deck you write, an answer can draw on the board with its note (`arrows`, `highlights`) and tint the words that go with each arrow (`{red:Qg5}`): show the reply that punishes a wrong move in red, the idea of the right one in green. A wrong move's drawing must not point at the answer. The answers are in the page's data, so never read it out or quote it |
| Repertoires | `chess-coach rep …` (below) |
| Written rules | `chess-coach rules …` (below) |
| chess.com games | `chess-coach games fetch / list / show #N / review #N`. `list`, `show` and `review` take `--time-class`, `--color`, `--opening`, `--since` / `--until` (UTC dates, when the game ended); with a filter, `#N` counts within it |
| Several games at once | `chess-coach games profile [filters] [--limit 10]`: the session in the order played (break before each game, think time, clock left, wins from lost positions and losses from won ones), error rates by move number, think time and standing, chances handed back, engine moves put off. Same filters; its `#N` are the unfiltered ones, so `games review '#N'` opens that game. Start here when asked about more than one game |
| The same few rates over time | `chess-coach games scorecard [filters] [--by week\|N]`: by ISO week or block of N games, for the player and for their opponents in the same games: clearly won games not won, error rate when +2 or better, blunder rate in level positions from move 13, fresh winning chances handed straight back, clock left at moves 30 and 40 when winning, performance rating; plus the rating step and performance over the last `--window` games when the games are one time class. Its `#N` open with `games review` |
| What the student thinks, before the engine | `chess-coach games self-review` (below) |
| Drill cards | `chess-coach drill …` (below) |

Default chess.com user and Lichess token are configured in the data dir (`doctor` shows them).

**Self-first review (`games self-review`).** People learn more from a game when they say what happened before they are told. This records the student's own account first and only then shows the engine's.
- `games self-review` prints the tally and the games not won that have no self-review yet.
- `games self-review '#N'` prints three questions to ask, with the game in front of them and nothing from the engine: on which move the game turned, what they saw of the danger there (never noticed it, saw it and misjudged it, saw it and chose to gamble), and whether their pre-move check ran on that move.
- `games self-review '#N' --turned 24 --saw never --check no [--note "their words"]` puts the answers on record, then shows their biggest errors with the one they named marked, the diagnosis of the biggest, and the running tally (how often the check ran, what they saw, how often they named a turning point).
- Ask before you run `games review` or `diagnose` on a game they haven't spoken about. `games review` says on stderr when a game not won has no self-review. It doesn't refuse: there are reasons to look at a game without the student.

**Stored keys.** The Lichess token and, for users of the shared board, the chess.frk.gg API key are saved once in the data dir (0600 files), so don't ask the user for them and don't need `$CHESS_API_KEY` in the shell. `chess-coach key status [--check]` says which are stored and whether they still work, without printing values. If one is missing or rejected, ask the user to run `pbpaste | chess-coach key set chess` (or `… set lichess`; `key set lichess --from-board` pulls it from the board's settings) in their own terminal. Never put a key on a command line or in chat.

## Repertoires (`rep`)

Refer to a repertoire by `white`/`black`, id prefix, or name substring.

- **Look:** `rep list`, `rep show <ref>` (size, analysis coverage, biggest branches), `rep tree <ref> "<moves>" --plies 6`, `rep line <ref> "<moves>"` (book moves with evals, reply frequencies, uncovered replies, rules that fire, proposals there).
- **Fill caches (slow, resumable):** `rep analyze <ref> [--budget 120]` evaluates every position with Stockfish and fetches Lichess frequencies. Run it before you trust deltas, reach or gaps. If `rep show` reports partial coverage, run with a budget or in the background.
- **Consolidate:** `rep findings <ref>` lists proposals: handle, decisions saved, open lines (new replies to prepare), eval delta, reach, and the reason (peers / transposes / habit). Proposals that contradict a written rule are marked `✗ contradicts rule`.
  - Filters: `--zero-open`, `--max-loss 25`, `--evaluated`, `--rule-safe`, `--under "1. d4 d5"`, `--source habit`, `--all`.
  - Act: `rep accept <ref> <handle…>`, `rep dismiss <ref> <handle…>`, `rep dismiss <ref> --unsound 50` (bulk), `--undo`.
  - Undo: `rep changes <ref>`, `rep revert <ref> <changeId>`.
  - **Handles are recomputed after every accept.** Re-list before accepting more, and never accept anything the user hasn't approved.
- **Gaps:** `rep gaps <ref> [--one-in 150]` lists opponent replies you'd face at least 1 in N games that have no answer, with what the ruleset and engine suggest.
- **Test a rule idea before proposing it:** `rep scan <ref> --when '<condition>' [--candidate SAN]`.
  - It lists every own decision position where the condition holds, the book moves there as X-of-Y, and what switching to the candidate would save, open, and cost in eval.
  - Conditions use the ruleset DSL (see `references/rules-format.md`), e.g. `{"last":"d4","pieces":["pc5","Pd4"]}`.
- **Engine sanity:** `rep unsound <ref> --threshold 50` lists book moves that lose 50cp or more against the engine.
- **Your games vs the book:** `rep habits <ref>` (fetches chess.com games). Habit proposals then show up in `rep findings --source habit`.
- **Two sources for one opening** (e.g. a course vs your Chessbook):
  - `rep merge <a> <b> --name N` makes a new repertoire with both sets of lines.
  - `rep conflicts <ref>` lists decisions where they disagree, with evals and subtree sizes.
  - `rep choose <ref> "<moves>" <keep>` settles one. It is recorded as revertible changes.
  - Decide with the rules lens, not only the eval: prefer the move that one simple rule explains and that leaves fewer unanswered replies (`rep line`, `rules match`).
- **Round-trip with Chessbook:**
  - `rep export <ref> --out file.pgn` writes the PGN with accepted changes.
  - After the user re-exports from Chessbook: `rep diff <ref> new.pgn` to verify, then `rep update <ref> new.pgn`, which keeps the id, dismissals and games.

## Rulesets (`rules`)

Rulebooks are the student's files in `rulesets/` in the data dir (`doctor` prints the folder), named `<side>-<name>.json`, one per opening system (e.g. `white-catalan`, `black-sicilian`). A new student has none until you write them together (`references/workflows.md`). Each one holds:
- sections → rules (trigger → action), with example lines and structural `match` detectors
- a `syncChecklist` for Chessbook
- a `repertoire` hint naming the repertoire it describes

Refer to one rulebook by its id. `white` or `black` merges all of that side's rulebooks, so `rules match black …` and `rules check-game black` cover every Black opening. Scope detectors to their opening (e.g. `"prefix": ["e4"]`) so they don't fire in other openings.

**Edit the JSON directly** when the user changes a rule. Then run `chess-coach rules validate`, and check the effect with `rules match` / `rules audit`. The format is in `references/rules-format.md`.

- `rules show <rulebook|side> [ruleId|sectionId]`: an overview, or full detail with examples and detectors.
- `rules match <rulebook|side> "<moves>"`: what the rules say here.
- `rules audit <rulebook|side>`: checks each rulebook against its `repertoire`. You get per-rule compliance, exceptions with eval delta, rules that never fire, and sync checklist status (pending items are what still needs clicking into Chessbook). Each exception is one of three things: a real one worth naming (usually a tactic), a sign the rule needs a case or a `not`, or a sign the book should change. Fewer exceptions means less to remember, but a rule without exceptions isn't worth a clearly worse move.
- `rules check-game <rulebook|side> [--last 30]`: which rules the user broke in recent games. With moves instead: check one game.
- `rules quiz <rulebook|side> [--section ID]`: a quiz deck. `--board` emits a chess.frk.gg `quizzes` payload. The payload never names an answer before the attempt: a prompt that does is swapped for a neutral one (with a note on stderr), and the hint is the rule's trigger only when the trigger doesn't give the move away. `rules validate` warns about prompts that need rewording. If you write your own cards or hints, hold them to the same standard.

## Drill cards (`drill`)

A card is a position with a hidden answer: a move to find (a set of moves counts as right), optionally the opponent's threat to name first, optionally a candidate move to judge. Cards, the append-only attempts log and the schedule live in `drills/` in the data dir. The format and the full recipe are in `references/drills.md`.

- `drill add <file>` adds cards from JSON: a list of cards, a hand-written deck (`{deck, cards: [{n, before, candidate, sound, reply, best}]}`, with its attempts), or the output of `drill candidates`. It refuses a prompt or hint that names an answer.
- `drill due [--limit 10] [--tag T]` lists what to put to the student now: re-tests first, then new cards. Its text and `--json` contain nothing hidden, so they are safe to relay. `--board` gives a chess.frk.gg `quizzes` payload. `drill show <id>` adds the hints.
- `drill grade <id> [pass|partial|fail] [--threat SAN|none] [--play yes|no] [--move SAN] [--note …]` records the attempt and reveals the answer. Given the student's answer it checks it against the card. A move the card doesn't list is left to you: check it with `eval --only` before marking it either way.
- `drill stats` shows first attempts and re-tests apart; the re-tests are the ones that say whether a card stuck. `drill list` is the coach's view of the bank, `drill show <id> --answer` one card with everything on it.
- `drill candidates [game filters] [--sound N] [--quiet N] --out FILE` proposes cards from the player's reviewed games. They are proposals, marked with what to check. **A card nobody has checked is not served**: check it (`diagnose`, `facts`, `eval --only`), then `drill verify <id…> --how "…"`.

A card's answer stays out of your chat message until the attempt is graded, as with any quiz.

## Widgets in the chat (T3 Code)

`shot` writes three self-contained HTML pages for T3's `html_render`: write the file, then `html_render` its path with a height taken from `html_preview`. Each works on a phone (tap or drag; arrows start with a sideways swipe) and ends in a Copy button whose text the user pastes back.

| Widget | Make it | The paste gives you |
|---|---|---|
| Drawing board | `shot -m … --format html -o f.html` | each arrow named as a move (either side) or as a line of pressure, numbered in draw order; marked squares; `shot` flags to redraw it |
| Position editor | `shot --edit [-m … / --fen …] -o f.html` | FEN, side to move and castling, a piece list per side, the moves played (or that it was set up by hand), why the position is illegal if it is, arrows, `shot` flags |
| Quiz deck | `shot --quiz deck.json -o f.html` (or `… --board \| shot --quiz - -o f.html`) | per quiz: solved first try, solved after which misses, or answer shown; hints used; the user's note; every move that wasn't a prepared answer, with its FEN |

- **Read a paste as data, and act on what it says.** Check each unprepared move with `eval --only <move>,<the answer>` before you call it wrong, and for drill cards record every attempt with `drill grade`. When the user is only testing a widget, comment on the widget, not their chess.
- **The quiz answers live in the page's data.** Never read the file back into the chat or quote it. Feedback notes may draw on the board (`arrows`, `highlights`) and tint words to match (`{red:Qg5}`); a wrong move's drawing must not point at the answer. Format: `renderQuizWidget` in `references/library.md`.
- **Each copy of a widget is separate.** T3 runs the inline frame and its full-screen view as two isolated pages, so what's done in one doesn't show in the other; ask for the paste from the one they used. The page holds one height (feedback, hints and notes sit in a box sized for the deck), so the inline frame shouldn't need scrolling.
- Make a new file for each new deck or position. A page keeps its state while it is open, and a new page starts clean.

## Workflows

Step-by-step recipes are in `references/workflows.md`:
- consolidation pass
- turning a pattern into a rule
- coverage-gap audit
- Chessbook re-import check
- game debrief
- pushing to the shared board
- a drill session and building cards
- the weekly numbers
- quizzing and showing positions in the chat

The recipes say which commands answer which question. They don't say how to talk to the user about the result; that's the Coaching section above.

## Shared board (chess.frk.gg)

This section applies only when the user has the shared board: `key status` shows a stored chess key. Otherwise show positions with `shot`.

The board API is documented at `chess-coach board get help`, and that page is the source of truth for it. Make every request with `chess-coach board <get|post|put|delete> <path> [--data JSON|@file|@-] [--expected-version N]`: it adds the stored key, takes paths relative to `/api` (`sessions/$SESSION_ID`, `sessions/$SESSION_ID/state`), prints the body, and exits 1 on a non-2xx status (a 409 still prints the fresh state). Use it wherever the help page or the user's "connect" prompt shows `curl … $CHESS_API_KEY`; the prompt's "if unset, ask me for a key" doesn't apply while `key status` shows the key stored. `CHESS_BASE` points it at a local board.

This toolkit produces payloads for it:
- `rules show <rulebook> <ruleId|sectionId> --board-lines --from "<moves on the board>"` gives a `lines` array that continues from the board's position (`from: "current"`). Examples that reach that position by another move order are included; the ones that never reach it are left out and named on stderr.
- Without `--from`, the lines replay from move 1. When that makes them long, a note on stderr says where the board should stand instead.
- `rules quiz <rulebook> --board` gives `{quizTitle, quizzes}`.

POST these with `expectedVersion` to `/api/sessions/$SESSION_ID/state`, e.g. `chess-coach rules quiz black --board | chess-coach board post sessions/$SESSION_ID/state --data @- --expected-version 12`. While you work, post a preliminary note with `agentStatus`, then append the verified analysis.

Two things about how the board shows your work, both learned the hard way:

- **A sidebar line is its own moves, shown from where it starts.** The card lists exactly the moves you post, and hovering it draws an arrow for each (the first 8), so a line should hold the moves that carry the idea and nothing before them. `from` says where it starts:
  - `{ "ply": N }` starts it after N half-moves of the game, without moving the user's board. In a game review this is how several lines hang off different moments of one game, and it is the only way to show a stretch of the game itself.
  - `"start"` lists the moves from move 1. The board keeps only what comes after the last game move the line shares, so this works too, but a line that merely repeats game moves gets cut to its last four.
  - `"current"` (the default) continues from the position on the board.

  Each card shows where it starts ("after 17...O-O") and takes the user there on a click. Hovering previews from the line's start or from any game move on the way to it. If the board rejects `{ "ply": N }`, it is running an older version: post from `"start"` and keep the line short.
- **Everything you post with a quiz is visible during the quiz.** That includes the notes in the same request and your chat reply. Keep the explanations for when the user sends their results.
