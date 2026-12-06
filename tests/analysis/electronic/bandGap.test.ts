import { describe, expect, it } from 'vitest';
import type { Mat3 } from '../../../src/core/types';
import {
  buildKPathTicks,
  computeBandGap,
  computeReciprocalKDistances,
  parseKpointsLineMode,
  type BandStructureData,
} from '../../../src/analysis/electronic';

const CUBIC_CSPBBR3: Mat3 = [
  [5.87, 0, 0],
  [0, 5.87, 0],
  [0, 0, 5.87],
];

function makeBandData(params: {
  spinMode: 1 | 2;
  kPoints: readonly [number, number, number][];
  kpointsText?: string;
  energiesUp: number[][]; // [k][b]
  energiesDown?: number[][];
  occupationsUp?: number[][];
  occupationsDown?: number[][];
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
  const breaks = kp ? kp.segmentBreaks : [];
  const { kDistances, reciprocalCorrected } = computeReciprocalKDistances(
    kPointsFrac,
    CUBIC_CSPBBR3,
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

describe('bandGap', () => {
  it('identifies direct band gap at R for ideal cubic CsPbBr3', () => {
    const kpointsText = [
      'Cubic perovskite path',
      '2',
      'Line-mode',
      'Reciprocal',
      '0.0 0.0 0.0 ! G',
      '0.5 0.0 0.0 ! X',
      '0.5 0.0 0.0 ! X',
      '0.5 0.5 0.5 ! R',
    ].join('\n');

    const bandData = makeBandData({
      spinMode: 1,
      kpointsText,
      kPoints: [
        [0.0, 0.0, 0.0], // G
        [0.5, 0.0, 0.0], // X
        [0.5, 0.0, 0.0], // X
        [0.5, 0.5, 0.5], // R
      ],
      energiesUp: [
        [-1.1, 3.8],
        [-0.6, 3.1],
        [-0.6, 3.1],
        [0.2, 2.05], // VBM = 0.20, CBM = 2.05 at R -> Eg = 1.85 eV direct
      ],
      occupationsUp: [
        [1, 0],
        [1, 0],
        [1, 0],
        [1, 0],
      ],
    });

    const result = computeBandGap(bandData, 1.0);
    expect(result.spinDown).toBeNull();
    expect(result.overall.isMetal).toBe(false);
    expect(result.overall.isDirect).toBe(true);
    expect(result.overall.gapEv).toBeCloseTo(1.85, 6);
    expect(result.overall.vbm?.kLabel).toBe('R');
    expect(result.overall.cbm?.kLabel).toBe('R');
    expect(result.overall.vbm?.kIndex).toBe(3);
    expect(result.overall.cbm?.kIndex).toBe(3);
  });

  it('recognizes direct gap across periodically equivalent repeated Gamma endpoints', () => {
    const bandData = makeBandData({
      spinMode: 1,
      kPoints: [
        [0.0, 0.0, 0.0], // start Gamma
        [0.5, 0.0, 0.0], // X
        [0.0, 0.0, 0.0], // end Gamma
      ],
      energiesUp: [
        [0.0, 2.5], // VBM at k=0 (Gamma)
        [-0.8, 3.0],
        [-0.01, 2.1], // CBM at k=2 (same Gamma)
      ],
      occupationsUp: [
        [1, 0],
        [1, 0],
        [1, 0],
      ],
    });

    const result = computeBandGap(bandData, 1.0);
    expect(result.overall.isMetal).toBe(false);
    expect(result.overall.isDirect).toBe(true);
    expect(result.overall.gapEv).toBeCloseTo(2.1, 6);
  });

  it('identifies indirect band gap semiconductor (VBM at Gamma, CBM at X)', () => {
    const kpointsText = [
      'Indirect path',
      '2',
      'Line-mode',
      'Reciprocal',
      '0.0 0.0 0.0 ! GAMMA',
      '0.5 0.0 0.0 ! X',
    ].join('\n');

    const bandData = makeBandData({
      spinMode: 1,
      kpointsText,
      kPoints: [
        [0.0, 0.0, 0.0],
        [0.5, 0.0, 0.0],
      ],
      energiesUp: [
        [0.0, 2.4], // VBM = 0.0 at Gamma
        [-0.7, 1.12], // CBM = 1.12 at X
      ],
    });

    const result = computeBandGap(bandData, 0.5);
    expect(result.overall.isMetal).toBe(false);
    expect(result.overall.isDirect).toBe(false);
    expect(result.overall.gapEv).toBeCloseTo(1.12, 6);
    expect(result.overall.vbm?.kLabel).toBe('Γ');
    expect(result.overall.cbm?.kLabel).toBe('X');
  });

  it('classifies metallic state via Fermi crossing, occupation crossing, and band overlap', () => {
    // 1. Occupation crossing within a single band
    const metalOcc = makeBandData({
      spinMode: 1,
      kPoints: [
        [0.0, 0.0, 0.0],
        [0.5, 0.0, 0.0],
      ],
      energiesUp: [
        [-1.0, -0.3],
        [-0.8, 0.4],
      ],
      occupationsUp: [
        [1.0, 0.85],
        [1.0, 0.12],
      ],
    });
    const resOcc = computeBandGap(metalOcc, 0.0);
    expect(resOcc.overall.isMetal).toBe(true);
    expect(resOcc.overall.gapEv).toBe(0);

    // 2. Fermi crossing without occupation array
    const metalFermi = makeBandData({
      spinMode: 1,
      kPoints: [
        [0.0, 0.0, 0.0],
        [0.5, 0.0, 0.0],
      ],
      energiesUp: [
        [-0.4, 2.0],
        [0.5, 2.5],
      ],
    });
    const resFermi = computeBandGap(metalFermi, 0.0);
    expect(resFermi.overall.isMetal).toBe(true);
    expect(resFermi.overall.gapEv).toBe(0);

    // 3. Semimetallic indirect overlap (VBM > CBM)
    const semimetal = makeBandData({
      spinMode: 1,
      kPoints: [
        [0.0, 0.0, 0.0],
        [0.5, 0.0, 0.0],
      ],
      energiesUp: [
        [0.2, 1.5],
        [-0.5, -0.1],
      ],
      occupationsUp: [
        [1, 0],
        [1, 0],
      ],
    });
    const resSemi = computeBandGap(semimetal, 0.0);
    expect(resSemi.overall.isMetal).toBe(true);
    expect(resSemi.overall.gapEv).toBe(0);
  });

  it('computes spinUp, spinDown, and cross-spin overall gaps for ISPIN=2 systems', () => {
    // Mn-doped magnetic semiconductor:
    // Spin-up: VBM = 0.30 (k=0), CBM = 1.90 (k=0) -> 1.60 eV direct
    // Spin-down: VBM = -0.20 (k=1), CBM = 1.50 (k=1) -> 1.70 eV direct
    // Overall cross-spin: VBM = 0.30 (up, k=0), CBM = 1.50 (down, k=1) -> 1.20 eV indirect
    const spinPolarized = makeBandData({
      spinMode: 2,
      kPoints: [
        [0.0, 0.0, 0.0],
        [0.5, 0.5, 0.5],
      ],
      energiesUp: [
        [0.3, 1.9],
        [-0.4, 2.2],
      ],
      energiesDown: [
        [-0.5, 2.1],
        [-0.2, 1.5],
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

    const result = computeBandGap(spinPolarized, 0.8);
    expect(result.spinUp.isMetal).toBe(false);
    expect(result.spinUp.isDirect).toBe(true);
    expect(result.spinUp.gapEv).toBeCloseTo(1.6, 6);

    expect(result.spinDown).not.toBeNull();
    expect(result.spinDown!.isMetal).toBe(false);
    expect(result.spinDown!.isDirect).toBe(true);
    expect(result.spinDown!.gapEv).toBeCloseTo(1.7, 6);

    expect(result.overall.isMetal).toBe(false);
    expect(result.overall.isDirect).toBe(false);
    expect(result.overall.gapEv).toBeCloseTo(1.2, 6);
    expect(result.overall.vbm?.spin).toBe('up');
    expect(result.overall.cbm?.spin).toBe('down');

    // Half-metallic case: spin-up metallic, spin-down insulating -> overall metallic
    const halfMetal = makeBandData({
      spinMode: 2,
      kPoints: [
        [0.0, 0.0, 0.0],
        [0.5, 0.0, 0.0],
      ],
      energiesUp: [
        [-0.5, 2.0],
        [0.4, 2.5],
      ],
      energiesDown: [
        [-0.8, 1.4],
        [-0.5, 1.8],
      ],
    });
    const halfRes = computeBandGap(halfMetal, 0.0);
    expect(halfRes.spinUp.isMetal).toBe(true);
    expect(halfRes.spinDown!.isMetal).toBe(false);
    expect(halfRes.spinDown!.gapEv).toBeCloseTo(1.9, 6);
    expect(halfRes.overall.isMetal).toBe(true);
    expect(halfRes.overall.gapEv).toBe(0);
  });
});
