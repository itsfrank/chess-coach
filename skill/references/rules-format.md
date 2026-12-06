# Rulebook format (`rulesets/<side>-<name>.json` in the data dir)

The student's rulebooks live in the data dir (`chess-coach doctor` prints the folder). There is one file per opening system: for example `white-catalan.json`, `black-sicilian.json` and `black-benko.json`. Complete examples are in `test/fixtures/rulesets/`. The file name is the rulebook id. `white` or `black` refers to all of that side's rulebooks merged; ids must be unique across them, which `rules validate` checks.

```jsonc
{
  "repertoire": "Catalan",         // repertoire this rulebook describes (rep ref; default target of `rules audit`)
  "side": "white",                 // whose decisions these are
  "name": "1. d4 Catalan-ish",
  "subtitle": "…",
  "status": "consolidated",        // "pending" disables audits/suggestions
  "sections": [
    {
      "id": "move-2", "step": "1", "title": "Move 2 (after 1. d4)", "subtitle": "…",
      "rules": [
        {
          "id": "m2-d5",               // unique across the file
          "trigger": "1…d5",           // the situation, in words
          "action": "2. c4",           // the response / plan headline
          "summary": "Enter Queen's Gambit / Catalan territory right away.",
          "details": ["…"], "tags": ["qg"],
          "examples": [
            {
              "id": "m2-d5-catalan", "label": "1…d5 → 2. c4",
              "moves": ["d4","d5","c4","e6","Nf3"],   // SAN from move 1
              "decisionPly": 2,                        // moves[2] = "c4" is the rule move (0-based)
              "avoid": "Nf3",                          // optional: the move NOT to play here
              "note": "…", "quiz": true, "quizPrompt": "…", "quizAccept": ["…"]
            }
          ],
          "match": [ /* optional structural detectors, see below */ ]
        }
      ]
    }
  ],
  "syncChecklist": [
    { "id": "sync-e6-c5", "title": "…", "moves": ["d4","e6","Nf3","c5","d5"], "decisionPly": 4,
      "fromMove": "c4", "toMove": "d5", "note": "…", "optional": false }
  ]
}
```

A rule fires in a position when:
1. **Example position.** An example reaches exactly that position at its `decisionPly`. Transpositions count, because positions are compared by FEN. The rule recommends `moves[decisionPly]`.
2. **Detector.** One of its `match` cases holds. Detectors run only when it is the ruleset side's turn. Cases are tried in order and the first whose `when` holds decides, like if/else-if. If that case's `play` move is illegal, the rule doesn't fire.

`decisionPly` must be the ruleset side's move: even for White, odd for Black. `rules validate` checks this along with legality and ids.

`quizPrompt` is shown before the user answers, so it describes the position and asks for the move without naming it. "White plays 4. Bc4 after your 3…g6. Your move 4?" works. "4…Bg7 or 4…e6?" turns recall into a coin flip, and `rules validate` warns about it. The explanation belongs in `note`, which is shown as feedback after the attempt.

## Detector cases

```jsonc
{ "when": <Condition>, "play": "cxd5" | ["Ne7","Nge7"], "avoid": "Nc3", "reason": "… {last} …" }
```
- **`play`**: the recommended move. With a list, the first legal one is used.
- **`avoid`**: shown only if legal.
- **`reason`**: may use `{last}` for the opponent's last move.

## Condition DSL

All fields present must hold (AND). This DSL is also used by `rep scan --when`.

| key | meaning |
|---|---|
| `plies` | half-moves played so far: `3` or `[min, max]` |
| `prefix` | the game starts with these SAN moves, e.g. `["e4","c5"]` |
| `last` | opponent's last move is this, or one of these list items (`+`/`#` ignored) |
| `notLast` | opponent's last move is none of these |
| `pieces` | each piece stands on its square: `"Pc4"` = White pawn c4, `"bg4"` = Black bishop g4 (FEN letters: uppercase White, lowercase Black) |
| `absent` | none of these pieces stands on its square |
| `empty` | these squares are empty: `["d5"]` |
| `legal` | these SAN moves are legal now |
| `playedBefore` | the side to move already played these moves earlier |
| `inCheck` | `true` or `false` |
| `any` / `all` | list of sub-conditions (OR / AND) |
| `not` | one sub-condition that must not hold |

Examples:
```jsonc
// 2×2 pawn box → cxd5
{ "when": { "pieces": ["Pc4","Pd4","pc5","pd5"] }, "play": "cxd5" }
// White pushed d4 against your c5 pawn → cxd4, except the free Nxe4 in the Alapin
{ "when": { "last": "d4", "pieces": ["pc5","Pd4"],
            "not": { "pieces": ["Pc3","nf6","nb8","Pe4"], "legal": ["Nxe4"] } },
  "play": "cxd4" }
// Move-2 catch-all after 1. d4
{ "when": { "plies": 2, "prefix": ["d4"], "notLast": ["d5","e5","c5"] },
  "play": "Nf3", "reason": "1…{last} falls in \"everything else\" → 2. Nf3." }
```

**Scope your detectors.** A trigger like "White played Bc4" fires in any opening unless you limit it. Add `"prefix": ["e4","c5"]` or a `plies` window when it should only apply to one opening. `rules check-game` exposes over-broad detectors quickly: watch for rules firing in games of a different opening.

## Editing loop

1. Edit the JSON.
2. `chess-coach rules validate`.
3. `chess-coach rules match <rulebook> "<a position it should hit>"` and a near-miss it should not hit.
4. `chess-coach rules audit <rulebook>` to see new exceptions in the repertoire.
5. `chess-coach rep scan <ref> --when '<the when>'` to see every position the detector covers.
