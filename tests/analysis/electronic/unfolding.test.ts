import { describe, expect, it } from 'vitest';
import { latticeFromParameters, mulMat3 } from '../../../src/core/math';
import type { Mat3, Vec3 } from '../../../src/core/types';
import {
  BRAVAIS_PATH_PRESETS,
  UnfoldingError,
  VASP_AUTOA,
  VASP_HSQDTM,
  VASP_RYTOEV,
  areSuperKPointsEquivalent,
  detectBravaisPresetFromLattice,
  foldPrimitiveKPoint,
  generateGvectors,
  generateUnfoldingKpoints,
  getBravaisPreset,
  inferTransformMatrix,
  parseExplicitUnfoldingKpoints,
  readWavecarHeader,
  unfoldWavecar,
  validateTransformMatrix,
  type BinarySliceReader,
  type GammaHalfAxis,
  type UnfoldingProgress,
} from '../../../src/analysis/electronic';

import {
  buildIndependentWavecar,
  findGVectorIndex,
  foldPrimitivePathIndependently,
  mulMat3Independent,
} from '../../helpers/unfoldingTestFixture';

const PRIM_CUBIC: Mat3 = [
  [3.0, 0, 0],
  [0, 3.0, 0],
  [0, 0, 3.0],
];

const M_2X2X2: Mat3 = [
  [2, 0, 0],
  [0, 2, 0],
  [0, 0, 2],
];

const SUPER_CUBIC_2X2X2: Mat3 = mulMat3Independent(M_2X2X2, PRIM_CUBIC);

interface SyntheticKPointSpec {
  readonly kFrac: Vec3;
  readonly energiesUp: readonly number[];
  readonly occupationsUp?: readonly number[];
  readonly energiesDown?: readonly number[];
  readonly occupationsDown?: readonly number[];
  /** Optional custom coefficient builder per (ispin, iband, gAll). */
  readonly buildCoeffs?: (
    ispin: number,
    iband: number,
    gAll: Int32Array,
    nplw: number,
  ) => Float64Array;
}

interface SyntheticWavecarOptions {
  readonly rtag?: 45200 | 45210 | 53300 | 53310;
  readonly spinMode?: 1 | 2;
  readonly lattice?: Mat3;
  readonly encut?: number;
  readonly eFermi?: number;
  readonly isSpinorSoc?: boolean;
  readonly isGammaOnly?: boolean;
  readonly gammaHalfAxis?: GammaHalfAxis;
  readonly bigEndian?: boolean;
  readonly kPoints: readonly SyntheticKPointSpec[];
  readonly corruptNplwOffset?: number;
}

interface TrackedMemoryReader extends BinarySliceReader {
  readonly sliceCalls: Array<{ readonly offset: number; readonly length: number }>;
}

function createMemorySliceReader(
  buffer: ArrayBuffer,
  sourceLabel = 'synthetic-WAVECAR',
): TrackedMemoryReader {
  const sliceCalls: Array<{ readonly offset: number; readonly length: number }> = [];
  return {
    byteLength: buffer.byteLength,
    sourceLabel,
    sliceCalls,
    async readSlice(offset: number, length: number): Promise<ArrayBuffer> {
      sliceCalls.push({ offset, length });
      return buffer.slice(offset, offset + length);
    },
  };
}

/**
 * Construct an independent in-memory VASP WAVECAR binary using brute-force G-vector
 * enumeration (zero production `generateGvectors` calls per AGENTS.md §4.3(1)).
 */
function buildSyntheticWavecar(options: SyntheticWavecarOptions): {
  readonly buffer: ArrayBuffer;
  readonly reader: TrackedMemoryReader;
  readonly gAllByK: readonly Int32Array[];
  readonly recl: number;
} {
  const built = buildIndependentWavecar({
    rtag: options.rtag ?? 45200,
    spinMode: options.spinMode ?? 1,
    lattice: options.lattice ?? SUPER_CUBIC_2X2X2,
    encut: options.encut ?? 60,
    eFermi: options.eFermi ?? 2.5,
    isSpinorSoc: options.isSpinorSoc ?? false,
    ...(options.isGammaOnly ? { gammaHalfAxis: options.gammaHalfAxis ?? 'x' } : {}),
    littleEndian: !(options.bigEndian ?? false),
    ...(options.corruptNplwOffset !== undefined
      ? { corruptNplwOffset: options.corruptNplwOffset }
      : {}),
    kPoints: options.kPoints,
  });

  return {
    buffer: built.buffer,
    reader: createMemorySliceReader(built.buffer),
    gAllByK: built.gLists,
    recl: built.recl,
  };
}

/** Find index of target integer G vector inside flat Int32Array gAll. */
function findGIndex(gAll: Int32Array, gx: number, gy: number, gz: number): number {
  return findGVectorIndex(gAll, [gx, gy, gz]);
}

describe('WAVECAR binary reader & OOM/error guards', () => {
  it('reads single-precision (45200) and double-precision (45210) WAVECAR headers accurately', async () => {
    for (const rtag of [45200, 45210] as const) {
      const { reader } = buildSyntheticWavecar({
        rtag,
        spinMode: 1,
        encut: 55,
        eFermi: 3.14,
        kPoints: [
          { kFrac: [0, 0, 0], energiesUp: [-1.5, 4.2] },
          { kFrac: [0.5, 0, 0], energiesUp: [-0.8, 3.9] },
        ],
      });

      const header = await readWavecarHeader(reader);
      expect(header.rtag).toBe(rtag);
      expect(header.precision).toBe(rtag === 45200 ? 'single' : 'double');
      expect(header.bytesPerComplex).toBe(rtag === 45200 ? 8 : 16);
      expect(header.spinMode).toBe(1);
      expect(header.nKpoints).toBe(2);
      expect(header.nBands).toBe(2);
      expect(header.encut).toBeCloseTo(55, 8);
      expect(header.eFermi).toBeCloseTo(3.14, 8);
      expect(header.isSpinorSoc).toBe(false);
      expect(header.isGammaOnly).toBe(false);
      expect(header.energiesUp[0]).toBeCloseTo(-1.5, 8);
      expect(header.energiesUp[3]).toBeCloseTo(3.9, 8);
    }
  });

  it('rejects VASP 5.x rtag 53300 and 53310 with UNSUPPORTED_VASP5_RTAG', async () => {
    for (const rtag of [53300, 53310] as const) {
      const { reader } = buildSyntheticWavecar({
        rtag,
        kPoints: [{ kFrac: [0, 0, 0], energiesUp: [0.0] }],
      });
      await expect(readWavecarHeader(reader)).rejects.toMatchObject({
        name: 'UnfoldingError',
        code: 'UNSUPPORTED_VASP5_RTAG',
      });
    }
  });

  it('rejects big-endian WAVECAR, absurd OOM headers, truncated buffers, and nplw mismatch', async () => {
    // 1. Big-endian
    const be = buildSyntheticWavecar({
      bigEndian: true,
      kPoints: [{ kFrac: [0, 0, 0], energiesUp: [0.0] }],
    });
    await expect(readWavecarHeader(be.reader)).rejects.toMatchObject({
      code: 'INVALID_WAVECAR_HEADER',
    });

    // 2. OOM nkpts / nbands guard
    const oomBuf = new ArrayBuffer(1024);
    const oomView = new DataView(oomBuf);
    oomView.setFloat64(0, 256, true);
    oomView.setFloat64(8, 1, true);
    oomView.setFloat64(16, 45200, true);
    oomView.setFloat64(256, 50_000, true); // nkpts
    oomView.setFloat64(264, 50_000, true); // nbands -> product > MAX_WAVECAR_ENTRIES
    oomView.setFloat64(272, 100, true);
    await expect(readWavecarHeader(createMemorySliceReader(oomBuf))).rejects.toMatchObject({
      code: 'INVALID_WAVECAR_HEADER',
    });

    // 3. Truncated file
    const valid = buildSyntheticWavecar({
      kPoints: [{ kFrac: [0, 0, 0], energiesUp: [0.0, 1.0] }],
    });
    const truncated = valid.buffer.slice(0, valid.recl * 2 + 16);
    await expect(readWavecarHeader(createMemorySliceReader(truncated))).rejects.toMatchObject({
      code: 'INVALID_WAVECAR_HEADER',
    });

    // 4. nplw mismatch
    const badNplw = buildSyntheticWavecar({
      corruptNplwOffset: 7,
      kPoints: [{ kFrac: [0, 0, 0], energiesUp: [0.0] }],
    });
    await expect(readWavecarHeader(badNplw.reader)).rejects.toMatchObject({
      code: 'NPLW_MISMATCH',
    });
  });
});

describe('Band unfolding core engine (Popescu & Zunger)', () => {
  it('conserves exact spectral weight sum = 1.0 across all 8 folded primitive k-points of a 2x2x2 supercell', async () => {
    // All 8 primitive k-points folding onto supercell Gamma K = (0, 0, 0) under M = 2*I
    const foldedPrimVertices: Vec3[] = [
      [0, 0, 0],
      [0.5, 0, 0],
      [0, 0.5, 0],
      [0, 0, 0.5],
      [0.5, 0.5, 0],
      [0.5, 0, 0.5],
      [0, 0.5, 0.5],
      [0.5, 0.5, 0.5],
    ];

    const { reader } = buildSyntheticWavecar({
      rtag: 45210,
      encut: 50,
      eFermi: 0.0,
      kPoints: [
        {
          kFrac: [0, 0, 0],
          // Band 0: pure G=(1,0,0) -> folds exclusively to k_p=(0.5,0,0) with P=1.0
          // Band 1: arbitrary superposition across all plane waves -> sum across 8 k_p = 1.0
          // Band 2: energy = 25.0 eV -> pruned by default [-12, +12] energy window!
          energiesUp: [-1.0, 1.5, 25.0],
          buildCoeffs: (_ispin, iband, gAll, nplw) => {
            const coeffs = new Float64Array(nplw * 2);
            if (iband === 0) {
              const idx = findGIndex(gAll, 1, 0, 0);
              expect(idx).toBeGreaterThanOrEqual(0);
              coeffs[idx * 2] = 0.6;
              coeffs[idx * 2 + 1] = -0.8; // |c|^2 = 1.0
            } else if (iband === 1) {
              for (let j = 0; j < nplw; j++) {
                coeffs[j * 2] = Math.cos(j * 0.73 + 0.1);
                coeffs[j * 2 + 1] = Math.sin(j * 1.17 - 0.3);
              }
            } else {
              coeffs[0] = 1.0;
            }
            return coeffs;
          },
        },
      ],
    });

    const sampledPath = {
      nPrimKpoints: foldedPrimVertices.length,
      kPointsPrimFrac: Float64Array.from(foldedPrimVertices.flat()),
      kDistances: Float64Array.from(foldedPrimVertices.map((_, i) => i)),
      segmentBreaks: [] as number[],
      ticks: [],
      pointLabels: foldedPrimVertices.map((_, i) => `p${i}`),
    };

    const progressEvents: UnfoldingProgress[] = [];
    const res = await unfoldWavecar({
      reader,
      transformMatrix: M_2X2X2,
      sampledPath,
      primitiveLattice: PRIM_CUBIC,
      onProgress: (p) => progressEvents.push(p),
    });

    // Band 0: P = 1.0 strictly at k_p = (0.5, 0, 0) [index 1], 0.0 at all other 7 points
    let sumBand0 = 0;
    let sumBand1 = 0;
    for (let p = 0; p < 8; p++) {
      const w0 = res.unfolded.weightsUp[p * 3 + 0]!;
      const w1 = res.unfolded.weightsUp[p * 3 + 1]!;
      const w2 = res.unfolded.weightsUp[p * 3 + 2]!;
      expect(w0).toBeCloseTo(p === 1 ? 1.0 : 0.0, 6);
      expect(w2).toBe(0); // pruned outside [-12, +12] eV
      sumBand0 += w0;
      sumBand1 += w1;
    }
    expect(sumBand0).toBeCloseTo(1.0, 6);
    expect(sumBand1).toBeCloseTo(1.0, 6);

    // Inverted loop verification: 2 header reads (Rec0, Rec1) + 1 k-header + ONLY 2 band reads (band 0 & 1; band 2 pruned)
    expect(reader.sliceCalls.length).toBe(2 + 1 + 2);
    expect(progressEvents.at(-1)?.fraction).toBe(1);

    // Passing energyWindowRel: null computes all bands including band 2 (25 eV)
    const fullRes = await unfoldWavecar({
      reader,
      transformMatrix: M_2X2X2,
      sampledPath,
      primitiveLattice: PRIM_CUBIC,
      energyWindowRel: null,
    });
    expect(fullRes.unfolded.computedEnergyWindowRel).toBeNull();
    expect(fullRes.unfolded.weightsUp[0 * 3 + 2]).toBeCloseTo(1.0, 6);
  });

  it('handles ISPIN=2 spin-polarized WAVECAR independently for up and down channels', async () => {
    const { reader } = buildSyntheticWavecar({
      rtag: 45200,
      spinMode: 2,
      encut: 50,
      eFermi: 0.0,
      kPoints: [
        {
          kFrac: [0, 0, 0],
          energiesUp: [-0.5],
          energiesDown: [0.8],
          buildCoeffs: (ispin, _iband, gAll, nplw) => {
            const coeffs = new Float64Array(nplw * 2);
            // Spin-up at G=(0,0,0) -> k_p=(0,0,0); Spin-down at G=(1,1,1) -> k_p=(0.5,0.5,0.5)
            const idx = ispin === 0 ? findGIndex(gAll, 0, 0, 0) : findGIndex(gAll, 1, 1, 1);
            expect(idx).toBeGreaterThanOrEqual(0);
            coeffs[idx * 2] = 1.0;
            return coeffs;
          },
        },
      ],
    });

    const res = await unfoldWavecar({
      reader,
      transformMatrix: M_2X2X2,
      vertices: [
        { label: 'G', frac: [0, 0, 0] },
        { label: 'R', frac: [0.5, 0.5, 0.5] },
      ],
      pointsPerSegment: 1,
    });

    expect(res.unfolded.spinMode).toBe(2);
    expect(res.unfolded.energiesDown).not.toBeNull();
    expect(res.unfolded.weightsDown).not.toBeNull();
    // k=0 (G): up=1, down=0
    expect(res.unfolded.weightsUp[0]).toBeCloseTo(1.0, 5);
    expect(res.unfolded.weightsDown![0]).toBeCloseTo(0.0, 5);
    // k=1 (R): up=0, down=1
    expect(res.unfolded.weightsUp[1]).toBeCloseTo(0.0, 5);
    expect(res.unfolded.weightsDown![1]).toBeCloseTo(1.0, 5);
  });

  it('auto-detects SOC Spinor (2*nG === nplw), normalizes both spinor components, and forbids -K0 fallback', async () => {
    const { reader } = buildSyntheticWavecar({
      rtag: 45210,
      spinMode: 1,
      encut: 50,
      eFermi: 0.0,
      isSpinorSoc: true,
      kPoints: [
        {
          // Include Gamma (0,0,0) and -K = (-0.25, 0, 0) ONLY (no +0.25)
          kFrac: [0, 0, 0],
          energiesUp: [-0.2],
          buildCoeffs: (_ispin, _iband, gAll, nplw) => {
            const nG = nplw / 2;
            const coeffs = new Float64Array(nplw * 2);
            const idxG0 = findGIndex(gAll, 0, 0, 0);
            const idxG1 = findGIndex(gAll, 1, 0, 0);
            // Spinor-up: 60% at G=(0,0,0), Spinor-down: 40% at G=(1,0,0)
            coeffs[idxG0 * 2] = Math.sqrt(0.6);
            coeffs[(nG + idxG1) * 2] = Math.sqrt(0.4);
            return coeffs;
          },
        },
        {
          kFrac: [-0.25, 0, 0],
          energiesUp: [0.4],
        },
      ],
    });

    const res = await unfoldWavecar({
      reader,
      transformMatrix: M_2X2X2,
      vertices: [
        { label: 'G', frac: [0, 0, 0] },
        { label: 'X', frac: [0.5, 0, 0] },
      ],
      pointsPerSegment: 4, // k = 0, 0.125 (-> +0.25), 0.25 (-> 0.5), 0.375 (-> -0.25), 0.5 (-> 0)
    });

    expect(res.unfolded.isSpinorSoc).toBe(true);
    expect(res.wavecarMode).toBe('soc');
    expect(res.gammaHalfAxis).toBeUndefined();
    // At k_p = (0,0,0) [idx 0]: spinor-up weight 0.6
    expect(res.unfolded.weightsUp[0]).toBeCloseTo(0.6, 6);
    // At k_p = (0.5,0,0) [idx 4]: spinor-down weight 0.4 -> total 1.0!
    expect(res.unfolded.weightsUp[4]).toBeCloseTo(0.4, 6);
    // At k_p = (0.125,0,0) [idx 1]: K_0 = +0.25, only -0.25 exists; SOC must mark -1
    expect(res.unfolded.primToSuperKIndex[1]).toBe(-1);
    expect(Number.isNaN(res.unfolded.energiesUp[1]!)).toBe(true);
    // At k_p = (0.375,0,0) [idx 3]: K_0 = -0.25 directly matches kIndex 1
    expect(res.unfolded.primToSuperKIndex[3]).toBe(1);
    expect(res.timeReversalKpoints).toBe(0);
  });

  it('auto-detects Gamma-only (x and z half-grids) with exact 1.0 (G=0) and 0.5 (+-G) normalization', async () => {
    const foldedPrimVertices: Vec3[] = [
      [0, 0, 0],
      [0.5, 0, 0],
      [0, 0.5, 0],
      [0, 0, 0.5],
      [0.5, 0.5, 0],
      [0.5, 0, 0.5],
      [0, 0.5, 0.5],
      [0.5, 0.5, 0.5],
    ];

    for (const axis of ['x', 'z'] as const) {
      const { reader } = buildSyntheticWavecar({
        rtag: 45210,
        spinMode: 1,
        encut: 50,
        eFermi: 0.0,
        isGammaOnly: true,
        gammaHalfAxis: axis,
        kPoints: [
          {
            kFrac: [0, 0, 0],
            // Band 0: G=(0,0,0) (weight 0.25) + G=(1,0,0) (weight 0.75)
            // Band 1: arbitrary real-wavefunction half-grid amplitudes -> sum over 8 folded k_p === 1.0
            energiesUp: [-0.5, 0.9],
            buildCoeffs: (_ispin, iband, gAll, nplw) => {
              const coeffs = new Float64Array(nplw * 2);
              if (iband === 0) {
                const idx0 = findGIndex(gAll, 0, 0, 0);
                // In both 'x' and 'z' half-grids, (1,0,0) is included!
                const idx100 = findGIndex(gAll, 1, 0, 0);
                expect(idx0).toBe(0);
                expect(idx100).toBeGreaterThan(0);
                coeffs[idx0 * 2] = Math.sqrt(0.25);
                coeffs[idx100 * 2] = Math.sqrt(0.75);
              } else {
                for (let j = 0; j < nplw; j++) {
                  coeffs[j * 2] = Math.sin(j * 0.51 + 0.2);
                  coeffs[j * 2 + 1] = j === 0 ? 0 : Math.cos(j * 0.87);
                }
              }
              return coeffs;
            },
          },
        ],
      });

      const sampledPath = {
        nPrimKpoints: foldedPrimVertices.length,
        kPointsPrimFrac: Float64Array.from(foldedPrimVertices.flat()),
        kDistances: Float64Array.from(foldedPrimVertices.map((_, i) => i)),
        segmentBreaks: [] as number[],
        ticks: [],
        pointLabels: foldedPrimVertices.map((_, i) => `p${i}`),
      };

      const res = await unfoldWavecar({
        reader,
        transformMatrix: M_2X2X2,
        sampledPath,
        primitiveLattice: PRIM_CUBIC,
        gammaHalfAxis: axis === 'x' ? 'auto' : 'z',
      });

      expect(res.unfolded.isGammaOnly).toBe(true);
      expect(res.unfolded.gammaHalfAxis).toBe(axis);
      expect(res.wavecarMode).toBe('gamma');
      expect(res.gammaHalfAxis).toBe(axis);

      // Band 0: G=(0,0,0) -> k_p=(0,0,0) [0.25]; both +(1,0,0) and -(1,0,0) -> k_p=(0.5,0,0) [0.5+0.5 = 1.0 * 0.75]
      expect(res.unfolded.weightsUp[0 * 2 + 0]).toBeCloseTo(0.25, 6);
      expect(res.unfolded.weightsUp[1 * 2 + 0]).toBeCloseTo(0.75, 6);

      // Band 1: sum of spectral weights over all 8 folded k_p must equal 1.0
      let sumBand1 = 0;
      for (let p = 0; p < 8; p++) {
        sumBand1 += res.unfolded.weightsUp[p * 2 + 1]!;
      }
      expect(sumBand1).toBeCloseTo(1.0, 6);
    }

    // Also verify 0.5 / 0.5 asymmetric split on a 3x1x1 supercell where +G=(1,0,0) -> k_p=(1/3,0,0) and -G=(-1,0,0) -> k_p=(2/3,0,0)
    const M_3X1X1: Mat3 = [
      [3, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    const { reader: r3 } = buildSyntheticWavecar({
      rtag: 45210,
      lattice: mulMat3(M_3X1X1, PRIM_CUBIC),
      encut: 50,
      eFermi: 0,
      isGammaOnly: true,
      kPoints: [
        {
          kFrac: [0, 0, 0],
          energiesUp: [0.0],
          buildCoeffs: (_ispin, _iband, gAll, nplw) => {
            const coeffs = new Float64Array(nplw * 2);
            const idx100 = findGIndex(gAll, 1, 0, 0);
            expect(idx100).toBeGreaterThan(0);
            coeffs[idx100 * 2] = 1.0;
            return coeffs;
          },
        },
      ],
    });

    const sampled3 = {
      nPrimKpoints: 3,
      kPointsPrimFrac: Float64Array.from([0, 0, 0, 1 / 3, 0, 0, 2 / 3, 0, 0]),
      kDistances: Float64Array.from([0, 1, 2]),
      segmentBreaks: [] as number[],
      ticks: [],
      pointLabels: ['G', 'k1', 'k2'],
    };
    const res3 = await unfoldWavecar({
      reader: r3,
      transformMatrix: M_3X1X1,
      sampledPath: sampled3,
      primitiveLattice: PRIM_CUBIC,
    });
    expect(res3.unfolded.weightsUp[0]).toBeCloseTo(0.0, 6);
    expect(res3.unfolded.weightsUp[1]).toBeCloseTo(0.5, 6);
    expect(res3.unfolded.weightsUp[2]).toBeCloseTo(0.5, 6);
  });

  it('supports non-SOC time-reversal -K0 fallback with warning and exact inverted G matching', async () => {
    // Primitive k_p = (0.625, 0, 0) -> K_c = (1.25, 0, 0), K_0 = (+0.25, 0, 0)
    // WAVECAR only provides K_s = (-0.25, 0, 0). Under time reversal:
    // -K_s - G_s = K_c + 2*g_p => 0.25 - G_s = 1.25 + 2*g_p => G_s = -1 (odd) matches!
    const { reader } = buildSyntheticWavecar({
      rtag: 45210,
      encut: 50,
      eFermi: 0,
      kPoints: [
        {
          kFrac: [-0.25, 0, 0],
          energiesUp: [0.5],
          buildCoeffs: (_ispin, _iband, gAll, nplw) => {
            const coeffs = new Float64Array(nplw * 2);
            const idx = findGIndex(gAll, -1, 0, 0);
            expect(idx).toBeGreaterThanOrEqual(0);
            coeffs[idx * 2] = 1.0;
            return coeffs;
          },
        },
      ],
    });

    const res = await unfoldWavecar({
      reader,
      transformMatrix: M_2X2X2,
      sampledPath: {
        nPrimKpoints: 2,
        kPointsPrimFrac: Float64Array.from([0.125, 0, 0, 0.625, 0, 0]),
        kDistances: Float64Array.from([0, 1]),
        segmentBreaks: [],
        ticks: [],
        pointLabels: ['kA', 'kB'],
      },
      primitiveLattice: PRIM_CUBIC,
    });

    expect(res.timeReversalKpoints).toBe(2);
    expect(res.warnings.some((w) => w.code === 'TIME_REVERSAL_KPOINT_MATCH')).toBe(true);
    expect(res.unfolded.primToSuperKIndex[0]).toBe(0);
    expect(res.unfolded.primToSuperKIndex[1]).toBe(0);
    // G_s = (-1, 0, 0) carries conjugated momentum 0.25 - (-1) = 1.25 -> matches k_p = (0.625, 0, 0) [idx 1]
    expect(res.unfolded.weightsUp[0]).toBeCloseTo(0.0, 6);
    expect(res.unfolded.weightsUp[1]).toBeCloseTo(1.0, 6);
  });

  it('aligns deduplicated and Hybrid/HSE06 SCF-offset WAVECAR k-points strictly within [scfKpointOffset, nSuper)', async () => {
    const vertices = [
      { label: 'G', frac: [0, 0, 0] as Vec3 },
      { label: 'X', frac: [0.5, 0, 0] as Vec3 },
      { label: 'M', frac: [0.5, 0.5, 0] as Vec3 },
    ];
    const pointsPerSegment = 4;
    const folded = foldPrimitivePathIndependently(vertices, pointsPerSegment, M_2X2X2);
    expect(folded.uniqueSuperKpoints.length).toBeLessThan(folded.primitivePoints.length);

    // Prepend 2 SCF k-points where SCF index 0 is ALSO Gamma (0,0,0) with a distinct
    // eigenvalue (-9.5 eV) and SCF index 1 is an off-path point (0.1, 0.1, 0.1).
    // Wrap one band-section coordinate by +1 to verify periodic G_eff = round(K_c - K_s).
    const scfPrefix: SyntheticKPointSpec[] = [
      { kFrac: [0, 0, 0], energiesUp: [-9.5] },
      { kFrac: [0.1, 0.1, 0.1], energiesUp: [-8.0] },
    ];
    const bandSection: SyntheticKPointSpec[] = folded.uniqueSuperKpoints.map((kFrac, idx) => ({
      kFrac: idx === 1 ? [kFrac[0] + 1, kFrac[1], kFrac[2]] : kFrac,
      energiesUp: [1.25 + idx * 0.25],
    }));

    const { reader } = buildSyntheticWavecar({
      rtag: 45200,
      encut: 45,
      eFermi: 0,
      kPoints: [...scfPrefix, ...bandSection],
    });

    const res = await unfoldWavecar({
      reader,
      transformMatrix: M_2X2X2,
      vertices,
      pointsPerSegment,
      scfKpointOffset: scfPrefix.length,
    });

    expect(res.missingKpoints).toBe(0);
    expect(res.matchedKpoints).toBe(res.unfolded.nPrimKpoints);
    expect(res.wavecarMode).toBe('standard');
    expect(res.gammaHalfAxis).toBeUndefined();

    // Every primitive k-point must map into [2, nSuper) and pick band-section Gamma (+1.25 eV), NOT SCF Gamma (-9.5 eV)
    for (let p = 0; p < res.unfolded.nPrimKpoints; p++) {
      expect(res.unfolded.primToSuperKIndex[p]).toBeGreaterThanOrEqual(2);
    }
    expect(res.unfolded.energiesUp[0]).toBeCloseTo(1.25, 6);
    expect(res.unfolded.primToSuperKIndex[0]).toBe(res.unfolded.primToSuperKIndex[4]);
    expect(res.unfolded.primToSuperKIndex[0]).toBe(res.unfolded.primToSuperKIndex[8]);

    // Strict Q1 contract: when a band-section k-point is missing even though it exists in the SCF
    // prefix [0, scfKpointOffset), it MUST NOT fall back to the SCF prefix and must report missing.
    const strictFixture = buildSyntheticWavecar({
      rtag: 45200,
      encut: 45,
      eFermi: 0,
      kPoints: [
        // SCF prefix [0, 2): contains Gamma (0,0,0) and (0.5,0,0)
        { kFrac: [0, 0, 0], energiesUp: [-9.5] },
        { kFrac: [0.5, 0, 0], energiesUp: [-7.0] },
        // Band section [2, 4): contains Gamma (0,0,0) and (0.25,0,0), deliberately missing (0.5,0,0)
        { kFrac: [0, 0, 0], energiesUp: [1.25] },
        { kFrac: [0.25, 0, 0], energiesUp: [2.0] },
      ],
    });

    const strictRes = await unfoldWavecar({
      reader: strictFixture.reader,
      transformMatrix: M_2X2X2,
      vertices: [
        { label: 'G', frac: [0, 0, 0] },
        { label: 'X', frac: [0.5, 0, 0] },
      ],
      pointsPerSegment: 4, // folds to: (0,0,0), (0.25,0,0), (0.5,0,0), (-0.25,0,0), (0,0,0)
      scfKpointOffset: 2,
    });

    expect(strictRes.unfolded.primToSuperKIndex[0]).toBe(2);
    expect(strictRes.unfolded.energiesUp[0]).toBeCloseTo(1.25, 6);
    expect(strictRes.unfolded.primToSuperKIndex[1]).toBe(3);
    // Index 2 folds to (0.5,0,0): must NOT pick SCF index 1
    expect(strictRes.unfolded.primToSuperKIndex[2]).toBe(-1);
    expect(Number.isNaN(strictRes.unfolded.energiesUp[2]!)).toBe(true);
    expect(strictRes.matchedKpoints).toBe(4);
    expect(strictRes.missingKpoints).toBe(1);
    expect(strictRes.warnings.some((w) => w.code === 'MISSING_SUPERCELL_KPOINT')).toBe(true);

    // Out-of-range scfKpointOffset (>= header.nKpoints) marks all points unmatched with structured warning
    const oobRes = await unfoldWavecar({
      reader: strictFixture.reader,
      transformMatrix: M_2X2X2,
      vertices: [
        { label: 'G', frac: [0, 0, 0] },
        { label: 'X', frac: [0.5, 0, 0] },
      ],
      pointsPerSegment: 2,
      scfKpointOffset: 4,
    });
    expect(oobRes.matchedKpoints).toBe(0);
    expect(oobRes.missingKpoints).toBe(3);
    expect(Array.from(oobRes.unfolded.primToSuperKIndex)).toEqual([-1, -1, -1]);
    expect(oobRes.warnings.some((w) => w.code === 'SCF_OFFSET_OUT_OF_RANGE')).toBe(true);
  });

  it('keeps vasp_gam auto priority on x (NGXhalf) and recovers exact spectral weight when explicitly overridden to z (NGZhalf)', async () => {
    // Use an asymmetric M = [[2,1,0],[0,1,0],[0,0,1]] on a cubic 3 A primitive cell.
    // For a Gamma-only WAVECAR generated with NGZhalf ('z'):
    // G_S = (-1, 0, 1) has gz = +1 > 0 so it belongs to NGZhalf, whereas NGXhalf excludes gx < 0
    // and instead stores its mirror (1, 0, -1). Under M, G_S = (-1, 0, 1) unfolds to
    // k_p = (-0.5, 0, 1) == (0.5, 0, 0) [mod Z^3], while on an asymmetric 3x1x3 cell
    // G_S = (-1, 0, 1) unfolds to k_p = (2/3, 0, 1/3) and -G_S = (1, 0, -1) unfolds to (1/3, 0, 2/3),
    // cleanly distinguishing NGXhalf vs NGZhalf plane-wave indexing!
    const M_3X1X3: Mat3 = [
      [3, 0, 0],
      [0, 1, 0],
      [0, 0, 3],
    ];
    const superLat = mulMat3Independent(M_3X1X3, PRIM_CUBIC);
    const { reader } = buildSyntheticWavecar({
      rtag: 45210,
      lattice: superLat,
      encut: 45,
      eFermi: 0,
      isGammaOnly: true,
      gammaHalfAxis: 'z',
      kPoints: [
        {
          kFrac: [0, 0, 0],
          energiesUp: [0.35],
          buildCoeffs: (_ispin, _iband, gAll, nplw) => {
            const arr = new Float64Array(nplw * 2);
            const idxTarget = findGIndex(gAll, -1, 0, 1);
            expect(idxTarget).toBeGreaterThan(0);
            arr[idxTarget * 2] = 1.0;
            return arr;
          },
        },
      ],
    });

    const sampledPath = {
      nPrimKpoints: 3,
      kPointsPrimFrac: Float64Array.from([
        0, 0, 0,
        1 / 3, 0, 2 / 3,
        2 / 3, 0, 1 / 3,
      ]),
      kDistances: Float64Array.from([0, 1, 2]),
      segmentBreaks: [] as number[],
      ticks: [],
      pointLabels: ['G', 'k1', 'k2'],
    };

    // 1. Default 'auto' MUST preserve 'x' (NGXhalf) priority for vasp_gam when nG_x === nG_z
    const autoRes = await unfoldWavecar({
      reader,
      transformMatrix: M_3X1X3,
      sampledPath,
      primitiveLattice: PRIM_CUBIC,
      gammaHalfAxis: 'auto',
    });
    expect(autoRes.wavecarMode).toBe('gamma');
    expect(autoRes.gammaHalfAxis).toBe('x');

    // 2. Explicit 'z' override aligns the NGZhalf plane-wave basis and recovers exact 0.5 + 0.5 = 1.0 weight
    const zRes = await unfoldWavecar({
      reader,
      transformMatrix: M_3X1X3,
      sampledPath,
      primitiveLattice: PRIM_CUBIC,
      gammaHalfAxis: 'z',
    });
    expect(zRes.wavecarMode).toBe('gamma');
    expect(zRes.gammaHalfAxis).toBe('z');
    expect(zRes.unfolded.weightsUp[0]).toBeCloseTo(0.0, 6);
    expect(zRes.unfolded.weightsUp[1]).toBeCloseTo(0.5, 6);
    expect(zRes.unfolded.weightsUp[2]).toBeCloseTo(0.5, 6);
  });

  it('aborts cooperatively via AbortSignal before and during unfolding', async () => {
    const { reader } = buildSyntheticWavecar({
      kPoints: [
        { kFrac: [0, 0, 0], energiesUp: [0.0] },
        { kFrac: [0.5, 0, 0], energiesUp: [0.2] },
      ],
    });

    // Pre-aborted signal
    const ac1 = new AbortController();
    ac1.abort();
    await expect(
      unfoldWavecar({
        reader,
        transformMatrix: M_2X2X2,
        vertices: [
          { label: 'G', frac: [0, 0, 0] },
          { label: 'X', frac: [0.5, 0, 0] },
        ],
        pointsPerSegment: 2,
        signal: ac1.signal,
      }),
    ).rejects.toMatchObject({ name: 'UnfoldingError', code: 'ABORTED' });

    // Abort mid-run during progress callback
    const ac2 = new AbortController();
    await expect(
      unfoldWavecar({
        reader,
        transformMatrix: M_2X2X2,
        vertices: [
          { label: 'G', frac: [0, 0, 0] },
          { label: 'X', frac: [0.5, 0, 0] },
        ],
        pointsPerSegment: 2,
        signal: ac2.signal,
        onProgress: (p) => {
          if (p.phase === 'unfolding' && p.completedSuperKpoints >= 1) {
            ac2.abort();
          }
        },
      }),
    ).rejects.toMatchObject({ name: 'UnfoldingError', code: 'ABORTED' });
  });
});

describe('Matrix inference, KPOINTS round-trip, and Bravais metric presets', () => {
  it('validates and infers transformation matrix M and warns when max residual > 0.05', () => {
    const nonDiagM: Mat3 = [
      [1, 1, 0],
      [-1, 1, 0],
      [0, 0, 2],
    ];
    const superLat = mulMat3(nonDiagM, PRIM_CUBIC);
    const exact = inferTransformMatrix(superLat, PRIM_CUBIC);
    expect(exact.integerMatrix).toEqual(nonDiagM);
    expect(exact.determinant).toBe(4);
    expect(exact.isNearInteger).toBe(true);
    expect(exact.warning).toBeNull();

    // Perturbed supercell exceeding 0.05 residual
    const distortedSuper: Mat3 = [
      [6.3, 0, 0], // M_raw[0][0] = 2.1 -> residual = 0.1 > 0.05
      [0, 6.0, 0],
      [0, 0, 6.0],
    ];
    const warned = inferTransformMatrix(distortedSuper, PRIM_CUBIC);
    expect(warned.integerMatrix).toEqual(M_2X2X2);
    expect(warned.isNearInteger).toBe(false);
    expect(warned.maxResidual).toBeCloseTo(0.1, 6);
    expect(warned.warning?.code).toBe('NON_INTEGER_SUPERCELL_MATRIX');

    // Singular matrix rejected
    expect(() =>
      validateTransformMatrix([
        [1, 0, 0],
        [2, 0, 0],
        [0, 0, 1],
      ]),
    ).toThrow(UnfoldingError);

    // Folding check
    const folded = foldPrimitiveKPoint([0.375, 0.5, 0], M_2X2X2);
    expect(folded.superContinuous).toEqual([0.75, 1, 0]);
    expect(folded.g0).toEqual([1, 1, 0]);
    expect(folded.superFolded).toEqual([-0.25, 0, 0]);
    expect(areSuperKPointsEquivalent([-0.25, 0, 0], [0.75, 1, 0])).toBe(true);
  });

  it('generates LF-only BOM-free KPOINTS (PBE default 1.0, optional 0.0, and Hybrid/HSE06) with metadata round-trip', () => {
    const preset = getBravaisPreset('cubic-p');
    const pbeDefault = generateUnfoldingKpoints({
      transformMatrix: M_2X2X2,
      vertices: preset.vertices,
      pointsPerSegment: 10,
    });

    expect(pbeDefault.content.startsWith('\uFEFF')).toBe(false);
    expect(pbeDefault.content.includes('\r')).toBe(false);
    expect(pbeDefault.mode).toBe('pbe');
    expect(pbeDefault.uniqueSuperKpoints.every((k) => k.weight === 1.0)).toBe(true);

    const parsedPbe = parseExplicitUnfoldingKpoints(pbeDefault.content);
    expect(parsedPbe).not.toBeNull();
    expect(parsedPbe!.coordMode).toBe('Reciprocal');
    expect(parsedPbe!.zeroWeightStartIndex).toBe(-1);
    expect(parsedPbe!.metadata?.transformMatrix).toEqual(M_2X2X2);
    expect(parsedPbe!.metadata?.pointsPerSegment).toBe(10);
    expect(parsedPbe!.metadata?.vertices.length).toBe(preset.vertices.length);
    // Discontinuity preserved across round-trip (M-R chain break)
    expect(parsedPbe!.metadata?.vertices[6]?.breakBefore).toBe(true);
    expect(parsedPbe!.metadata?.vertices[0]?.label).toBe('Γ');

    // PBE optional weight 0.0
    const pbeZero = generateUnfoldingKpoints({
      transformMatrix: M_2X2X2,
      vertices: [
        { label: 'Γ', frac: [0, 0, 0] },
        { label: 'X', frac: [0.5, 0, 0] },
      ],
      pointsPerSegment: 4,
      pbeWeight: 0.0,
    });
    const parsedZero = parseExplicitUnfoldingKpoints(pbeZero.content)!;
    expect(parsedZero.zeroWeightStartIndex).toBe(0);
    expect(parsedZero.entries.every((e) => e.weight === 0)).toBe(true);

    // Hybrid mode from IBZKPT text
    const ibzkptText = [
      'Automatic IBZKPT mesh',
      '2',
      'Reciprocal lattice',
      '  0.00000000  0.00000000  0.00000000  1',
      '  0.25000000  0.25000000  0.25000000  7',
    ].join('\n');

    const hybrid = generateUnfoldingKpoints({
      transformMatrix: M_2X2X2,
      vertices: [
        { label: 'G', frac: [0, 0, 0] },
        { label: 'X', frac: [0.5, 0, 0] },
      ],
      pointsPerSegment: 4,
      mode: 'hybrid',
      ibzkptText,
    });
    const parsedHybrid = parseExplicitUnfoldingKpoints(hybrid.content)!;
    expect(parsedHybrid.metadata?.scfCount).toBe(2);
    expect(parsedHybrid.zeroWeightStartIndex).toBe(2);
    expect(parsedHybrid.entries[0]!.weight).toBe(1);
    expect(parsedHybrid.entries[1]!.weight).toBe(7);
    expect(parsedHybrid.entries[2]!.weight).toBe(0);
  });

  it('classifies Bravais lattices purely from lattice metrics without WASM', () => {
    expect(BRAVAIS_PATH_PRESETS.length).toBeGreaterThanOrEqual(7);

    expect(detectBravaisPresetFromLattice(latticeFromParameters(5, 5, 5, 90, 90, 90)).presetId).toBe(
      'cubic-p',
    );
    expect(detectBravaisPresetFromLattice(latticeFromParameters(4, 4, 4, 60, 60, 60)).presetId).toBe(
      'cubic-f',
    );
    expect(
      detectBravaisPresetFromLattice(latticeFromParameters(4, 4, 4, 109.471, 109.471, 109.471))
        .presetId,
    ).toBe('cubic-i');
    expect(detectBravaisPresetFromLattice(latticeFromParameters(4, 4, 6, 90, 90, 90)).presetId).toBe(
      'tetragonal-p',
    );
    expect(detectBravaisPresetFromLattice(latticeFromParameters(4, 5, 6, 90, 90, 90)).presetId).toBe(
      'orthorhombic-p',
    );
    expect(
      detectBravaisPresetFromLattice(latticeFromParameters(3.2, 3.2, 5.2, 90, 90, 120)).presetId,
    ).toBe('hexagonal');
    expect(
      detectBravaisPresetFromLattice(latticeFromParameters(5, 5, 5, 82, 82, 82)).presetId,
    ).toBe('trigonal-r');

    const triclinic = detectBravaisPresetFromLattice(
      latticeFromParameters(4, 5, 6, 75, 82, 95),
    );
    expect(triclinic.confidence).toBe('fallback');
  });
});

describe('Independent VASP physics constants, FFT G-vector ordering, and asymmetric non-diagonal M', () => {
  it('matches exact VASP constant.inc values for AUTOA, RYTOEV, and HSQDTM', () => {
    expect(VASP_AUTOA).toBeCloseTo(0.529177249, 12);
    expect(VASP_RYTOEV).toBeCloseTo(13.605826, 12);
    expect(VASP_HSQDTM).toBeCloseTo(13.605826 * 0.529177249 * 0.529177249, 12);
    expect(VASP_HSQDTM).toBeCloseTo(3.8100198740807945, 12);
  });

  it('produces independently hand-derived nG and exact VASP FFT G-vector order for a fixed cubic cell', async () => {
    // Simple cubic cell a = 5.0 A, k = (0,0,0), ENCUT = 27.0 eV.
    // |b| = 2*pi / 5.0 A^-1 => E_1 = HSQDTM * |b|^2 ~= 6.016542 eV.
    // Shells with E_1 * |G|^2 < 27.0 eV are |G|^2 in {0, 1, 2, 3, 4}:
    //   |G|^2 = 0:  1 vector
    //   |G|^2 = 1:  6 vectors
    //   |G|^2 = 2: 12 vectors
    //   |G|^2 = 3:  8 vectors
    //   |G|^2 = 4:  6 vectors
    //   Total nG = 1 + 6 + 12 + 8 + 6 = 33 (next shell |G|^2 = 5 is ~30.08 eV > 27.0 eV).
    const cubic5: Mat3 = [
      [5.0, 0, 0],
      [0, 5.0, 0],
      [0, 0, 5.0],
    ];
    const encut = 27.0;
    const gAll = generateGvectors(cubic5, encut, [0, 0, 0]);
    const nG = gAll.length / 3;
    expect(nG).toBe(33);

    // Exact VASP FFT ordering (gz outer, gy middle, gx inner; each axis: 0, 1, ..., +half, -half, ..., -1).
    // Hand-enumerated leading 15 vectors (entire gz=0 plane of 13 vectors plus start of gz=1):
    const expectedLeading: readonly Vec3[] = [
      // gz = 0, gy = 0 (gx = 0, 1, 2, -2, -1)
      [0, 0, 0],
      [1, 0, 0],
      [2, 0, 0],
      [-2, 0, 0],
      [-1, 0, 0],
      // gz = 0, gy = 1 (gx = 0, 1, -1)
      [0, 1, 0],
      [1, 1, 0],
      [-1, 1, 0],
      // gz = 0, gy = 2
      [0, 2, 0],
      // gz = 0, gy = -2
      [0, -2, 0],
      // gz = 0, gy = -1 (gx = 0, 1, -1)
      [0, -1, 0],
      [1, -1, 0],
      [-1, -1, 0],
      // gz = 1, gy = 0 (gx = 0, 1)
      [0, 0, 1],
      [1, 0, 1],
    ];

    for (let i = 0; i < expectedLeading.length; i++) {
      const b = i * 3;
      expect([gAll[b], gAll[b + 1], gAll[b + 2]]).toEqual(expectedLeading[i]);
    }

    // Also verify tail order on negative gz (-2 before -1 in FFT order)
    const lastBase = (nG - 1) * 3;
    expect([gAll[lastBase], gAll[lastBase + 1], gAll[lastBase + 2]]).toEqual([-1, -1, -1]);
    expect(findGIndex(gAll, 0, 0, -2)).toBeLessThan(findGIndex(gAll, 0, 0, -1));

    // Independently construct a minimal single-precision WAVECAR header with nplw = 33
    // (without calling generateGvectors) and verify readWavecarHeader accepts it.
    const recl = 512;
    const buf = new ArrayBuffer(4 * recl);
    const view = new DataView(buf);
    view.setFloat64(0, recl, true);
    view.setFloat64(8, 1, true);
    view.setFloat64(16, 45200, true);
    view.setFloat64(recl + 0, 1, true); // nkpts
    view.setFloat64(recl + 8, 1, true); // nbands
    view.setFloat64(recl + 16, encut, true);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        view.setFloat64(recl + 24 + (r * 3 + c) * 8, cubic5[r]![c]!, true);
      }
    }
    view.setFloat64(recl + 96, 0.0, true);
    // k-point 0 header (Record 2)
    view.setFloat64(2 * recl + 0, 33, true); // independent hand-computed nplw = 33
    view.setFloat64(2 * recl + 8, 0, true);
    view.setFloat64(2 * recl + 16, 0, true);
    view.setFloat64(2 * recl + 24, 0, true);
    view.setFloat64(2 * recl + 32, -1.25, true); // band 0 energy
    view.setFloat64(2 * recl + 48, 1.0, true); // band 0 occ
    // band 0 coeff (Record 3): unit G=(0,0,0)
    view.setFloat32(3 * recl, 1.0, true);

    const header = await readWavecarHeader(createMemorySliceReader(buf, 'hand-built-cubic5-WAVECAR'));
    expect(header.nplws[0]).toBe(33);
    expect(header.isSpinorSoc).toBe(false);
    expect(header.isGammaOnly).toBe(false);
  });

  it('folds primitive k-points and unfolds plane waves accurately for asymmetric non-diagonal M != M^T', async () => {
    // Asymmetric sheared supercell matrix M (det = 2, M != M^T):
    //   A_S = M * A_p  =>  B_p = M^T * B_S  =>  K_c = k_p * M^T
    //   K_c = (2*kx + ky, ky, kz), whereas buggy k_p * M would give (2*kx, kx + ky, kz).
    const asymM: Mat3 = [
      [2, 1, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    const superLat = mulMat3(asymM, PRIM_CUBIC);

    // 1. Direct foldPrimitiveKPoint analytical verification
    const foldedYQuarter = foldPrimitiveKPoint([0, 0.25, 0], asymM);
    expect(foldedYQuarter.superContinuous).toEqual([0.25, 0.25, 0]);
    expect(foldedYQuarter.g0).toEqual([0, 0, 0]);
    expect(foldedYQuarter.superFolded).toEqual([0.25, 0.25, 0]);

    const foldedYHalf = foldPrimitiveKPoint([0, 0.5, 0], asymM);
    expect(foldedYHalf.superContinuous).toEqual([0.5, 0.5, 0]);
    expect(areSuperKPointsEquivalent(foldedYHalf.superFolded, [0.5, 0.5, 0])).toBe(true);

    const foldedXHalf = foldPrimitiveKPoint([0.5, 0, 0], asymM);
    expect(foldedXHalf.superContinuous).toEqual([1, 0, 0]);
    expect(foldedXHalf.g0).toEqual([1, 0, 0]);
    expect(foldedXHalf.superFolded).toEqual([0, 0, 0]);

    // 2. End-to-end unfoldWavecar with asymmetric M:
    //    For G_S in supercell reciprocal basis, G_S * (M^T)^-1 = ((Gx - Gy)/2, Gy, Gz).
    //    At K_s = (0,0,0):
    //      - G_S = (1, 1, 0) has (Gx - Gy)/2 = 0 (integer) => unfolds with weight 1.0 to k_p = (0,0,0) and 0.0 to k_p = (0.5,0,0).
    //      - G_S = (1, 0, 0) has (Gx + 1 - Gy)/2 = 1 (integer for g0=(1,0,0)) => unfolds with weight 0.0 to k_p = (0,0,0) and 1.0 to k_p = (0.5,0,0).
    //    Along Gamma -> Y, primitive k-points (0, 0.25, 0) and (0, 0.5, 0) must match supercell
    //    K_s = (0.25, 0.25, 0) and (0.5, 0.5, 0) with 0 missing k-points.
    const { reader } = buildSyntheticWavecar({
      lattice: superLat,
      encut: 50,
      eFermi: 0,
      kPoints: [
        {
          kFrac: [0, 0, 0],
          energiesUp: [-1.0, 1.5],
          buildCoeffs: (_ispin, iband, gAll, nplw) => {
            const arr = new Float64Array(nplw * 2);
            const targetIdx =
              iband === 0 ? findGIndex(gAll, 1, 1, 0) : findGIndex(gAll, 1, 0, 0);
            expect(targetIdx).toBeGreaterThanOrEqual(0);
            arr[targetIdx * 2] = 1.0;
            return arr;
          },
        },
        {
          kFrac: [0.25, 0.25, 0],
          energiesUp: [-0.4, 2.0],
        },
        {
          kFrac: [0.5, 0.5, 0],
          energiesUp: [0.2, 2.6],
        },
        {
          kFrac: [0.5, 0, 0],
          energiesUp: [-0.2, 2.2],
        },
      ],
    });

    const result = await unfoldWavecar({
      reader,
      transformMatrix: asymM,
      vertices: [
        { label: 'G', frac: [0, 0, 0] },
        { label: 'Y', frac: [0, 0.5, 0] },
        { label: 'X', frac: [0.5, 0, 0], breakBefore: true },
        { label: 'G', frac: [0, 0, 0] },
      ],
      pointsPerSegment: 2,
      energyWindowRel: [-10, 10],
    });

    expect(result.missingKpoints).toBe(0);
    expect(result.wavecarMode).toBe('standard');
    expect(result.gammaHalfAxis).toBeUndefined();
    // Prim k-points:
    //   0: G (0,0,0)     -> K_s[0] = (0,0,0)
    //   1: (0,0.25,0)    -> K_s[1] = (0.25,0.25,0)
    //   2: Y (0,0.5,0)   -> K_s[2] = (0.5,0.5,0)
    //   3: X (0.5,0,0)   -> K_s[0] = (0,0,0)
    //   4: (0.25,0,0)    -> K_s[3] = (0.5,0,0)
    //   5: G (0,0,0)     -> K_s[0] = (0,0,0)
    expect(result.unfolded.primToSuperKIndex[0]).toBe(0);
    expect(result.unfolded.primToSuperKIndex[1]).toBe(1);
    expect(result.unfolded.primToSuperKIndex[2]).toBe(2);
    expect(result.unfolded.primToSuperKIndex[3]).toBe(0);
    expect(result.unfolded.primToSuperKIndex[4]).toBe(3);
    expect(result.unfolded.primToSuperKIndex[5]).toBe(0);

    const wUp = result.unfolded.weightsUp;
    const nb = 2;
    // At G (p=0): band 0 (G_S=(1,1,0)) = 1, band 1 (G_S=(1,0,0)) = 0
    expect(wUp[0 * nb + 0]).toBeCloseTo(1.0, 6);
    expect(wUp[0 * nb + 1]).toBeCloseTo(0.0, 6);
    // At X (p=3): band 0 (G_S=(1,1,0)) = 0, band 1 (G_S=(1,0,0)) = 1
    expect(wUp[3 * nb + 0]).toBeCloseTo(0.0, 6);
    expect(wUp[3 * nb + 1]).toBeCloseTo(1.0, 6);
  });

  // Reserved golden fixture slot:
  // Once a minimal (< 20 KB) real VASP WAVECAR (e.g., 2-atom supercell, low ENCUT, 1-2 k-points)
  // with companion POSCAR/KPOINTS is committed under tests/fixtures/wavecar/, add an end-to-end
  // readWavecarHeader + unfoldWavecar regression test here to cross-check against real VASP binary output.
});
