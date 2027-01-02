import { describe, expect, it } from 'vitest';
import type { Mat3 } from '../../../src/core/types';
import {
  HBAR_SQ_OVER_ME_EV_A2,
  ORBITAL_LABELS_LORBIT10,
  ORBITAL_LABELS_LORBIT11,
  analyzeBandEdges,
  buildKPathTicks,
  computeBandEdgeOrbitalCharacter,
  computeBandGap,
  computeCarrierEffectiveMass,
  computeReciprocalKDistances,
  createOrbitalBasis,
  getProjectedWeightIndex,
  parseKpointsLineMode,
  resolveActiveSpinGap,
  type BandExtremum,
  type BandStructureData,
  type ProjectedBandData,
  type UnfoldedBandData,
} from '../../../src/analysis/electronic';

// Independent CODATA 2018/2022 SI fundamental constants (never self-referenced from production code).
// Exact SI 2019 definitions: h = 6.62607015e-34 J*s, e = 1.602176634e-19 C; CODATA 2018 m_e = 9.1093837015e-31 kg.
const CODATA_H_JS = 6.62607015e-34;
const CODATA_HBAR_JS = CODATA_H_JS / (2 * Math.PI);
const CODATA_ME_KG = 9.1093837015e-31;
const CODATA_EV_J = 1.602176634e-19;
const INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2 =
  (CODATA_HBAR_JS * CODATA_HBAR_JS) / (CODATA_ME_KG * CODATA_EV_J * 1e-20);

const CUBIC_LATTICE_A = 5.87;
const CUBIC_LATTICE: Mat3 = [
  [CUBIC_LATTICE_A, 0, 0],
  [0, CUBIC_LATTICE_A, 0],
  [0, 0, CUBIC_LATTICE_A],
];

// Asymmetric off-diagonal triclinic lattice (A != A^T) per AGENTS.md §4.3(1).
const TRICLINIC_LATTICE: Mat3 = [
  [5.8, 0.7, -0.3],
  [-0.4, 6.1, 0.5],
  [0.2, -0.6, 5.9],
];

/** Independent cross-product reciprocal basis B = 2*pi * (A^-1)^T in row-vector convention. */
function independentReciprocalRows(lattice: Mat3): readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
] {
  const [a1, a2, a3] = lattice;
  const cross = (
    u: readonly [number, number, number],
    v: readonly [number, number, number],
  ): readonly [number, number, number] => [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  const dot = (
    u: readonly [number, number, number],
    v: readonly [number, number, number],
  ): number => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];

  const c23 = cross(a2, a3);
  const c31 = cross(a3, a1);
  const c12 = cross(a1, a2);
  const vol = dot(a1, c23);
  const factor = (2 * Math.PI) / vol;
  return [
    [c23[0] * factor, c23[1] * factor, c23[2] * factor],
    [c31[0] * factor, c31[1] * factor, c31[2] * factor],
    [c12[0] * factor, c12[1] * factor, c12[2] * factor],
  ];
}

function independentCartStepNorm(
  dkFrac: readonly [number, number, number],
  recipRows: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ],
): number {
  const kx =
    dkFrac[0] * recipRows[0][0] +
    dkFrac[1] * recipRows[1][0] +
    dkFrac[2] * recipRows[2][0];
  const ky =
    dkFrac[0] * recipRows[0][1] +
    dkFrac[1] * recipRows[1][1] +
    dkFrac[2] * recipRows[2][1];
  const kz =
    dkFrac[0] * recipRows[0][2] +
    dkFrac[1] * recipRows[1][2] +
    dkFrac[2] * recipRows[2][2];
  return Math.hypot(kx, ky, kz);
}

function linspaceKSegment(
  start: readonly [number, number, number],
  end: readonly [number, number, number],
  count: number,
): Array<readonly [number, number, number]> {
  const pts: Array<readonly [number, number, number]> = [];
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : i / (count - 1);
    pts.push([
      start[0] + (end[0] - start[0]) * t,
      start[1] + (end[1] - start[1]) * t,
      start[2] + (end[2] - start[2]) * t,
    ]);
  }
  return pts;
}

function buildBandDataFixture(params: {
  readonly spinMode: 1 | 2;
  readonly kPoints: readonly (readonly [number, number, number])[];
  readonly lattice?: Mat3 | null;
  readonly kpointsText?: string;
  readonly segmentBreaks?: readonly number[];
  readonly energiesUp: readonly (readonly number[])[];
  readonly energiesDown?: readonly (readonly number[])[];
  readonly occupationsUp?: readonly (readonly number[])[];
  readonly occupationsDown?: readonly (readonly number[])[];
}): BandStructureData {
  const nKpoints = params.kPoints.length;
  const nBands = params.energiesUp[0]?.length ?? 0;
  const kPointsFrac = new Float64Array(nKpoints * 3);
  for (let k = 0; k < nKpoints; k++) {
    kPointsFrac[k * 3] = params.kPoints[k]![0];
    kPointsFrac[k * 3 + 1] = params.kPoints[k]![1];
    kPointsFrac[k * 3 + 2] = params.kPoints[k]![2];
  }

  const kp = params.kpointsText ? parseKpointsLineMode(params.kpointsText) : null;
  const breaks = params.segmentBreaks ?? (kp ? kp.segmentBreaks : []);
  const { kDistances, reciprocalCorrected } = computeReciprocalKDistances(
    kPointsFrac,
    params.lattice === undefined ? CUBIC_LATTICE : params.lattice,
    breaks,
  );
  const ticks = buildKPathTicks(kDistances, kp, kPointsFrac);

  const energiesUp = new Float64Array(nKpoints * nBands);
  for (let k = 0; k < nKpoints; k++) {
    for (let b = 0; b < nBands; b++) {
      energiesUp[k * nBands + b] = params.energiesUp[k]![b]!;
    }
  }

  let energiesDown: Float64Array | null = null;
  if (params.spinMode === 2 && params.energiesDown) {
    energiesDown = new Float64Array(nKpoints * nBands);
    for (let k = 0; k < nKpoints; k++) {
      for (let b = 0; b < nBands; b++) {
        energiesDown[k * nBands + b] = params.energiesDown[k]![b]!;
      }
    }
  }

  let occupationsUp: Float32Array | null = null;
  if (params.occupationsUp) {
    occupationsUp = new Float32Array(nKpoints * nBands);
    for (let k = 0; k < nKpoints; k++) {
      for (let b = 0; b < nBands; b++) {
        occupationsUp[k * nBands + b] = params.occupationsUp[k]![b]!;
      }
    }
  }

  let occupationsDown: Float32Array | null = null;
  if (params.occupationsDown) {
    occupationsDown = new Float32Array(nKpoints * nBands);
    for (let k = 0; k < nKpoints; k++) {
      for (let b = 0; b < nBands; b++) {
        occupationsDown[k * nBands + b] = params.occupationsDown[k]![b]!;
      }
    }
  }

  return {
    spinMode: params.spinMode,
    nKpoints,
    nBands,
    nElectrons: null,
    kPointsFrac,
    kDistances,
    segmentBreaks: breaks,
    ticks,
    energiesUp,
    energiesDown,
    occupationsUp,
    occupationsDown,
    reciprocalCorrected,
  };
}

function buildProjectedFixture(params: {
  readonly spinMode: 1 | 2;
  readonly nKpoints: number;
  readonly nBands: number;
  readonly speciesNames: readonly string[];
  readonly lorbit: 10 | 11;
  readonly populateUp?: (setWeight: (sp: number, orb: number, k: number, b: number, val: number) => void) => void;
  readonly populateDown?: (setWeight: (sp: number, orb: number, k: number, b: number, val: number) => void) => void;
  readonly omitWeightsDown?: boolean;
}): ProjectedBandData {
  const orbitalLabels =
    params.lorbit === 11 ? ORBITAL_LABELS_LORBIT11 : ORBITAL_LABELS_LORBIT10;
  const orbitalBasis = createOrbitalBasis(orbitalLabels);
  const nOrb = orbitalLabels.length;
  const totalLen = params.speciesNames.length * nOrb * params.nKpoints * params.nBands;

  const weightsUp = new Float32Array(totalLen);
  params.populateUp?.((sp, orb, k, b, val) => {
    weightsUp[
      getProjectedWeightIndex(sp, orb, k, b, nOrb, params.nKpoints, params.nBands)
    ] = val;
  });

  let weightsDown: Float32Array | null = null;
  if (params.spinMode === 2 && !params.omitWeightsDown) {
    weightsDown = new Float32Array(totalLen);
    params.populateDown?.((sp, orb, k, b, val) => {
      weightsDown![
        getProjectedWeightIndex(sp, orb, k, b, nOrb, params.nKpoints, params.nBands)
      ] = val;
    });
  }

  return {
    spinMode: params.spinMode,
    nKpoints: params.nKpoints,
    nBands: params.nBands,
    speciesNames: params.speciesNames,
    orbitalLabels,
    orbitalBasis,
    weightsUp,
    weightsDown,
  };
}

describe('bandEdgeAnalysis', () => {
  it('defines CODATA 2018/2022 hbar^2 / m_e constant accurately from SI units', () => {
    // Agrees with independent CODATA 2018 SI fundamental constants to < 1e-8 eV*A^2 (relative < 2e-9)
    expect(Math.abs(HBAR_SQ_OVER_ME_EV_A2 - INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2)).toBeLessThan(
      1e-8,
    );
  });

  describe('resolveActiveSpinGap', () => {
    it('returns null for null input, overall for ISPIN=1, and channel-specific gaps for ISPIN=2', () => {
      expect(resolveActiveSpinGap(null, 'both')).toBeNull();
      expect(resolveActiveSpinGap(null, 'up')).toBeNull();
      expect(resolveActiveSpinGap(null, 'down')).toBeNull();

      const nonSpinData = buildBandDataFixture({
        spinMode: 1,
        kPoints: [
          [0, 0, 0],
          [0.5, 0, 0],
        ],
        energiesUp: [
          [0.0, 1.5],
          [-0.4, 2.0],
        ],
        occupationsUp: [
          [1, 0],
          [1, 0],
        ],
      });
      const nonSpinGap = computeBandGap(nonSpinData, 0.75);
      expect(resolveActiveSpinGap(nonSpinGap, 'both')).toBe(nonSpinGap.overall);
      expect(resolveActiveSpinGap(nonSpinGap, 'up')).toBe(nonSpinGap.overall);
      expect(resolveActiveSpinGap(nonSpinGap, 'down')).toBe(nonSpinGap.overall);

      const spinData = buildBandDataFixture({
        spinMode: 2,
        kPoints: [
          [0, 0, 0],
          [0.5, 0, 0],
        ],
        energiesUp: [
          [0.3, 1.9],
          [-0.2, 2.3],
        ],
        energiesDown: [
          [-0.4, 2.1],
          [-0.1, 1.5],
        ],
        occupationsUp: [
          [1, 0],
          [1, 0],
        ],
        occupationsDown: [
          [1, 0],
          [1, 0],
        ],
      });
      const spinGap = computeBandGap(spinData, 0.8);
      expect(resolveActiveSpinGap(spinGap, 'both')).toBe(spinGap.overall);
      expect(resolveActiveSpinGap(spinGap, 'up')).toBe(spinGap.spinUp);
      expect(resolveActiveSpinGap(spinGap, 'down')).toBe(spinGap.spinDown);
    });
  });

  describe('parabolic carrier effective mass', () => {
    it('recovers exact analytical m_e* = 0.18 and m_h* = 0.25 at Gamma to < 1e-10', () => {
      const mETrue = 0.18;
      const mHTrue = 0.25;
      const nPts = 21;
      const kPoints = linspaceKSegment([0, 0, 0], [0.5, 0, 0], nPts);
      const kpointsText = [
        'Gamma to X',
        String(nPts),
        'Line-mode',
        'Reciprocal',
        '0.0 0.0 0.0 ! G',
        '0.5 0.0 0.0 ! X',
      ].join('\n');

      // Independent reciprocal spacing: |b1| = 2*pi / a along [100]
      const b1Norm = (2 * Math.PI) / CUBIC_LATTICE_A;
      const aE = INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2 / (2 * mETrue);
      const aH = -INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2 / (2 * mHTrue);

      const energiesUp = kPoints.map((kp) => {
        const dk = kp[0] * b1Norm;
        return [0.2 + aH * dk * dk, 2.05 + aE * dk * dk];
      });
      const occupationsUp = kPoints.map(() => [1, 0]);

      const bandData = buildBandDataFixture({
        spinMode: 1,
        kPoints,
        kpointsText,
        energiesUp,
        occupationsUp,
      });
      const bandGap = computeBandGap(bandData, 1.0);
      const analysis = analyzeBandEdges({ bandData, bandGap });

      expect(analysis.electronMass.status).toBe('ok');
      expect(analysis.electronMass.branches).toHaveLength(1);
      const eBranch = analysis.electronMass.branches[0]!;
      expect(eBranch.side).toBe('right');
      expect(eBranch.directionLabel).toBe('Γ -> X');
      expect(Math.abs(eBranch.massRatio! - mETrue)).toBeLessThan(1e-10);
      expect(eBranch.rSquared).toBeGreaterThan(1 - 1e-12);
      expect(eBranch.rmseEv).toBeLessThan(1e-12);
      expect(Math.abs(eBranch.dkVertex)).toBeLessThan(1e-12);
      expect(eBranch.quality).toBe('good');
      expect(eBranch.fitPointCount).toBe(5);

      expect(analysis.holeMass.status).toBe('ok');
      expect(analysis.holeMass.branches).toHaveLength(1);
      const hBranch = analysis.holeMass.branches[0]!;
      expect(hBranch.side).toBe('right');
      expect(hBranch.directionLabel).toBe('Γ -> X');
      expect(Math.abs(hBranch.massRatio! - mHTrue)).toBeLessThan(1e-10);
      expect(hBranch.rSquared).toBeGreaterThan(1 - 1e-12);
      expect(hBranch.rmseEv).toBeLessThan(1e-12);
      expect(hBranch.quality).toBe('good');
    });

    it('splits anisotropic M -> R -> G corner with zero-step duplicate R into R -> M (m_L=0.15) and R -> G (m_R=0.60) without double-weighting', () => {
      const mLeftTrue = 0.15;
      const mRightTrue = 0.6;
      const ptsPerSeg = 25;
      const seg1 = linspaceKSegment([0.5, 0.5, 0.0], [0.5, 0.5, 0.5], ptsPerSeg); // M -> R
      const seg2 = linspaceKSegment([0.5, 0.5, 0.5], [0.0, 0.0, 0.0], ptsPerSeg); // R -> G (duplicate R at index 25)
      const kPoints = [...seg1, ...seg2];
      const kpointsText = [
        'M-R-G anisotropic corner',
        String(ptsPerSeg),
        'Line-mode',
        'Reciprocal',
        '0.5 0.5 0.0 ! M',
        '0.5 0.5 0.5 ! R',
        '0.5 0.5 0.5 ! R',
        '0.0 0.0 0.0 ! G',
      ].join('\n');

      const bNorm = (2 * Math.PI) / CUBIC_LATTICE_A;
      const aLeft = INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2 / (2 * mLeftTrue);
      const aRight = INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2 / (2 * mRightTrue);

      const energiesUp = kPoints.map((kp, idx) => {
        const dFrac0 = kp[0] - 0.5;
        const dFrac1 = kp[1] - 0.5;
        const dFrac2 = kp[2] - 0.5;
        const dk = Math.hypot(dFrac0, dFrac1, dFrac2) * bNorm;
        const eVal = -0.5 - 1.2 * dk * dk;
        const eCond =
          idx < ptsPerSeg
            ? 1.8 + aLeft * dk * dk
            : 1.8 + aRight * dk * dk;
        return [eVal, eCond];
      });
      const occupationsUp = kPoints.map(() => [1, 0]);

      const bandData = buildBandDataFixture({
        spinMode: 1,
        kPoints,
        kpointsText,
        energiesUp,
        occupationsUp,
      });
      const bandGap = computeBandGap(bandData, 0.6);
      // computeBandGap deduplicates R to the first duplicate index (24)
      expect(bandGap.overall.cbm?.kIndex).toBe(ptsPerSeg - 1);

      const analysis = analyzeBandEdges({ bandData, bandGap });
      expect(analysis.electronMass.status).toBe('ok');
      expect(analysis.electronMass.branches).toHaveLength(2);

      const leftBranch = analysis.electronMass.branches[0]!;
      const rightBranch = analysis.electronMass.branches[1]!;

      expect(leftBranch.side).toBe('left');
      expect(leftBranch.directionLabel).toBe('R -> M');
      expect(Math.abs(leftBranch.massRatio! - mLeftTrue)).toBeLessThan(1e-10);
      expect(leftBranch.rSquared).toBeGreaterThan(1 - 1e-12);
      expect(leftBranch.rmseEv).toBeLessThan(1e-12);

      expect(rightBranch.side).toBe('right');
      expect(rightBranch.directionLabel).toBe('R -> Γ');
      expect(Math.abs(rightBranch.massRatio! - mRightTrue)).toBeLessThan(1e-10);
      expect(rightBranch.rSquared).toBeGreaterThan(1 - 1e-12);
      expect(rightBranch.rmseEv).toBeLessThan(1e-12);

      // Verify zero-step duplicate vertex index 25 is never double-weighted in sampleKIndices
      expect(rightBranch.sampleKIndices).not.toContain(ptsPerSeg);
      const uniqueRightDists = new Set(
        rightBranch.sampleKIndices.map((idx) => bandData.kDistances[idx]!.toFixed(7)),
      );
      expect(uniqueRightDists.size).toBe(rightBranch.sampleKIndices.length);

      // Also verify when extremum explicitly starts on the second duplicate vertex (index 25)
      const secondDupExtremum: BandExtremum = {
        ...bandGap.overall.cbm!,
        kIndex: ptsPerSeg,
        kDist: bandData.kDistances[ptsPerSeg]!,
      };
      const fromSecondDup = computeCarrierEffectiveMass(
        bandData,
        secondDupExtremum,
        'electron',
      );
      expect(fromSecondDup.status).toBe('ok');
      expect(fromSecondDup.branches).toHaveLength(2);
      expect(Math.abs(fromSecondDup.branches[0]!.massRatio! - mLeftTrue)).toBeLessThan(1e-10);
      expect(Math.abs(fromSecondDup.branches[1]!.massRatio! - mRightTrue)).toBeLessThan(1e-10);
      expect(fromSecondDup.branches[0]!.sampleKIndices).not.toContain(ptsPerSeg - 1);
    });

    it('fits interior extremum along a collinear segment with a single symmetric two-sided window', () => {
      const mInteriorTrue = 0.32;
      const nPts = 41;
      const kPoints = linspaceKSegment([0, 0, 0], [0.5, 0, 0], nPts);
      const kpointsText = [
        'Si-like Delta interior CBM',
        String(nPts),
        'Line-mode',
        'Reciprocal',
        '0.0 0.0 0.0 ! G',
        '0.5 0.0 0.0 ! X',
      ].join('\n');

      // Interior minimum at index 32 (k_x = 0.40 in fractional coords)
      const kMinFracX = 0.4;
      const b1Norm = (2 * Math.PI) / CUBIC_LATTICE_A;
      const aE = INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2 / (2 * mInteriorTrue);

      const energiesUp = kPoints.map((kp) => {
        const dkFromGamma = kp[0] * b1Norm;
        const dkFromValley = (kp[0] - kMinFracX) * b1Norm;
        return [0.0 - 2.0 * dkFromGamma * dkFromGamma, 1.12 + aE * dkFromValley * dkFromValley];
      });
      const occupationsUp = kPoints.map(() => [1, 0]);

      const bandData = buildBandDataFixture({
        spinMode: 1,
        kPoints,
        kpointsText,
        energiesUp,
        occupationsUp,
      });
      const bandGap = computeBandGap(bandData, 0.5);
      expect(bandGap.overall.cbm?.kIndex).toBe(32);

      const analysis = analyzeBandEdges({ bandData, bandGap });
      expect(analysis.electronMass.status).toBe('ok');
      expect(analysis.electronMass.branches).toHaveLength(1);
      const symBranch = analysis.electronMass.branches[0]!;
      expect(symBranch.side).toBe('symmetric');
      expect(symBranch.directionLabel).toBe('Γ <-> X');
      expect(symBranch.fitPointCount).toBe(5);
      // Balanced 2 left + center (32) + 2 right
      expect(symBranch.sampleKIndices).toEqual([30, 31, 32, 33, 34]);
      expect(Math.abs(symBranch.massRatio! - mInteriorTrue)).toBeLessThan(1e-10);
      expect(Math.abs(symBranch.dkVertex)).toBeLessThan(1e-12);
      expect(symBranch.rSquared).toBeGreaterThan(1 - 1e-12);
      expect(symBranch.rmseEv).toBeLessThan(1e-12);
    });

    it('detects degenerate heavy/light hole bands at extremum and reports exact degenerateBandFits', () => {
      const mLightTrue = 0.12;
      const mHeavyTrue = 0.55;
      const nPts = 21;
      const kPoints = linspaceKSegment([0, 0, 0], [0.5, 0, 0], nPts);
      const b1Norm = (2 * Math.PI) / CUBIC_LATTICE_A;
      const aLight = -INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2 / (2 * mLightTrue);
      const aHeavy = -INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2 / (2 * mHeavyTrue);

      const energiesUp = kPoints.map((kp) => {
        const dk = kp[0] * b1Norm;
        return [
          0.0 + aLight * dk * dk, // band 0: light hole (lower energy away from Gamma)
          0.0 + aHeavy * dk * dk, // band 1: heavy hole (degenerate at Gamma)
          1.5 + 10.0 * dk * dk,   // band 2: conduction band
        ];
      });
      const occupationsUp = kPoints.map(() => [1, 1, 0]);

      const bandData = buildBandDataFixture({
        spinMode: 1,
        kPoints,
        energiesUp,
        occupationsUp,
      });
      const bandGap = computeBandGap(bandData, 0.7);
      const analysis = analyzeBandEdges({ bandData, bandGap });

      expect(analysis.holeMass.status).toBe('ok');
      expect(analysis.holeMass.degenerateBandCount).toBe(2);
      expect(analysis.holeMass.degenerateBandIndices).toEqual([0, 1]);
      const branch = analysis.holeMass.branches[0]!;
      expect(branch.degenerateBandFits).toHaveLength(2);
      expect(Math.abs(branch.degenerateBandFits[0]!.massRatio! - mLightTrue)).toBeLessThan(1e-10);
      expect(Math.abs(branch.degenerateBandFits[1]!.massRatio! - mHeavyTrue)).toBeLessThan(1e-10);
    });

    it('recovers exact effective mass on an asymmetric off-diagonal triclinic lattice (A != A^T)', () => {
      // Explicitly assert lattice asymmetry per AGENTS.md §4.3(1)
      expect(TRICLINIC_LATTICE[0][1]).not.toBe(TRICLINIC_LATTICE[1][0]);
      expect(TRICLINIC_LATTICE[0][2]).not.toBe(TRICLINIC_LATTICE[2][0]);
      expect(TRICLINIC_LATTICE[1][2]).not.toBe(TRICLINIC_LATTICE[2][1]);

      const mETrue = 0.21;
      const mHTrue = 0.37;
      const nPts = 31;
      const startFrac: readonly [number, number, number] = [0.0, 0.0, 0.0];
      const endFrac: readonly [number, number, number] = [0.5, -0.25, 0.5];
      const kPoints = linspaceKSegment(startFrac, endFrac, nPts);

      // Compute exact |dk_cart| independently via cross-product B = 2*pi*(A^-1)^T
      const recipB = independentReciprocalRows(TRICLINIC_LATTICE);
      const aE = INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2 / (2 * mETrue);
      const aH = -INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2 / (2 * mHTrue);

      const energiesUp = kPoints.map((kp) => {
        const dkCart = independentCartStepNorm(
          [kp[0] - startFrac[0], kp[1] - startFrac[1], kp[2] - startFrac[2]],
          recipB,
        );
        return [-0.3 + aH * dkCart * dkCart, 1.45 + aE * dkCart * dkCart];
      });
      const occupationsUp = kPoints.map(() => [1, 0]);

      const bandData = buildBandDataFixture({
        spinMode: 1,
        lattice: TRICLINIC_LATTICE,
        kPoints,
        energiesUp,
        occupationsUp,
      });
      expect(bandData.reciprocalCorrected).toBe(true);

      const bandGap = computeBandGap(bandData, 0.5);
      const analysis = analyzeBandEdges({ bandData, bandGap });

      expect(analysis.electronMass.status).toBe('ok');
      expect(analysis.holeMass.status).toBe('ok');
      expect(Math.abs(analysis.electronMass.branches[0]!.massRatio! - mETrue)).toBeLessThan(1e-10);
      expect(Math.abs(analysis.holeMass.branches[0]!.massRatio! - mHTrue)).toBeLessThan(1e-10);
      expect(analysis.electronMass.branches[0]!.rSquared).toBeGreaterThan(1 - 1e-12);
      expect(analysis.holeMass.branches[0]!.rmseEv).toBeLessThan(1e-12);
    });

    it('relaxes maxDeltaK radius on coarse grids to nearest 3 points and classifies good/fair/poor R^2 tiers', () => {
      // Coarse grid: step dk = 0.25 A^-1 > MAX_DELTA_K (0.15 A^-1), 4 points total -> relaxes to 3 points
      const mTrue = 0.42;
      const b1Norm = (2 * Math.PI) / CUBIC_LATTICE_A; // ~1.0704 A^-1
      const kPoints: Array<readonly [number, number, number]> = [
        [0.0, 0, 0],
        [0.2, 0, 0], // dk ~ 0.214 > 0.15
        [0.4, 0, 0], // dk ~ 0.428
        [0.6, 0, 0],
      ];
      const aE = INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2 / (2 * mTrue);
      const energiesUp = kPoints.map((kp) => {
        const dk = kp[0] * b1Norm;
        return [-1.0 - dk * dk, 1.0 + aE * dk * dk];
      });
      const bandData = buildBandDataFixture({
        spinMode: 1,
        kPoints,
        energiesUp,
        occupationsUp: kPoints.map(() => [1, 0]),
      });
      const bandGap = computeBandGap(bandData, 0.0);
      const coarseRes = computeCarrierEffectiveMass(bandData, bandGap.overall.cbm, 'electron');
      expect(coarseRes.status).toBe('ok');
      expect(coarseRes.branches[0]!.fitPointCount).toBe(3);
      expect(Math.abs(coarseRes.branches[0]!.massRatio! - mTrue)).toBeLessThan(1e-10);

      // Non-parabolic residuals producing 'fair' (0.95 <= R^2 < 0.99) and 'poor' (R^2 < 0.95)
      const denseK = linspaceKSegment([0, 0, 0], [0.12, 0, 0], 7);
      const fairEnergies = denseK.map((kp, idx) => {
        const dk = kp[0] * b1Norm;
        const base = 1.0 + 10.0 * dk * dk;
        const perturb = idx === 2 ? 0.008 : idx === 3 ? -0.008 : 0;
        return [-1.0, base + perturb];
      });
      const fairData = buildBandDataFixture({
        spinMode: 1,
        kPoints: denseK,
        energiesUp: fairEnergies,
        occupationsUp: denseK.map(() => [1, 0]),
      });
      const fairRes = computeCarrierEffectiveMass(
        fairData,
        { energy: 1.0, kIndex: 0, kDist: 0, kLabel: 'Γ', bandIndex: 1, spin: 'up' },
        'electron',
      );
      expect(fairRes.status).toBe('ok');
      expect(fairRes.branches[0]!.rSquared).toBeGreaterThanOrEqual(0.95);
      expect(fairRes.branches[0]!.rSquared).toBeLessThan(0.99);
      expect(fairRes.branches[0]!.quality).toBe('fair');

      const poorEnergies = denseK.map((kp, idx) => {
        const dk = kp[0] * b1Norm;
        const base = 1.0 + 10.0 * dk * dk;
        const perturb = idx === 2 ? 0.014 : idx === 3 ? -0.014 : 0;
        return [-1.0, base + perturb];
      });
      const poorData = buildBandDataFixture({
        spinMode: 1,
        kPoints: denseK,
        energiesUp: poorEnergies,
        occupationsUp: denseK.map(() => [1, 0]),
      });
      const poorRes = computeCarrierEffectiveMass(
        poorData,
        { energy: 1.0, kIndex: 0, kDist: 0, kLabel: 'Γ', bandIndex: 1, spin: 'up' },
        'electron',
      );
      expect(poorRes.status).toBe('ok');
      expect(poorRes.branches[0]!.rSquared).toBeLessThan(0.95);
      expect(poorRes.branches[0]!.quality).toBe('poor');
    });
  });

  describe('degenerate boundaries and full EffectiveMassStatus coverage', () => {
    it('never crosses segmentBreaks at an X|K discontinuity even when kDistances are equal', () => {
      const mLeftTrue = 0.22;
      const ptsPerSeg = 11;
      // Discontinuous path: G -> X | K -> G
      const seg1 = linspaceKSegment([0.0, 0.0, 0.0], [0.5, 0.0, 0.0], ptsPerSeg);
      const seg2 = linspaceKSegment([0.375, 0.375, 0.75], [0.0, 0.0, 0.0], ptsPerSeg);
      const kPoints = [...seg1, ...seg2];
      const kpointsText = [
        'Discontinuous G-X|K-G',
        String(ptsPerSeg),
        'Line-mode',
        'Reciprocal',
        '0.0 0.0 0.0 ! G',
        '0.5 0.0 0.0 ! X',
        '0.375 0.375 0.75 ! K',
        '0.0 0.0 0.0 ! G',
      ].join('\n');

      const bNorm = (2 * Math.PI) / CUBIC_LATTICE_A;
      const aLeft = INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2 / (2 * mLeftTrue);

      const energiesUp = kPoints.map((kp, idx) => {
        if (idx < ptsPerSeg) {
          const dkFromX = (0.5 - kp[0]) * bNorm;
          return [-0.5 - dkFromX * dkFromX, 1.2 + aLeft * dkFromX * dkFromX];
        }
        // Completely different high-energy dispersion on K -> G segment across the break
        return [-2.0, 5.0 + idx * 0.5];
      });
      const bandData = buildBandDataFixture({
        spinMode: 1,
        kPoints,
        kpointsText,
        energiesUp,
        occupationsUp: kPoints.map(() => [1, 0]),
      });
      expect(bandData.segmentBreaks).toEqual([ptsPerSeg]);
      // At break index, kDistances[11] === kDistances[10]
      expect(bandData.kDistances[ptsPerSeg]).toBe(bandData.kDistances[ptsPerSeg - 1]);

      const bandGap = computeBandGap(bandData, 0.4);
      expect(bandGap.overall.cbm?.kIndex).toBe(ptsPerSeg - 1);

      const analysis = analyzeBandEdges({ bandData, bandGap });
      expect(analysis.electronMass.status).toBe('ok');
      // Only the left branch (X -> G) may exist; must NOT cross break onto K -> G!
      expect(analysis.electronMass.branches).toHaveLength(1);
      expect(analysis.electronMass.branches[0]!.side).toBe('left');
      expect(analysis.electronMass.branches[0]!.directionLabel).toBe('X -> Γ');
      expect(Math.abs(analysis.electronMass.branches[0]!.massRatio! - mLeftTrue)).toBeLessThan(
        1e-10,
      );
      expect(
        analysis.electronMass.branches[0]!.sampleKIndices.every((k) => k < ptsPerSeg),
      ).toBe(true);
    });

    it('reports flat-band, invalid-curvature, metallic, insufficient-points, uncorrected-k-axis, and no-extremum without NaN or Infinity', () => {
      const nPts = 11;
      const kPoints = linspaceKSegment([0, 0, 0], [0.2, 0, 0], nPts);
      const b1Norm = (2 * Math.PI) / CUBIC_LATTICE_A;

      // 1. Flat band (a = 0)
      const flatData = buildBandDataFixture({
        spinMode: 1,
        kPoints,
        energiesUp: kPoints.map(() => [0.0, 2.0]),
        occupationsUp: kPoints.map(() => [1, 0]),
      });
      const flatRes = computeCarrierEffectiveMass(
        flatData,
        { energy: 2.0, kIndex: 0, kDist: 0, kLabel: 'Γ', bandIndex: 1, spin: 'up' },
        'electron',
      );
      expect(flatRes.status).toBe('flat-band');
      expect(flatRes.branches[0]!.massRatio).toBeNull();
      expect(Number.isFinite(flatRes.branches[0]!.curvatureEvA2)).toBe(true);
      expect(Number.isFinite(flatRes.branches[0]!.rSquared)).toBe(true);

      // 2. Invalid curvature (downward parabola for electron, upward parabola for hole)
      const wrongCurveData = buildBandDataFixture({
        spinMode: 1,
        kPoints,
        energiesUp: kPoints.map((kp) => {
          const dk = kp[0] * b1Norm;
          return [0.0 + 12.0 * dk * dk, 2.0 - 12.0 * dk * dk];
        }),
        occupationsUp: kPoints.map(() => [1, 0]),
      });
      const wrongE = computeCarrierEffectiveMass(
        wrongCurveData,
        { energy: 2.0, kIndex: 0, kDist: 0, kLabel: 'Γ', bandIndex: 1, spin: 'up' },
        'electron',
      );
      expect(wrongE.status).toBe('invalid-curvature');
      expect(wrongE.branches[0]!.massRatio).toBeNull();

      const wrongH = computeCarrierEffectiveMass(
        wrongCurveData,
        { energy: 0.0, kIndex: 0, kDist: 0, kLabel: 'Γ', bandIndex: 0, spin: 'up' },
        'hole',
      );
      expect(wrongH.status).toBe('invalid-curvature');
      expect(wrongH.branches[0]!.massRatio).toBeNull();

      // 3. Metallic system
      const metalData = buildBandDataFixture({
        spinMode: 1,
        kPoints: [
          [0, 0, 0],
          [0.25, 0, 0],
          [0.5, 0, 0],
        ],
        energiesUp: [
          [-0.4, 2.0],
          [0.1, 2.3],
          [0.5, 2.6],
        ],
      });
      const metalGap = computeBandGap(metalData, 0.0);
      const metalAnalysis = analyzeBandEdges({ bandData: metalData, bandGap: metalGap });
      expect(metalAnalysis.holeMass.status).toBe('metallic');
      expect(metalAnalysis.electronMass.status).toBe('metallic');
      expect(metalAnalysis.vbmOrbital.status).toBe('no-extremum');

      // 4. vasp_gam single k-point and 2-point coarse segment -> insufficient-points
      const gammaOnlyData = buildBandDataFixture({
        spinMode: 1,
        kPoints: [[0, 0, 0]],
        energiesUp: [[0.0, 1.5]],
        occupationsUp: [[1, 0]],
      });
      const gammaGap = computeBandGap(gammaOnlyData, 0.7);
      const gammaAnalysis = analyzeBandEdges({ bandData: gammaOnlyData, bandGap: gammaGap });
      expect(gammaAnalysis.electronMass.status).toBe('insufficient-points');
      expect(gammaAnalysis.holeMass.status).toBe('insufficient-points');

      const twoPtData = buildBandDataFixture({
        spinMode: 1,
        kPoints: [
          [0, 0, 0],
          [0.5, 0, 0],
        ],
        energiesUp: [
          [0.0, 1.5],
          [-0.5, 2.0],
        ],
        occupationsUp: [
          [1, 0],
          [1, 0],
        ],
      });
      const twoPtGap = computeBandGap(twoPtData, 0.7);
      const twoPtAnalysis = analyzeBandEdges({ bandData: twoPtData, bandGap: twoPtGap });
      expect(twoPtAnalysis.electronMass.status).toBe('insufficient-points');
      expect(twoPtAnalysis.holeMass.status).toBe('insufficient-points');

      // 5. reciprocalCorrected === false -> uncorrected-k-axis
      const uncorrectedData = buildBandDataFixture({
        spinMode: 1,
        lattice: null,
        kPoints,
        energiesUp: kPoints.map((kp) => [-kp[0] * kp[0], 1.5 + kp[0] * kp[0]]),
        occupationsUp: kPoints.map(() => [1, 0]),
      });
      expect(uncorrectedData.reciprocalCorrected).toBe(false);
      const uncorrectedGap = computeBandGap(uncorrectedData, 0.7);
      const uncorrectedAnalysis = analyzeBandEdges({
        bandData: uncorrectedData,
        bandGap: uncorrectedGap,
      });
      expect(uncorrectedAnalysis.electronMass.status).toBe('uncorrected-k-axis');
      expect(uncorrectedAnalysis.holeMass.status).toBe('uncorrected-k-axis');

      // 6. Null / out-of-range extremum -> no-extremum
      const noExt = computeCarrierEffectiveMass(flatData, null, 'electron');
      expect(noExt.status).toBe('no-extremum');
    });

    it('returns unfolded-unsupported for effective mass while resolving orbital character via primToSuperKIndex in unfolded mode', () => {
      // 3 primitive k-points mapping to supercell PROCAR k-points [2, 0, 1]
      const unfoldedBand: UnfoldedBandData = {
        spinMode: 1,
        isSpinorSoc: false,
        isGammaOnly: false,
        nPrimKpoints: 3,
        nSuperBands: 3,
        transformMatrix: [
          [2, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
        kDistances: Float64Array.from([0, 0.2, 0.4]),
        kPointsPrimFrac: Float64Array.from([0, 0, 0, 0.25, 0, 0, 0.5, 0, 0]),
        segmentBreaks: [],
        ticks: [
          { kDist: 0, label: 'Γ', isDiscontinuity: false },
          { kDist: 0.4, label: 'X', isDiscontinuity: false },
        ],
        primToSuperKIndex: Int32Array.from([2, 0, 1]),
        // At primK=0: band 0 is VBM (0.0 eV, P=0.95), band 1 is ghost degenerate VBM (0.0 eV, P=0.01), band 2 is CBM (1.8 eV, P=0.90)
        energiesUp: Float64Array.from([
          0.0, 0.0, 1.8,
          -0.3, -0.5, 2.2,
          -0.6, -0.8, 2.6,
        ]),
        energiesDown: null,
        weightsUp: Float32Array.from([
          0.95, 0.01, 0.90,
          0.90, 0.85, 0.88,
          0.92, 0.80, 0.86,
        ]),
        weightsDown: null,
        eFermiFromWavecar: 0.9,
        computedEnergyWindowRel: [-6, 6],
      };

      const unfoldedBandAsBandData: BandStructureData = {
        spinMode: 1,
        nKpoints: 3,
        nBands: 3,
        nElectrons: null,
        kPointsFrac: unfoldedBand.kPointsPrimFrac,
        kDistances: unfoldedBand.kDistances,
        segmentBreaks: [],
        ticks: unfoldedBand.ticks,
        energiesUp: unfoldedBand.energiesUp,
        energiesDown: null,
        occupationsUp: null,
        occupationsDown: null,
        reciprocalCorrected: true,
      };
      const bandGap = computeBandGap(unfoldedBandAsBandData, 0.9, {
        spectralWeightsUp: unfoldedBand.weightsUp,
        minSpectralWeight: 0.05,
      });

      // Supercell PROCAR has 3 k-points; primK=0 maps to superK=2
      const projectedBand = buildProjectedFixture({
        spinMode: 1,
        nKpoints: 3,
        nBands: 3,
        speciesNames: ['Pb', 'Br'],
        lorbit: 10,
        populateUp: (setW) => {
          // superK=2, band 0 (real VBM, P=0.95): Br-p = 0.75, Pb-s = 0.25
          setW(0, 0, 2, 0, 0.25); // Pb-s
          setW(1, 1, 2, 0, 0.75); // Br-p
          // superK=2, band 1 (ghost band, P=0.01 < 0.05): Pb-d = 1.0 (must be excluded!)
          setW(0, 2, 2, 1, 1.0);
          // superK=2, band 2 (CBM, P=0.90): Pb-p = 0.80, Br-s = 0.20
          setW(0, 1, 2, 2, 0.8);
          setW(1, 0, 2, 2, 0.2);
        },
      });

      const analysis = analyzeBandEdges({
        bandData: unfoldedBandAsBandData,
        bandGap,
        projectedBand,
        unfoldedBand,
        showUnfolded: true,
        minSpectralWeight: 0.05,
      });

      expect(analysis.isUnfolded).toBe(true);
      expect(analysis.holeMass.status).toBe('unfolded-unsupported');
      expect(analysis.electronMass.status).toBe('unfolded-unsupported');

      // VBM orbital must exclude ghost band 1 and resolve superK=2 accurately
      expect(analysis.vbmOrbital.status).toBe('ok');
      expect(analysis.vbmOrbital.degenerateBandCount).toBe(1);
      expect(analysis.vbmOrbital.bandIndices).toEqual([0]);
      expect(analysis.vbmOrbital.bySpeciesShell[0]!.label).toBe('Br-p');
      expect(analysis.vbmOrbital.bySpeciesShell[0]!.percent).toBeCloseTo(75, 6);
      expect(analysis.vbmOrbital.bySpeciesShell[1]!.label).toBe('Pb-s');
      expect(analysis.vbmOrbital.bySpeciesShell[1]!.percent).toBeCloseTo(25, 6);

      expect(analysis.cbmOrbital.status).toBe('ok');
      expect(analysis.cbmOrbital.bySpeciesShell[0]!.label).toBe('Pb-p');
      expect(analysis.cbmOrbital.bySpeciesShell[0]!.percent).toBeCloseTo(80, 6);
      expect(analysis.cbmOrbital.bySpeciesShell[1]!.label).toBe('Br-s');
      expect(analysis.cbmOrbital.bySpeciesShell[1]!.percent).toBeCloseTo(20, 6);
    });
  });

  describe('band-edge orbital character attribution', () => {
    it('averages LORBIT=11 triply degenerate p-bands to exact 1/3 each for px, py, pz and supports single-band mode', () => {
      // 3 degenerate valence bands at k=0 (within 1e-3 eV), each pure py, pz, or px on I
      const bandData = buildBandDataFixture({
        spinMode: 1,
        kPoints: [
          [0, 0, 0],
          [0.5, 0, 0],
        ],
        energiesUp: [
          [0.0, 0.0002, 0.0004, 1.8],
          [-0.6, -0.5, -0.4, 2.3],
        ],
        occupationsUp: [
          [1, 1, 1, 0],
          [1, 1, 1, 0],
        ],
      });
      const bandGap = computeBandGap(bandData, 0.9);
      const projectedBand = buildProjectedFixture({
        spinMode: 1,
        nKpoints: 2,
        nBands: 4,
        speciesNames: ['Pb', 'I'],
        lorbit: 11,
        populateUp: (setW) => {
          // LORBIT=11 indices: 0=s, 1=py, 2=pz, 3=px
          setW(1, 1, 0, 0, 0.9); // band 0: I-py
          setW(1, 2, 0, 1, 0.9); // band 1: I-pz
          setW(1, 3, 0, 2, 0.9); // band 2: I-px
          // Tiny sub-1e-4 noise on Pb-s across all 3 bands (must be filtered out)
          setW(0, 0, 0, 0, 1e-5);
          setW(0, 0, 0, 1, 1e-5);
          setW(0, 0, 0, 2, 1e-5);
          // CBM band 3: Pb-pz = 0.6, Pb-px = 0.3, I-s = 0.1
          setW(0, 2, 0, 3, 0.6);
          setW(0, 3, 0, 3, 0.3);
          setW(1, 0, 0, 3, 0.1);
        },
      });

      const groupVbm = computeBandEdgeOrbitalCharacter(
        bandData,
        projectedBand,
        bandGap.overall.vbm,
        { aggregation: 'degenerate-group' },
      );
      expect(groupVbm.status).toBe('ok');
      expect(groupVbm.lorbit).toBe(11);
      expect(groupVbm.degenerateBandCount).toBe(3);
      expect(groupVbm.bandIndices).toEqual([0, 1, 2]);
      expect(groupVbm.bySpecies).toHaveLength(1);
      expect(groupVbm.bySpecies[0]!.species).toBe('I');
      expect(groupVbm.bySpecies[0]!.percent).toBeCloseTo(100, 6);
      expect(groupVbm.bySpeciesShell).toHaveLength(1);
      expect(groupVbm.bySpeciesShell[0]!.label).toBe('I-p');
      expect(groupVbm.bySpeciesShell[0]!.percent).toBeCloseTo(100, 6);

      expect(groupVbm.bySpeciesOrbital).toHaveLength(3);
      const orbByName = new Map(
        groupVbm.bySpeciesOrbital.map((item) => [item.orbital, item.fraction]),
      );
      expect(orbByName.get('px')).toBeCloseTo(1 / 3, 6);
      expect(orbByName.get('py')).toBeCloseTo(1 / 3, 6);
      expect(orbByName.get('pz')).toBeCloseTo(1 / 3, 6);
      const pctSum = groupVbm.bySpeciesOrbital.reduce((acc, item) => acc + item.percent, 0);
      expect(pctSum).toBeCloseTo(100, 6);

      // Single-band mode uses only extremum.bandIndex (band 2 -> I-px = 100%)
      const singleVbm = computeBandEdgeOrbitalCharacter(
        bandData,
        projectedBand,
        bandGap.overall.vbm,
        { aggregation: 'single-band' },
      );
      expect(singleVbm.status).toBe('ok');
      expect(singleVbm.degenerateBandCount).toBe(1);
      expect(singleVbm.bandIndices).toEqual([bandGap.overall.vbm!.bandIndex]);
      expect(singleVbm.bySpeciesOrbital).toHaveLength(1);
      expect(singleVbm.bySpeciesOrbital[0]!.orbital).toBe('px');
      expect(singleVbm.bySpeciesOrbital[0]!.percent).toBeCloseTo(100, 6);
    });

    it('filters LORBIT=10 noise < 1e-4, renormalizes to 100%, and leaves bySpeciesOrbital empty', () => {
      const bandData = buildBandDataFixture({
        spinMode: 1,
        kPoints: [
          [0, 0, 0],
          [0.5, 0, 0],
        ],
        energiesUp: [
          [0.0, 2.0],
          [-0.5, 2.5],
        ],
        occupationsUp: [
          [1, 0],
          [1, 0],
        ],
      });
      const bandGap = computeBandGap(bandData, 1.0);
      const projectedBand = buildProjectedFixture({
        spinMode: 1,
        nKpoints: 2,
        nBands: 2,
        speciesNames: ['Cs', 'Pb', 'Br'],
        lorbit: 10,
        populateUp: (setW) => {
          // VBM: Br-p = 0.72, Pb-s = 0.28, Cs-s = 0.00005 (< 1e-4 noise)
          setW(2, 1, 0, 0, 0.72);
          setW(1, 0, 0, 0, 0.28);
          setW(0, 0, 0, 0, 0.00005);
        },
      });

      const vbmOrb = computeBandEdgeOrbitalCharacter(
        bandData,
        projectedBand,
        bandGap.overall.vbm,
      );
      expect(vbmOrb.status).toBe('ok');
      expect(vbmOrb.lorbit).toBe(10);
      expect(vbmOrb.bySpeciesOrbital).toEqual([]);
      expect(vbmOrb.bySpecies.map((s) => s.species)).toEqual(['Br', 'Pb']);
      expect(vbmOrb.bySpecies[0]!.percent).toBeCloseTo(72, 5);
      expect(vbmOrb.bySpecies[1]!.percent).toBeCloseTo(28, 5);
      const sumSpeciesPct = vbmOrb.bySpecies.reduce((s, item) => s + item.percent, 0);
      expect(sumSpeciesPct).toBeCloseTo(100, 6);
      const sumShellPct = vbmOrb.bySpeciesShell.reduce((s, item) => s + item.percent, 0);
      expect(sumShellPct).toBeCloseTo(100, 6);
    });

    it('indexes ISPIN=2 cross-spin extrema (vbm.spin=up, cbm.spin=down) independently for both mass and orbital weights', () => {
      const mHUpTrue = 0.28;
      const mEDownTrue = 0.16;
      const nPts = 21;
      const kPoints = linspaceKSegment([0, 0, 0], [0.5, 0, 0], nPts);
      const b1Norm = (2 * Math.PI) / CUBIC_LATTICE_A;
      const aHUp = -INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2 / (2 * mHUpTrue);
      const aEDown = INDEPENDENT_HBAR_SQ_OVER_ME_EV_A2 / (2 * mEDownTrue);

      // Spin-up: VBM = 0.30 eV at Gamma (overall VBM), CBM = 2.40 eV
      // Spin-down: VBM = -0.40 eV, CBM = 1.50 eV at Gamma (overall CBM)
      const energiesUp = kPoints.map((kp) => {
        const dk = kp[0] * b1Norm;
        return [0.3 + aHUp * dk * dk, 2.4 + 5.0 * dk * dk];
      });
      const energiesDown = kPoints.map((kp) => {
        const dk = kp[0] * b1Norm;
        return [-0.4 - 3.0 * dk * dk, 1.5 + aEDown * dk * dk];
      });
      const occ = kPoints.map(() => [1, 0]);

      const bandData = buildBandDataFixture({
        spinMode: 2,
        kPoints,
        energiesUp,
        energiesDown,
        occupationsUp: occ,
        occupationsDown: occ,
      });
      const bandGap = computeBandGap(bandData, 0.9);
      expect(bandGap.overall.vbm?.spin).toBe('up');
      expect(bandGap.overall.cbm?.spin).toBe('down');

      const projectedBand = buildProjectedFixture({
        spinMode: 2,
        nKpoints: nPts,
        nBands: 2,
        speciesNames: ['Mn', 'O'],
        lorbit: 10,
        populateUp: (setW) => {
          // Spin-up VBM (k=0, b=0): O-p 60%, Mn-d 40%
          setW(1, 1, 0, 0, 0.6);
          setW(0, 2, 0, 0, 0.4);
          // Spin-up CBM (k=0, b=1): O-s 100% (must NOT be read for spin-down CBM!)
          setW(1, 0, 0, 1, 1.0);
        },
        populateDown: (setW) => {
          // Spin-down CBM (k=0, b=1): Mn-d 85%, O-p 15%
          setW(0, 2, 0, 1, 0.85);
          setW(1, 1, 0, 1, 0.15);
        },
      });

      const analysis = analyzeBandEdges({
        bandData,
        bandGap,
        projectedBand,
        spinDisplay: 'both',
      });

      // Effective masses use spin-up for VBM and spin-down for CBM
      expect(analysis.holeMass.status).toBe('ok');
      expect(analysis.holeMass.spin).toBe('up');
      expect(Math.abs(analysis.holeMass.branches[0]!.massRatio! - mHUpTrue)).toBeLessThan(1e-10);

      expect(analysis.electronMass.status).toBe('ok');
      expect(analysis.electronMass.spin).toBe('down');
      expect(Math.abs(analysis.electronMass.branches[0]!.massRatio! - mEDownTrue)).toBeLessThan(
        1e-10,
      );

      // Orbital character reads weightsUp for VBM and weightsDown for CBM
      expect(analysis.vbmOrbital.status).toBe('ok');
      expect(analysis.vbmOrbital.spin).toBe('up');
      expect(analysis.vbmOrbital.bySpeciesShell[0]!.label).toBe('O-p');
      expect(analysis.vbmOrbital.bySpeciesShell[0]!.percent).toBeCloseTo(60, 5);
      expect(analysis.vbmOrbital.bySpeciesShell[1]!.label).toBe('Mn-d');
      expect(analysis.vbmOrbital.bySpeciesShell[1]!.percent).toBeCloseTo(40, 5);

      expect(analysis.cbmOrbital.status).toBe('ok');
      expect(analysis.cbmOrbital.spin).toBe('down');
      expect(analysis.cbmOrbital.bySpeciesShell[0]!.label).toBe('Mn-d');
      expect(analysis.cbmOrbital.bySpeciesShell[0]!.percent).toBeCloseTo(85, 5);
      expect(analysis.cbmOrbital.bySpeciesShell[1]!.label).toBe('O-p');
      expect(analysis.cbmOrbital.bySpeciesShell[1]!.percent).toBeCloseTo(15, 5);
    });

    it('enforces all orbital degradation statuses (no-procar, procar-mismatch, spin-channel-missing, zero-weight, no-extremum)', () => {
      const bandData = buildBandDataFixture({
        spinMode: 2,
        kPoints: [
          [0, 0, 0],
          [0.5, 0, 0],
        ],
        energiesUp: [
          [0.0, 2.0],
          [-0.4, 2.5],
        ],
        energiesDown: [
          [-0.2, 1.8],
          [-0.5, 2.3],
        ],
        occupationsUp: [
          [1, 0],
          [1, 0],
        ],
        occupationsDown: [
          [1, 0],
          [1, 0],
        ],
      });
      const bandGap = computeBandGap(bandData, 0.9);
      const vbmUp = bandGap.overall.vbm!;
      const cbmDown = bandGap.overall.cbm!;

      // 1. no-extremum
      const noExt = computeBandEdgeOrbitalCharacter(bandData, null, null);
      expect(noExt.status).toBe('no-extremum');

      // 2. no-procar
      const noProcar = computeBandEdgeOrbitalCharacter(bandData, null, vbmUp);
      expect(noProcar.status).toBe('no-procar');

      // 3. procar-mismatch (wrong k-point count)
      const mismatchedProcar = buildProjectedFixture({
        spinMode: 2,
        nKpoints: 5,
        nBands: 2,
        speciesNames: ['Si'],
        lorbit: 10,
      });
      const mismatchRes = computeBandEdgeOrbitalCharacter(
        bandData,
        mismatchedProcar,
        vbmUp,
      );
      expect(mismatchRes.status).toBe('procar-mismatch');

      // 4. spin-channel-missing (weightsDown === null when spin === 'down'; must NEVER fall back to weightsUp)
      const missingDownProcar = buildProjectedFixture({
        spinMode: 2,
        nKpoints: 2,
        nBands: 2,
        speciesNames: ['Si'],
        lorbit: 10,
        omitWeightsDown: true,
        populateUp: (setW) => {
          setW(0, 1, 0, 1, 0.9); // populated in weightsUp to verify it is NOT misread
        },
      });
      const missingDownRes = computeBandEdgeOrbitalCharacter(
        bandData,
        missingDownProcar,
        cbmDown,
      );
      expect(missingDownRes.status).toBe('spin-channel-missing');
      expect(missingDownRes.bySpecies).toEqual([]);

      // 5. zero-weight (all weights are 0 at extremum)
      const zeroWeightProcar = buildProjectedFixture({
        spinMode: 2,
        nKpoints: 2,
        nBands: 2,
        speciesNames: ['Si'],
        lorbit: 10,
      });
      const zeroRes = computeBandEdgeOrbitalCharacter(
        bandData,
        zeroWeightProcar,
        vbmUp,
      );
      expect(zeroRes.status).toBe('zero-weight');
      expect(zeroRes.totalProjectedWeight).toBe(0);

      // 6. Unfolded primToSuperKIndex === -1 -> procar-mismatch
      const missingSuperKUnfolded: UnfoldedBandData = {
        spinMode: 1,
        isSpinorSoc: false,
        isGammaOnly: false,
        nPrimKpoints: 2,
        nSuperBands: 2,
        transformMatrix: [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
        kDistances: Float64Array.from([0, 0.5]),
        kPointsPrimFrac: Float64Array.from([0, 0, 0, 0.5, 0, 0]),
        segmentBreaks: [],
        ticks: [],
        primToSuperKIndex: Int32Array.from([-1, 0]),
        energiesUp: Float64Array.from([0.0, 2.0, -0.5, 2.5]),
        energiesDown: null,
        weightsUp: Float32Array.from([0.9, 0.9, 0.9, 0.9]),
        weightsDown: null,
        eFermiFromWavecar: 1.0,
        computedEnergyWindowRel: null,
      };
      const unfoldedMismatch = computeBandEdgeOrbitalCharacter(
        bandData,
        zeroWeightProcar,
        vbmUp,
        { unfoldedBand: missingSuperKUnfolded },
      );
      expect(unfoldedMismatch.status).toBe('procar-mismatch');
    });
  });
});
