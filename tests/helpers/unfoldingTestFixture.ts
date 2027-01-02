/**
 * Independent brute-force VASP WAVECAR & k-path fixture generator for unit/integration tests.
 *
 * Governance invariant (AGENTS.md §4.3(1)):
 * - Strictly ZERO runtime imports from `src/analysis/electronic/unfolding/wavecarReader.ts`,
 *   `src/analysis/electronic/unfolding/kpathGenerator.ts`, or any other production unfolding code.
 * - Uses only `import type` contracts and independent brute-force linear algebra + VASP
 *   `constant.inc` physical constants so tests never validate production code against itself.
 */
import type { Mat3, Vec3 } from '../../src/core/types';
import type {
  BinarySliceReader,
  GammaHalfAxis,
  UnfoldingKPathVertex,
} from '../../src/analysis/electronic/unfolding/types';

/** Independent VASP 6 `constant.inc` value: hbar^2 / (2 m_e) in eV * Angstrom^2. */
export const TEST_VASP_HSQDTM = 3.8100198740807945;

/** Independent secondary WaveTrans constant (1 / 0.262465831 eV^-1 A^-2). */
export const TEST_WAVETRANS_HSQDTM = 1 / 0.262465831;

const TWO_PI = 2 * Math.PI;

/** Independent 3x3 matrix multiplication (C = A * B). */
export function mulMat3Independent(a: Mat3, b: Mat3): Mat3 {
  const out: [number, number, number][] = [];
  for (let r = 0; r < 3; r++) {
    const row: [number, number, number] = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      row[c] = a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c];
    }
    out.push(row);
  }
  return [out[0]!, out[1]!, out[2]!];
}

/** Independent 3x3 matrix inversion via cofactors. */
export function invertMat3Independent(m: Mat3): Mat3 {
  const a00 = m[0][0], a01 = m[0][1], a02 = m[0][2];
  const a10 = m[1][0], a11 = m[1][1], a12 = m[1][2];
  const a20 = m[2][0], a21 = m[2][1], a22 = m[2][2];

  const c00 = a11 * a22 - a12 * a21;
  const c01 = -(a10 * a22 - a12 * a20);
  const c02 = a10 * a21 - a11 * a20;
  const c10 = -(a01 * a22 - a02 * a21);
  const c11 = a00 * a22 - a02 * a20;
  const c12 = -(a00 * a21 - a01 * a20);
  const c20 = a01 * a12 - a02 * a11;
  const c21 = -(a00 * a12 - a02 * a10);
  const c22 = a00 * a11 - a01 * a10;

  const det = a00 * c00 + a01 * c01 + a02 * c02;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-14) {
    throw new Error('Singular 3x3 matrix in test fixture.');
  }
  const invDet = 1 / det;
  return [
    [c00 * invDet, c10 * invDet, c20 * invDet],
    [c01 * invDet, c11 * invDet, c21 * invDet],
    [c02 * invDet, c12 * invDet, c22 * invDet],
  ];
}

/**
 * Compute reciprocal lattice rows B = 2*pi * (A^-1)^T from row-vector real lattice A.
 */
export function computeReciprocalLatticeIndependent(lattice: Mat3): Mat3 {
  const invA = invertMat3Independent(lattice);
  return [
    [TWO_PI * invA[0][0], TWO_PI * invA[1][0], TWO_PI * invA[2][0]],
    [TWO_PI * invA[0][1], TWO_PI * invA[1][1], TWO_PI * invA[2][1]],
    [TWO_PI * invA[0][2], TWO_PI * invA[1][2], TWO_PI * invA[2][2]],
  ];
}

function norm3(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function buildFftAxisOrder(maxAbs: number): number[] {
  const out: number[] = [];
  for (let i = 0; i <= maxAbs; i++) out.push(i);
  for (let i = -maxAbs; i <= -1; i++) out.push(i);
  return out;
}

/**
 * Independent brute-force 3D integer box enumeration of plane-wave G-vectors
 * satisfying `hsqdtm * |(k + G) * B|^2 < encut` in VASP FFT axis order.
 */
export function enumerateGvectorsBruteForce(
  lattice: Mat3,
  encut: number,
  kFrac: Vec3,
  options?: {
    readonly gammaHalfAxis?: GammaHalfAxis;
    readonly hsqdtm?: number;
  },
): Int32Array {
  const hsqdtm = options?.hsqdtm ?? TEST_VASP_HSQDTM;
  const gammaHalfAxis = options?.gammaHalfAxis;
  const recip = computeReciprocalLatticeIndependent(lattice);
  const kMax = Math.sqrt(encut / hsqdtm);

  // Conservative Cauchy-Schwarz box bounds: |G_i| <= kMax * |a_i| / (2*pi) + |k_i| + 2
  const maxGx = Math.ceil((kMax * norm3(lattice[0])) / TWO_PI + Math.abs(kFrac[0])) + 2;
  const maxGy = Math.ceil((kMax * norm3(lattice[1])) / TWO_PI + Math.abs(kFrac[1])) + 2;
  const maxGz = Math.ceil((kMax * norm3(lattice[2])) / TWO_PI + Math.abs(kFrac[2])) + 2;

  const xOrder = buildFftAxisOrder(maxGx);
  const yOrder = buildFftAxisOrder(maxGy);
  const zOrder = buildFftAxisOrder(maxGz);

  const b0x = recip[0][0], b0y = recip[0][1], b0z = recip[0][2];
  const b1x = recip[1][0], b1y = recip[1][1], b1z = recip[1][2];
  const b2x = recip[2][0], b2y = recip[2][1], b2z = recip[2][2];

  const coords: number[] = [];
  for (let zi = 0; zi < zOrder.length; zi++) {
    const gz = zOrder[zi]!;
    for (let yi = 0; yi < yOrder.length; yi++) {
      const gy = yOrder[yi]!;
      for (let xi = 0; xi < xOrder.length; xi++) {
        const gx = xOrder[xi]!;

        if (gammaHalfAxis === 'x') {
          if (gx < 0) continue;
          if (gx === 0 && gy < 0) continue;
          if (gx === 0 && gy === 0 && gz < 0) continue;
        } else if (gammaHalfAxis === 'z') {
          if (gz < 0) continue;
          if (gz === 0 && gy < 0) continue;
          if (gz === 0 && gy === 0 && gx < 0) continue;
        }

        const fx = kFrac[0] + gx;
        const fy = kFrac[1] + gy;
        const fz = kFrac[2] + gz;
        const kx = fx * b0x + fy * b1x + fz * b2x;
        const ky = fx * b0y + fy * b1y + fz * b2y;
        const kz = fx * b0z + fy * b1z + fz * b2z;
        const kinetic = hsqdtm * (kx * kx + ky * ky + kz * kz);
        if (kinetic < encut) {
          coords.push(gx, gy, gz);
        }
      }
    }
  }

  return Int32Array.from(coords);
}

/**
 * Find the plane-wave index of integer vector `target` inside a flattened `gAll` Int32Array.
 */
export function findGVectorIndex(gAll: Int32Array, target: Vec3): number {
  const nG = gAll.length / 3;
  for (let i = 0; i < nG; i++) {
    const b = i * 3;
    if (gAll[b] === target[0] && gAll[b + 1] === target[1] && gAll[b + 2] === target[2]) {
      return i;
    }
  }
  return -1;
}

/**
 * Independent primitive k-path sampler and supercell folder (K_c = k_p * M^T, K_0 = K_c - round(K_c)).
 * Deduplicates supercell k-points modulo Z^3 without calling production kpathGenerator/unfoldingMath.
 */
export interface IndependentFoldedPathResult {
  readonly primitivePoints: readonly Vec3[];
  readonly uniqueSuperKpoints: readonly Vec3[];
  readonly primToUniqueSuperIndex: readonly number[];
}

export function foldPrimitivePathIndependently(
  vertices: readonly UnfoldingKPathVertex[],
  pointsPerSegment: number,
  transformMatrix: Mat3,
  tolerance = 1e-4,
): IndependentFoldedPathResult {
  const primitivePoints: Vec3[] = [];
  let chainStart = 0;
  for (let v = 1; v <= vertices.length; v++) {
    const isChainEnd = v === vertices.length || Boolean(vertices[v]?.breakBefore);
    if (!isChainEnd) continue;
    const chain = vertices.slice(chainStart, v);
    for (let s = 0; s < chain.length - 1; s++) {
      const a = chain[s]!.frac;
      const b = chain[s + 1]!.frac;
      const stepStart = s === 0 ? 0 : 1;
      for (let step = stepStart; step <= pointsPerSegment; step++) {
        const t = step / pointsPerSegment;
        primitivePoints.push([
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t,
        ]);
      }
    }
    chainStart = v;
  }

  const uniqueSuperKpoints: Vec3[] = [];
  const primToUniqueSuperIndex: number[] = [];

  for (const kp of primitivePoints) {
    // Row-vector folding: K_c = k_p * M^T -> K_c[r] = sum_c k_p[c] * M[r][c]
    const kc0 = kp[0] * transformMatrix[0][0] + kp[1] * transformMatrix[0][1] + kp[2] * transformMatrix[0][2];
    const kc1 = kp[0] * transformMatrix[1][0] + kp[1] * transformMatrix[1][1] + kp[2] * transformMatrix[1][2];
    const kc2 = kp[0] * transformMatrix[2][0] + kp[1] * transformMatrix[2][1] + kp[2] * transformMatrix[2][2];

    const k0: Vec3 = [
      kc0 - Math.round(kc0),
      kc1 - Math.round(kc1),
      kc2 - Math.round(kc2),
    ];

    let found = -1;
    for (let u = 0; u < uniqueSuperKpoints.length; u++) {
      const ku = uniqueSuperKpoints[u]!;
      const d0 = k0[0] - ku[0];
      const d1 = k0[1] - ku[1];
      const d2 = k0[2] - ku[2];
      if (
        Math.abs(d0 - Math.round(d0)) < tolerance &&
        Math.abs(d1 - Math.round(d1)) < tolerance &&
        Math.abs(d2 - Math.round(d2)) < tolerance
      ) {
        found = u;
        break;
      }
    }

    if (found >= 0) {
      primToUniqueSuperIndex.push(found);
    } else {
      primToUniqueSuperIndex.push(uniqueSuperKpoints.length);
      uniqueSuperKpoints.push([
        k0[0] === 0 ? 0 : k0[0],
        k0[1] === 0 ? 0 : k0[1],
        k0[2] === 0 ? 0 : k0[2],
      ]);
    }
  }

  return {
    primitivePoints,
    uniqueSuperKpoints,
    primToUniqueSuperIndex,
  };
}

export interface IndependentWavecarKPointSpec {
  readonly kFrac: Vec3;
  readonly energiesUp: readonly number[];
  readonly energiesDown?: readonly number[];
  readonly occupationsUp?: readonly number[];
  readonly occupationsDown?: readonly number[];
  /**
   * Per-band complex coefficient builder returning interleaved [re0, im0, re1, im1, ...].
   * Length must equal `2 * nplw` (where `nplw = isSpinorSoc ? 2 * nG : nG`).
   * If omitted, places unit amplitude (1, 0) at plane-wave index 0 (G = (0,0,0)).
   */
  readonly buildCoeffs?: (
    spinIdx: number,
    bandIdx: number,
    gAll: Int32Array,
    nplw: number,
  ) => Float64Array;
}

export interface IndependentWavecarOptions {
  readonly lattice: Mat3;
  readonly encut: number;
  readonly eFermi?: number;
  readonly spinMode?: 1 | 2;
  readonly rtag?: 45200 | 45210 | 53300 | 53310;
  readonly littleEndian?: boolean;
  readonly isSpinorSoc?: boolean;
  readonly gammaHalfAxis?: GammaHalfAxis;
  readonly hsqdtm?: number;
  readonly corruptNplwOffset?: number;
  readonly kPoints: readonly IndependentWavecarKPointSpec[];
}

export interface BuiltIndependentWavecar {
  readonly buffer: ArrayBuffer;
  readonly recl: number;
  readonly reader: BinarySliceReader;
  readonly gLists: readonly Int32Array[];
}

/**
 * Create a lightweight `BinarySliceReader` over an `ArrayBuffer` for headless tests.
 */
export function createArrayBufferSliceReader(
  buffer: ArrayBuffer,
  sourceLabel = 'WAVECAR',
): BinarySliceReader {
  return {
    byteLength: buffer.byteLength,
    sourceLabel,
    async readSlice(offset: number, length: number): Promise<ArrayBuffer> {
      const start = Math.max(0, Math.min(buffer.byteLength, offset));
      const end = Math.max(start, Math.min(buffer.byteLength, start + Math.max(0, length)));
      return buffer.slice(start, end);
    },
  };
}

/**
 * Build a spec-compliant VASP binary WAVECAR buffer independently using brute-force
 * G-vector enumeration (zero production `generateGvectors` / `generateUnfoldingKpoints` calls).
 */
export function buildIndependentWavecar(
  options: IndependentWavecarOptions,
): BuiltIndependentWavecar {
  const spinMode = options.spinMode ?? 1;
  const rtag = options.rtag ?? 45200;
  const littleEndian = options.littleEndian ?? true;
  const isSpinorSoc = options.isSpinorSoc ?? false;
  const eFermi = options.eFermi ?? 0;
  const nKpoints = options.kPoints.length;
  const nBands = options.kPoints[0]?.energiesUp.length ?? 0;
  const bytesPerComplex = rtag === 45210 || rtag === 53310 ? 16 : 8;

  const gLists: Int32Array[] = [];
  const nplws: number[] = [];
  let maxNplw = 0;

  for (let ik = 0; ik < nKpoints; ik++) {
    const kSpec = options.kPoints[ik]!;
    const gAll = enumerateGvectorsBruteForce(options.lattice, options.encut, kSpec.kFrac, {
      ...(options.gammaHalfAxis ? { gammaHalfAxis: options.gammaHalfAxis } : {}),
      ...(options.hsqdtm !== undefined ? { hsqdtm: options.hsqdtm } : {}),
    });
    const nG = gAll.length / 3;
    const baseNplw = isSpinorSoc ? nG * 2 : nG;
    const actualNplw = baseNplw + (options.corruptNplwOffset ?? 0);
    gLists.push(gAll);
    nplws.push(actualNplw);
    if (actualNplw > maxNplw) maxNplw = actualNplw;
  }

  const minHeaderBytes = Math.max(128, (4 + 3 * nBands) * 8);
  const minCoeffBytes = Math.max(24, maxNplw * bytesPerComplex);
  const recl = Math.max(minHeaderBytes, minCoeffBytes);
  const totalRecords = 2 + spinMode * nKpoints * (1 + nBands);
  const buffer = new ArrayBuffer(totalRecords * recl);
  const view = new DataView(buffer);

  // Record 0: [recl, nspin, rtag]
  view.setFloat64(0, recl, littleEndian);
  view.setFloat64(8, spinMode, littleEndian);
  view.setFloat64(16, rtag, littleEndian);

  // Record 1: [nkpts, nbands, encut, a1x..a3z, efermi]
  const rec1 = recl;
  view.setFloat64(rec1 + 0, nKpoints, littleEndian);
  view.setFloat64(rec1 + 8, nBands, littleEndian);
  view.setFloat64(rec1 + 16, options.encut, littleEndian);
  let latOff = rec1 + 24;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      view.setFloat64(latOff, options.lattice[r][c], littleEndian);
      latOff += 8;
    }
  }
  view.setFloat64(rec1 + 96, eFermi, littleEndian);

  for (let ispin = 0; ispin < spinMode; ispin++) {
    for (let ik = 0; ik < nKpoints; ik++) {
      const kSpec = options.kPoints[ik]!;
      const gAll = gLists[ik]!;
      const nplw = nplws[ik]!;
      const energies = ispin === 0 ? kSpec.energiesUp : (kSpec.energiesDown ?? kSpec.energiesUp);
      const occupations =
        ispin === 0
          ? (kSpec.occupationsUp ?? energies.map((e) => (e <= eFermi ? 1 : 0)))
          : (kSpec.occupationsDown ?? energies.map((e) => (e <= eFermi ? 1 : 0)));

      const kRecIndex = 2 + (ispin * nKpoints + ik) * (1 + nBands);
      const kOff = kRecIndex * recl;

      view.setFloat64(kOff + 0, nplw, littleEndian);
      view.setFloat64(kOff + 8, kSpec.kFrac[0], littleEndian);
      view.setFloat64(kOff + 16, kSpec.kFrac[1], littleEndian);
      view.setFloat64(kOff + 24, kSpec.kFrac[2], littleEndian);

      for (let ib = 0; ib < nBands; ib++) {
        const bOff = kOff + 32 + ib * 24;
        view.setFloat64(bOff + 0, energies[ib] ?? 0, littleEndian);
        view.setFloat64(bOff + 8, 0, littleEndian);
        view.setFloat64(bOff + 16, occupations[ib] ?? 0, littleEndian);
      }

      for (let ib = 0; ib < nBands; ib++) {
        const cOff = (kRecIndex + 1 + ib) * recl;
        const coeffs = kSpec.buildCoeffs
          ? kSpec.buildCoeffs(ispin, ib, gAll, nplw)
          : (() => {
              const arr = new Float64Array(Math.max(0, nplw) * 2);
              if (nplw > 0) arr[0] = 1;
              return arr;
            })();

        const count = Math.min(Math.max(0, nplw), Math.floor(coeffs.length / 2));
        if (bytesPerComplex === 8) {
          for (let j = 0; j < count; j++) {
            view.setFloat32(cOff + j * 8, coeffs[j * 2]!, littleEndian);
            view.setFloat32(cOff + j * 8 + 4, coeffs[j * 2 + 1]!, littleEndian);
          }
        } else {
          for (let j = 0; j < count; j++) {
            view.setFloat64(cOff + j * 16, coeffs[j * 2]!, littleEndian);
            view.setFloat64(cOff + j * 16 + 8, coeffs[j * 2 + 1]!, littleEndian);
          }
        }
      }
    }
  }

  return {
    buffer,
    recl,
    reader: createArrayBufferSliceReader(buffer),
    gLists,
  };
}
