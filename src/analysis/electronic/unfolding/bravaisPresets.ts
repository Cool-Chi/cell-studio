/**
 * Pure metric Bravais high-symmetry k-path presets and lattice classifier.
 *
 * Strictly zero WASM (@spglib/moyo-wasm) dependency: classifies standard primitive
 * lattices from metric lengths and interaxial angles only.
 */
import { latticeParameters } from '../../../core/math';
import type { Mat3 } from '../../../core/types';
import type {
  BravaisDetectionResult,
  BravaisPathPreset,
  BravaisPresetId,
} from './types';

export const BRAVAIS_PATH_PRESETS: readonly BravaisPathPreset[] = [
  {
    id: 'cubic-p',
    name: 'Simple Cubic (Pm-3m)',
    symbol: 'cP',
    recommendedPointsPerSegment: 20,
    vertices: [
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'X', frac: [0.5, 0, 0] },
      { label: 'M', frac: [0.5, 0.5, 0] },
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'R', frac: [0.5, 0.5, 0.5] },
      { label: 'X', frac: [0.5, 0, 0] },
      { label: 'M', frac: [0.5, 0.5, 0], breakBefore: true },
      { label: 'R', frac: [0.5, 0.5, 0.5] },
    ],
  },
  {
    id: 'cubic-f',
    name: 'Face-Centered Cubic (FCC)',
    symbol: 'cF',
    recommendedPointsPerSegment: 20,
    vertices: [
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'X', frac: [0.5, 0, 0.5] },
      { label: 'W', frac: [0.5, 0.25, 0.75] },
      { label: 'K', frac: [0.375, 0.375, 0.75] },
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'L', frac: [0.5, 0.5, 0.5] },
      { label: 'U', frac: [0.625, 0.25, 0.625] },
      { label: 'W', frac: [0.5, 0.25, 0.75] },
      { label: 'L', frac: [0.5, 0.5, 0.5] },
      { label: 'K', frac: [0.375, 0.375, 0.75] },
      { label: 'U', frac: [0.625, 0.25, 0.625], breakBefore: true },
      { label: 'X', frac: [0.5, 0, 0.5] },
    ],
  },
  {
    id: 'cubic-i',
    name: 'Body-Centered Cubic (BCC)',
    symbol: 'cI',
    recommendedPointsPerSegment: 20,
    vertices: [
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'H', frac: [0.5, -0.5, 0.5] },
      { label: 'N', frac: [0, 0, 0.5] },
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'P', frac: [0.25, 0.25, 0.25] },
      { label: 'H', frac: [0.5, -0.5, 0.5] },
      { label: 'P', frac: [0.25, 0.25, 0.25], breakBefore: true },
      { label: 'N', frac: [0, 0, 0.5] },
    ],
  },
  {
    id: 'tetragonal-p',
    name: 'Simple Tetragonal',
    symbol: 'tP',
    recommendedPointsPerSegment: 20,
    vertices: [
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'X', frac: [0, 0.5, 0] },
      { label: 'M', frac: [0.5, 0.5, 0] },
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'Z', frac: [0, 0, 0.5] },
      { label: 'R', frac: [0, 0.5, 0.5] },
      { label: 'A', frac: [0.5, 0.5, 0.5] },
      { label: 'Z', frac: [0, 0, 0.5] },
      { label: 'X', frac: [0, 0.5, 0], breakBefore: true },
      { label: 'R', frac: [0, 0.5, 0.5] },
      { label: 'M', frac: [0.5, 0.5, 0], breakBefore: true },
      { label: 'A', frac: [0.5, 0.5, 0.5] },
    ],
  },
  {
    id: 'orthorhombic-p',
    name: 'Simple Orthorhombic',
    symbol: 'oP',
    recommendedPointsPerSegment: 20,
    vertices: [
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'X', frac: [0.5, 0, 0] },
      { label: 'S', frac: [0.5, 0.5, 0] },
      { label: 'Y', frac: [0, 0.5, 0] },
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'Z', frac: [0, 0, 0.5] },
      { label: 'U', frac: [0.5, 0, 0.5] },
      { label: 'R', frac: [0.5, 0.5, 0.5] },
      { label: 'T', frac: [0, 0.5, 0.5] },
      { label: 'Z', frac: [0, 0, 0.5] },
      { label: 'Y', frac: [0, 0.5, 0], breakBefore: true },
      { label: 'T', frac: [0, 0.5, 0.5] },
      { label: 'U', frac: [0.5, 0, 0.5], breakBefore: true },
      { label: 'X', frac: [0.5, 0, 0] },
      { label: 'S', frac: [0.5, 0.5, 0], breakBefore: true },
      { label: 'R', frac: [0.5, 0.5, 0.5] },
    ],
  },
  {
    id: 'hexagonal',
    name: 'Hexagonal',
    symbol: 'hP',
    recommendedPointsPerSegment: 20,
    vertices: [
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'M', frac: [0.5, 0, 0] },
      { label: 'K', frac: [1 / 3, 1 / 3, 0] },
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'A', frac: [0, 0, 0.5] },
      { label: 'L', frac: [0.5, 0, 0.5] },
      { label: 'H', frac: [1 / 3, 1 / 3, 0.5] },
      { label: 'A', frac: [0, 0, 0.5] },
      { label: 'L', frac: [0.5, 0, 0.5], breakBefore: true },
      { label: 'M', frac: [0.5, 0, 0] },
      { label: 'K', frac: [1 / 3, 1 / 3, 0], breakBefore: true },
      { label: 'H', frac: [1 / 3, 1 / 3, 0.5] },
    ],
  },
  {
    id: 'trigonal-r',
    name: 'Rhombohedral / Trigonal',
    symbol: 'hR',
    recommendedPointsPerSegment: 20,
    vertices: [
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'L', frac: [0.5, 0, 0] },
      { label: 'F', frac: [0.5, 0.5, 0] },
      { label: 'Γ', frac: [0, 0, 0] },
      { label: 'Z', frac: [0.5, 0.5, 0.5] },
    ],
  },
];

const PRESET_MAP: ReadonlyMap<BravaisPresetId, BravaisPathPreset> = new Map(
  BRAVAIS_PATH_PRESETS.map((preset) => [preset.id, preset]),
);

/** Look up a static Bravais high-symmetry k-path preset by identifier. */
export function getBravaisPreset(id: BravaisPresetId): BravaisPathPreset {
  return PRESET_MAP.get(id) ?? BRAVAIS_PATH_PRESETS[0]!;
}

export interface BravaisMetricClassifierOptions {
  /** Relative length equality tolerance (default 0.02 = 2%). */
  readonly lengthRelTol?: number;
  /** Interaxial angle equality tolerance in degrees (default 1.5). */
  readonly angleDegTol?: number;
}

function approxEqualLength(x: number, y: number, relTol: number): boolean {
  const denom = Math.max(Math.abs(x), Math.abs(y), 1e-12);
  return Math.abs(x - y) / denom <= relTol;
}

function approxEqualAngle(a: number, target: number, degTol: number): boolean {
  return Math.abs(a - target) <= degTol;
}

/**
 * Pure metric Bravais lattice classifier (zero WASM).
 * Identifies primitive cubic (P/F/I), tetragonal, orthorhombic, hexagonal, or
 * trigonal/rhombohedral cells from lattice lengths and angles.
 */
export function detectBravaisPresetFromLattice(
  lattice: Mat3,
  options: BravaisMetricClassifierOptions = {},
): BravaisDetectionResult {
  const lengthRelTol = options.lengthRelTol ?? 0.02;
  const angleDegTol = options.angleDegTol ?? 1.5;

  const params = latticeParameters(lattice);
  const { a, b, c, alpha, beta, gamma } = params;

  const abEq = approxEqualLength(a, b, lengthRelTol);
  const bcEq = approxEqualLength(b, c, lengthRelTol);
  const acEq = approxEqualLength(a, c, lengthRelTol);
  const allLenEq = abEq && bcEq && acEq;

  const alpha90 = approxEqualAngle(alpha, 90, angleDegTol);
  const beta90 = approxEqualAngle(beta, 90, angleDegTol);
  const gamma90 = approxEqualAngle(gamma, 90, angleDegTol);
  const allAngles90 = alpha90 && beta90 && gamma90;

  const allAnglesEq =
    approxEqualAngle(alpha, beta, angleDegTol) &&
    approxEqualAngle(beta, gamma, angleDegTol) &&
    approxEqualAngle(alpha, gamma, angleDegTol);

  let presetId: BravaisPresetId = 'cubic-p';
  let confidence: 'exact' | 'fallback' = 'fallback';

  // BCC primitive angle: arccos(-1/3) = 109.4712206 deg
  const BCC_PRIM_ANGLE = 109.4712206;

  if (allLenEq && allAngles90) {
    presetId = 'cubic-p';
    confidence = 'exact';
  } else if (
    allLenEq &&
    approxEqualAngle(alpha, 60, angleDegTol) &&
    approxEqualAngle(beta, 60, angleDegTol) &&
    approxEqualAngle(gamma, 60, angleDegTol)
  ) {
    presetId = 'cubic-f';
    confidence = 'exact';
  } else if (
    allLenEq &&
    approxEqualAngle(alpha, BCC_PRIM_ANGLE, angleDegTol) &&
    approxEqualAngle(beta, BCC_PRIM_ANGLE, angleDegTol) &&
    approxEqualAngle(gamma, BCC_PRIM_ANGLE, angleDegTol)
  ) {
    presetId = 'cubic-i';
    confidence = 'exact';
  } else if (
    abEq &&
    alpha90 &&
    beta90 &&
    (approxEqualAngle(gamma, 120, angleDegTol) || approxEqualAngle(gamma, 60, angleDegTol))
  ) {
    presetId = 'hexagonal';
    confidence = 'exact';
  } else if (allLenEq && allAnglesEq) {
    presetId = 'trigonal-r';
    confidence = 'exact';
  } else if (allAngles90 && (abEq || bcEq || acEq)) {
    presetId = 'tetragonal-p';
    confidence = 'exact';
  } else if (allAngles90) {
    presetId = 'orthorhombic-p';
    confidence = 'exact';
  }

  return {
    presetId,
    preset: getBravaisPreset(presetId),
    confidence,
    latticeParams: params,
  };
}
