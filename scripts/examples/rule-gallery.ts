/**
 * Board images for every example of a ruleset section (one Chrome session), e.g. for a mobile
 * cheat sheet. Prints Markdown image lines you can paste into chat.
 *
 *   node scripts/examples/rule-gallery.ts white move-2 [--svg]
 *
 * Shows: loadRuleset, renderShots (arrows for the rule move and the avoided move).
 */
import { loadRuleset, renderShots, type BoardSpec, type PlayerColor } from 'chess-coach';

const [side = 'white', sectionId = 'move-2'] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const ruleset = loadRuleset(side as PlayerColor);
const section = ruleset.sections.find(s => s.id === sectionId);
if (!section) throw new Error(`No section ${sectionId}: ${ruleset.sections.map(s => s.id).join(', ')}`);

const specs: BoardSpec[] = section.rules.flatMap(rule =>
  rule.examples.map(ex => ({
    out: `rules/${ex.id}`,
    moves: ex.moves.slice(0, ex.decisionPly).join(' '),
    orientation: ruleset.side,
    title: `${rule.trigger} → ${rule.action}`,
    subtitle: ex.label,
    arrows: [
      { san: ex.moves[ex.decisionPly], color: 'green', label: ex.moves[ex.decisionPly] },
      ...(ex.avoid ? [{ san: ex.avoid, color: 'red', label: `not ${ex.avoid}` }] : []),
    ],
  })),
);
const shots = await renderShots(specs, { format: process.argv.includes('--svg') ? 'svg' : 'png' });
for (const shot of shots) console.log(`![${shot.path.split('/').pop()}](${shot.path})`);
