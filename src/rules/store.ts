/**
 * Ruleset files: `<data dir>/rulesets/<id>.json` (`RULESETS_DIR`), where the id starts with the side (`white-catalan`,
 * `black-sicilian`, `black-benko`; a bare `white.json` / `black.json` also works).
 * A ref is either a file id (one rulebook) or a side (all of that side's rulebooks merged).
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { RULESETS_DIR } from '../config.ts';
import type { PlayerColor } from '../core/protocol.ts';
import { UserError } from '../errors.ts';
import { readJsonFile, writeJsonFile } from '../store/json-cache.ts';
import type { SideRuleset } from './schema.ts';

export const rulesetFile = (id: string, dir = RULESETS_DIR) => join(dir, `${id}.json`);

const sideOfId = (id: string): PlayerColor | null =>
  id === 'white' || id.startsWith('white-') ? 'white' : id === 'black' || id.startsWith('black-') ? 'black' : null;

/** Every ruleset file: `{ id, side, file }`, sorted by id. */
export function listRulesetFiles(dir = RULESETS_DIR): { id: string; side: PlayerColor; file: string }[] {
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter(file => file.endsWith('.json'));
  } catch {
    return [];
  }
  return files
    .map(file => file.slice(0, -5))
    .flatMap(id => {
      const side = sideOfId(id);
      return side ? [{ id, side, file: rulesetFile(id, dir) }] : [];
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** Sides that have at least one ruleset file. */
export function listRulesets(dir = RULESETS_DIR): PlayerColor[] {
  return [...new Set(listRulesetFiles(dir).map(entry => entry.side))];
}

function loadFile(id: string, dir: string): SideRuleset | null {
  const ruleset = readJsonFile<SideRuleset | null>(rulesetFile(id, dir), null);
  return ruleset ? { ...ruleset, id } : null;
}

/** Merges rulebooks of one side; pending rulebooks are left out while any is consolidated. */
function merge(side: PlayerColor, books: SideRuleset[]): SideRuleset {
  if (books.length === 1) return books[0];
  const live = books.some(b => b.status === 'consolidated')
    ? books.filter(b => b.status === 'consolidated')
    : books;
  return {
    side,
    sources: live.map(b => b.id!),
    name: live.map(b => b.name).join(' + '),
    subtitle: `Merged ${side} rulebooks: ${live.map(b => b.id).join(', ')}`,
    status: live[0].status,
    sections: live.flatMap(b => b.sections),
    syncChecklist: live.flatMap(b => b.syncChecklist),
  };
}

/** Loads a rulebook by file id, or all of a side's rulebooks merged when `ref` is `white`/`black`. */
export function loadRulesetIfAny(ref: string, dir = RULESETS_DIR): SideRuleset | null {
  if (ref === 'white' || ref === 'black') {
    const books = listRulesetFiles(dir)
      .filter(entry => entry.side === ref)
      .flatMap(entry => loadFile(entry.id, dir) ?? []);
    return books.length ? merge(ref, books) : null;
  }
  return loadFile(ref, dir);
}

export function loadRuleset(ref: string, dir = RULESETS_DIR): SideRuleset {
  const ruleset = loadRulesetIfAny(ref, dir);
  if (!ruleset) {
    const known = listRulesetFiles(dir).map(entry => entry.id).join(', ') || 'none';
    throw new UserError(404, `No ruleset "${ref}" (rulebooks: ${known}; or use white/black)`);
  }
  return ruleset;
}

/** Writes a single rulebook back to `RULESETS_DIR/<id>.json` (merged rulesets can't be saved). */
export function saveRuleset(ruleset: SideRuleset, dir = RULESETS_DIR) {
  if (ruleset.sources && ruleset.sources.length > 1) {
    throw new UserError(400, 'Cannot save a merged ruleset; load and save one rulebook by id');
  }
  const { id, sources: _sources, ...data } = ruleset;
  writeJsonFile(rulesetFile(id ?? ruleset.side, dir), data, true);
}
