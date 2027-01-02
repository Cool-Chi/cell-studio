import { describe, expect, it } from 'vitest';
import type { Mat3 } from '../../../src/core/types';
import {
  buildKPathTicks,
  computeBandGap,
  computeReciprocalKDistances,
  parseKpointsLineMode,
  parseProcarText,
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

  it('detects all degenerate VBM/CBM candidates within tolerance, deduplicates k-discontinuity duplicates, and prioritizes direct pairs', () => {
    const kpointsText = [
      'Multi-valley path',
      '3',
      'Line-mode',
      'Reciprocal',
      '0.0 0.0 0.0 ! G',
      '0.5 0.0 0.0 ! X',
      '0.5 0.0 0.0 ! X',
      '0.5 0.5 0.0 ! M',
      '0.5 0.5 0.0 ! M',
      '0.5 0.5 0.5 ! R',
    ].join('\n');

    // 3 points per segment:
    // Segment 1 (G -> X): k=0 (G), k=1 (mid), k=2 (X)
    // Segment 2 (X -> M): k=3 (X dup), k=4 (mid), k=5 (M)
    // Segment 3 (M -> R): k=6 (M dup), k=7 (mid), k=8 (R)
    // VBM maxima (~0.0 eV): G (k=0, 0.000), X (k=2 & dup k=3, -0.0004), R (k=8, 0.000)
    // CBM minima (~1.8 eV): X (k=2 & dup k=3, 1.800), M (k=5 & dup k=6, 1.8003), R (k=8, 1.800)
    const bandData = makeBandData({
      spinMode: 1,
      kpointsText,
      kPoints: [
        [0.0, 0.0, 0.0], // k=0 G
        [0.25, 0.0, 0.0], // k=1 G-X mid
        [0.5, 0.0, 0.0], // k=2 X
        [0.5, 0.0, 0.0], // k=3 X (duplicate at junction)
        [0.5, 0.25, 0.0], // k=4 X-M mid
        [0.5, 0.5, 0.0], // k=5 M
        [0.5, 0.5, 0.0], // k=6 M (duplicate at junction)
        [0.5, 0.5, 0.25], // k=7 M-R mid
        [0.5, 0.5, 0.5], // k=8 R
      ],
      energiesUp: [
        [0.0, 2.5], // k=0 G (VBM candidate)
        [-0.4, 2.2], // k=1 mid
        [-0.0004, 1.8], // k=2 X (VBM & CBM candidate -> direct!)
        [-0.0004, 1.8], // k=3 X dup (deduplicated)
        [-0.4, 2.1], // k=4 mid
        [-0.5, 1.8003], // k=5 M (CBM candidate)
        [-0.5, 1.8003], // k=6 M dup (deduplicated)
        [-0.35, 2.15], // k=7 mid
        [0.0, 1.8], // k=8 R (VBM & CBM candidate -> direct!)
      ],
      occupationsUp: [
        [1, 0],
        [1, 0],
        [1, 0],
        [1, 0],
        [1, 0],
        [1, 0],
        [1, 0],
        [1, 0],
        [1, 0],
      ],
    });

    const result = computeBandGap(bandData, 0.9);
    const overall = result.overall;

    expect(overall.isMetal).toBe(false);
    expect(overall.gapEv).toBeCloseTo(1.8, 3);

    // 3 unique VBM k-positions: G (k=0), X (k=2; k=3 deduplicated), R (k=8)
    expect(overall.vbmCandidates.map((c) => c.kIndex)).toEqual([0, 2, 8]);
    // 3 unique CBM k-positions: X (k=2; k=3 deduplicated), M (k=5; k=6 deduplicated), R (k=8)
    expect(overall.cbmCandidates.map((c) => c.kIndex)).toEqual([2, 5, 8]);

    // Total pairs = 3 * 3 = 9
    expect(overall.degeneratePairs.length).toBe(9);

    // Pair 0 and Pair 1 must be the two direct transitions: (X -> X) and (R -> R)
    expect(overall.degeneratePairs[0]!.isDirect).toBe(true);
    expect(overall.degeneratePairs[0]!.vbm.kIndex).toBe(2);
    expect(overall.degeneratePairs[0]!.cbm.kIndex).toBe(2);

    expect(overall.degeneratePairs[1]!.isDirect).toBe(true);
    expect(overall.degeneratePairs[1]!.vbm.kIndex).toBe(8);
    expect(overall.degeneratePairs[1]!.cbm.kIndex).toBe(8);

    // Remaining pairs are indirect transitions ordered by VBM.kDist then CBM.kDist
    expect(overall.degeneratePairs[2]!.isDirect).toBe(false);
    expect(overall.degeneratePairs[2]!.vbm.kIndex).toBe(0);
    expect(overall.degeneratePairs[2]!.cbm.kIndex).toBe(2);

    // Default vbm and cbm match degeneratePairs[0]
    expect(overall.vbm?.kIndex).toBe(overall.degeneratePairs[0]!.vbm.kIndex);
    expect(overall.cbm?.kIndex).toBe(overall.degeneratePairs[0]!.cbm.kIndex);
    expect(overall.isDirect).toBe(true);
  });

  it('excludes supercell-folded ghost bands via spectralWeightsUp so indirect gaps are not misclassified as direct', () => {
    const kpointsText = [
      'Indirect supercell path',
      '3',
      'Line-mode',
      'Reciprocal',
      '0.0 0.0 0.0 ! G',
      '0.5 0.0 0.0 ! X',
    ].join('\n');

    // Real VBM = 0.0 eV at G (k=0, band 0), Real CBM = 1.12 eV at X (k=2, band 1).
    // Supercell folding places a ghost copy of X CBM (1.12 eV) at G (k=0, band 1) with weight 0.01,
    // while the real conduction state at G is at 2.40 eV (band 2, weight 0.95).
    const bandData = makeBandData({
      spinMode: 1,
      kpointsText,
      kPoints: [
        [0.0, 0.0, 0.0], // k=0 G
        [0.25, 0.0, 0.0], // k=1 mid
        [0.5, 0.0, 0.0], // k=2 X
      ],
      energiesUp: [
        [0.0, 1.12, 2.4], // k=0: band 1 is a folded ghost (P=0.01)
        [-0.35, 1.65, 2.1],
        [-0.7, 1.12, 2.8], // k=2: band 1 is the true CBM (P=0.96)
      ],
      occupationsUp: [
        [1, 0, 0],
        [1, 0, 0],
        [1, 0, 0],
      ],
    });

    // Without spectral weights: ghost state at G causes false direct gap classification
    const unfiltered = computeBandGap(bandData, 0.5);
    expect(unfiltered.overall.isMetal).toBe(false);
    expect(unfiltered.overall.isDirect).toBe(true);
    expect(unfiltered.overall.gapEv).toBeCloseTo(1.12, 6);

    // With spectral weights (default minSpectralWeight = 0.05): ghost state at (k=0, b=1) is filtered out
    const weightsUp = Float32Array.from([
      0.98, 0.01, 0.95, // k=0 G
      0.92, 0.85, 0.9, // k=1 mid
      0.91, 0.96, 0.02, // k=2 X
    ]);
    const filtered = computeBandGap(bandData, 0.5, {
      spectralWeightsUp: weightsUp,
    });
    expect(filtered.overall.isMetal).toBe(false);
    expect(filtered.overall.isDirect).toBe(false);
    expect(filtered.overall.gapEv).toBeCloseTo(1.12, 6);
    expect(filtered.overall.vbm?.kLabel).toBe('Γ');
    expect(filtered.overall.vbm?.kIndex).toBe(0);
    expect(filtered.overall.cbm?.kLabel).toBe('X');
    expect(filtered.overall.cbm?.kIndex).toBe(2);
  });

  it('prevents ghost states crossing E_F from causing false metallic classification and supports ISPIN=2 weights', () => {
    const bandData = makeBandData({
      spinMode: 2,
      kPoints: [
        [0.0, 0.0, 0.0],
        [0.5, 0.0, 0.0],
      ],
      // Spin-up band 0 has a ghost point above E_F (0.4 eV, P=0.01) at k=1
      // Spin-down band 1 has a ghost point below E_F (-0.2 eV, P=0.02) at k=0
      energiesUp: [
        [-0.3, 1.5],
        [0.4, 1.8],
      ],
      energiesDown: [
        [-0.6, -0.2],
        [-0.4, 1.2],
      ],
    });

    // Without weights: both channels cross eFermi=0 -> metal
    const unfiltered = computeBandGap(bandData, 0.0);
    expect(unfiltered.overall.isMetal).toBe(true);

    // With spectral weights filtering out the two ghost points: semiconducting!
    const filtered = computeBandGap(bandData, 0.0, {
      spectralWeightsUp: Float32Array.from([
        0.95, 0.9,
        0.01, 0.92,
      ]),
      spectralWeightsDown: Float32Array.from([
        0.94, 0.02,
        0.93, 0.91,
      ]),
      minSpectralWeight: 0.05,
    });
    expect(filtered.spinUp.isMetal).toBe(false);
    expect(filtered.spinUp.gapEv).toBeCloseTo(1.8, 6);
    expect(filtered.spinDown!.isMetal).toBe(false);
    expect(filtered.spinDown!.gapEv).toBeCloseTo(1.6, 6);
    expect(filtered.overall.isMetal).toBe(false);
    expect(filtered.overall.gapEv).toBeCloseTo(1.5, 6); // VBM=-0.3 (up, k=0), CBM=1.2 (down, k=1)
    expect(filtered.overall.isDirect).toBe(false);
  });

  it('normalizes collinear ISPIN=1 PROCAR [0,2] thermal occupations (0.7 -> 0.35) so computeBandGap identifies the true semiconducting gap while keeping SOC [0,1] unscaled', () => {
    // Collinear ISPIN=1 PROCAR where band 2 has thermal occupation 0.70 on VASP [0,2] scale at k=0
    // After normalization to [0,1], occ=0.35 < 0.5 -> conduction band at both k-points -> Eg = 0.80 eV
    const collinearProcar = [
      'PROCAR lm decomposed',
      '# of k-points:    2         # of bands:   2         # of ions:   1',
      ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 0.50000000',
      'band   1 # energy   -0.20000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.300  0.200  0.000  0.500',
      'tot  0.300  0.200  0.000  0.500',
      'band   2 # energy    0.60000000 # occ.  0.70000000',
      'ion      s      p      d    tot',
      '  1  0.100  0.400  0.000  0.500',
      'tot  0.100  0.400  0.000  0.500',
      ' k-point    2 :    0.50000000 0.00000000 0.00000000     weight = 0.50000000',
      'band   1 # energy   -0.50000000 # occ.  2.00000000',
      'ion      s      p      d    tot',
      '  1  0.250  0.250  0.000  0.500',
      'tot  0.250  0.250  0.000  0.500',
      'band   2 # energy    1.00000000 # occ.  0.00000000',
      'ion      s      p      d    tot',
      '  1  0.050  0.450  0.000  0.500',
      'tot  0.050  0.450  0.000  0.500',
    ].join('\n');

    const colParsed = parseProcarText(collinearProcar, {
      lattice: CUBIC_CSPBBR3,
      speciesPerIon: ['Pb'],
    });
    expect(colParsed.bandStructure.occupationsUp![0]).toBeCloseTo(1.0, 6);
    expect(colParsed.bandStructure.occupationsUp![1]).toBeCloseTo(0.35, 6);
    const colGap = computeBandGap(colParsed.bandStructure, 0.2);
    expect(colGap.overall.isMetal).toBe(false);
    expect(colGap.overall.isDirect).toBe(true);
    expect(colGap.overall.gapEv).toBeCloseTo(0.8, 6);

    // Non-collinear SOC PROCAR with occ=0.70 at k=0 and occ=0.00 at k=1 on [0,1] spinor scale
    // Band 2 crosses 0.5 occupation -> metallic
    const socProcar = [
      'PROCAR lm decomposed',
      '# of k-points:    2         # of bands:   2         # of ions:   1',
      ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 0.50000000',
      'band   1 # energy   -0.20000000 # occ.  1.00000000',
      'ion      s      p      d    tot',
      '  1  0.300  0.200  0.000  0.500',
      '  1  0.050 -0.050  0.000  0.000',
      'band   2 # energy    0.10000000 # occ.  0.70000000',
      'ion      s      p      d    tot',
      '  1  0.100  0.400  0.000  0.500',
      '  1 -0.020  0.040  0.000  0.020',
      ' k-point    2 :    0.50000000 0.00000000 0.00000000     weight = 0.50000000',
      'band   1 # energy   -0.50000000 # occ.  1.00000000',
      'ion      s      p      d    tot',
      '  1  0.250  0.250  0.000  0.500',
      '  1  0.010  0.020  0.000  0.030',
      'band   2 # energy    1.00000000 # occ.  0.00000000',
      'ion      s      p      d    tot',
      '  1  0.050  0.450  0.000  0.500',
      '  1  0.000 -0.030  0.000 -0.030',
    ].join('\n');

    const socParsed = parseProcarText(socProcar, {
      lattice: CUBIC_CSPBBR3,
      speciesPerIon: ['Bi'],
    });
    expect(socParsed.bandStructure.occupationsUp![1]).toBeCloseTo(0.7, 6);
    const socGap = computeBandGap(socParsed.bandStructure, 0.2);
    expect(socGap.overall.isMetal).toBe(true);
    expect(socGap.overall.gapEv).toBe(0);
  });
});

