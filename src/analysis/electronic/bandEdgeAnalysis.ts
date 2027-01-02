/**
 * Pure headless band-edge analysis engine for VASP electronic band structures.
 *
 * Provides:
 * - `resolveActiveSpinGap`: unified active spin-channel gap selection
 * - `computeCarrierEffectiveMass`: parabolic carrier effective mass (m_e*, m_h*)
 *   with duplicate-vertex/discontinuity/turn branch isolation and scaled 3x3 OLS
 * - `computeBandEdgeOrbitalCharacter`: three-tier VBM/CBM orbital attribution
 *   with degenerate-band averaging and zero-copy unfolded PROCAR lookup
 * - `analyzeBandEdges`: coordinated entry point for active gap pairs
 *
 * Pure headless layer: zero React, Three.js, DOM, Node, Worker, or WASM dependencies.
 */
import {
  getBandValueIndex,
  getOrbitalShell,
  getProjectedWeightIndex,
  type BandExtremum,
  type BandGapPair,
  type BandGapResult,
  type BandStructureData,
  type KPathTick,
  type OrbitalShell,
  type ProjectedBandData,
  type SpinGapInfo,
} from './types';
import type { UnfoldedBandData } from './unfolding/types';

/**
 * CODATA 2018/2022 value of hbar^2 / m_e in eV * Angstrom^2.
 * Independently defined for effective-mass physics; must NOT be mixed with VASP_HSQDTM.
 */
export const HBAR_SQ_OVER_ME_EV_A2 = 7.619964231073853;

/** Minimum sample count required for a 3-parameter quadratic OLS fit. */
export const MIN_FIT_POINTS = 3;

/** Default number of k-points used per effective-mass fitting window. */
export const DEFAULT_FIT_POINTS = 5;

/** Default maximum |dk| radius (1/Angstrom) from extremum for parabolic fitting. */
export const MAX_DELTA_K = 0.15;

/** Default energy degeneracy tolerance (eV) at the band-edge k-point. */
export const DEFAULT_BAND_EDGE_DEGENERACY_TOL_EV = 1e-3;

/** Minimum fractional orbital contribution retained before renormalization. */
export const DEFAULT_ORBITAL_NOISE_THRESHOLD = 1e-4;

/** Minimum |a| curvature (eV * Angstrom^2) below which a band is classified as flat. */
export const CURVATURE_FLAT_THRESHOLD = 1e-4;

const ZERO_STEP_TOL = 1e-7;
const DIRECTION_DOT_TOL = 1e-6;
const TICK_MATCH_TOL = 1e-4;
const DEFAULT_MIN_SPECTRAL_WEIGHT = 0.05;
const QUALITY_GOOD_R2 = 0.99;
const QUALITY_FAIR_R2 = 0.95;

export type BandEdgeSpinDisplay = 'both' | 'up' | 'down';

/** Alias kept aligned with SpinGapInfo for Phase 2 hook/UI consumers. */
export type SpinChannelBandGap = SpinGapInfo;

export type CarrierKind = 'electron' | 'hole';

export type FitQualityTier = 'good' | 'fair' | 'poor';

export type EffectiveMassBranchSide = 'left' | 'right' | 'symmetric';

export type EffectiveMassStatus =
  | 'ok'
  | 'metallic'
  | 'no-extremum'
  | 'uncorrected-k-axis'
  | 'unfolded-unsupported'
  | 'insufficient-points'
  | 'flat-band'
  | 'invalid-curvature';

export type OrbitalCharacterStatus =
  | 'ok'
  | 'no-procar'
  | 'procar-mismatch'
  | 'spin-channel-missing'
  | 'zero-weight'
  | 'no-extremum';

export type OrbitalAggregationMode = 'degenerate-group' | 'single-band';

export type PhysicalOrbitalShell = Exclude<OrbitalShell, 'tot'>;

export interface ParabolicBandFit {
  readonly bandIndex: number;
  readonly status: 'ok' | 'insufficient-points' | 'flat-band' | 'invalid-curvature';
  /** Carrier effective mass ratio m* / m_0 (positive for both electrons and holes), or null when invalid. */
  readonly massRatio: number | null;
  /** Quadratic coefficient a in E(dk) = c + b*dk + a*dk^2 (eV * Angstrom^2). */
  readonly curvatureEvA2: number;
  /** Linear coefficient b in E(dk) = c + b*dk + a*dk^2 (eV * Angstrom). */
  readonly linearSlopeEvA: number;
  /** Constant term c in E(dk) = c + b*dk + a*dk^2 (eV). */
  readonly interceptEv: number;
  /** Coefficient of determination R^2 in [0, 1]. */
  readonly rSquared: number;
  /** Root-mean-square residual of the quadratic fit (eV). */
  readonly rmseEv: number;
  /** Fitted parabola vertex offset dk_vertex = -b / (2a) relative to extremum kDist (1/Angstrom). */
  readonly dkVertex: number;
  /** Number of k-points used in the OLS fit. */
  readonly fitPointCount: number;
  /** Maximum |dk| span of the fitted window (1/Angstrom). */
  readonly deltaKMax: number;
  /** Goodness-of-fit tier ('good' >= 0.99, 'fair' >= 0.95, 'poor' < 0.95). */
  readonly quality: FitQualityTier;
}

export interface EffectiveMassBranchResult extends ParabolicBandFit {
  readonly side: EffectiveMassBranchSide;
  /** Human-readable ASCII direction label (e.g. 'R -> M', 'R -> Γ', 'Γ <-> X'). */
  readonly directionLabel: string;
  /** K-point indices participating in this branch fit (sorted by signed dk). */
  readonly sampleKIndices: readonly number[];
  /** Individual parabolic fits for every degenerate band at (kIndex, spin) over this branch window. */
  readonly degenerateBandFits: readonly ParabolicBandFit[];
}

export interface CarrierEffectiveMassResult {
  readonly carrier: CarrierKind;
  readonly status: EffectiveMassStatus;
  readonly extremum: BandExtremum | null;
  readonly spin: 'up' | 'down' | null;
  readonly degenerateBandCount: number;
  readonly degenerateBandIndices: readonly number[];
  readonly branches: readonly EffectiveMassBranchResult[];
}

export interface CarrierEffectiveMassOptions {
  /** Target number of points per fitting window (minimum 3, default 5). */
  readonly fitPoints?: number;
  /** Maximum |dk| fitting radius in 1/Angstrom (default 0.15). */
  readonly maxDeltaK?: number;
  /** Degeneracy energy tolerance at extremum k-point in eV (default 1e-3). */
  readonly degeneracyTolerance?: number;
  /** Marks active band gap as metallic so the result returns status: 'metallic'. */
  readonly isMetal?: boolean;
  /** Marks unfolded band view active so the result returns status: 'unfolded-unsupported'. */
  readonly isUnfolded?: boolean;
}

export interface SpeciesContributionItem {
  readonly species: string;
  readonly fraction: number;
  readonly percent: number;
  readonly rawWeight: number;
}

export interface SpeciesShellContributionItem {
  readonly species: string;
  readonly shell: PhysicalOrbitalShell;
  readonly label: string;
  readonly fraction: number;
  readonly percent: number;
  readonly rawWeight: number;
}

export interface SpeciesOrbitalContributionItem {
  readonly species: string;
  readonly shell: PhysicalOrbitalShell;
  readonly orbital: string;
  readonly label: string;
  readonly fraction: number;
  readonly percent: number;
  readonly rawWeight: number;
}

export interface BandEdgeOrbitalCharacterResult {
  readonly status: OrbitalCharacterStatus;
  readonly extremum: BandExtremum | null;
  readonly spin: 'up' | 'down' | null;
  readonly aggregation: OrbitalAggregationMode;
  readonly lorbit: 10 | 11 | null;
  readonly bandIndices: readonly number[];
  readonly degenerateBandCount: number;
  readonly totalProjectedWeight: number;
  readonly bySpecies: readonly SpeciesContributionItem[];
  readonly bySpeciesShell: readonly SpeciesShellContributionItem[];
  readonly bySpeciesOrbital: readonly SpeciesOrbitalContributionItem[];
}

export interface BandEdgeOrbitalOptions {
  /** Aggregation strategy across degenerate bands at extremum k-point (default 'degenerate-group'). */
  readonly aggregation?: OrbitalAggregationMode;
  /** Energy tolerance (eV) for degenerate band grouping (default 1e-3). */
  readonly degeneracyTolerance?: number;
  /** Minimum fractional contribution retained prior to 100% renormalization (default 1e-4). */
  readonly noiseThreshold?: number;
  /** Optional unfolded band dataset enabling zero-copy primToSuperKIndex PROCAR lookup. */
  readonly unfoldedBand?: UnfoldedBandData | null;
  /** Minimum spectral weight P in unfolded mode (default 0.05). */
  readonly minSpectralWeight?: number;
}

export interface BandEdgeAnalysisInput {
  readonly bandData: BandStructureData | null;
  readonly bandGap: BandGapResult | null;
  readonly projectedBand?: ProjectedBandData | null;
  readonly unfoldedBand?: UnfoldedBandData | null;
  readonly showUnfolded?: boolean;
  readonly spinDisplay?: BandEdgeSpinDisplay;
  readonly activeGapPairIndex?: number;
  readonly fitPoints?: number;
  readonly maxDeltaK?: number;
  readonly degeneracyTolerance?: number;
  readonly orbitalAggregation?: OrbitalAggregationMode;
  readonly noiseThreshold?: number;
  readonly minSpectralWeight?: number;
}

export interface BandEdgeAnalysisResult {
  readonly activeSpinGap: SpinGapInfo | null;
  readonly activeGapPair: BandGapPair | null;
  readonly isUnfolded: boolean;
  readonly holeMass: CarrierEffectiveMassResult;
  readonly electronMass: CarrierEffectiveMassResult;
  readonly vbmOrbital: BandEdgeOrbitalCharacterResult;
  readonly cbmOrbital: BandEdgeOrbitalCharacterResult;
}

type Vec3Tuple = readonly [number, number, number];

interface SideScanResult {
  readonly indices: readonly number[];
  readonly unitDir: Vec3Tuple | null;
}

/**
 * Resolve the active spin-channel gap info matching ElectronicControlPanel selection rules.
 * For ISPIN=2, respects 'up' / 'down' / 'both'; for ISPIN=1, always returns overall.
 */
export function resolveActiveSpinGap(
  bandGap: BandGapResult | null,
  spinDisplay: BandEdgeSpinDisplay = 'both',
): SpinGapInfo | null {
  if (!bandGap) return null;
  if (bandGap.spinDown !== null) {
    if (spinDisplay === 'up') return bandGap.spinUp;
    if (spinDisplay === 'down') return bandGap.spinDown;
  }
  return bandGap.overall;
}

function dot3(a: Vec3Tuple, b: Vec3Tuple): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function normalizeFracStep(
  kPointsFrac: Float64Array,
  fromIdx: number,
  toIdx: number,
): Vec3Tuple | null {
  const fromBase = fromIdx * 3;
  const toBase = toIdx * 3;
  const dx = (kPointsFrac[toBase] ?? 0) - (kPointsFrac[fromBase] ?? 0);
  const dy = (kPointsFrac[toBase + 1] ?? 0) - (kPointsFrac[fromBase + 1] ?? 0);
  const dz = (kPointsFrac[toBase + 2] ?? 0) - (kPointsFrac[fromBase + 2] ?? 0);
  const len = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(len) || len <= 1e-12) {
    return null;
  }
  return [dx / len, dy / len, dz / len];
}

function isNonOriginTickDist(
  ticks: readonly KPathTick[],
  dist: number,
  originDist: number,
): boolean {
  if (Math.abs(dist - originDist) <= ZERO_STEP_TOL) return false;
  for (let i = 0; i < ticks.length; i++) {
    const tick = ticks[i]!;
    if (Math.abs(tick.kDist - originDist) <= TICK_MATCH_TOL) continue;
    if (Math.abs(tick.kDist - dist) <= TICK_MATCH_TOL) {
      return true;
    }
  }
  return false;
}

function extractTickSideLabel(
  tick: KPathTick,
  side: 'left-of-break' | 'right-of-break',
): string {
  const raw = tick.label.trim();
  if (!raw.includes('|')) return raw;
  const parts = raw.split('|');
  const chosen = side === 'right-of-break' ? parts[1] : parts[0];
  return (chosen ?? raw).trim() || raw;
}

function resolveOriginLabel(
  bandData: BandStructureData,
  breakSet: ReadonlySet<number>,
  k0: number,
  kDist0: number,
  kLabelHint: string | null,
): string {
  if (kLabelHint && kLabelHint.trim().length > 0) {
    return kLabelHint.trim();
  }
  for (let i = 0; i < bandData.ticks.length; i++) {
    const tick = bandData.ticks[i]!;
    if (Math.abs(tick.kDist - kDist0) <= TICK_MATCH_TOL) {
      return extractTickSideLabel(
        tick,
        breakSet.has(k0) ? 'right-of-break' : 'left-of-break',
      );
    }
  }
  return `k#${k0 + 1}`;
}

function resolveDirectionalTargetLabel(
  bandData: BandStructureData,
  kDist0: number,
  direction: -1 | 1,
  farthestIdx: number,
): string {
  const farthestDist = bandData.kDistances[farthestIdx] ?? kDist0;
  const side: 'left-of-break' | 'right-of-break' =
    direction === 1 ? 'left-of-break' : 'right-of-break';

  // 1. Prefer an exact tick located at the branch's farthest k-point.
  for (let i = 0; i < bandData.ticks.length; i++) {
    const tick = bandData.ticks[i]!;
    if (
      Math.abs(tick.kDist - kDist0) > TICK_MATCH_TOL &&
      Math.abs(tick.kDist - farthestDist) <= TICK_MATCH_TOL
    ) {
      return extractTickSideLabel(tick, side);
    }
  }

  // 2. Otherwise pick the nearest tick strictly in the scan direction.
  let bestTick: KPathTick | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (let i = 0; i < bandData.ticks.length; i++) {
    const tick = bandData.ticks[i]!;
    const delta = direction === 1 ? tick.kDist - kDist0 : kDist0 - tick.kDist;
    if (delta > TICK_MATCH_TOL && delta < bestDelta) {
      bestDelta = delta;
      bestTick = tick;
    }
  }
  if (bestTick) {
    return extractTickSideLabel(bestTick, side);
  }
  return `k#${farthestIdx + 1}`;
}

/**
 * Scan one side (-1 = left, +1 = right) of an extremum along a single collinear segment.
 * Enforces hard segmentBreak isolation, zero-step duplicate skipping without double-weighting,
 * direction-turn termination, and non-origin tick termination.
 */
function scanOneSide(
  bandData: BandStructureData,
  breakSet: ReadonlySet<number>,
  k0: number,
  direction: -1 | 1,
): SideScanResult {
  const { nKpoints, kDistances, kPointsFrac, ticks } = bandData;
  const kDist0 = kDistances[k0] ?? 0;
  const indices: number[] = [];
  let prevIdx = k0;
  let prevDist = kDist0;
  let unitDir: Vec3Tuple | null = null;

  for (let j = k0 + direction; j >= 0 && j < nKpoints; j += direction) {
    // Hard segmentBreak guard MUST precede zero-step duplicate check because
    // computeReciprocalKDistances copies kDistances[i - 1] at a break index.
    if (direction === 1 && breakSet.has(j)) {
      break;
    }
    if (direction === -1 && breakSet.has(j + 1)) {
      break;
    }

    // Stop cleanly once the previous accepted point already reached a non-origin tick.
    if (indices.length > 0 && isNonOriginTickDist(ticks, prevDist, kDist0)) {
      break;
    }

    const distJ = kDistances[j];
    if (distJ === undefined || !Number.isFinite(distJ)) {
      break;
    }

    // Skip zero-step duplicate vertices (never double-weight).
    if (Math.abs(distJ - prevDist) <= ZERO_STEP_TOL) {
      prevIdx = j;
      prevDist = distJ;
      continue;
    }

    const stepDir = normalizeFracStep(kPointsFrac, prevIdx, j);
    if (!stepDir) {
      prevIdx = j;
      prevDist = distJ;
      continue;
    }

    if (unitDir === null) {
      unitDir = stepDir;
    } else if (dot3(unitDir, stepDir) < 1 - DIRECTION_DOT_TOL) {
      break;
    }

    indices.push(j);
    prevIdx = j;
    prevDist = distJ;
  }

  return { indices, unitDir };
}

function selectOneSidedWindow(
  k0: number,
  sideIndices: readonly number[],
  kDistances: Float64Array,
  targetPoints: number,
  maxDeltaK: number,
): number[] {
  const kDist0 = kDistances[k0] ?? 0;
  const needed = Math.max(MIN_FIT_POINTS - 1, targetPoints - 1);
  const withinRadius: number[] = [];
  for (let i = 0; i < sideIndices.length && withinRadius.length < needed; i++) {
    const idx = sideIndices[i]!;
    const dist = Math.abs((kDistances[idx] ?? kDist0) - kDist0);
    if (dist <= maxDeltaK + 1e-12) {
      withinRadius.push(idx);
    } else {
      break;
    }
  }

  let chosen: number[];
  if (1 + withinRadius.length >= MIN_FIT_POINTS) {
    chosen = [k0, ...withinRadius];
  } else {
    // Relax maxDeltaK radius and take nearest MIN_FIT_POINTS points when coarse grid.
    const relaxedCount = Math.min(sideIndices.length, MIN_FIT_POINTS - 1);
    chosen = [k0, ...sideIndices.slice(0, relaxedCount)];
  }

  chosen.sort((a, b) => (kDistances[a] ?? 0) - (kDistances[b] ?? 0));
  return chosen;
}

function selectSymmetricWindow(
  k0: number,
  leftIndices: readonly number[],
  rightIndices: readonly number[],
  kDistances: Float64Array,
  targetPoints: number,
  maxDeltaK: number,
): number[] {
  const kDist0 = kDistances[k0] ?? 0;
  const leftIn: number[] = [];
  for (let i = 0; i < leftIndices.length; i++) {
    const idx = leftIndices[i]!;
    if (Math.abs((kDistances[idx] ?? kDist0) - kDist0) <= maxDeltaK + 1e-12) {
      leftIn.push(idx);
    } else {
      break;
    }
  }
  const rightIn: number[] = [];
  for (let i = 0; i < rightIndices.length; i++) {
    const idx = rightIndices[i]!;
    if (Math.abs((kDistances[idx] ?? kDist0) - kDist0) <= maxDeltaK + 1e-12) {
      rightIn.push(idx);
    } else {
      break;
    }
  }

  const maxSideBudget = Math.max(MIN_FIT_POINTS - 1, targetPoints - 1);
  const halfBudget = Math.floor(maxSideBudget / 2);

  let chosenLeft: number[] = [];
  let chosenRight: number[] = [];

  if (1 + leftIn.length + rightIn.length >= MIN_FIT_POINTS) {
    let takeLeft = Math.min(leftIn.length, halfBudget);
    let takeRight = Math.min(rightIn.length, maxSideBudget - takeLeft);
    // Rebalance unused budget from the shorter side to the longer side.
    if (takeLeft + takeRight < maxSideBudget) {
      const rem = maxSideBudget - (takeLeft + takeRight);
      if (leftIn.length > takeLeft) {
        takeLeft = Math.min(leftIn.length, takeLeft + rem);
      } else if (rightIn.length > takeRight) {
        takeRight = Math.min(rightIn.length, takeRight + rem);
      }
    }
    chosenLeft = leftIn.slice(0, takeLeft);
    chosenRight = rightIn.slice(0, takeRight);
  } else {
    // Relax radius to collect nearest MIN_FIT_POINTS points symmetrically around k0.
    let lPtr = 0;
    let rPtr = 0;
    while (
      1 + chosenLeft.length + chosenRight.length < MIN_FIT_POINTS &&
      (lPtr < leftIndices.length || rPtr < rightIndices.length)
    ) {
      const lAvail = lPtr < leftIndices.length;
      const rAvail = rPtr < rightIndices.length;
      if (lAvail && rAvail) {
        if (chosenLeft.length === chosenRight.length) {
          const lDist = Math.abs((kDistances[leftIndices[lPtr]!] ?? kDist0) - kDist0);
          const rDist = Math.abs((kDistances[rightIndices[rPtr]!] ?? kDist0) - kDist0);
          if (lDist <= rDist) {
            chosenLeft.push(leftIndices[lPtr++]!);
          } else {
            chosenRight.push(rightIndices[rPtr++]!);
          }
        } else if (chosenLeft.length < chosenRight.length) {
          chosenLeft.push(leftIndices[lPtr++]!);
        } else {
          chosenRight.push(rightIndices[rPtr++]!);
        }
      } else if (lAvail) {
        chosenLeft.push(leftIndices[lPtr++]!);
      } else if (rAvail) {
        chosenRight.push(rightIndices[rPtr++]!);
      }
    }
  }

  const combined = [...chosenLeft, k0, ...chosenRight];
  combined.sort((a, b) => (kDistances[a] ?? 0) - (kDistances[b] ?? 0));
  return combined;
}

/**
 * Solve a 3x3 Float64 linear system A * x = rhs using Gaussian elimination with partial pivoting.
 * Returns null if the matrix is singular or produces non-finite entries.
 */
function solveLinear3x3(
  a00: number,
  a01: number,
  a02: number,
  b0: number,
  a10: number,
  a11: number,
  a12: number,
  b1: number,
  a20: number,
  a21: number,
  a22: number,
  b2: number,
): readonly [number, number, number] | null {
  const m = [
    [a00, a01, a02, b0],
    [a10, a11, a12, b1],
    [a20, a21, a22, b2],
  ];

  for (let col = 0; col < 3; col++) {
    let pivotRow = col;
    let pivotAbs = Math.abs(m[col]![col]!);
    for (let r = col + 1; r < 3; r++) {
      const candidate = Math.abs(m[r]![col]!);
      if (candidate > pivotAbs) {
        pivotAbs = candidate;
        pivotRow = r;
      }
    }
    if (!Number.isFinite(pivotAbs) || pivotAbs <= 1e-15) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = m[col]!;
      m[col] = m[pivotRow]!;
      m[pivotRow] = tmp;
    }

    const pivotVal = m[col]![col]!;
    for (let r = col + 1; r < 3; r++) {
      const factor = m[r]![col]! / pivotVal;
      m[r]![col] = 0;
      for (let c = col + 1; c < 4; c++) {
        m[r]![c] = m[r]![c]! - factor * m[col]![c]!;
      }
    }
  }

  const x2 = m[2]![3]! / m[2]![2]!;
  const x1 = (m[1]![3]! - m[1]![2]! * x2) / m[1]![1]!;
  const x0 = (m[0]![3]! - m[0]![1]! * x1 - m[0]![2]! * x2) / m[0]![0]!;

  if (!Number.isFinite(x0) || !Number.isFinite(x1) || !Number.isFinite(x2)) {
    return null;
  }
  return [x0, x1, x2];
}

function classifyFitQuality(rSquared: number): FitQualityTier {
  if (rSquared >= QUALITY_GOOD_R2) return 'good';
  if (rSquared >= QUALITY_FAIR_R2) return 'fair';
  return 'poor';
}

function makeInsufficientFit(
  bandIndex: number,
  pointCount: number,
  deltaKMax: number,
): ParabolicBandFit {
  return {
    bandIndex,
    status: 'insufficient-points',
    massRatio: null,
    curvatureEvA2: 0,
    linearSlopeEvA: 0,
    interceptEv: 0,
    rSquared: 0,
    rmseEv: 0,
    dkVertex: 0,
    fitPointCount: pointCount,
    deltaKMax: Number.isFinite(deltaKMax) ? deltaKMax : 0,
    quality: 'poor',
  };
}

/**
 * Perform centered, dimensionless-scaled 3x3 OLS quadratic fit E(dk) = c + b*dk + a*dk^2
 * over `sampleKIndices` relative to `kDist0`.
 */
function fitParabolicBand(
  energies: Float64Array,
  nBands: number,
  kDistances: Float64Array,
  kDist0: number,
  sampleKIndices: readonly number[],
  bandIndex: number,
  carrier: CarrierKind,
): ParabolicBandFit {
  const dks: number[] = [];
  const es: number[] = [];
  let deltaKMax = 0;

  for (let i = 0; i < sampleKIndices.length; i++) {
    const kIdx = sampleKIndices[i]!;
    const kd = kDistances[kIdx];
    const e = energies[getBandValueIndex(kIdx, bandIndex, nBands)];
    if (kd === undefined || e === undefined || !Number.isFinite(kd) || !Number.isFinite(e)) {
      continue;
    }
    const dk = kd - kDist0;
    dks.push(dk);
    es.push(e);
    const absDk = Math.abs(dk);
    if (absDk > deltaKMax) {
      deltaKMax = absDk;
    }
  }

  const n = dks.length;
  if (n < MIN_FIT_POINTS || !Number.isFinite(deltaKMax) || deltaKMax <= ZERO_STEP_TOL) {
    return makeInsufficientFit(bandIndex, n, deltaKMax);
  }

  // Shift energy by reference value to eliminate catastrophic cancellation at large |E|.
  const eRef = es[0]!;
  const scale = deltaKMax;

  let s0 = n;
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  let s4 = 0;
  let t0 = 0;
  let t1 = 0;
  let t2 = 0;

  for (let i = 0; i < n; i++) {
    const x = dks[i]! / scale;
    const x2 = x * x;
    const y = es[i]! - eRef;
    s1 += x;
    s2 += x2;
    s3 += x2 * x;
    s4 += x2 * x2;
    t0 += y;
    t1 += x * y;
    t2 += x2 * y;
  }

  const solved = solveLinear3x3(s0, s1, s2, t0, s1, s2, s3, t1, s2, s3, s4, t2);
  if (!solved) {
    return makeInsufficientFit(bandIndex, n, deltaKMax);
  }

  const [dc, bTilde, aTilde] = solved;
  const interceptEv = eRef + dc;
  const linearSlopeEvA = bTilde / scale;
  const curvatureEvA2 = aTilde / (scale * scale);

  if (
    !Number.isFinite(interceptEv) ||
    !Number.isFinite(linearSlopeEvA) ||
    !Number.isFinite(curvatureEvA2)
  ) {
    return makeInsufficientFit(bandIndex, n, deltaKMax);
  }

  const yMean = t0 / n;
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const x = dks[i]! / scale;
    const y = es[i]! - eRef;
    const yHat = dc + bTilde * x + aTilde * x * x;
    const resid = y - yHat;
    ssRes += resid * resid;
    const diff = y - yMean;
    ssTot += diff * diff;
  }

  const rmseEv = Math.sqrt(Math.max(0, ssRes / n));
  const rawR2 =
    ssTot <= 1e-30 ? (ssRes <= 1e-30 ? 1 : 0) : 1 - ssRes / ssTot;
  const rSquared = Number.isFinite(rawR2)
    ? Math.max(0, Math.min(1, rawR2))
    : 0;
  const quality = classifyFitQuality(rSquared);

  if (Math.abs(curvatureEvA2) <= CURVATURE_FLAT_THRESHOLD) {
    return {
      bandIndex,
      status: 'flat-band',
      massRatio: null,
      curvatureEvA2,
      linearSlopeEvA,
      interceptEv,
      rSquared,
      rmseEv,
      dkVertex: 0,
      fitPointCount: n,
      deltaKMax,
      quality,
    };
  }

  const dkVertexRaw = -linearSlopeEvA / (2 * curvatureEvA2);
  const dkVertex = Number.isFinite(dkVertexRaw) ? dkVertexRaw : 0;

  const isWrongSign =
    (carrier === 'electron' && curvatureEvA2 < -CURVATURE_FLAT_THRESHOLD) ||
    (carrier === 'hole' && curvatureEvA2 > CURVATURE_FLAT_THRESHOLD);

  if (isWrongSign) {
    return {
      bandIndex,
      status: 'invalid-curvature',
      massRatio: null,
      curvatureEvA2,
      linearSlopeEvA,
      interceptEv,
      rSquared,
      rmseEv,
      dkVertex,
      fitPointCount: n,
      deltaKMax,
      quality,
    };
  }

  const massRatio =
    carrier === 'electron'
      ? HBAR_SQ_OVER_ME_EV_A2 / (2 * curvatureEvA2)
      : HBAR_SQ_OVER_ME_EV_A2 / (-2 * curvatureEvA2);

  if (!Number.isFinite(massRatio) || massRatio <= 0) {
    return {
      bandIndex,
      status: 'flat-band',
      massRatio: null,
      curvatureEvA2,
      linearSlopeEvA,
      interceptEv,
      rSquared,
      rmseEv,
      dkVertex,
      fitPointCount: n,
      deltaKMax,
      quality,
    };
  }

  return {
    bandIndex,
    status: 'ok',
    massRatio,
    curvatureEvA2,
    linearSlopeEvA,
    interceptEv,
    rSquared,
    rmseEv,
    dkVertex,
    fitPointCount: n,
    deltaKMax,
    quality,
  };
}

function collectDegenerateBandIndices(
  energies: Float64Array,
  nBands: number,
  kIndex: number,
  extremumEnergy: number,
  primaryBandIndex: number,
  degeneracyTolerance: number,
  spectralWeights: Float32Array | null = null,
  minSpectralWeight: number = DEFAULT_MIN_SPECTRAL_WEIGHT,
): number[] {
  const result: number[] = [];
  for (let b = 0; b < nBands; b++) {
    const idx = getBandValueIndex(kIndex, b, nBands);
    if (spectralWeights !== null) {
      const sw = spectralWeights[idx] ?? 0;
      if (!Number.isFinite(sw) || sw < minSpectralWeight) {
        continue;
      }
    }
    const e = energies[idx];
    if (e === undefined || !Number.isFinite(e)) continue;
    if (Math.abs(e - extremumEnergy) <= degeneracyTolerance) {
      result.push(b);
    }
  }
  if (!spectralWeights && !result.includes(primaryBandIndex)) {
    result.push(primaryBandIndex);
    result.sort((a, b) => a - b);
  }
  return result;
}

function makeEmptyMassResult(
  carrier: CarrierKind,
  status: EffectiveMassStatus,
  extremum: BandExtremum | null,
  degenerateBandIndices: readonly number[] = [],
): CarrierEffectiveMassResult {
  return {
    carrier,
    status,
    extremum,
    spin: extremum?.spin ?? null,
    degenerateBandCount: degenerateBandIndices.length,
    degenerateBandIndices,
    branches: [],
  };
}

/**
 * Compute parabolic carrier effective mass (m_e* / m_0 or m_h* / m_0) around a VBM or CBM extremum.
 *
 * Strictly enforces reciprocal-space k-axis correction (`reciprocalCorrected === true`),
 * segment break isolation, duplicate-vertex skipping, direction-turn termination,
 * and degenerate-band diagnostics.
 */
export function computeCarrierEffectiveMass(
  bandData: BandStructureData | null,
  extremum: BandExtremum | null,
  carrier: CarrierKind,
  options: CarrierEffectiveMassOptions = {},
): CarrierEffectiveMassResult {
  if (options.isUnfolded) {
    return makeEmptyMassResult(carrier, 'unfolded-unsupported', extremum);
  }
  if (options.isMetal) {
    return makeEmptyMassResult(carrier, 'metallic', extremum);
  }
  if (
    !bandData ||
    !extremum ||
    bandData.nKpoints <= 0 ||
    bandData.nBands <= 0 ||
    extremum.kIndex < 0 ||
    extremum.kIndex >= bandData.nKpoints ||
    extremum.bandIndex < 0 ||
    extremum.bandIndex >= bandData.nBands
  ) {
    return makeEmptyMassResult(carrier, 'no-extremum', extremum);
  }

  const energies =
    extremum.spin === 'down' ? bandData.energiesDown : bandData.energiesUp;
  if (!energies || energies.length < bandData.nKpoints * bandData.nBands) {
    return makeEmptyMassResult(carrier, 'no-extremum', extremum);
  }

  const degeneracyTolerance =
    options.degeneracyTolerance ?? DEFAULT_BAND_EDGE_DEGENERACY_TOL_EV;
  const degenerateBandIndices = collectDegenerateBandIndices(
    energies,
    bandData.nBands,
    extremum.kIndex,
    extremum.energy,
    extremum.bandIndex,
    degeneracyTolerance,
  );

  if (!bandData.reciprocalCorrected) {
    return makeEmptyMassResult(
      carrier,
      'uncorrected-k-axis',
      extremum,
      degenerateBandIndices,
    );
  }

  const k0 = extremum.kIndex;
  const kDist0 = bandData.kDistances[k0];
  if (kDist0 === undefined || !Number.isFinite(kDist0)) {
    return makeEmptyMassResult(
      carrier,
      'no-extremum',
      extremum,
      degenerateBandIndices,
    );
  }

  const targetPoints = Math.max(
    MIN_FIT_POINTS,
    Math.floor(options.fitPoints ?? DEFAULT_FIT_POINTS),
  );
  const maxDeltaK =
    options.maxDeltaK !== undefined && Number.isFinite(options.maxDeltaK) && options.maxDeltaK > 0
      ? options.maxDeltaK
      : MAX_DELTA_K;

  const breakSet = new Set<number>(bandData.segmentBreaks);
  const leftScan = scanOneSide(bandData, breakSet, k0, -1);
  const rightScan = scanOneSide(bandData, breakSet, k0, 1);

  if (leftScan.indices.length === 0 && rightScan.indices.length === 0) {
    return makeEmptyMassResult(
      carrier,
      'insufficient-points',
      extremum,
      degenerateBandIndices,
    );
  }

  const originLabel = resolveOriginLabel(
    bandData,
    breakSet,
    k0,
    kDist0,
    extremum.kLabel,
  );

  const buildBranch = (
    side: EffectiveMassBranchSide,
    directionLabel: string,
    sampleKIndices: readonly number[],
  ): EffectiveMassBranchResult => {
    const primaryFit = fitParabolicBand(
      energies,
      bandData.nBands,
      bandData.kDistances,
      kDist0,
      sampleKIndices,
      extremum.bandIndex,
      carrier,
    );
    const degenerateBandFits = degenerateBandIndices.map((bIdx) =>
      bIdx === extremum.bandIndex
        ? primaryFit
        : fitParabolicBand(
            energies,
            bandData.nBands,
            bandData.kDistances,
            kDist0,
            sampleKIndices,
            bIdx,
            carrier,
          ),
    );
    return {
      ...primaryFit,
      side,
      directionLabel,
      sampleKIndices,
      degenerateBandFits,
    };
  };

  const branches: EffectiveMassBranchResult[] = [];

  const isInteriorAntiparallel =
    leftScan.unitDir !== null &&
    rightScan.unitDir !== null &&
    dot3(leftScan.unitDir, rightScan.unitDir) <= -1 + DIRECTION_DOT_TOL;

  if (isInteriorAntiparallel) {
    const sampleKIndices = selectSymmetricWindow(
      k0,
      leftScan.indices,
      rightScan.indices,
      bandData.kDistances,
      targetPoints,
      maxDeltaK,
    );
    const leftEndLabel = resolveDirectionalTargetLabel(
      bandData,
      kDist0,
      -1,
      leftScan.indices[leftScan.indices.length - 1]!,
    );
    const rightEndLabel = resolveDirectionalTargetLabel(
      bandData,
      kDist0,
      1,
      rightScan.indices[rightScan.indices.length - 1]!,
    );
    branches.push(
      buildBranch('symmetric', `${leftEndLabel} <-> ${rightEndLabel}`, sampleKIndices),
    );
  } else {
    if (leftScan.indices.length > 0) {
      const sampleKIndices = selectOneSidedWindow(
        k0,
        leftScan.indices,
        bandData.kDistances,
        targetPoints,
        maxDeltaK,
      );
      const targetLabel = resolveDirectionalTargetLabel(
        bandData,
        kDist0,
        -1,
        leftScan.indices[leftScan.indices.length - 1]!,
      );
      branches.push(
        buildBranch('left', `${originLabel} -> ${targetLabel}`, sampleKIndices),
      );
    }
    if (rightScan.indices.length > 0) {
      const sampleKIndices = selectOneSidedWindow(
        k0,
        rightScan.indices,
        bandData.kDistances,
        targetPoints,
        maxDeltaK,
      );
      const targetLabel = resolveDirectionalTargetLabel(
        bandData,
        kDist0,
        1,
        rightScan.indices[rightScan.indices.length - 1]!,
      );
      branches.push(
        buildBranch('right', `${originLabel} -> ${targetLabel}`, sampleKIndices),
      );
    }
  }

  let overallStatus: EffectiveMassStatus = 'insufficient-points';
  if (branches.some((br) => br.status === 'ok')) {
    overallStatus = 'ok';
  } else if (branches.some((br) => br.status === 'invalid-curvature')) {
    overallStatus = 'invalid-curvature';
  } else if (branches.some((br) => br.status === 'flat-band')) {
    overallStatus = 'flat-band';
  }

  return {
    carrier,
    status: overallStatus,
    extremum,
    spin: extremum.spin,
    degenerateBandCount: degenerateBandIndices.length,
    degenerateBandIndices,
    branches,
  };
}

function makeEmptyOrbitalResult(
  status: OrbitalCharacterStatus,
  extremum: BandExtremum | null,
  aggregation: OrbitalAggregationMode,
  lorbit: 10 | 11 | null = null,
): BandEdgeOrbitalCharacterResult {
  return {
    status,
    extremum,
    spin: extremum?.spin ?? null,
    aggregation,
    lorbit,
    bandIndices: [],
    degenerateBandCount: 0,
    totalProjectedWeight: 0,
    bySpecies: [],
    bySpeciesShell: [],
    bySpeciesOrbital: [],
  };
}

function filterAndRenormalize<T extends { readonly rawWeight: number }>(
  items: readonly T[],
  totalWeight: number,
  noiseThreshold: number,
  toOutput: (item: T, fraction: number, percent: number) => T & {
    readonly fraction: number;
    readonly percent: number;
  },
): Array<T & { readonly fraction: number; readonly percent: number }> {
  if (totalWeight <= 0) return [];
  const survivors: T[] = [];
  let survivorWeight = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const rawFrac = item.rawWeight / totalWeight;
    if (Number.isFinite(rawFrac) && rawFrac >= noiseThreshold) {
      survivors.push(item);
      survivorWeight += item.rawWeight;
    }
  }
  if (survivors.length === 0 || survivorWeight <= 0) {
    return [];
  }
  return survivors
    .map((item) => {
      const fraction = item.rawWeight / survivorWeight;
      const percent = fraction * 100;
      return toOutput(item, fraction, percent);
    })
    .sort((a, b) => b.fraction - a.fraction);
}

/**
 * Compute dominant species, angular-momentum shell (s/p/d/f), and LORBIT=11 lm-orbital
 * character at a VBM or CBM extremum.
 *
 * Defaults to equal-weight averaging across all degenerate bands within 1e-3 eV at
 * `(kIndex, spin)`. In unfolded mode, filters ghost bands via `minSpectralWeight` and
 * performs zero-copy supercell PROCAR lookup via `unfoldedBand.primToSuperKIndex`.
 */
export function computeBandEdgeOrbitalCharacter(
  bandData: BandStructureData | null,
  projectedBand: ProjectedBandData | null,
  extremum: BandExtremum | null,
  options: BandEdgeOrbitalOptions = {},
): BandEdgeOrbitalCharacterResult {
  const aggregation: OrbitalAggregationMode =
    options.aggregation ?? 'degenerate-group';

  if (!extremum) {
    return makeEmptyOrbitalResult('no-extremum', null, aggregation);
  }
  if (!projectedBand) {
    return makeEmptyOrbitalResult('no-procar', extremum, aggregation);
  }

  const lorbit = projectedBand.orbitalBasis.lorbit;
  const unfoldedBand = options.unfoldedBand ?? null;
  let nBands: number;
  let projKIndex: number;
  let energies: Float64Array | null;
  let spectralWeights: Float32Array | null = null;

  if (unfoldedBand) {
    nBands = unfoldedBand.nSuperBands;
    if (
      unfoldedBand.nPrimKpoints <= 0 ||
      nBands <= 0 ||
      extremum.kIndex < 0 ||
      extremum.kIndex >= unfoldedBand.nPrimKpoints ||
      extremum.bandIndex < 0 ||
      extremum.bandIndex >= nBands
    ) {
      return makeEmptyOrbitalResult('no-extremum', extremum, aggregation, lorbit);
    }

    projKIndex = unfoldedBand.primToSuperKIndex[extremum.kIndex] ?? -1;
    if (
      projKIndex < 0 ||
      projKIndex >= projectedBand.nKpoints ||
      projectedBand.nBands !== nBands
    ) {
      return makeEmptyOrbitalResult('procar-mismatch', extremum, aggregation, lorbit);
    }

    energies =
      extremum.spin === 'down' ? unfoldedBand.energiesDown : unfoldedBand.energiesUp;
    spectralWeights =
      extremum.spin === 'down' ? unfoldedBand.weightsDown : unfoldedBand.weightsUp;
  } else {
    if (
      !bandData ||
      bandData.nKpoints <= 0 ||
      bandData.nBands <= 0 ||
      extremum.kIndex < 0 ||
      extremum.kIndex >= bandData.nKpoints ||
      extremum.bandIndex < 0 ||
      extremum.bandIndex >= bandData.nBands
    ) {
      return makeEmptyOrbitalResult('no-extremum', extremum, aggregation, lorbit);
    }

    nBands = bandData.nBands;
    if (
      projectedBand.nKpoints !== bandData.nKpoints ||
      projectedBand.nBands !== bandData.nBands
    ) {
      return makeEmptyOrbitalResult('procar-mismatch', extremum, aggregation, lorbit);
    }

    projKIndex = extremum.kIndex;
    energies =
      extremum.spin === 'down' ? bandData.energiesDown : bandData.energiesUp;
  }

  // Strictly validate spin channel: never silently fall back to weightsUp for spin='down'.
  let weights: Float32Array | null;
  if (extremum.spin === 'down') {
    if (projectedBand.spinMode !== 2 || !projectedBand.weightsDown || !energies) {
      return makeEmptyOrbitalResult('spin-channel-missing', extremum, aggregation, lorbit);
    }
    weights = projectedBand.weightsDown;
  } else {
    if (!energies || projectedBand.weightsUp.length === 0) {
      return makeEmptyOrbitalResult('spin-channel-missing', extremum, aggregation, lorbit);
    }
    weights = projectedBand.weightsUp;
  }

  const nSpecies = projectedBand.speciesNames.length;
  const nOrbitals = projectedBand.orbitalLabels.length;
  const requiredWeightLen =
    nSpecies * nOrbitals * projectedBand.nKpoints * projectedBand.nBands;
  if (requiredWeightLen <= 0 || weights.length < requiredWeightLen) {
    return makeEmptyOrbitalResult('procar-mismatch', extremum, aggregation, lorbit);
  }

  const degeneracyTolerance =
    options.degeneracyTolerance ?? DEFAULT_BAND_EDGE_DEGENERACY_TOL_EV;
  const noiseThreshold =
    options.noiseThreshold ?? DEFAULT_ORBITAL_NOISE_THRESHOLD;
  const minSpectralWeight =
    options.minSpectralWeight ?? DEFAULT_MIN_SPECTRAL_WEIGHT;

  const bandIndices =
    aggregation === 'single-band'
      ? [extremum.bandIndex]
      : collectDegenerateBandIndices(
          energies,
          nBands,
          extremum.kIndex,
          extremum.energy,
          extremum.bandIndex,
          degeneracyTolerance,
          spectralWeights,
          minSpectralWeight,
        );

  if (bandIndices.length === 0) {
    return makeEmptyOrbitalResult('zero-weight', extremum, aggregation, lorbit);
  }

  const bandCount = bandIndices.length;
  const speciesTotals = new Float64Array(nSpecies);
  const shellOrder: readonly PhysicalOrbitalShell[] = ['s', 'p', 'd', 'f'];
  const speciesShellTotals = new Float64Array(nSpecies * shellOrder.length);
  const speciesOrbitalTotals = new Float64Array(nSpecies * nOrbitals);
  let totalProjectedWeight = 0;

  for (let sp = 0; sp < nSpecies; sp++) {
    for (let orb = 0; orb < nOrbitals; orb++) {
      const orbLabel = projectedBand.orbitalLabels[orb] ?? '';
      const shell = projectedBand.orbitalBasis.shellOf[orbLabel] ?? getOrbitalShell(orbLabel);
      if (shell === 'tot') continue;
      const shellIdx = shellOrder.indexOf(shell);
      if (shellIdx < 0) continue;

      let sumAcrossBands = 0;
      for (let bi = 0; bi < bandCount; bi++) {
        const b = bandIndices[bi]!;
        const wIdx = getProjectedWeightIndex(
          sp,
          orb,
          projKIndex,
          b,
          nOrbitals,
          projectedBand.nKpoints,
          projectedBand.nBands,
        );
        const w = weights[wIdx] ?? 0;
        if (Number.isFinite(w) && w > 0) {
          sumAcrossBands += w;
        }
      }

      const avgWeight = sumAcrossBands / bandCount;
      if (avgWeight <= 0) continue;

      totalProjectedWeight += avgWeight;
      speciesTotals[sp] = (speciesTotals[sp] ?? 0) + avgWeight;
      const ssIdx = sp * shellOrder.length + shellIdx;
      speciesShellTotals[ssIdx] = (speciesShellTotals[ssIdx] ?? 0) + avgWeight;
      const soIdx = sp * nOrbitals + orb;
      speciesOrbitalTotals[soIdx] = avgWeight;
    }
  }

  if (!Number.isFinite(totalProjectedWeight) || totalProjectedWeight <= 1e-12) {
    return makeEmptyOrbitalResult('zero-weight', extremum, aggregation, lorbit);
  }

  const rawSpecies: Array<{ readonly species: string; readonly rawWeight: number }> = [];
  for (let sp = 0; sp < nSpecies; sp++) {
    const rawWeight = speciesTotals[sp] ?? 0;
    if (rawWeight > 0) {
      rawSpecies.push({
        species: projectedBand.speciesNames[sp] ?? `Sp${sp + 1}`,
        rawWeight,
      });
    }
  }

  const rawSpeciesShell: Array<{
    readonly species: string;
    readonly shell: PhysicalOrbitalShell;
    readonly label: string;
    readonly rawWeight: number;
  }> = [];
  for (let sp = 0; sp < nSpecies; sp++) {
    const spName = projectedBand.speciesNames[sp] ?? `Sp${sp + 1}`;
    for (let shIdx = 0; shIdx < shellOrder.length; shIdx++) {
      const rawWeight = speciesShellTotals[sp * shellOrder.length + shIdx] ?? 0;
      if (rawWeight > 0) {
        const shell = shellOrder[shIdx]!;
        rawSpeciesShell.push({
          species: spName,
          shell,
          label: `${spName}-${shell}`,
          rawWeight,
        });
      }
    }
  }

  const rawSpeciesOrbital: Array<{
    readonly species: string;
    readonly shell: PhysicalOrbitalShell;
    readonly orbital: string;
    readonly label: string;
    readonly rawWeight: number;
  }> = [];
  if (lorbit === 11) {
    for (let sp = 0; sp < nSpecies; sp++) {
      const spName = projectedBand.speciesNames[sp] ?? `Sp${sp + 1}`;
      for (let orb = 0; orb < nOrbitals; orb++) {
        const rawWeight = speciesOrbitalTotals[sp * nOrbitals + orb] ?? 0;
        if (rawWeight <= 0) continue;
        const orbLabel = projectedBand.orbitalLabels[orb] ?? '';
        const shell =
          projectedBand.orbitalBasis.shellOf[orbLabel] ?? getOrbitalShell(orbLabel);
        if (shell === 'tot') continue;
        rawSpeciesOrbital.push({
          species: spName,
          shell,
          orbital: orbLabel,
          label: `${spName}-${orbLabel}`,
          rawWeight,
        });
      }
    }
  }

  const bySpecies = filterAndRenormalize(
    rawSpecies,
    totalProjectedWeight,
    noiseThreshold,
    (item, fraction, percent): SpeciesContributionItem => ({
      species: item.species,
      fraction,
      percent,
      rawWeight: item.rawWeight,
    }),
  );

  const bySpeciesShell = filterAndRenormalize(
    rawSpeciesShell,
    totalProjectedWeight,
    noiseThreshold,
    (item, fraction, percent): SpeciesShellContributionItem => ({
      species: item.species,
      shell: item.shell,
      label: item.label,
      fraction,
      percent,
      rawWeight: item.rawWeight,
    }),
  );

  const bySpeciesOrbital =
    lorbit === 11
      ? filterAndRenormalize(
          rawSpeciesOrbital,
          totalProjectedWeight,
          noiseThreshold,
          (item, fraction, percent): SpeciesOrbitalContributionItem => ({
            species: item.species,
            shell: item.shell,
            orbital: item.orbital,
            label: item.label,
            fraction,
            percent,
            rawWeight: item.rawWeight,
          }),
        )
      : [];

  if (bySpecies.length === 0 || bySpeciesShell.length === 0) {
    return makeEmptyOrbitalResult('zero-weight', extremum, aggregation, lorbit);
  }

  return {
    status: 'ok',
    extremum,
    spin: extremum.spin,
    aggregation,
    lorbit,
    bandIndices,
    degenerateBandCount: bandIndices.length,
    totalProjectedWeight,
    bySpecies,
    bySpeciesShell,
    bySpeciesOrbital,
  };
}

/**
 * Coordinated band-edge physics analysis combining active spin-gap resolution,
 * electron/hole parabolic effective masses, and VBM/CBM orbital character attribution.
 */
export function analyzeBandEdges(
  input: BandEdgeAnalysisInput,
): BandEdgeAnalysisResult {
  const spinDisplay: BandEdgeSpinDisplay = input.spinDisplay ?? 'both';
  const activeSpinGap = resolveActiveSpinGap(input.bandGap, spinDisplay);
  const isUnfolded = Boolean(
    input.showUnfolded &&
      input.unfoldedBand &&
      input.unfoldedBand.nPrimKpoints > 0 &&
      input.unfoldedBand.nSuperBands > 0,
  );

  let activeGapPair: BandGapPair | null = null;
  if (activeSpinGap && !activeSpinGap.isMetal && activeSpinGap.degeneratePairs.length > 0) {
    const totalPairs = activeSpinGap.degeneratePairs.length;
    const rawIdx = input.activeGapPairIndex ?? 0;
    const pairIdx = ((rawIdx % totalPairs) + totalPairs) % totalPairs;
    activeGapPair = activeSpinGap.degeneratePairs[pairIdx] ?? null;
  }

  const isMetal = Boolean(activeSpinGap?.isMetal);
  const vbm: BandExtremum | null = isMetal
    ? null
    : activeGapPair?.vbm ?? activeSpinGap?.vbm ?? null;
  const cbm: BandExtremum | null = isMetal
    ? null
    : activeGapPair?.cbm ?? activeSpinGap?.cbm ?? null;

  const massOptions: CarrierEffectiveMassOptions = {
    fitPoints: input.fitPoints,
    maxDeltaK: input.maxDeltaK,
    degeneracyTolerance: input.degeneracyTolerance,
    isMetal,
    isUnfolded,
  };

  const holeMass = computeCarrierEffectiveMass(
    input.bandData,
    vbm,
    'hole',
    massOptions,
  );
  const electronMass = computeCarrierEffectiveMass(
    input.bandData,
    cbm,
    'electron',
    massOptions,
  );

  const orbitalOptions: BandEdgeOrbitalOptions = {
    aggregation: input.orbitalAggregation,
    degeneracyTolerance: input.degeneracyTolerance,
    noiseThreshold: input.noiseThreshold,
    unfoldedBand: isUnfolded ? input.unfoldedBand : null,
    minSpectralWeight: input.minSpectralWeight,
  };

  const vbmOrbital = computeBandEdgeOrbitalCharacter(
    input.bandData,
    input.projectedBand ?? null,
    vbm,
    orbitalOptions,
  );
  const cbmOrbital = computeBandEdgeOrbitalCharacter(
    input.bandData,
    input.projectedBand ?? null,
    cbm,
    orbitalOptions,
  );

  return {
    activeSpinGap,
    activeGapPair,
    isUnfolded,
    holeMass,
    electronMass,
    vbmOrbital,
    cbmOrbital,
  };
}
