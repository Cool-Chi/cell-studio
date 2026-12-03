/**
 * Pure, immutable symmetry-assisted structure and selection operations.
 *
 * Bridges `SymmetryAnalysisResult` / `StandardizedCellData` with M1 `StructureState`
 * and M3 editor selection sets without mutating inputs.
 */
import { wrapFrac, type AtomSite, type StructureState } from '../core';
import type { StandardizedCellData, SymmetryAnalysisResult } from './types';

/**
 * Given a set of seed physical `AtomSite.id`s and a `SymmetryAnalysisResult`,
 * return the union of all `AtomSite.id`s belonging to the same Wyckoff orbit(s).
 *
 * Safely ignores unknown/stale atom IDs or out-of-range orbit mappings.
 */
export function selectEquivalentSites(
  state: StructureState,
  analysis: SymmetryAnalysisResult,
  seedAtomIds: ReadonlySet<string>,
): Set<string> {
  const result = new Set<string>();
  if (seedAtomIds.size === 0 || state.atoms.length === 0) {
    return result;
  }

  const validAtomIds = new Set<string>();
  const idToIndex = new Map<string, number>();
  for (let i = 0; i < state.atoms.length; i++) {
    const id = state.atoms[i]!.id;
    validAtomIds.add(id);
    idToIndex.set(id, i);
  }

  const targetOrbitIds = new Set<number>();
  for (const seedId of seedAtomIds) {
    const idx = idToIndex.get(seedId);
    if (idx === undefined) continue;
    const orbitId = analysis.atomOrbitIds[idx];
    if (orbitId !== undefined) {
      targetOrbitIds.add(orbitId);
    }
  }

  if (targetOrbitIds.size === 0) {
    return result;
  }

  for (const orbit of analysis.orbits) {
    if (!targetOrbitIds.has(orbit.orbitId)) continue;
    for (const atomId of orbit.atomIds) {
      if (validAtomIds.has(atomId)) {
        result.add(atomId);
      }
    }
  }

  return result;
}

function formatStandardizedComment(baseComment: string, mode: 'conventional' | 'primitive'): string {
  const tag = mode === 'conventional' ? '[Conventional]' : '[Primitive]';
  const cleaned = baseComment.replace(/\s*\[(Conventional|Primitive)\]\s*$/i, '').trim();
  return cleaned.length > 0 ? `${cleaned} ${tag}` : tag;
}

/**
 * Construct a brand-new immutable `StructureState` from standardized cell data.
 *
 * - Assigns deterministic fresh atom IDs (`a1..aN`).
 * - Clears Selective dynamics (`hasSelectiveDynamics: false`) because standardization
 *   may change atom count, indexing, and lattice orientation.
 * - Sets `originalCoordMode: 'Direct'`.
 * - Annotates `comment` with `[Conventional]` or `[Primitive]`.
 * - Preserves `sourceSpeciesOrder` from `baseState` so POTCAR species-order checks remain accurate.
 */
export function buildStandardizedStructure(
  baseState: StructureState,
  std: StandardizedCellData,
  mode: 'conventional' | 'primitive',
): StructureState {
  const atoms: AtomSite[] = std.atoms.map((site, idx) => ({
    id: `a${idx + 1}`,
    element: site.element,
    rawLabel: site.rawLabel,
    frac: wrapFrac(site.frac),
  }));

  const lattice: StructureState['lattice'] = [
    [std.lattice[0][0], std.lattice[0][1], std.lattice[0][2]],
    [std.lattice[1][0], std.lattice[1][1], std.lattice[1][2]],
    [std.lattice[2][0], std.lattice[2][1], std.lattice[2][2]],
  ];

  return {
    comment: formatStandardizedComment(baseState.comment, mode),
    lattice,
    atoms,
    hasSelectiveDynamics: false,
    originalCoordMode: 'Direct',
    warnings: [],
    ...(baseState.sourceSpeciesOrder !== undefined
      ? { sourceSpeciesOrder: [...baseState.sourceSpeciesOrder] }
      : {}),
  };
}
