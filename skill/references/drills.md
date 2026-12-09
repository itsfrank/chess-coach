# Drill cards

A card is a position with a hidden answer. It asks for a move, and it can first ask for the opponent's threat and show a candidate move to be judged. The bank lives in the data dir:

| File | What |
|---|---|
| `drills/bank.json` | the cards |
| `drills/attempts.jsonl` | every graded attempt, one JSON object per line, only ever appended to |

A card's schedule isn't stored anywhere. It is worked out from the attempts log each time, so the log is the record of what happened and nothing can drift out of step with it.

## Writing cards

`chess-coach drill add cards.json` takes a list of cards (or `{ "cards": [...] }`):

```json
[
  {
    "id": "shilling-1",
    "moves": "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4",
    "candidate": "Nxe5",
    "sound": false,
    "threat": ["Qg5"],
    "accept": ["Nxd4", "O-O", "c3"],
    "hints": ["What does the knight on d4 leave undefended behind it?"],
    "answer": "4. Nxe5 Qg5 hits the knight and g2. Taking on d4 or castling keeps a small edge.",
    "tags": ["own-games"],
    "source": { "game": "https://www.chess.com/game/live/…", "move": 4 },
    "verified": { "how": "diagnose + eval --depth 20 --only Nxd4,O-O,c3" }
  }
]
```

| Field | Meaning |
|---|---|
| `moves`, `fen` | The position: moves from the start (text or a list, SAN or UCI), a FEN, or moves from a FEN. The student is the side to move. |
| `accept` | Every move that counts as right. Required. List all of them: a correct alternative that isn't here can't be marked right automatically. |
| `answer` | The explanation, shown only when the attempt is graded. Required. |
| `candidate`, `sound` | A move shown to the student to judge, and whether playing it is right. A sound candidate is added to `accept`, an unsound one to `avoid`. |
| `threat` | A first step: the opponent's threatening move(s). They are played after the candidate when there is one, otherwise with the student passing. `[]` means the right answer is "nothing is threatened". |
| `threatNote` | Feedback for the threat step. It is shown before the move is chosen, so it must not name an accepted move. |
| `avoid` | Moves known to be wrong, such as the one played in the game. |
| `prompt`, `hints` | What the student sees before answering. Leave `prompt` out to get a neutral one that fits the card. |
| `tags` | For the coach. Never shown to the student, so they can say what kind of card it is. |
| `id` | Any name without spaces. Left out, it is derived from the position. Adding a card with an existing id replaces it and keeps its attempts. |
| `verified` | How the answer was checked: `{ "how": "…" }`. See below. |

**Spoilers are refused.** A prompt or hint that names an accepted move, an avoided move or a threat is an error, as is a threat note that names the answer to the move step. The candidate may be named, since it is shown. Tags, ids and the source are never shown.

**Unverified cards are not served.** A card without `verified` goes into the bank but `drill due` leaves it out until someone has checked it: `drill verify <id…> --how "diagnose + eval --depth 20"`, or `drill add file.json --verified "…"` for a whole file you checked. Changing a card's position or answers drops its verification; changing its wording doesn't.

Mixing cards where something is threatened with cards where nothing is (`"threat": []`) is what makes "is there a threat?" a real question. The neutral prompt is the same for both.

## Hand-written decks

`drill add` also reads the deck format coaches have been writing by hand:

```json
{
  "deck": "deck-01",
  "built": "2026-01-10",
  "verified": "diagnose + eval --depth 20 on 2026-01-10",
  "cards": [
    {
      "n": 1, "side": "white", "game": "…", "move": 4,
      "before": "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4",
      "candidate": "Nxe5", "sound": false,
      "reply": "Qg5 (queen d8 to g5, attacking knight e5 and pawn g2).",
      "best": "Nxd4 (+0.6); O-O and c3 are also fine"
    }
  ],
  "attempts": [{ "date": "2026-01-11", "mode": "chat", "results": [{ "n": 1, "verdict": "correct", "note": "…" }] }]
}
```

- Card ids are `<deck>-<n>`. The deck's `verified` line verifies its cards.
- **Prose is trusted for its first move only.** The threat is the first legal move written in `reply`, and the accepted move is the first legal move written in `best` (the candidate itself when it is sound). Anything else those sentences name is listed in the output for you to decide on. To accept more, give the card `"accept": [...]` and `"reply_moves": [...]`: lists win over prose.
- The whole of `reply`, `best`, `swing` and `purpose` goes into the hidden answer.
- Attempts with a verdict are copied to the log once: `correct` is a pass, `correct, …` a partial, `wrong` a fail. An attempt without a verdict is named in the output with the `drill grade` command that records it.
- Importing the same deck again changes nothing unless the deck changed.

## A session

1. `drill due` lists what to put to the student: re-tests first, the longest overdue leading, then new cards. Text and `--json` hold only what the student may see. `drill show <id>` adds that card's hints.
2. Put the cards to them. In T3 Code, `drill due --board | shot --quiz - -o scratch/drills.html` and `html_render` it: the student plays each card on a board, and the paste lists every attempt to grade. In other chats, `shot -m "<moves>" [-a "<candidate>:yellow"]` draws the position. On the shared board, `drill due --board | board post sessions/$SESSION_ID/state --data @- --expected-version N` posts them as quizzes. A card with a threat step becomes two quizzes (the opponent's move first), and every prompt starts with the card's id.
3. Grade each answer: `drill grade <id> --threat Qg5 --play no --move Nxd4` checks the answer against the card, or give the verdict yourself (`pass`, `partial`, `fail`), or both. The answer is revealed then, not before.
   - A wrong move is a fail whatever else was right. A right move with a missed threat or verdict is a partial.
   - **A move the card doesn't list is your call.** The command stops and asks for a verdict, because an accepted set is rarely complete. Check the move (`eval --only <their move>,<an accepted one>`) before you mark it. If it holds, add it to the card's `accept`.
   - `--note` keeps their words. `--at` records an attempt made earlier. `--in DAYS` brings the card back when you say.
4. `drill stats` shows first attempts and re-tests apart. A first attempt is made with the question in front of them; the re-tests say whether it stuck.

**Schedule.** After passes in a row a card comes back in 3, 7, 14, 30, then 60 days. A fail starts it again the next day. A partial repeats the step it was on (one day for a new card).

## Candidates from games

`drill candidates --time-class rapid --since 2026-12-01 --out candidates.json` proposes cards from the player's reviewed games. They are proposals: nothing reaches the bank, and none is verified.

- **Mistakes** (`--min-loss`, `--per-game`): the game move is shown as the candidate. When a threat was already on the board before the move, the same position also comes as a threat card without the move shown; use one of the two.
- **`--sound N`** adds cards whose shown move was fine (captures and checks the review rates as good), so that not every candidate in a set is a mistake.
- **`--quiet N`** adds positions where nothing is threatened, for mixing with threat cards.
- **Accepted moves** are every line of a multi-PV search (`--lines`, `--depth`) within `--margin` points of winning chances of the best. When every line searched is inside the margin, the set may be wider still and the candidate says so.
- **Quiet** means the opponent, given a free move, wins no material and has no mate, and the student has no such shot. A small gap between engine lines is never taken as a sign of it; an only move rules a position out.

Each candidate lists what to check. Do that (`diagnose`, `facts`, `eval --only`), edit the file, then `drill add candidates.json` and `drill verify` the ones you checked. The engine's word alone is not a verification.
