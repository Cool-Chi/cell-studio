/**
 * Pure TypeScript deterministic surface slab builder engine.
 *
 * Pipeline:
 * 1. Validate & reduce (h, k, l) by gcd(|h|, |k|, |l|).
 * 2. Compute primitive in-plane integer basis (u1, u2) with h · u1 = h · u2 = 0.
 * 3. Apply 2D Gauss lattice reduction in Cartesian space (gamma' ∈ [60°, 120°]).
 * 4. Solve Bezout equation h · u3 = 1 via Extended GCD, enforce det(P) > 0, and optionally
 *    minimize in-plane projection of u3·A (orthogonalizeC).
 * 5. Build 1-layer oriented supercell via M1 `makeSupercell`, rigidly rotate via SO(3) so
 *    a1' ∥ +x, a2' ∈ xy-plane, and surface normal ∥ +z.
 * 6. Detect distinct interlayer termination cuts (`detectSlabTerminations`).
 * 7. Apply terminationShift, stack N layers, add strictly orthogonal c_final = [0, 0, t_slab + vac]
 *    (compatible with VASP IDIPOL = 3), center or apply safety margin min(1.0, vac/2),
 *    and apply bottom-layer Selective dynamics via M1 `setSelectiveDynamics`.
 *
 * Architecture invariant: zero Three.js, React, DOM, Node.js, or WASM dependencies;
 * depends exclusively on read-only M1 `../core`.
 */
import {
  StructureOperationError,
  cartToFrac,
  det3,
  dot3,
  fracToCart,
  inv3,
  makeSupercell,
  mulMat3,
  norm3,
  setSelectiveDynamics,
  transpose3,
  vecMat3,
  wrapFrac,
  type Mat3,
  type StructureState,
  type Vec3,
} from '../core';

export type SlabFixBottomMode = 'none' | 'layers-fraction' | 'thickness-angstrom';

export interface SlabTerminationCandidate {
  readonly index: number;
  /** Fractional shift in [0, 1) located at the midpoint of the interlayer gap. */
  readonly shift: number;
  /** Unique sorted element symbols exposed on the top surface layer after this cut. */
  readonly topLayerElements: readonly string[];
  /** Interlayer gap width at this cut in Å. */
  readonly gapAngstrom: number;
}

export interface SlabBuildParams {
  readonly hkl: readonly [number, number, number];
  /** Number of repeating surface layers along normal (positive integer, default 3). */
  readonly layers: number;
  /** Total vacuum thickness in Å (default 15.0, may be 0). */
  readonly vacuumAngstrom: number;
  /** Fractional termination shift ∈ [0, 1) (default 0). */
  readonly terminationShift: number;
  /** Minimize in-plane projection of out-of-plane vector u3 (default true). */
  readonly orthogonalizeC: boolean;
  /** Center slab at c_final / 2; when false, bottom sits at min(1.0, vacuum / 2) Å. */
  readonly centerSlab: boolean;
  readonly fixBottomMode: SlabFixBottomMode;
  /** Fraction ∈ [0, 1] when 'layers-fraction'; thickness in Å when 'thickness-angstrom'. */
  readonly fixBottomValue: number;
}

export interface SlabBuildResult {
  readonly structure: StructureState;
  /** 3×3 integer surface basis transformation matrix P (det(P) > 0). */
  readonly transformMatrix: Mat3;
  /** Single-layer interplanar spacing d_hkl (Å). */
  readonly dSpacing: number;
  readonly slabThicknessAngstrom: number;
  readonly totalHeightAngstrom: number;
  readonly surfaceAreaAngstrom2: number;
  readonly fixedAtomCount: number;
}

export interface SlabPreviewEstimate {
  readonly isValid: boolean;
  readonly error?: string;
  readonly transformMatrix?: Mat3;
  readonly dSpacing: number;
  readonly estimatedAtoms: number;
  readonly surfaceAreaAngstrom2: number;
  readonly isHeavy: boolean;
}

export interface SurfaceBasisResult {
  readonly reducedHkl: readonly [number, number, number];
  readonly transformMatrix: Mat3;
  readonly dSpacing: number;
  readonly surfaceAreaAngstrom2: number;
}

const LAYER_CLUSTER_TOL_ANGSTROM = 0.05;
const GAUSS_MAX_ITERATIONS = 128;
const HEAVY_SLAB_ATOM_THRESHOLD = 2000;

const noNegZero = (x: number): number => (x === 0 ? 0 : x);

function cleanNumber(x: number, snapZeroTol = 0): number {
  if (snapZeroTol > 0 && Math.abs(x) < snapZeroTol) return 0;
  return noNegZero(x);
}

function cleanVec3(v: Vec3, snapZeroTol = 0): Vec3 {
  return [
    cleanNumber(v[0], snapZeroTol),
    cleanNumber(v[1], snapZeroTol),
    cleanNumber(v[2], snapZeroTol),
  ];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function wrapScalar(x: number, eps = 1e-9): number {
  let y = x - Math.floor(x);
  if (y >= 1 - eps || Math.abs(y) < eps) {
    y = 0;
  }
  return noNegZero(y);
}

function gcd2(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const r = x % y;
    x = y;
    y = r;
  }
  return x;
}

/**
 * Extended Euclidean algorithm returning `{ g, x, y }` with `a*x + b*y = g >= 0`.
 */
function egcd(a: number, b: number): { readonly g: number; readonly x: number; readonly y: number } {
  if (a === 0 && b === 0) {
    return { g: 0, x: 0, y: 0 };
  }
  let oldR = Math.abs(a);
  let r = Math.abs(b);
  let oldS = 1;
  let s = 0;
  let oldT = 0;
  let t = 1;

  while (r !== 0) {
    const q = Math.trunc(oldR / r);
    const nextR = oldR - q * r;
    oldR = r;
    r = nextR;

    const nextS = oldS - q * s;
    oldS = s;
    s = nextS;

    const nextT = oldT - q * t;
    oldT = t;
    t = nextT;
  }

  return {
    g: oldR,
    x: noNegZero(a < 0 ? -oldS : oldS),
    y: noNegZero(b < 0 ? -oldT : oldT),
  };
}

function validateAndReduceHkl(
  hkl: readonly [number, number, number],
): readonly [number, number, number] {
  const [h, k, l] = hkl;
  if (!Number.isInteger(h) || !Number.isInteger(k) || !Number.isInteger(l)) {
    throw new StructureOperationError(
      'INVALID_ARGUMENT',
      `Miller indices must be integers, got (${h}, ${k}, ${l})`,
    );
  }
  if (h === 0 && k === 0 && l === 0) {
    throw new StructureOperationError(
      'INVALID_ARGUMENT',
      'Miller indices (h, k, l) cannot all be zero',
    );
  }
  const g = gcd2(gcd2(h, k), l);
  return [noNegZero(h / g), noNegZero(k / g), noNegZero(l / g)];
}

/**
 * Compute primitive in-plane integer basis (u1, u2) orthogonal to coprime (h, k, l),
 * apply 2D Gauss lattice reduction, solve Bezout out-of-plane vector u3 (h · u3 = 1),
 * enforce det(P) > 0, and optionally minimize in-plane projection of u3·A.
 */
export function computeSurfaceBasis(
  lattice: Mat3,
  hkl: readonly [number, number, number],
  orthogonalizeC = true,
): SurfaceBasisResult {
  const [hp, kp, lp] = validateAndReduceHkl(hkl);

  // Validate non-singular lattice & compute d_hkl
  const invA = inv3(lattice);
  const gVec = vecMat3([hp, kp, lp], transpose3(invA));
  const gNorm = norm3(gVec);
  if (!Number.isFinite(gNorm) || gNorm <= 1e-12) {
    throw new StructureOperationError('SINGULAR_MATRIX', 'Lattice is singular');
  }
  const dSpacing = 1 / gNorm;

  // Step 2: Primitive in-plane integer basis (u1, u2) satisfying h'·u1 = h'·u2 = 0
  let u1: [number, number, number];
  let u2: [number, number, number];

  const nonZeroCount = (hp !== 0 ? 1 : 0) + (kp !== 0 ? 1 : 0) + (lp !== 0 ? 1 : 0);
  if (nonZeroCount === 1) {
    if (hp !== 0) {
      u1 = [0, 1, 0];
      u2 = [0, 0, 1];
    } else if (kp !== 0) {
      u1 = [0, 0, 1];
      u2 = [1, 0, 0];
    } else {
      u1 = [1, 0, 0];
      u2 = [0, 1, 0];
    }
  } else if (nonZeroCount === 2) {
    if (lp === 0) {
      u1 = [-kp, hp, 0];
      u2 = [0, 0, 1];
    } else if (kp === 0) {
      u1 = [lp, 0, -hp];
      u2 = [0, 1, 0];
    } else {
      u1 = [0, -lp, kp];
      u2 = [1, 0, 0];
    }
  } else {
    const { g: g12, x: p, y: q } = egcd(hp, kp);
    u1 = [-kp / g12, hp / g12, 0];
    u2 = [-p * lp, -q * lp, g12];
  }

  // Step 3: 2D Gauss lattice reduction in Cartesian space
  let v1 = vecMat3(u1, lattice);
  let v2 = vecMat3(u2, lattice);
  for (let iter = 0; iter < GAUSS_MAX_ITERATIONS; iter++) {
    const n1Sq = dot3(v1, v1);
    const n2Sq = dot3(v2, v2);
    if (n2Sq < n1Sq - 1e-12) {
      const tmpU = u1;
      u1 = u2;
      u2 = tmpU;
      const tmpV = v1;
      v1 = v2;
      v2 = tmpV;
    }
    const denom = dot3(v1, v1);
    if (denom <= 1e-18) break;
    const m = Math.round(dot3(v1, v2) / denom);
    if (m === 0) break;
    u2 = [u2[0] - m * u1[0], u2[1] - m * u1[1], u2[2] - m * u1[2]];
    v2 = vecMat3(u2, lattice);
  }

  // Step 4: Bezout out-of-plane integer vector u3 satisfying h'·u3 = 1
  const { g: g12, x: p, y: q } = egcd(hp, kp);
  const { x: r, y: s } = egcd(g12, lp);
  let u3: [number, number, number] = [r * p, r * q, s];

  // Enforce right-handed det(P) > 0 by swapping u1 <-> u2 if needed
  let P: Mat3 = [u1, u2, u3];
  if (det3(P) < 0) {
    const tmpU = u1;
    u1 = u2;
    u2 = tmpU;
    const tmpV = v1;
    v1 = v2;
    v2 = tmpV;
    P = [u1, u2, u3];
  }

  // Optional c-axis horizontal projection minimization preserving h'·u3 = 1 and det(P)
  if (orthogonalizeC) {
    const v3 = vecMat3(u3, lattice);
    const g11 = dot3(v1, v1);
    const g12Dot = dot3(v1, v2);
    const g22 = dot3(v2, v2);
    const detG = g11 * g22 - g12Dot * g12Dot;

    if (detG > 1e-15) {
      const rhs1 = -dot3(v1, v3);
      const rhs2 = -dot3(v2, v3);
      const c1 = (rhs1 * g22 - rhs2 * g12Dot) / detG;
      const c2 = (g11 * rhs2 - g12Dot * rhs1) / detG;
      const baseM1 = Math.round(c1);
      const baseM2 = Math.round(c2);

      let bestM1 = 0;
      let bestM2 = 0;
      let bestLenSq = dot3(v3, v3);

      for (let d1 = -1; d1 <= 1; d1++) {
        for (let d2 = -1; d2 <= 1; d2++) {
          const m1 = baseM1 + d1;
          const m2 = baseM2 + d2;
          const candV: Vec3 = [
            v3[0] + m1 * v1[0] + m2 * v2[0],
            v3[1] + m1 * v1[1] + m2 * v2[1],
            v3[2] + m1 * v1[2] + m2 * v2[2],
          ];
          const lenSq = dot3(candV, candV);
          if (lenSq < bestLenSq - 1e-12) {
            bestLenSq = lenSq;
            bestM1 = m1;
            bestM2 = m2;
          }
        }
      }

      if (bestM1 !== 0 || bestM2 !== 0) {
        u3 = [
          u3[0] + bestM1 * u1[0] + bestM2 * u2[0],
          u3[1] + bestM1 * u1[1] + bestM2 * u2[1],
          u3[2] + bestM1 * u1[2] + bestM2 * u2[2],
        ];
        P = [u1, u2, u3];
      }
    }
  }

  const cleanP: Mat3 = [cleanVec3(P[0]), cleanVec3(P[1]), cleanVec3(P[2])];
  const surfaceAreaAngstrom2 = norm3(cross3(v1, v2));

  return {
    reducedHkl: [hp, kp, lp],
    transformMatrix: cleanP,
    dSpacing,
    surfaceAreaAngstrom2,
  };
}

interface OrientedSingleLayer {
  readonly structure: StructureState;
  readonly basis: SurfaceBasisResult;
}

/**
 * Build the 1-layer oriented supercell via M1 `makeSupercell` and apply an exact SO(3)
 * rigid rotation so a1' ∥ +x, a2' ∈ xy-plane, and surface normal (a1' × a2') ∥ +z.
 */
function buildOrientedSingleLayer(
  state: StructureState,
  hkl: readonly [number, number, number],
  orthogonalizeC: boolean,
): OrientedSingleLayer {
  if (state.atoms.length === 0) {
    throw new StructureOperationError(
      'INVALID_ARGUMENT',
      'Cannot build a slab from an empty structure',
    );
  }

  const basis = computeSurfaceBasis(state.lattice, hkl, orthogonalizeC);
  const oriented = makeSupercell(state, basis.transformMatrix);

  const [a1, a2] = oriented.lattice;
  const n1 = norm3(a1);
  if (n1 <= 1e-12) {
    throw new StructureOperationError('SINGULAR_MATRIX', 'Surface vector a1 is degenerate');
  }
  const e1: Vec3 = [a1[0] / n1, a1[1] / n1, a1[2] / n1];

  const rawNormal = cross3(a1, a2);
  const n3 = norm3(rawNormal);
  if (n3 <= 1e-12) {
    throw new StructureOperationError('SINGULAR_MATRIX', 'Surface normal vector is degenerate');
  }
  const e3: Vec3 = [rawNormal[0] / n3, rawNormal[1] / n3, rawNormal[2] / n3];
  const e2 = cross3(e3, e1);

  // R ∈ SO(3) has rows [e1, e2, e3], det(R) = +1; A_rot = A' · R^T
  const R: Mat3 = [e1, e2, e3];
  const rotRaw = mulMat3(oriented.lattice, transpose3(R));
  const rotatedLattice: Mat3 = [
    [cleanNumber(rotRaw[0][0], 1e-12), 0, 0],
    [cleanNumber(rotRaw[1][0], 1e-12), cleanNumber(rotRaw[1][1], 1e-12), 0],
    [
      cleanNumber(rotRaw[2][0], 1e-12),
      cleanNumber(rotRaw[2][1], 1e-12),
      cleanNumber(rotRaw[2][2], 1e-12),
    ],
  ];

  return {
    structure: {
      ...oriented,
      lattice: rotatedLattice,
    },
    basis,
  };
}

/**
 * Detect distinct atomic layers and interlayer gap midpoints in the 1-layer oriented cell
 * to provide candidate `terminationShift` values and exposed top-layer compositions.
 */
export function detectSlabTerminations(
  state: StructureState,
  hkl: readonly [number, number, number],
  orthogonalizeC = true,
): SlabTerminationCandidate[] {
  const { structure } = buildOrientedSingleLayer(state, hkl, orthogonalizeC);
  const cz = Math.abs(structure.lattice[2][2]);
  if (cz <= 1e-12 || structure.atoms.length === 0) {
    return [];
  }

  interface AtomZEntry {
    readonly z: number;
    readonly element: string;
  }

  const entries: AtomZEntry[] = structure.atoms
    .map((atom) => ({
      z: wrapScalar(atom.frac[2]) * cz,
      element: atom.element,
    }))
    .sort((a, b) => a.z - b.z);

  interface LayerCluster {
    minZ: number;
    maxZ: number;
    readonly elements: Set<string>;
  }

  const clusters: LayerCluster[] = [];
  for (const entry of entries) {
    const prev = clusters[clusters.length - 1];
    if (prev && entry.z - prev.maxZ <= LAYER_CLUSTER_TOL_ANGSTROM) {
      prev.maxZ = entry.z;
      prev.elements.add(entry.element);
    } else {
      clusters.push({
        minZ: entry.z,
        maxZ: entry.z,
        elements: new Set([entry.element]),
      });
    }
  }

  // Merge wrap-around boundary cluster if last layer and first layer are within tolerance
  if (clusters.length > 1) {
    const first = clusters[0]!;
    const last = clusters[clusters.length - 1]!;
    const wrapGap = cz - last.maxZ + first.minZ;
    if (wrapGap <= LAYER_CLUSTER_TOL_ANGSTROM) {
      for (const el of last.elements) {
        first.elements.add(el);
      }
      first.minZ = last.minZ - cz;
      clusters.pop();
    }
  }

  if (clusters.length === 0) {
    return [];
  }

  if (clusters.length === 1) {
    const only = clusters[0]!;
    const zMid = only.maxZ + cz * 0.5;
    return [
      {
        index: 0,
        shift: wrapScalar(zMid / cz),
        topLayerElements: Array.from(only.elements).sort(),
        gapAngstrom: noNegZero(cz),
      },
    ];
  }

  const candidates: SlabTerminationCandidate[] = [];
  for (let i = 0; i < clusters.length; i++) {
    const curr = clusters[i]!;
    const next = clusters[(i + 1) % clusters.length]!;
    const isWrapGap = i === clusters.length - 1;
    const gap = isWrapGap ? cz - curr.maxZ + next.minZ : next.minZ - curr.maxZ;
    const zMid = curr.maxZ + gap * 0.5;
    // Shifting f3' = wrap(f3 - shift) places `curr` right below the cut at f3' -> 1^- (exposed top surface)
    candidates.push({
      index: i,
      shift: wrapScalar(zMid / cz),
      topLayerElements: Array.from(curr.elements).sort(),
      gapAngstrom: noNegZero(Math.max(0, gap)),
    });
  }

  return candidates;
}

/**
 * Fast preview estimator for SlabBuilderModal (checks validity, d_hkl, surface area,
 * and > 2000 heavy-slab threshold without allocating huge supercell atom arrays).
 */
export function estimateSlabPreview(
  state: StructureState,
  hkl: readonly [number, number, number],
  layers: number,
  orthogonalizeC = true,
): SlabPreviewEstimate {
  if (!Number.isInteger(layers) || layers < 1) {
    return {
      isValid: false,
      error: 'Layers must be a positive integer (≥ 1).',
      dSpacing: 0,
      estimatedAtoms: 0,
      surfaceAreaAngstrom2: 0,
      isHeavy: false,
    };
  }

  try {
    const basis = computeSurfaceBasis(state.lattice, hkl, orthogonalizeC);
    const mult = Math.round(det3(basis.transformMatrix));
    const estimatedAtoms = state.atoms.length * mult * layers;
    return {
      isValid: true,
      transformMatrix: basis.transformMatrix,
      dSpacing: basis.dSpacing,
      estimatedAtoms,
      surfaceAreaAngstrom2: basis.surfaceAreaAngstrom2,
      isHeavy: estimatedAtoms > HEAVY_SLAB_ATOM_THRESHOLD,
    };
  } catch (err) {
    return {
      isValid: false,
      error: err instanceof Error ? err.message : 'Invalid slab parameters.',
      dSpacing: 0,
      estimatedAtoms: 0,
      surfaceAreaAngstrom2: 0,
      isHeavy: false,
    };
  }
}

function formatHklTag(hkl: readonly [number, number, number]): string {
  const [h, k, l] = hkl;
  const compact =
    h >= 0 && k >= 0 && l >= 0 && h <= 9 && k <= 9 && l <= 9;
  return compact ? `(${h}${k}${l})` : `(${h},${k},${l})`;
}

/**
 * Build a complete surface slab `StructureState` with optional vacuum layer,
 * vertical centering or 1.0 Å safety margin, and bottom-layer Selective dynamics.
 */
export function buildSlab(
  state: StructureState,
  params: SlabBuildParams,
): SlabBuildResult {
  if (!Number.isInteger(params.layers) || params.layers < 1) {
    throw new StructureOperationError(
      'INVALID_ARGUMENT',
      `Slab layers must be a positive integer, got ${params.layers}`,
    );
  }
  if (!Number.isFinite(params.vacuumAngstrom) || params.vacuumAngstrom < 0) {
    throw new StructureOperationError(
      'INVALID_ARGUMENT',
      `Vacuum thickness must be a non-negative finite number, got ${params.vacuumAngstrom}`,
    );
  }
  if (!Number.isFinite(params.terminationShift)) {
    throw new StructureOperationError(
      'INVALID_ARGUMENT',
      `Termination shift must be a finite number, got ${params.terminationShift}`,
    );
  }

  // 1–5. Build 1-layer oriented & +z-aligned cell
  const { structure: singleLayer, basis } = buildOrientedSingleLayer(
    state,
    params.hkl,
    params.orthogonalizeC,
  );

  // 6. Apply termination shift along f3
  const shiftedSingle: StructureState = {
    ...singleLayer,
    atoms: singleLayer.atoms.map((atom) => ({
      ...atom,
      frac: [
        wrapScalar(atom.frac[0]),
        wrapScalar(atom.frac[1]),
        wrapScalar(atom.frac[2] - params.terminationShift),
      ] as Vec3,
    })),
  };

  // 7a. Stack N layers along c via M1 makeSupercell
  const stacked =
    params.layers > 1
      ? makeSupercell(shiftedSingle, [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, params.layers],
        ])
      : shiftedSingle;

  // 7b. Compute real Cartesian positions (with f3 normalized into [0, 1))
  const cartPositions: Vec3[] = stacked.atoms.map((atom) => {
    const normFrac: Vec3 = [
      wrapScalar(atom.frac[0]),
      wrapScalar(atom.frac[1]),
      wrapScalar(atom.frac[2]),
    ];
    return fracToCart(normFrac, stacked.lattice);
  });

  let zMin = Infinity;
  let zMax = -Infinity;
  for (const pos of cartPositions) {
    if (pos[2] < zMin) zMin = pos[2];
    if (pos[2] > zMax) zMax = pos[2];
  }
  const slabThicknessAngstrom = Math.max(0, zMax - zMin);

  // 7c. Build strictly orthogonal c_final = [0, 0, totalHeight] (VASP IDIPOL=3 compatible)
  let totalHeightAngstrom = slabThicknessAngstrom + params.vacuumAngstrom;
  if (params.vacuumAngstrom === 0 && slabThicknessAngstrom < 1e-6) {
    totalHeightAngstrom = Math.abs(stacked.lattice[2][2]);
  }
  if (!Number.isFinite(totalHeightAngstrom) || totalHeightAngstrom <= 1e-9) {
    throw new StructureOperationError(
      'SINGULAR_MATRIX',
      'Resulting slab cell height is degenerate',
    );
  }

  let a1Final = stacked.lattice[0];
  let a2Final = stacked.lattice[1];
  const a3Final: Vec3 = [0, 0, cleanNumber(totalHeightAngstrom)];
  let finalLattice: Mat3 = [a1Final, a2Final, a3Final];

  // Guarantee final slab lattice is strictly right-handed (det > 0)
  if (det3(finalLattice) < 0) {
    const tmp = a1Final;
    a1Final = a2Final;
    a2Final = tmp;
    finalLattice = [a1Final, a2Final, a3Final];
  }

  // 7d. Vertical positioning (centered vs bottom safety margin min(1.0, vacuum / 2))
  const dz = params.centerSlab
    ? totalHeightAngstrom * 0.5 - (zMin + zMax) * 0.5
    : Math.min(1.0, params.vacuumAngstrom * 0.5) - zMin;

  // 7e. Convert back to fractional coordinates (wrapping horizontal f1, f2 cleanly)
  const finalAtoms = stacked.atoms.map((atom, i) => {
    const pos = cartPositions[i]!;
    const shiftedCart: Vec3 = [pos[0], pos[1], pos[2] + dz];
    const rawFrac = cartToFrac(shiftedCart, finalLattice);
    const wrappedXY = wrapFrac([rawFrac[0], rawFrac[1], 0]);
    const fz = cleanNumber(rawFrac[2], 1e-12);
    return {
      id: `a${i + 1}`,
      element: atom.element,
      rawLabel: atom.rawLabel,
      frac: [wrappedXY[0], wrappedXY[1], fz] as Vec3,
    };
  });

  const baseComment = (state.comment || 'Structure').trim();
  const vacLabel = Number(params.vacuumAngstrom.toFixed(2));
  const hklTag = formatHklTag(basis.reducedHkl);
  const slabTag = `[Slab ${hklTag} ${params.layers}-layers vac=${vacLabel}Å]`;
  const nextComment = baseComment.length > 0 ? `${baseComment} ${slabTag}` : slabTag;

  let resultStructure: StructureState = {
    comment: nextComment,
    lattice: finalLattice,
    atoms: finalAtoms,
    hasSelectiveDynamics: false,
    originalCoordMode: 'Direct',
    warnings: [],
    ...(state.sourceSpeciesOrder !== undefined
      ? { sourceSpeciesOrder: [...state.sourceSpeciesOrder] }
      : {}),
  };

  // 7f. Bottom-layer Selective dynamics fixing via M1 setSelectiveDynamics
  let fixedAtomCount = 0;
  let fixCutoff: number | null = null;
  if (params.fixBottomMode === 'layers-fraction') {
    const frac = Number.isFinite(params.fixBottomValue)
      ? Math.max(0, Math.min(1, params.fixBottomValue))
      : 0;
    if (frac > 0) {
      fixCutoff = slabThicknessAngstrom * frac + 1e-4;
    }
  } else if (params.fixBottomMode === 'thickness-angstrom') {
    const thick = Number.isFinite(params.fixBottomValue)
      ? Math.max(0, params.fixBottomValue)
      : 0;
    if (thick > 0) {
      fixCutoff = thick + 1e-4;
    }
  }

  if (fixCutoff !== null) {
    const fixedIndices: number[] = [];
    const freeIndices: number[] = [];
    for (let i = 0; i < cartPositions.length; i++) {
      const relZ = cartPositions[i]![2] - zMin;
      if (relZ <= fixCutoff) {
        fixedIndices.push(i);
      } else {
        freeIndices.push(i);
      }
    }
    fixedAtomCount = fixedIndices.length;

    if (fixedIndices.length > 0) {
      resultStructure = setSelectiveDynamics(resultStructure, fixedIndices, {
        x: false,
        y: false,
        z: false,
      });
    }
    if (freeIndices.length > 0) {
      resultStructure = setSelectiveDynamics(resultStructure, freeIndices, {
        x: true,
        y: true,
        z: true,
      });
    }
  }

  return {
    structure: resultStructure,
    transformMatrix: basis.transformMatrix,
    dSpacing: basis.dSpacing,
    slabThicknessAngstrom: noNegZero(slabThicknessAngstrom),
    totalHeightAngstrom: noNegZero(totalHeightAngstrom),
    surfaceAreaAngstrom2: noNegZero(basis.surfaceAreaAngstrom2),
    fixedAtomCount,
  };
}
