/**
 * Three-tier hybrid chemical bond detection engine for CellStudio M9.9.
 *
 * Implements:
 * 1. Dynamic-shell periodic neighbor search (using perpendicular interplanar spacings
 *    h_i = V / ||a_j x a_k|| and a 3D spatial hash grid; never relies on single-cell MIC).
 * 2. Tier 1: Chemical polarity and multinary framework classification (retains A-X pairs
 *    as disabled secondary rules in ternary/multinary perovskites; enables binary salts;
 *    suppresses spurious homonuclear contacts unless real short covalent bonds exist).
 * 3. Tier 2 & Tier 3: Covalent/Shannon physical guardrails plus Hoppe ECoN adaptive
 *    first-shell cutoff with second-shell midpoint upper-bound clamping.
 *
 * Architecture invariant: zero React, Three.js, DOM, Node.js, or WASM dependencies.
 */
import {
  dot3,
  fracToCart,
  norm3,
  vecMat3,
  wrapFrac,
  type Mat3,
  type StructureState,
  type Vec3,
} from '../core';
import {
  getCorderoCovalentRadius,
  getElementChemicalCategory,
  getShannonIonicSum,
  isASiteCategory,
  isAnionLikeElement,
  isFrameworkCenterCategory,
  isMetallicCategory,
  normalizeChemistrySymbol,
  orderBondPairElements,
  type ElementChemicalCategory,
} from './bondChemistry';
import type { BondSpec } from './types';

export const DEFAULT_MIN_BOND_LENGTH = 0.4;
export const MAX_SHELL_HALF_WIDTH = 4;

const DISTANCE_TOL = 1e-9;
const ECON_WEIGHT_THRESHOLD = 0.05;
const ECON_MAX_ITERATIONS = 25;
const ECON_CONVERGENCE_TOL = 1e-5;

/** Explicit short homonuclear covalent distance ceilings (Angstroms) for anion species. */
const HOMONUCLEAR_ANION_COVALENT_CAPS: Readonly<Record<string, number>> = Object.freeze({
  O: 1.65,
  S: 2.3,
  I: 2.9,
});

const noNegZero = (x: number): number => (x === 0 ? 0 : x);

function cross3(u: Vec3, v: Vec3): Vec3 {
  return [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
}

function canonicalPairId(el1: string, el2: string): string {
  return el1 <= el2 ? `${el1}-${el2}` : `${el2}-${el1}`;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface LatticeShellInfo {
  readonly lattice: Mat3;
  readonly volume: number;
  readonly planeSpacings: readonly [number, number, number];
  readonly valid: boolean;
}

export interface PeriodicAtomNeighbor {
  readonly atomIndex: number;
  readonly element: string;
  readonly distance: number;
  readonly deltaCart: Vec3;
  readonly imageShift: Vec3;
}

/**
 * Compute cell volume and perpendicular interplanar spacings h_i = V / ||a_j x a_k||
 * for exact dynamic periodic shell bounds on arbitrary oblique/triclinic lattices.
 */
export function computeLatticeShellInfo(lattice: Mat3): LatticeShellInfo {
  const [a1, a2, a3] = lattice;
  const c23 = cross3(a2, a3);
  const c31 = cross3(a3, a1);
  const c12 = cross3(a1, a2);
  const area1 = norm3(c23);
  const area2 = norm3(c31);
  const area3 = norm3(c12);
  const volume = Math.abs(dot3(a1, c23));
  const scale = norm3(a1) * norm3(a2) * norm3(a3);

  if (
    !Number.isFinite(volume) ||
    scale === 0 ||
    volume <= 1e-12 * scale ||
    area1 === 0 ||
    area2 === 0 ||
    area3 === 0
  ) {
    return {
      lattice,
      volume: 0,
      planeSpacings: [0, 0, 0],
      valid: false,
    };
  }

  return {
    lattice,
    volume,
    planeSpacings: [volume / area1, volume / area2, volume / area3],
    valid: true,
  };
}

/**
 * Dynamic-shell periodic neighbor search for all atoms in `structure` within
 * `[minDistance, maxCutoff]`, accelerated by a 3D spatial hash grid.
 *
 * Strictly excludes only `(atomIndex === centerIndex && imageShift === [0, 0, 0])`
 * so periodic self-images in small primitive cells are always captured.
 */
export function findAllPeriodicNeighbors(
  structure: StructureState,
  maxCutoff: number,
  minDistance: number = DEFAULT_MIN_BOND_LENGTH,
  maxShellHalfWidth: number = MAX_SHELL_HALF_WIDTH,
): readonly (readonly PeriodicAtomNeighbor[])[] {
  const { atoms, lattice } = structure;
  if (
    atoms.length === 0 ||
    !Number.isFinite(maxCutoff) ||
    maxCutoff <= Math.max(0, minDistance)
  ) {
    return atoms.map(() => []);
  }

  const info = computeLatticeShellInfo(lattice);
  if (!info.valid) {
    return atoms.map(() => []);
  }

  const [h1, h2, h3] = info.planeSpacings;
  const m1 = maxCutoff / h1;
  const m2 = maxCutoff / h2;
  const m3 = maxCutoff / h3;
  const shellCap = Math.max(1, Math.floor(maxShellHalfWidth));

  const baseFracs: Vec3[] = new Array(atoms.length);
  const baseShifts: Vec3[] = new Array(atoms.length);
  const baseCarts: Vec3[] = new Array(atoms.length);

  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i]!;
    const bf = wrapFrac(atom.frac);
    baseFracs[i] = bf;
    baseShifts[i] = [
      noNegZero(Math.round(bf[0] - atom.frac[0])),
      noNegZero(Math.round(bf[1] - atom.frac[1])),
      noNegZero(Math.round(bf[2] - atom.frac[2])),
    ];
    baseCarts[i] = fracToCart(bf, lattice);
  }

  interface PeriodicImageNode {
    readonly atomIndex: number;
    readonly element: string;
    readonly totalShift0: number;
    readonly totalShift1: number;
    readonly totalShift2: number;
    readonly cart: Vec3;
  }

  const cellSize = Math.max(maxCutoff, 1.0);
  const invCellSize = 1 / cellSize;
  const grid = new Map<string, PeriodicImageNode[]>();

  for (let j = 0; j < atoms.length; j++) {
    const atom = atoms[j]!;
    const bf = baseFracs[j]!;
    const bs = baseShifts[j]!;

    const d0Min = Math.min(0, Math.max(-shellCap, Math.ceil(-bf[0] - m1 - 1e-6)));
    const d0Max = Math.max(0, Math.min(shellCap, Math.floor(1 - bf[0] + m1 + 1e-6)));
    const d1Min = Math.min(0, Math.max(-shellCap, Math.ceil(-bf[1] - m2 - 1e-6)));
    const d1Max = Math.max(0, Math.min(shellCap, Math.floor(1 - bf[1] + m2 + 1e-6)));
    const d2Min = Math.min(0, Math.max(-shellCap, Math.ceil(-bf[2] - m3 - 1e-6)));
    const d2Max = Math.max(0, Math.min(shellCap, Math.floor(1 - bf[2] + m3 + 1e-6)));

    for (let d0 = d0Min; d0 <= d0Max; d0++) {
      const f0 = bf[0] + d0;
      const ts0 = bs[0] + d0;
      for (let d1 = d1Min; d1 <= d1Max; d1++) {
        const f1 = bf[1] + d1;
        const ts1 = bs[1] + d1;
        for (let d2 = d2Min; d2 <= d2Max; d2++) {
          const f2 = bf[2] + d2;
          const ts2 = bs[2] + d2;
          const cart = vecMat3([f0, f1, f2], lattice);
          const ix = Math.floor(cart[0] * invCellSize);
          const iy = Math.floor(cart[1] * invCellSize);
          const iz = Math.floor(cart[2] * invCellSize);
          const key = `${ix},${iy},${iz}`;
          let bucket = grid.get(key);
          if (bucket === undefined) {
            bucket = [];
            grid.set(key, bucket);
          }
          bucket.push({
            atomIndex: j,
            element: atom.element,
            totalShift0: ts0,
            totalShift1: ts1,
            totalShift2: ts2,
            cart,
          });
        }
      }
    }
  }

  const maxAllowed = maxCutoff + DISTANCE_TOL;
  const maxAllowedSq = maxAllowed * maxAllowed;
  const minAllowed = Math.max(0, minDistance);
  const minAllowedSq = minAllowed * minAllowed;

  const result: PeriodicAtomNeighbor[][] = new Array(atoms.length);

  for (let i = 0; i < atoms.length; i++) {
    const centerCart = baseCarts[i]!;
    const centerShift = baseShifts[i]!;
    const ix = Math.floor(centerCart[0] * invCellSize);
    const iy = Math.floor(centerCart[1] * invCellSize);
    const iz = Math.floor(centerCart[2] * invCellSize);

    const neighbors: PeriodicAtomNeighbor[] = [];

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = grid.get(`${ix + dx},${iy + dy},${iz + dz}`);
          if (bucket === undefined) continue;

          for (let b = 0; b < bucket.length; b++) {
            const node = bucket[b]!;
            const s0 = noNegZero(node.totalShift0 - centerShift[0]);
            const s1 = noNegZero(node.totalShift1 - centerShift[1]);
            const s2 = noNegZero(node.totalShift2 - centerShift[2]);

            if (node.atomIndex === i && s0 === 0 && s1 === 0 && s2 === 0) {
              continue;
            }

            const ddx = node.cart[0] - centerCart[0];
            const ddy = node.cart[1] - centerCart[1];
            const ddz = node.cart[2] - centerCart[2];
            const distSq = ddx * ddx + ddy * ddy + ddz * ddz;
            if (distSq > maxAllowedSq || distSq < minAllowedSq) {
              continue;
            }

            const dist = Math.sqrt(distSq);
            if (dist < minAllowed || dist > maxAllowed) {
              continue;
            }

            neighbors.push({
              atomIndex: node.atomIndex,
              element: node.element,
              distance: dist,
              deltaCart: [noNegZero(ddx), noNegZero(ddy), noNegZero(ddz)],
              imageShift: [s0, s1, s2],
            });
          }
        }
      }
    }

    neighbors.sort(
      (p, q) =>
        (Math.abs(p.distance - q.distance) > 1e-12 ? p.distance - q.distance : 0) ||
        p.atomIndex - q.atomIndex ||
        p.imageShift[0] - q.imageShift[0] ||
        p.imageShift[1] - q.imageShift[1] ||
        p.imageShift[2] - q.imageShift[2],
    );

    result[i] = neighbors;
  }

  return result;
}

interface CompositionContext {
  readonly uniqueElements: readonly string[];
  readonly isElemental: boolean;
  readonly isAllMetallic: boolean;
  readonly hasASite: boolean;
  readonly hasFrameworkCenter: boolean;
  readonly hasAnion: boolean;
  readonly hasCovalentNonmetal: boolean;
  readonly hasNonHNonmetalOrAnion: boolean;
  readonly isMultinaryFramework: boolean;
}

function analyzeComposition(structure: StructureState): CompositionContext {
  const uniqueElements = Array.from(new Set(structure.atoms.map((a) => a.element))).sort();
  const categories = uniqueElements.map((el) => getElementChemicalCategory(el));

  const isElemental = uniqueElements.length === 1;
  const isAllMetallic = categories.length > 0 && categories.every(isMetallicCategory);
  const hasASite = categories.some(isASiteCategory);
  const hasFrameworkCenter = categories.some(isFrameworkCenterCategory);
  const hasAnion = uniqueElements.some((el) => isAnionLikeElement(el));
  const hasCovalentNonmetal = categories.some((c) => c === 'nonmetal-covalent');
  const hasNonHNonmetalOrAnion =
    hasAnion ||
    uniqueElements.some(
      (el) => !isHydrogen(el) && getElementChemicalCategory(el) === 'nonmetal-covalent',
    );

  const isMultinaryFramework =
    uniqueElements.length >= 3 && hasASite && (hasFrameworkCenter || hasCovalentNonmetal) && hasAnion;

  return {
    uniqueElements,
    isElemental,
    isAllMetallic,
    hasASite,
    hasFrameworkCenter,
    hasAnion,
    hasCovalentNonmetal,
    hasNonHNonmetalOrAnion,
    isMultinaryFramework,
  };
}

interface PairClassification {
  readonly include: boolean;
  readonly defaultEnabled: boolean;
  readonly rMaxPhys: number;
  readonly requireShortCovalent: boolean;
  readonly shortCovalentCap: number;
}

function isHydrogen(element: string): boolean {
  return normalizeChemistrySymbol(element) === 'H';
}

function classifyElementPair(
  elementA: string,
  elementB: string,
  ctx: CompositionContext,
): PairClassification {
  const catA: ElementChemicalCategory = getElementChemicalCategory(elementA);
  const catB: ElementChemicalCategory = getElementChemicalCategory(elementB);

  if (catA === 'noble-gas' || catB === 'noble-gas') {
    return {
      include: false,
      defaultEnabled: false,
      rMaxPhys: 0,
      requireShortCovalent: false,
      shortCovalentCap: 0,
    };
  }

  const rCovA = getCorderoCovalentRadius(elementA);
  const rCovB = getCorderoCovalentRadius(elementB);
  const rCovSum = rCovA + rCovB;

  // Homonuclear pairs (elementA === elementB)
  if (elementA === elementB) {
    if (ctx.isElemental) {
      if (isMetallicCategory(catA)) {
        return {
          include: true,
          defaultEnabled: true,
          rMaxPhys: round2(1.30 * rCovSum),
          requireShortCovalent: false,
          shortCovalentCap: 0,
        };
      }
      const cap = isHydrogen(elementA) ? rCovSum + 0.35 : 1.25 * rCovSum;
      return {
        include: true,
        defaultEnabled: true,
        rMaxPhys: round2(cap),
        requireShortCovalent: false,
        shortCovalentCap: 0,
      };
    }

    if (ctx.isAllMetallic) {
      return {
        include: true,
        defaultEnabled: true,
        rMaxPhys: round2(1.25 * rCovSum),
        requireShortCovalent: false,
        shortCovalentCap: 0,
      };
    }

    // In multi-element ionic/covalent crystals, suppress spurious homonuclear contacts
    // (Br-Br, O-O, Pb-Pb, Cs-Cs, Na-Na, H-H in H2O) unless a genuine short covalent bond exists.
    // Explicit ceilings apply to peroxide O-O (<= 1.65 A), disulfide S-S (<= 2.30 A), and molecular I-I (<= 2.90 A).
    const explicitAnionCap = HOMONUCLEAR_ANION_COVALENT_CAPS[normalizeChemistrySymbol(elementA)];
    const shortCap =
      explicitAnionCap !== undefined
        ? explicitAnionCap
        : isHydrogen(elementA)
          ? 0.85
          : 1.12 * rCovSum;
    return {
      include: true,
      defaultEnabled: true,
      rMaxPhys: round2(shortCap),
      requireShortCovalent: true,
      shortCovalentCap: shortCap,
    };
  }

  // Hydrogen heteronuclear pairs: guardrail = r_cov(H) + r_cov(X) + 0.35 A
  if (isHydrogen(elementA) || isHydrogen(elementB)) {
    const otherCat = isHydrogen(elementA) ? catB : catA;
    const hMaxPhys = round2(rCovSum + 0.35);
    if (
      otherCat === 'nonmetal-covalent' ||
      otherCat === 'anion-chalcogen-halogen' ||
      otherCat === 'metalloid'
    ) {
      return {
        include: true,
        defaultEnabled: true,
        rMaxPhys: hMaxPhys,
        requireShortCovalent: false,
        shortCovalentCap: 0,
      };
    }
    // Explicitly suppress H-metal bonds in hybrid organic-inorganic or hydrated ionic crystals
    // (even when no alkali/alkaline-earth A-site is present, e.g. compressed MAPbI3).
    if (ctx.hasNonHNonmetalOrAnion && isMetallicCategory(otherCat)) {
      return {
        include: false,
        defaultEnabled: false,
        rMaxPhys: 0,
        requireShortCovalent: false,
        shortCovalentCap: 0,
      };
    }
    return {
      include: true,
      defaultEnabled: !ctx.isMultinaryFramework,
      rMaxPhys: hMaxPhys,
      requireShortCovalent: false,
      shortCovalentCap: 0,
    };
  }

  const aIsASite = isASiteCategory(catA);
  const bIsASite = isASiteCategory(catB);
  const aIsFramework = isFrameworkCenterCategory(catA);
  const bIsFramework = isFrameworkCenterCategory(catB);
  const aIsAnion = isAnionLikeElement(elementA);
  const bIsAnion = isAnionLikeElement(elementB);

  // A-site (alkali / heavy-alkaline-earth) + anion
  if ((aIsASite && bIsAnion) || (bIsASite && aIsAnion)) {
    const rIon = getShannonIonicSum(elementA, elementB, ctx.isMultinaryFramework);
    const ionicCap =
      rIon !== undefined ? (ctx.isMultinaryFramework ? 1.18 * rIon : 1.22 * rIon) : 0;
    const rMaxPhys = round2(Math.max(1.30 * rCovSum, ionicCap));
    return {
      include: true,
      defaultEnabled: !ctx.isMultinaryFramework,
      rMaxPhys,
      requireShortCovalent: false,
      shortCovalentCap: 0,
    };
  }

  // Framework center (transition/post-transition metal, light alkaline-earth, metalloid) + anion/C
  if (
    (aIsFramework && (bIsAnion || catB === 'nonmetal-covalent')) ||
    (bIsFramework && (aIsAnion || catA === 'nonmetal-covalent'))
  ) {
    const rIon = getShannonIonicSum(elementA, elementB, false);
    const ionicCap = rIon !== undefined ? 1.22 * rIon : 0;
    const rMaxPhys = round2(Math.max(1.28 * rCovSum, ionicCap));
    return {
      include: true,
      defaultEnabled: true,
      rMaxPhys,
      requireShortCovalent: false,
      shortCovalentCap: 0,
    };
  }

  // Pure covalent heteronuclear nonmetal / chalcogen / halogen pairs (e.g. C-O, C-N, P-O, S-O)
  if (!isMetallicCategory(catA) && !isMetallicCategory(catB)) {
    return {
      include: true,
      defaultEnabled: true,
      rMaxPhys: round2(1.25 * rCovSum),
      requireShortCovalent: false,
      shortCovalentCap: 0,
    };
  }

  // Metal-metal heteronuclear pairs
  if (isMetallicCategory(catA) && isMetallicCategory(catB)) {
    if (ctx.isAllMetallic) {
      return {
        include: true,
        defaultEnabled: true,
        rMaxPhys: round2(1.25 * rCovSum),
        requireShortCovalent: false,
        shortCovalentCap: 0,
      };
    }
    const shortCap = 1.10 * rCovSum;
    return {
      include: true,
      defaultEnabled: true,
      rMaxPhys: round2(shortCap),
      requireShortCovalent: true,
      shortCovalentCap: shortCap,
    };
  }

  const fallbackCap = 1.15 * rCovSum;
  return {
    include: true,
    defaultEnabled: true,
    rMaxPhys: round2(fallbackCap),
    requireShortCovalent: true,
    shortCovalentCap: fallbackCap,
  };
}

/**
 * Compute Hoppe Effective Coordination Number (ECoN) iterative average bond length
 * `d_av` for a sorted ascending list of neighbor distances.
 */
function computeHoppeAverageDistance(distances: readonly number[]): number {
  if (distances.length === 0) return 0;
  let dAv = distances[0]!;
  if (dAv <= 0) return 0;

  for (let iter = 0; iter < ECON_MAX_ITERATIONS; iter++) {
    let weightedSum = 0;
    let weightTotal = 0;
    for (let k = 0; k < distances.length; k++) {
      const d = distances[k]!;
      const ratio = d / dAv;
      const exponent = Math.max(-50, 1 - ratio * ratio * ratio * ratio * ratio * ratio);
      const w = Math.exp(exponent);
      weightedSum += d * w;
      weightTotal += w;
    }
    if (weightTotal <= 1e-12) break;
    const nextDAv = weightedSum / weightTotal;
    if (Math.abs(nextDAv - dAv) < ECON_CONVERGENCE_TOL) {
      dAv = nextDAv;
      break;
    }
    dAv = nextDAv;
  }

  return dAv;
}

interface AdaptiveCutoffResult {
  readonly observed: boolean;
  readonly maxLength: number;
  readonly undirectedBondCount: number;
  readonly dMin: number;
}

function computeAdaptiveCutoffForPair(
  structure: StructureState,
  neighborLists: readonly (readonly PeriodicAtomNeighbor[])[],
  elementA: string,
  elementB: string,
  classification: PairClassification,
): AdaptiveCutoffResult {
  const { atoms } = structure;
  const isHomo = elementA === elementB;
  const rMaxPhys = classification.rMaxPhys;
  if (rMaxPhys <= DEFAULT_MIN_BOND_LENGTH) {
    return { observed: false, maxLength: 0, undirectedBondCount: 0, dMin: Infinity };
  }

  const allObservedDistances: number[] = [];
  let dMinGlobal = Infinity;
  let d1Max = 0;
  let directedFirstShellCount = 0;

  for (let i = 0; i < atoms.length; i++) {
    if (atoms[i]!.element !== elementA) continue;
    const neighbors = neighborLists[i]!;
    const pairDists: number[] = [];
    for (let k = 0; k < neighbors.length; k++) {
      const n = neighbors[k]!;
      if (n.element === elementB && n.distance >= DEFAULT_MIN_BOND_LENGTH) {
        pairDists.push(n.distance);
      }
    }
    if (pairDists.length === 0) continue;

    // pairDists is already sorted ascending because neighborLists[i] is sorted ascending
    for (let k = 0; k < pairDists.length; k++) {
      allObservedDistances.push(pairDists[k]!);
    }

    const nearest = pairDists[0]!;
    if (nearest < dMinGlobal) {
      dMinGlobal = nearest;
    }
    if (nearest > rMaxPhys) {
      continue;
    }

    const dAv = computeHoppeAverageDistance(pairDists);
    if (dAv <= 0) continue;

    for (let k = 0; k < pairDists.length; k++) {
      const d = pairDists[k]!;
      if (d > rMaxPhys) break;
      const ratio = d / dAv;
      const exponent = Math.max(-50, 1 - ratio * ratio * ratio * ratio * ratio * ratio);
      const w = Math.exp(exponent);
      if (k === 0 || w >= ECON_WEIGHT_THRESHOLD) {
        if (d > d1Max) {
          d1Max = d;
        }
        directedFirstShellCount += 1;
      }
    }
  }

  if (directedFirstShellCount === 0 || !Number.isFinite(dMinGlobal)) {
    return { observed: false, maxLength: 0, undirectedBondCount: 0, dMin: Infinity };
  }

  if (
    classification.requireShortCovalent &&
    dMinGlobal > classification.shortCovalentCap
  ) {
    return { observed: false, maxLength: 0, undirectedBondCount: 0, dMin: dMinGlobal };
  }

  // Locate minimum second-shell distance strictly beyond the global first shell
  let d2Min: number | null = null;
  const secondShellThreshold = d1Max + 0.05;
  for (let k = 0; k < allObservedDistances.length; k++) {
    const d = allObservedDistances[k]!;
    if (d > secondShellThreshold && (d2Min === null || d < d2Min)) {
      d2Min = d;
    }
  }

  // Tier 3 adaptive shell cutoff with second-shell midpoint upper-bound clamping:
  // 1. base = max(d1Max * 1.08, d1Max + 0.15)
  // 2. clamped = d2Min !== null ? min(base, 0.5 * (d1Max + d2Min)) : base
  // 3. maxLength = min(rMaxPhys, clamped)
  const base = Math.max(d1Max * 1.08, d1Max + 0.15);
  const clamped = d2Min !== null ? Math.min(base, 0.5 * (d1Max + d2Min)) : base;
  const bounded = Math.min(rMaxPhys, clamped);
  const minKeep = Math.min(rMaxPhys, Math.ceil((d1Max + 1e-4) * 100) / 100);
  const maxLength = round2(Math.max(minKeep, bounded));

  const undirectedBondCount = isHomo
    ? Math.max(1, Math.round(directedFirstShellCount / 2))
    : directedFirstShellCount;

  return {
    observed: maxLength > DEFAULT_MIN_BOND_LENGTH,
    maxLength,
    undirectedBondCount,
    dMin: dMinGlobal,
  };
}

/**
 * Determine whether every hydrogen atom in the structure already has a shorter
 * non-hydrogen covalent bond (satisfying H max coordination = 1), used to suppress
 * intramolecular H-H contacts in water or organic cations.
 */
function areHydrogensSatisfiedByHeteroBonds(
  structure: StructureState,
  neighborLists: readonly (readonly PeriodicAtomNeighbor[])[],
  hhMinDist: number,
): boolean {
  const { atoms } = structure;
  let hasHydrogen = false;
  for (let i = 0; i < atoms.length; i++) {
    if (!isHydrogen(atoms[i]!.element)) continue;
    hasHydrogen = true;
    const neighbors = neighborLists[i]!;
    let hasShorterNonH = false;
    for (let k = 0; k < neighbors.length; k++) {
      const n = neighbors[k]!;
      if (isHydrogen(n.element)) continue;
      const maxHBond =
        getCorderoCovalentRadius('H') + getCorderoCovalentRadius(n.element) + 0.35;
      if (n.distance <= maxHBond && n.distance < hhMinDist) {
        hasShorterNonH = true;
        break;
      }
    }
    if (!hasShorterNonH) {
      return false;
    }
  }
  return hasHydrogen;
}

/**
 * Three-tier hybrid automatic bond detection engine.
 *
 * Returns directional `BondSpec[]` rules sorted with enabled primary framework bonds
 * first (descending by observed bond frequency in the unit cell, then canonical id),
 * followed by disabled secondary rules (e.g. A-X pairs in multinary perovskites).
 */
export function detectBondSpecs(structure: StructureState): BondSpec[] {
  if (structure.atoms.length < 2) {
    return [];
  }

  const ctx = analyzeComposition(structure);
  const { uniqueElements } = ctx;

  interface CandidatePair {
    readonly id: string;
    readonly elementA: string;
    readonly elementB: string;
    readonly classification: PairClassification;
  }

  const candidates: CandidatePair[] = [];
  let maxScanRadius = 0;

  for (let i = 0; i < uniqueElements.length; i++) {
    const el1 = uniqueElements[i]!;
    for (let j = i; j < uniqueElements.length; j++) {
      const el2 = uniqueElements[j]!;
      const [elementA, elementB] = orderBondPairElements(el1, el2);
      const classification = classifyElementPair(elementA, elementB, ctx);
      if (!classification.include || classification.rMaxPhys <= DEFAULT_MIN_BOND_LENGTH) {
        continue;
      }
      const pairScan = Math.max(classification.rMaxPhys * 1.45, classification.rMaxPhys + 1.5);
      if (pairScan > maxScanRadius) {
        maxScanRadius = pairScan;
      }
      candidates.push({
        id: canonicalPairId(elementA, elementB),
        elementA,
        elementB,
        classification,
      });
    }
  }

  if (candidates.length === 0 || maxScanRadius <= DEFAULT_MIN_BOND_LENGTH) {
    return [];
  }

  const neighborLists = findAllPeriodicNeighbors(
    structure,
    maxScanRadius,
    DEFAULT_MIN_BOND_LENGTH,
    MAX_SHELL_HALF_WIDTH,
  );

  interface ScoredSpec {
    readonly spec: BondSpec;
    readonly frequency: number;
  }

  const scored: ScoredSpec[] = [];

  for (const cand of candidates) {
    const result = computeAdaptiveCutoffForPair(
      structure,
      neighborLists,
      cand.elementA,
      cand.elementB,
      cand.classification,
    );
    if (!result.observed) continue;

    // Suppress H-H if every hydrogen is already valence-saturated (CN=1) by a shorter H-X bond
    if (
      isHydrogen(cand.elementA) &&
      isHydrogen(cand.elementB) &&
      !ctx.isElemental &&
      areHydrogensSatisfiedByHeteroBonds(structure, neighborLists, result.dMin)
    ) {
      continue;
    }

    scored.push({
      spec: {
        id: cand.id,
        elementA: cand.elementA,
        elementB: cand.elementB,
        minLength: DEFAULT_MIN_BOND_LENGTH,
        maxLength: result.maxLength,
        enabled: cand.classification.defaultEnabled,
        style: 'solid',
      },
      frequency: result.undirectedBondCount,
    });
  }

  scored.sort((a, b) => {
    if (a.spec.enabled !== b.spec.enabled) {
      return a.spec.enabled ? -1 : 1;
    }
    if (a.frequency !== b.frequency) {
      return b.frequency - a.frequency;
    }
    return a.spec.id.localeCompare(b.spec.id);
  });

  return scored.map((entry) => entry.spec);
}

/**
 * Create a calibrated default `BondSpec` for a user-specified element pair,
 * ordering `elementA` (lower electronegativity center) and `elementB` (higher
 * electronegativity ligand) and adapting `maxLength` to the structure when
 * distances are present within physical guardrails.
 */
export function createDefaultBondSpecForPair(
  structure: StructureState,
  rawElementA: string,
  rawElementB: string,
): BondSpec {
  const [elementA, elementB] = orderBondPairElements(rawElementA.trim(), rawElementB.trim());
  const id = canonicalPairId(elementA, elementB);
  const ctx = analyzeComposition(structure);
  const baseClassification = classifyElementPair(elementA, elementB, ctx);

  const rCovSum = getCorderoCovalentRadius(elementA) + getCorderoCovalentRadius(elementB);
  const rIonSum = getShannonIonicSum(elementA, elementB, ctx.isMultinaryFramework);
  const fallbackPhysCap =
    isHydrogen(elementA) || isHydrogen(elementB)
      ? round2(rCovSum + 0.35)
      : round2(Math.max(1.28 * rCovSum, rIonSum !== undefined ? 1.22 * rIonSum : 0));

  const effectivePhysCap = Math.max(
    baseClassification.rMaxPhys > DEFAULT_MIN_BOND_LENGTH
      ? baseClassification.rMaxPhys
      : fallbackPhysCap,
    DEFAULT_MIN_BOND_LENGTH + 0.2,
  );

  const manualClassification: PairClassification = {
    include: true,
    defaultEnabled: true,
    rMaxPhys: effectivePhysCap,
    requireShortCovalent: false,
    shortCovalentCap: 0,
  };

  let maxLength = round2(
    Math.min(
      effectivePhysCap,
      Math.max(rCovSum * 1.15, rIonSum !== undefined ? rIonSum * 1.08 : 0),
    ),
  );

  if (structure.atoms.length >= 2) {
    const scanRadius = Math.max(effectivePhysCap * 1.45, effectivePhysCap + 1.5);
    const neighborLists = findAllPeriodicNeighbors(
      structure,
      scanRadius,
      DEFAULT_MIN_BOND_LENGTH,
      MAX_SHELL_HALF_WIDTH,
    );
    const adaptive = computeAdaptiveCutoffForPair(
      structure,
      neighborLists,
      elementA,
      elementB,
      manualClassification,
    );
    if (adaptive.observed && adaptive.maxLength > DEFAULT_MIN_BOND_LENGTH) {
      maxLength = adaptive.maxLength;
    }
  }

  return {
    id,
    elementA,
    elementB,
    minLength: DEFAULT_MIN_BOND_LENGTH,
    maxLength: Math.max(DEFAULT_MIN_BOND_LENGTH + 0.1, maxLength),
    enabled: true,
    style: 'solid',
  };
}

/**
 * Look up a suggested maximum bond length (Angstroms) for `(centerElement, ligandElement)`
 * from an existing `BondSpec[]` list (preferring enabled specs when present).
 */
export function getSuggestedMaxLengthFromBondSpecs(
  bondSpecs: readonly BondSpec[] | undefined,
  centerElement: string,
  ligandElement: string,
): number | undefined {
  if (!bondSpecs || bondSpecs.length === 0) {
    return undefined;
  }
  const targetId = canonicalPairId(centerElement, ligandElement);
  let fallbackMatch: BondSpec | undefined;

  for (const spec of bondSpecs) {
    const specId = canonicalPairId(spec.elementA, spec.elementB);
    if (specId !== targetId && spec.id !== targetId) continue;
    if (!Number.isFinite(spec.maxLength) || spec.maxLength <= 0) continue;
    if (spec.enabled) {
      return spec.maxLength;
    }
    if (fallbackMatch === undefined) {
      fallbackMatch = spec;
    }
  }

  return fallbackMatch?.maxLength;
}
