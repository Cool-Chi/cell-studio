/**
 * Pure, immutable structure editing operations.
 *
 * Every function returns a new `StructureState` and never mutates its input.
 * See docs/ARCHITECTURE.md and docs/DECISIONS.md.
 */
import { normalizeElementSymbol } from './elements';
import { StructureOperationError } from './errors';
import { cartToFrac, det3, inv3, mulMat3, vecMat3, wrapFrac } from './math';
import type {
  AtomSite,
  Mat3,
  SelectiveDynamicsFlags,
  StructureState,
  Vec3,
} from './types';

function validateIndex(index: number, length: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= length) {
    throw new StructureOperationError(
      'INDEX_OUT_OF_RANGE',
      `Atom index ${index} is out of range [0, ${length})`,
    );
  }
}

function validateIndices(indices: readonly number[], length: number): Set<number> {
  const set = new Set<number>();
  for (const idx of indices) {
    validateIndex(idx, length);
    set.add(idx);
  }
  return set;
}

function validateVec3(v: Vec3, label: string): Vec3 {
  if (!Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new StructureOperationError('INVALID_ARGUMENT', `${label} must contain finite numbers`);
  }
  return [v[0], v[1], v[2]];
}

function nextAtomId(atoms: readonly AtomSite[]): string {
  let maxNum = 0;
  for (const atom of atoms) {
    const match = /^a(\d+)/.exec(atom.id);
    if (match) {
      const num = Number(match[1]);
      if (num > maxNum) maxNum = num;
    }
  }
  return `a${maxNum + 1}`;
}

/** Substitute the element/rawLabel of atoms at the given indices (preserving coordinates & SD). */
export function substituteAtoms(
  state: StructureState,
  indices: readonly number[],
  newElement: string,
): StructureState {
  const indexSet = validateIndices(indices, state.atoms.length);
  const trimmed = newElement.trim();
  const norm = normalizeElementSymbol(trimmed);
  if (!norm.isKnown) {
    throw new StructureOperationError(
      'UNKNOWN_ELEMENT',
      `Unknown element symbol: "${newElement}"`,
    );
  }
  const atoms = state.atoms.map((atom, i) =>
    indexSet.has(i)
      ? { ...atom, element: norm.element, rawLabel: trimmed }
      : atom,
  );
  return { ...state, atoms };
}

/** Delete atoms at the given indices (create vacancies). */
export function deleteAtoms(
  state: StructureState,
  indices: readonly number[],
): StructureState {
  const indexSet = validateIndices(indices, state.atoms.length);
  const atoms = state.atoms.filter((_, i) => !indexSet.has(i));
  return { ...state, atoms };
}

export interface AddAtomParams {
  readonly element: string;
  readonly frac: Vec3;
  readonly selectiveDynamics?: SelectiveDynamicsFlags;
}

/** Append a new interstitial atom with deterministic id (`a{max+1}`). */
export function addAtom(state: StructureState, params: AddAtomParams): StructureState {
  const trimmed = params.element.trim();
  const norm = normalizeElementSymbol(trimmed);
  if (!norm.isKnown) {
    throw new StructureOperationError(
      'UNKNOWN_ELEMENT',
      `Unknown element symbol: "${params.element}"`,
    );
  }
  const frac = validateVec3(params.frac, 'Fractional coordinates');
  const newSite: AtomSite = {
    id: nextAtomId(state.atoms),
    element: norm.element,
    rawLabel: trimmed,
    frac,
    ...(params.selectiveDynamics !== undefined
      ? {
          selectiveDynamics: {
            x: params.selectiveDynamics.x,
            y: params.selectiveDynamics.y,
            z: params.selectiveDynamics.z,
          },
        }
      : {}),
  };
  return { ...state, atoms: [...state.atoms, newSite] };
}

/** Set the position of a single atom in either Direct or Cartesian coordinates. */
export function setAtomPosition(
  state: StructureState,
  index: number,
  coord: Vec3,
  mode: 'Direct' | 'Cartesian',
): StructureState {
  validateIndex(index, state.atoms.length);
  const cleanCoord = validateVec3(coord, 'Coordinates');
  const frac = mode === 'Cartesian' ? cartToFrac(cleanCoord, state.lattice) : cleanCoord;
  const atoms = state.atoms.map((atom, i) => (i === index ? { ...atom, frac } : atom));
  return { ...state, atoms };
}

/** Batch-set Selective dynamics flags on the specified indices and enable `hasSelectiveDynamics`. */
export function setSelectiveDynamics(
  state: StructureState,
  indices: readonly number[],
  flags: SelectiveDynamicsFlags,
): StructureState {
  const indexSet = validateIndices(indices, state.atoms.length);
  const sd: SelectiveDynamicsFlags = { x: flags.x, y: flags.y, z: flags.z };
  const atoms = state.atoms.map((atom, i) =>
    indexSet.has(i) ? { ...atom, selectiveDynamics: { ...sd } } : atom,
  );
  return { ...state, hasSelectiveDynamics: true, atoms };
}

/** Wrap all atom fractional coordinates into [0, 1). */
export function wrapCoordinates(state: StructureState): StructureState {
  const atoms = state.atoms.map((atom) => ({ ...atom, frac: wrapFrac(atom.frac) }));
  return { ...state, atoms };
}

function periodicFracClose(a: Vec3, b: Vec3, tol: number): boolean {
  for (let k = 0; k < 3; k++) {
    let diff = Math.abs(a[k]! - b[k]!);
    diff -= Math.round(diff);
    if (Math.abs(diff) >= tol) return false;
  }
  return true;
}

/**
 * Construct a general supercell defined by an integer 3×3 transformation matrix P (det(P) > 0):
 * A' = P · A,  f' = (f + n) · P⁻¹ (mod 1).
 */
export function makeSupercell(
  state: StructureState,
  P: Mat3,
  tol = 1e-5,
): StructureState {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      if (!Number.isInteger(P[r]![c])) {
        throw new StructureOperationError(
          'INVALID_SUPERCELL_MATRIX',
          `Supercell matrix P must contain only integers (got ${P[r]![c]} at [${r},${c}])`,
        );
      }
    }
  }
  const detRaw = det3(P);
  const multiplicity = Math.round(detRaw);
  if (multiplicity <= 0) {
    throw new StructureOperationError(
      'INVALID_SUPERCELL_MATRIX',
      `Supercell matrix determinant must be positive, got ${detRaw}`,
    );
  }

  const newLattice = mulMat3(P, state.lattice);
  const invP = inv3(P);

  // Bounding box of the 8 corners of the new cell in old fractional coordinates: e · P
  let min0 = Infinity;
  let min1 = Infinity;
  let min2 = Infinity;
  let max0 = -Infinity;
  let max1 = -Infinity;
  let max2 = -Infinity;
  for (const e0 of [0, 1]) {
    for (const e1 of [0, 1]) {
      for (const e2 of [0, 1]) {
        const corner = vecMat3([e0, e1, e2], P);
        if (corner[0] < min0) min0 = corner[0];
        if (corner[1] < min1) min1 = corner[1];
        if (corner[2] < min2) min2 = corner[2];
        if (corner[0] > max0) max0 = corner[0];
        if (corner[1] > max1) max1 = corner[1];
        if (corner[2] > max2) max2 = corner[2];
      }
    }
  }

  const n0Min = Math.floor(min0) - 1;
  const n0Max = Math.ceil(max0) + 1;
  const n1Min = Math.floor(min1) - 1;
  const n1Max = Math.ceil(max1) + 1;
  const n2Min = Math.floor(min2) - 1;
  const n2Max = Math.ceil(max2) + 1;

  const newAtoms: AtomSite[] = [];

  for (const atom of state.atoms) {
    const baseFrac = wrapFrac(atom.frac);
    const accepted: Vec3[] = [];

    for (let n0 = n0Min; n0 <= n0Max; n0++) {
      for (let n1 = n1Min; n1 <= n1Max; n1++) {
        for (let n2 = n2Min; n2 <= n2Max; n2++) {
          const fPrime = vecMat3([baseFrac[0] + n0, baseFrac[1] + n1, baseFrac[2] + n2], invP);
          if (
            fPrime[0] < -tol ||
            fPrime[0] >= 1 - tol ||
            fPrime[1] < -tol ||
            fPrime[1] >= 1 - tol ||
            fPrime[2] < -tol ||
            fPrime[2] >= 1 - tol
          ) {
            continue;
          }
          const wrapped = wrapFrac(fPrime, tol);
          if (accepted.some((prev) => periodicFracClose(prev, wrapped, tol))) {
            continue;
          }
          accepted.push(wrapped);
          newAtoms.push({
            id: `${atom.id}@${n0},${n1},${n2}`,
            element: atom.element,
            rawLabel: atom.rawLabel,
            frac: wrapped,
            ...(atom.selectiveDynamics !== undefined
              ? { selectiveDynamics: { ...atom.selectiveDynamics } }
              : {}),
          });
        }
      }
    }

    if (accepted.length !== multiplicity) {
      throw new StructureOperationError(
        'SUPERCELL_COUNT_MISMATCH',
        `Expected ${multiplicity} images for atom ${atom.id}, got ${accepted.length}`,
      );
    }
  }

  return {
    ...state,
    lattice: newLattice,
    atoms: newAtoms,
  };
}
