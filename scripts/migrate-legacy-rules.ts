/**
 * One-time migration: chess-app's hand-coded TS rulesets (shared/repertoire-rules.ts @ ab98bd2)
 * → test/fixtures/rulesets/{white-catalan,black-sicilian}.json (since hand-edited: repertoire hints, scoping) with declarative `match` detectors.
 * Kept for provenance; parity is enforced by test/rules-parity.test.ts.
 */
import { writeFileSync } from 'node:fs';
import { REPERTOIRE_RULESETS } from '../test/legacy/legacy-rules.ts';
import type { Condition, MatchCase, SideRuleset } from '../src/rules/schema.ts';

const merge = (base: Condition, extra: Condition): Condition => {
  const out: Condition = { ...base };
  for (const [key, value] of Object.entries(extra) as [keyof Condition, unknown][]) {
    const prev = out[key];
    (out as Record<string, unknown>)[key] =
      Array.isArray(prev) && Array.isArray(value) && key !== 'plies' ? [...prev, ...value] : value;
  }
  return out;
};
const cases = (base: Condition, list: (Omit<MatchCase, 'when'> & { when?: Condition })[]) =>
  list.map(({ when, ...rest }) => ({ when: merge(base, when ?? {}), ...rest }));

const W_M2: Condition = { plies: 2, prefix: ['d4'] };
const W_C8: Condition = {
  plies: [4, 10],
  pieces: ['pb7', 'Pc4', 'Pd4', 'Qd1'],
  empty: ['c8'],
  absent: ['Kg1', 'Ne5'],
};
const W_QGA: Condition = { last: 'dxc4', pieces: ['pc4', 'Pd4'] };
const W_CORE: Condition = { pieces: ['Pd4', 'Pc4', 'Nf3', 'Pg3', 'Bg2', 'Kg1', 'Qd1', 'Nb1'] };
const W_EARLY_C5: Condition = {
  plies: [2, 8],
  pieces: ['Pd4', 'pc5'],
  empty: ['d5'],
  absent: ['Bg2', 'Kg1'],
};

const WHITE: Record<string, MatchCase[]> = {
  'm2-d5': cases(W_M2, [
    { when: { last: 'd5' }, play: 'c4', reason: '1…d5 → enter Queen’s Gambit / Catalan with 2. c4.' },
  ]),
  'm2-englund': cases(W_M2, [
    { when: { last: 'e5' }, play: 'dxe5', reason: '1…e5 (Englund) → accept with 2. dxe5.' },
  ]),
  'm2-benoni': cases(W_M2, [
    { when: { last: 'c5' }, play: 'd5', reason: '1…c5 (Benoni) → push 2. d5, then c4.' },
  ]),
  'm2-other': cases(W_M2, [
    {
      when: { notLast: ['d5', 'e5', 'c5'] },
      play: 'Nf3',
      reason: '1…{last} falls in "everything else" → default 2. Nf3.',
    },
  ]),
  'trig-bb4': [
    {
      when: { inCheck: true, pieces: ['bb4'] },
      play: 'Bd2',
      reason: 'Check on b4 (…Bb4+) → block with Bd2, then recapture Nbxd2.',
    },
  ],
  'trig-pawn-box': [
    {
      when: { pieces: ['Pc4', 'Pd4', 'pc5', 'pd5'] },
      play: 'cxd5',
      reason: '2×2 pawn box (c4, d4 vs c5, d5) → resolve immediately with cxd5.',
    },
  ],
  'trig-early-c5': cases(W_EARLY_C5, [
    {
      when: { pieces: ['pe6'], absent: ['Pc4'] },
      play: 'c4',
      reason:
        '…e6 guards d5 and c4 isn’t played yet → support d5 with c4 first so you can recapture cxd5.',
    },
    { play: 'd5', reason: 'Early …c5 with d5 empty (before Bg2) → push d5, then c4.' },
  ]),
  'trig-bg4': cases(W_C8, [
    {
      when: { pieces: ['bg4', 'Nf3'] },
      play: 'Ne5',
      reason: 'Black’s c8 bishop is on g4 with Nf3 out → kick with Ne5 first, then Qb3.',
    },
  ]),
  'trig-bf5': cases(W_C8, [
    {
      when: { any: [{ pieces: ['bf5'] }, { pieces: ['bg4'], absent: ['Nf3'] }] },
      play: 'Qb3',
      reason: 'Black’s c8 bishop vacated leaving b7 undefended → hit b7 immediately with Qb3.',
    },
  ]),
  'spec-qga': cases(W_QGA, [
    {
      when: {
        absent: ['Pg3', 'pe6', 'nf6'],
        pieces: ['Pe2', 'nc6', 'Nf3'],
        legal: ['d5'],
      },
      play: 'd5',
      reason: '…dxc4 with Nc6 out, Nf3 covering e5, and d5 unguarded → bounce Nc6 with d5!.',
    },
    {
      when: { absent: ['Pg3'], pieces: ['Pe2'] },
      play: 'e3',
      avoid: 'g3',
      reason:
        '…dxc4 before g3 is played → enter QGA with e3 (reclaim with Bxc4, punish …b5 with a4!).',
    },
    {
      when: { pieces: ['Pg3', 'Bf1'] },
      play: 'Bg2',
      reason: '…dxc4 after g3 is already played → stay Catalan (Bg2 → O-O → Qc2).',
    },
    {
      when: { pieces: ['Pg3', 'Qd1'] },
      play: 'Qc2',
      reason: '…dxc4 after g3 is already played → stay Catalan (Bg2 → O-O → Qc2).',
    },
  ]),
  'core-catalan': cases(W_CORE, [
    {
      when: { pieces: ['pd5'] },
      play: 'Qc2',
      avoid: 'Nc3',
      reason: 'Fianchetto done + Black played …d5 (Catalan) → Qc2 → Rd1 → Nbd2 → e4.',
    },
  ]),
  'core-non-d5': cases(W_CORE, [
    {
      when: { absent: ['pd5'] },
      play: 'Nc3',
      reason: 'Fianchetto done + no …d5 (KID / QID / Modern) → Nc3 immediately, then e4.',
    },
  ]),
};

const B_M2: Condition = { plies: 3, prefix: ['e4', 'c5'] };
const FREE_NXE4: Condition = { pieces: ['Pc3', 'nf6', 'nb8', 'Pe4'], legal: ['Nxe4'] };
const B_D4: Condition = { last: 'd4', pieces: ['pc5', 'Pd4'] };
const B_BC4: Condition = { last: 'Bc4', plies: [0, 15], pieces: ['Bc4'] };
const B_BG5: Condition = { last: 'Bg5', pieces: ['Bg5'] };
const B_E5: Condition = { last: 'e5', pieces: ['Pe5', 'nf6'] };

const BLACK: Record<string, MatchCase[]> = {
  'b-m2-d4': cases(B_M2, [
    { when: { last: 'd4' }, play: 'cxd4', reason: '2. d4 → always capture 2…cxd4.' },
  ]),
  'b-m2-bc4': cases(B_M2, [
    {
      when: { last: 'Bc4' },
      play: 'e6',
      reason: '2. Bc4 (Bowdler) → blunt with 2…e6 and prepare …d5!.',
    },
  ]),
  'b-m2-c3': [
    ...cases(B_M2, [
      {
        when: { last: 'c3' },
        play: 'Nf6',
        reason: '2. c3 (Alapin) → attack e4 immediately with 2…Nf6.',
      },
    ]),
    {
      when: merge(B_D4, FREE_NXE4),
      play: 'Nxe4',
      avoid: 'cxd4',
      reason: 'Alapin 3. d4? hangs e4 for free (Nb8 still home) → punish with 3…Nxe4!.',
    },
  ],
  'b-m2-qh5': cases(B_M2, [
    {
      when: { last: 'Qh5' },
      play: 'e6',
      reason: '2. Qh5 → 2…e6 defends c5 with Bf8 and prepares …Nf6.',
    },
  ]),
  'b-m2-other': cases(B_M2, [
    {
      when: { notLast: ['d4', 'Bc4', 'c3', 'Qh5'] },
      play: 'Nc6',
      reason: '2. {last} falls in "everything else" → default 2…Nc6.',
    },
  ]),
  'b-core-cxd4': [
    {
      when: merge(B_D4, { not: FREE_NXE4 }),
      play: 'cxd4',
      reason: 'White pushed d4 against your c5 pawn → universal …cxd4 capture.',
    },
  ],
  'b-trig-bc4': cases(B_BC4, [
    {
      when: { pieces: ['pg6', 'bf8'] },
      play: 'Bg7',
      avoid: 'e6',
      reason: 'Bc4 appeared after …g6 → finish …Bg7 first before considering …e6.',
    },
    {
      when: { pieces: ['pg6', 'bg7', 'nf6', 'ke8'] },
      play: 'O-O',
      reason: 'Open Sicilian Dragon (…Bg7 + …Nf6 out) vs Bc4 → castle …O-O.',
    },
    { when: { pieces: ['pe7'] }, play: 'e6', reason: 'White played Bc4 → blunt it immediately with …e6.' },
  ]),
  'b-trig-bg5': cases(B_BG5, [
    {
      when: { pieces: ['pg6', 'bg7', 'ph7'] },
      play: 'h6',
      reason: 'Dragon structure (…g6 + Bg7) vs Bg5 → play …h6 to protect Bg7 and gain luft.',
    },
    {
      when: { absent: ['pg6'], pieces: ['ke8'] },
      play: 'O-O',
      avoid: 'h6',
      reason: 'Non-Dragon (uncastled) vs Bg5 → castle …O-O first instead of …h6.',
    },
  ]),
  'b-trig-e5-kick': cases(B_E5, [
    {
      when: { pieces: ['pd6'], legal: ['dxe5'] },
      play: 'dxe5',
      reason: 'Pawn on d6 vs e5 kick → trade off the overextended pawn with …dxe5.',
    },
    {
      when: { any: [{ pieces: ['Pc3'] }, { pieces: ['pc6'] }], empty: ['d5'], legal: ['Nd5'] },
      play: 'Nd5',
      reason: 'Safe d5 square vs e5 kick → jump into the …Nd5 central outpost.',
    },
    {
      when: { pieces: ['pd5'], absent: ['Nc3'], legal: ['Ne4'] },
      play: 'Ne4',
      reason: 'd5 pawn already established vs e5 kick → hop into …Ne4.',
    },
    {
      when: { absent: ['Ph3'] },
      play: 'Ng4',
      reason: 'Unsupported e5 kick (no h3) → jump forward with …Ng4! attacking e5.',
    },
  ]),
  'b-trig-nf6-ne7': [
    {
      when: {
        playedBefore: ['e6'],
        plies: [9, 15],
        notLast: ['f5', 'Nf4'],
        pieces: ['ng8'],
        any: [{ pieces: ['bg7'] }, { pieces: ['bd6'] }],
      },
      play: ['Ne7', 'Nge7'],
      avoid: 'Nf6',
      reason:
        'After …e6 with Bf8 already out (Bg7/Bd6) → develop the g8-knight to e7 to keep diagonals open and dodge e5/Bg5.',
    },
  ],
};

for (const [side, detectors] of [
  ['white', WHITE],
  ['black', BLACK],
] as const) {
  const legacy = REPERTOIRE_RULESETS[side] as unknown as SideRuleset;
  const out: SideRuleset = structuredClone(legacy);
  const used = new Set<string>();
  for (const section of out.sections) {
    for (const rule of section.rules) {
      if (detectors[rule.id]) {
        rule.match = detectors[rule.id];
        used.add(rule.id);
      }
    }
  }
  const missing = Object.keys(detectors).filter(id => !used.has(id));
  if (missing.length) throw new Error(`${side}: detector rule ids not found: ${missing.join(', ')}`);
  writeFileSync(new URL(`../test/fixtures/rulesets/${side === 'white' ? 'white-catalan' : 'black-sicilian'}.json`, import.meta.url), JSON.stringify(out, null, 2) + '\n');
  console.log(`${side}: ${out.sections.length} sections, ${used.size} rules with detectors`);
}
