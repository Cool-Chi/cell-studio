/**
 * Pure batch selection filters and AtomSite.id <-> index mapping utilities.
 *
 * Architecture invariant: zero Three.js, React, DOM, or Node.js dependencies;
 * delegates periodic neighbor queries and coordinate wrapping directly to `../core`.
 */
import {
  findNeighbors,
  normalizeElementSymbol,
  wrapFrac,
  type StructureState,
} from '../core';
import type {
  BoxSelectionModeOptions,
  RadiusFilterParams,
  SelectionApplyMode,
  SliceFilterParams,
} from './types';

/**
 * Resolve a set of physical `AtomSite.id` values into ascending 0-based atom indices
 * ready to pass directly into `src/core/operations.ts`.
 */
export function idsToIndices(state: StructureState, ids: ReadonlySet<string>): number[] {
  if (ids.size === 0) return [];
  const indices: number[] = [];
  for (let i = 0; i < state.atoms.length; i++) {
    if (ids.has(state.atoms[i]!.id)) {
      indices.push(i);
    }
  }
  return indices;
}

/**
 * Select all atoms whose normalized `element` matches any requested element symbol.
 */
export function selectByElements(
  state: StructureState,
  elements: readonly string[],
): Set<string> {
  const targetElements = new Set<string>();
  for (const raw of elements) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    targetElements.add(normalizeElementSymbol(trimmed).element);
  }

  const matched = new Set<string>();
  if (targetElements.size === 0) return matched;

  for (const atom of state.atoms) {
    if (targetElements.has(atom.element)) {
      matched.add(atom.id);
    }
  }
  return matched;
}

/**
 * Select atoms falling within a fractional coordinate slice along axis `a`, `b`, or `c`.
 *
 * - When `min <= max`: selects `min <= f <= max`.
 * - When `min > max` (cross-boundary interval such as `[0.9, 0.1]`): selects `f >= min || f <= max`.
 */
export function selectBySlice(
  state: StructureState,
  params: SliceFilterParams,
): Set<string> {
  const axisIdx = params.axis === 'a' ? 0 : params.axis === 'b' ? 1 : 2;
  const { min, max, wrapBeforeFilter } = params;
  const matched = new Set<string>();

  for (const atom of state.atoms) {
    const coords = wrapBeforeFilter ? wrapFrac(atom.frac) : atom.frac;
    const f = coords[axisIdx]!;
    const inSlice = min <= max ? f >= min && f <= max : f >= min || f <= max;
    if (inSlice) {
      matched.add(atom.id);
    }
  }

  return matched;
}

/**
 * Select all physical atoms within a spherical cutoff (Å) of `centerAtomIndex`
 * under non-orthogonal periodic boundary conditions via M1 `findNeighbors`.
 */
export function selectByRadius(
  state: StructureState,
  params: RadiusFilterParams,
): Set<string> {
  const neighbors = findNeighbors(state, params.centerAtomIndex, params.radiusAngstrom);
  const matched = new Set<string>();

  if (params.includeCenter) {
    const centerAtom = state.atoms[params.centerAtomIndex];
    if (centerAtom) {
      matched.add(centerAtom.id);
    }
  }

  for (const neighbor of neighbors) {
    matched.add(neighbor.id);
  }

  return matched;
}

/**
 * Select every atom in the structure.
 */
export function selectAllAtoms(state: StructureState): Set<string> {
  const matched = new Set<string>();
  for (const atom of state.atoms) {
    matched.add(atom.id);
  }
  return matched;
}

/**
 * Invert the active selection against `state.atoms`.
 */
export function invertSelection(
  state: StructureState,
  currentIds: ReadonlySet<string>,
): Set<string> {
  const inverted = new Set<string>();
  for (const atom of state.atoms) {
    if (!currentIds.has(atom.id)) {
      inverted.add(atom.id);
    }
  }
  return inverted;
}

/**
 * Resolve how a 2D viewport box selection combines with the existing selection:
 * - `Alt` held (`Alt+Drag` in explicit box mode or `Shift+Alt+Drag` in inspect mode) -> `'remove'`.
 * - `Shift` held (`Shift+Drag` in either mode) -> `'add'`.
 * - Explicit box mode with `multiSelectMode` active -> `'add'`.
 * - Explicit box mode default -> `'replace'`.
 */
export function resolveBoxSelectionApplyMode(
  options: BoxSelectionModeOptions,
): SelectionApplyMode {
  if (options.altKey) return 'remove';
  if (options.shiftKey) return 'add';
  if (options.triggeredByExplicitMode && options.multiSelectMode) return 'add';
  return 'replace';
}

/**
 * Combine an existing selection with newly matched IDs using `replace`, `add`, or `remove`.
 */
export function applySelectionMode(
  currentIds: ReadonlySet<string>,
  matchedIds: ReadonlySet<string>,
  mode: SelectionApplyMode,
): Set<string> {
  if (mode === 'replace') {
    return new Set<string>(matchedIds);
  }

  const next = new Set<string>(currentIds);
  if (mode === 'add') {
    for (const id of matchedIds) {
      next.add(id);
    }
  } else {
    for (const id of matchedIds) {
      next.delete(id);
    }
  }
  return next;
}
