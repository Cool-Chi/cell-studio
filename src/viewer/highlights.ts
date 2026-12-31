/**
 * Pure headless data helpers and immutable state transitions for presentation-grade
 * custom highlight annotations (atoms, bonds, bond angles) (ADR-087).
 *
 * Architecture invariant: zero React, Three.js, DOM, or Node.js dependencies;
 * depends exclusively on `./types`.
 */
import type {
  AngleHighlightAnnotation,
  AtomHighlightAnnotation,
  BondHighlightAnnotation,
  BondHighlightThickness,
  HighlightAnnotationState,
  ResolvedMeasurement,
} from './types';

export const BOND_HIGHLIGHT_THICKNESS_PRESETS: readonly BondHighlightThickness[] = Object.freeze([
  1.5,
  2.0,
  2.5,
]);

export const DEFAULT_BOND_HIGHLIGHT_THICKNESS: BondHighlightThickness = 2.0;
export const MIN_BOND_HIGHLIGHT_THICKNESS = 1.0;
export const MAX_BOND_HIGHLIGHT_THICKNESS = 4.0;

/**
 * Curated 8-swatch dual-theme-safe presentation palette (ADR-083 / ADR-087 discipline).
 */
export const HIGHLIGHT_ANNOTATION_PALETTE: readonly string[] = Object.freeze([
  '#E11D48', // crimson
  '#D97706', // amber
  '#059669', // emerald-safe hex
  '#0891B2', // cyan-teal
  '#2563EB', // cobalt blue
  '#7C3AED', // violet
  '#DB2777', // magenta
  '#475569', // slate-steel
]);

export const DEFAULT_HIGHLIGHT_COLOR_HEX = HIGHLIGHT_ANNOTATION_PALETTE[0]!;

export const EMPTY_HIGHLIGHT_ANNOTATIONS: HighlightAnnotationState = Object.freeze({
  atoms: Object.freeze([]),
  bonds: Object.freeze([]),
  angles: Object.freeze([]),
});

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function normalizeHighlightHexColor(
  raw: string | undefined,
  fallback = DEFAULT_HIGHLIGHT_COLOR_HEX,
): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (HEX_COLOR_RE.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return fallback;
}

export function clampBondHighlightThickness(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_BOND_HIGHLIGHT_THICKNESS;
  return Math.max(MIN_BOND_HIGHLIGHT_THICKNESS, Math.min(MAX_BOND_HIGHLIGHT_THICKNESS, value));
}

export function buildAtomHighlightId(atomId: string): string {
  return `atom:${atomId}`;
}

/**
 * Undirected canonical pair key for physical atom IDs: `(a, b) === (b, a)`.
 */
export function buildBondHighlightPairKey(atomIdA: string, atomIdB: string): string {
  return atomIdA <= atomIdB ? `${atomIdA}|${atomIdB}` : `${atomIdB}|${atomIdA}`;
}

export function buildBondHighlightId(atomIdA: string, atomIdB: string): string {
  return `bond:${buildBondHighlightPairKey(atomIdA, atomIdB)}`;
}

/**
 * Undirected canonical angle key around `vertexAtomId`: `(a, v, c) === (c, v, a)`.
 */
export function buildAngleHighlightId(
  atomIdA: string,
  vertexAtomId: string,
  atomIdC: string,
): string {
  return atomIdA <= atomIdC
    ? `angle:${atomIdA}|${vertexAtomId}|${atomIdC}`
    : `angle:${atomIdC}|${vertexAtomId}|${atomIdA}`;
}

export function hasAnyHighlightAnnotations(
  state: HighlightAnnotationState | undefined,
): boolean {
  if (!state) return false;
  return state.atoms.length > 0 || state.bonds.length > 0 || state.angles.length > 0;
}

export function countHighlightAnnotations(
  state: HighlightAnnotationState | undefined,
): number {
  if (!state) return 0;
  return state.atoms.length + state.bonds.length + state.angles.length;
}

export function cloneHighlightAnnotations(
  state: HighlightAnnotationState | undefined,
): HighlightAnnotationState {
  if (!state || !hasAnyHighlightAnnotations(state)) {
    return EMPTY_HIGHLIGHT_ANNOTATIONS;
  }
  return {
    atoms: state.atoms.map((item) => ({ ...item })),
    bonds: state.bonds.map((item) => ({ ...item })),
    angles: state.angles.map((item) => ({
      ...item,
      ...(item.instanceKeys
        ? {
            instanceKeys: [
              item.instanceKeys[0],
              item.instanceKeys[1],
              item.instanceKeys[2],
            ] as const,
          }
        : {}),
    })),
  };
}

export function upsertAtomHighlights(
  state: HighlightAnnotationState,
  atomIds: readonly string[],
  colorHex: string,
  validAtomIds?: ReadonlySet<string>,
): HighlightAnnotationState {
  if (atomIds.length === 0) return state;
  const color = normalizeHighlightHexColor(colorHex);
  const nextAtoms = [...state.atoms];
  const indexById = new Map<string, number>();
  for (let i = 0; i < nextAtoms.length; i += 1) {
    indexById.set(nextAtoms[i]!.id, i);
  }

  let changed = false;
  for (let i = 0; i < atomIds.length; i += 1) {
    const atomId = atomIds[i]!;
    if (atomId.length === 0) continue;
    if (validAtomIds && !validAtomIds.has(atomId)) continue;
    const id = buildAtomHighlightId(atomId);
    const existingIdx = indexById.get(id);
    if (existingIdx !== undefined) {
      const existing = nextAtoms[existingIdx]!;
      if (existing.colorHex !== color) {
        nextAtoms[existingIdx] = { ...existing, colorHex: color };
        changed = true;
      }
    } else {
      indexById.set(id, nextAtoms.length);
      nextAtoms.push({ id, atomId, colorHex: color });
      changed = true;
    }
  }

  if (!changed) return state;
  return { ...state, atoms: nextAtoms };
}

export function upsertBondHighlight(
  state: HighlightAnnotationState,
  atomIdA: string,
  atomIdB: string,
  colorHex: string,
  thicknessMultiplier: number = DEFAULT_BOND_HIGHLIGHT_THICKNESS,
  validAtomIds?: ReadonlySet<string>,
): HighlightAnnotationState {
  if (atomIdA.length === 0 || atomIdB.length === 0 || atomIdA === atomIdB) return state;
  if (validAtomIds && (!validAtomIds.has(atomIdA) || !validAtomIds.has(atomIdB))) {
    return state;
  }

  const color = normalizeHighlightHexColor(colorHex);
  const thickness = clampBondHighlightThickness(thicknessMultiplier);
  const [orderedA, orderedB] = atomIdA <= atomIdB ? [atomIdA, atomIdB] : [atomIdB, atomIdA];
  const id = buildBondHighlightId(orderedA, orderedB);

  const existingIdx = state.bonds.findIndex((b) => b.id === id);
  if (existingIdx >= 0) {
    const existing = state.bonds[existingIdx]!;
    if (existing.colorHex === color && existing.thicknessMultiplier === thickness) {
      return state;
    }
    const nextBonds = state.bonds.map((b, idx) =>
      idx === existingIdx
        ? { id, atomIdA: orderedA, atomIdB: orderedB, colorHex: color, thicknessMultiplier: thickness }
        : b,
    );
    return { ...state, bonds: nextBonds };
  }

  const nextEntry: BondHighlightAnnotation = {
    id,
    atomIdA: orderedA,
    atomIdB: orderedB,
    colorHex: color,
    thicknessMultiplier: thickness,
  };
  return { ...state, bonds: [...state.bonds, nextEntry] };
}

export function upsertAngleHighlight(
  state: HighlightAnnotationState,
  atomIdA: string,
  vertexAtomId: string,
  atomIdC: string,
  colorHex: string,
  showSector = true,
  instanceKeys?: readonly [string, string, string],
  validAtomIds?: ReadonlySet<string>,
): HighlightAnnotationState {
  if (
    atomIdA.length === 0 ||
    vertexAtomId.length === 0 ||
    atomIdC.length === 0 ||
    atomIdA === vertexAtomId ||
    atomIdC === vertexAtomId ||
    atomIdA === atomIdC
  ) {
    return state;
  }
  if (
    validAtomIds &&
    (!validAtomIds.has(atomIdA) || !validAtomIds.has(vertexAtomId) || !validAtomIds.has(atomIdC))
  ) {
    return state;
  }

  const color = normalizeHighlightHexColor(colorHex);
  const id = buildAngleHighlightId(atomIdA, vertexAtomId, atomIdC);
  const nextEntry: AngleHighlightAnnotation = {
    id,
    atomIdA,
    vertexAtomId,
    atomIdC,
    colorHex: color,
    showSector,
    ...(instanceKeys
      ? { instanceKeys: [instanceKeys[0], instanceKeys[1], instanceKeys[2]] as const }
      : {}),
  };

  const existingIdx = state.angles.findIndex((a) => a.id === id);
  if (existingIdx >= 0) {
    const existing = state.angles[existingIdx]!;
    const sameKeys =
      existing.instanceKeys === undefined && nextEntry.instanceKeys === undefined
        ? true
        : existing.instanceKeys !== undefined &&
          nextEntry.instanceKeys !== undefined &&
          existing.instanceKeys[0] === nextEntry.instanceKeys[0] &&
          existing.instanceKeys[1] === nextEntry.instanceKeys[1] &&
          existing.instanceKeys[2] === nextEntry.instanceKeys[2];
    if (
      existing.colorHex === nextEntry.colorHex &&
      existing.showSector === nextEntry.showSector &&
      existing.atomIdA === nextEntry.atomIdA &&
      existing.atomIdC === nextEntry.atomIdC &&
      sameKeys
    ) {
      return state;
    }
    const nextAngles = state.angles.map((a, idx) => (idx === existingIdx ? nextEntry : a));
    return { ...state, angles: nextAngles };
  }

  return { ...state, angles: [...state.angles, nextEntry] };
}

export function promoteMeasurementToHighlight(
  state: HighlightAnnotationState,
  measurement: ResolvedMeasurement,
  colorHex: string,
  thicknessMultiplier: number = DEFAULT_BOND_HIGHLIGHT_THICKNESS,
  showSector = true,
  validAtomIds?: ReadonlySet<string>,
): HighlightAnnotationState {
  if (measurement.kind === 'distance') {
    const [a, b] = measurement.atoms;
    return upsertBondHighlight(
      state,
      a.atomId,
      b.atomId,
      colorHex,
      thicknessMultiplier,
      validAtomIds,
    );
  }
  const [a, vertex, c] = measurement.atoms;
  return upsertAngleHighlight(
    state,
    a.atomId,
    vertex.atomId,
    c.atomId,
    colorHex,
    showSector,
    [a.instanceKey, vertex.instanceKey, c.instanceKey],
    validAtomIds,
  );
}

export function toggleAngleHighlightSectorInState(
  state: HighlightAnnotationState,
  id: string,
): HighlightAnnotationState {
  let changed = false;
  const nextAngles = state.angles.map((angle) => {
    if (angle.id !== id) return angle;
    changed = true;
    return { ...angle, showSector: !angle.showSector };
  });
  return changed ? { ...state, angles: nextAngles } : state;
}

export function removeHighlightAnnotationFromState(
  state: HighlightAnnotationState,
  kind: 'atom' | 'bond' | 'angle',
  id: string,
): HighlightAnnotationState {
  if (kind === 'atom') {
    const nextAtoms = state.atoms.filter((a) => a.id !== id);
    if (nextAtoms.length === state.atoms.length) return state;
    return { ...state, atoms: nextAtoms };
  }
  if (kind === 'bond') {
    const nextBonds = state.bonds.filter((b) => b.id !== id);
    if (nextBonds.length === state.bonds.length) return state;
    return { ...state, bonds: nextBonds };
  }
  const nextAngles = state.angles.filter((a) => a.id !== id);
  if (nextAngles.length === state.angles.length) return state;
  return { ...state, angles: nextAngles };
}

/**
 * Pure pruning helper after structure edits / Undo / Redo:
 * retains only highlight annotations whose referenced physical atom IDs still exist.
 * Preserves reference identity when nothing is pruned.
 */
export function pruneHighlightAnnotations(
  state: HighlightAnnotationState | undefined,
  validAtomIds: ReadonlySet<string>,
): HighlightAnnotationState {
  if (!state || !hasAnyHighlightAnnotations(state)) {
    return state ?? EMPTY_HIGHLIGHT_ANNOTATIONS;
  }

  let changed = false;
  const nextAtoms: AtomHighlightAnnotation[] = [];
  for (let i = 0; i < state.atoms.length; i += 1) {
    const item = state.atoms[i]!;
    if (validAtomIds.has(item.atomId)) {
      nextAtoms.push(item);
    } else {
      changed = true;
    }
  }

  const nextBonds: BondHighlightAnnotation[] = [];
  for (let i = 0; i < state.bonds.length; i += 1) {
    const item = state.bonds[i]!;
    if (validAtomIds.has(item.atomIdA) && validAtomIds.has(item.atomIdB)) {
      nextBonds.push(item);
    } else {
      changed = true;
    }
  }

  const nextAngles: AngleHighlightAnnotation[] = [];
  for (let i = 0; i < state.angles.length; i += 1) {
    const item = state.angles[i]!;
    if (
      validAtomIds.has(item.atomIdA) &&
      validAtomIds.has(item.vertexAtomId) &&
      validAtomIds.has(item.atomIdC)
    ) {
      nextAngles.push(item);
    } else {
      changed = true;
    }
  }

  if (!changed) return state;
  if (nextAtoms.length === 0 && nextBonds.length === 0 && nextAngles.length === 0) {
    return EMPTY_HIGHLIGHT_ANNOTATIONS;
  }
  return {
    atoms: nextAtoms,
    bonds: nextBonds,
    angles: nextAngles,
  };
}
