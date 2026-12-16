/**
 * Headless O(1) random-access VASP WAVECAR binary reader and plane-wave G-vector generator.
 *
 * Supports:
 * - rtag 45200 (single-precision complex64) and 45210 (double-precision complex128)
 * - Explicit rejection of VASP 5.x rtag 53300 / 53310 (UNSUPPORTED_VASP5_RTAG)
 * - Big-endian detection and OOM header validation (INVALID_WAVECAR_HEADER)
 * - Auto-detection of Standard, ISPIN=2, SOC Spinor (2 * nG === nplw), and
 *   Gamma-only half-grid (nG === 2 * nplw - 1, 'x' and 'z' axes)
 * - Exact VASP constant.inc kinetic energy cutoff with +/-1 WaveTrans fallback
 */
import { inv3, norm3, scale3, transpose3 } from '../../../core/math';
import type { Mat3, Vec3 } from '../../../core/types';
import {
  MAX_WAVECAR_BANDS,
  MAX_WAVECAR_ENCUT_EV,
  MAX_WAVECAR_ENTRIES,
  MAX_WAVECAR_KPTS,
  MAX_WAVECAR_NPLW,
  MAX_WAVECAR_RECL_BYTES,
  VASP_AUTOA,
  VASP_HSQDTM,
  VASP_RYTOEV,
  VASP_TPI,
  WAVECAR_RTAG_DOUBLE,
  WAVECAR_RTAG_SINGLE,
  WAVECAR_RTAG_VASP5_DOUBLE,
  WAVECAR_RTAG_VASP5_SINGLE,
  WAVETRANS_FALLBACK_HSQDTM,
} from './vaspConstants';
import {
  UnfoldingError,
  type BinarySliceReader,
  type GammaHalfAxis,
  type WavecarHeader,
} from './types';

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new UnfoldingError('ABORTED', 'WAVECAR reading was aborted.');
  }
}

async function readExactSlice(
  reader: BinarySliceReader,
  offset: number,
  length: number,
  context: string,
): Promise<DataView> {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length <= 0 ||
    offset + length > reader.byteLength
  ) {
    throw new UnfoldingError(
      'INVALID_WAVECAR_HEADER',
      `WAVECAR slice out of bounds while reading ${context} (offset=${offset}, length=${length}, fileSize=${reader.byteLength}).`,
    );
  }
  const buffer = await reader.readSlice(offset, length);
  if (buffer.byteLength < length) {
    throw new UnfoldingError(
      'INVALID_WAVECAR_HEADER',
      `Truncated WAVECAR slice while reading ${context} (expected ${length} bytes, got ${buffer.byteLength}).`,
    );
  }
  return new DataView(buffer, 0, length);
}

/** 0-based record index of the k-point header record for (ispin, ikpt). */
export function getWavecarKHeaderRecordIndex(
  ispin: number,
  ikpt: number,
  nKpoints: number,
  nBands: number,
): number {
  return 2 + ispin * nKpoints * (nBands + 1) + ikpt * (nBands + 1);
}

/** Byte offset of the plane-wave coefficients record for (ispin, ikpt, iband). */
export function getWavecarBandRecordOffset(
  recl: number,
  ispin: number,
  ikpt: number,
  iband: number,
  nKpoints: number,
  nBands: number,
): number {
  const kHeaderRec = getWavecarKHeaderRecordIndex(ispin, ikpt, nKpoints, nBands);
  return (kHeaderRec + 1 + iband) * recl;
}

export interface GenerateGvectorsOptions {
  /** Gamma-only half-grid axis ('x' or 'z'). Omit for full complex sphere. */
  readonly gammaHalfAxis?: GammaHalfAxis;
  /** Override hbar^2/(2m) constant (defaults to VASP_HSQDTM). */
  readonly hsqdtm?: number;
}

function buildFftFreqAxis(halfMax: number): Int32Array {
  const n = 2 * halfMax + 1;
  const freqs = new Int32Array(n);
  for (let i = 0; i <= halfMax; i++) {
    freqs[i] = i;
  }
  for (let i = halfMax + 1; i < n; i++) {
    freqs[i] = i - n;
  }
  return freqs;
}

/**
 * Enumerate integer reciprocal lattice vectors G inside the kinetic energy cutoff sphere
 * in exact VASP WAVECAR ordering:
 * - gz outermost (slowest), gy middle, gx innermost (fastest)
 * - Each axis follows FFT frequency order: 0, 1, ..., half, -half, ..., -1
 * - Kinetic cutoff: hsqdtm * |(G + k) * (2*pi * B_raw)|^2 < encut
 *
 * Returns a flat Int32Array of length nG * 3: [gx0, gy0, gz0, ...].
 */
export function generateGvectors(
  lattice: Mat3,
  encut: number,
  kFrac: Vec3,
  options: GenerateGvectorsOptions = {},
): Int32Array {
  const hsqdtm = options.hsqdtm ?? VASP_HSQDTM;
  const gammaHalfAxis = options.gammaHalfAxis;

  let bRaw: Mat3;
  try {
    bRaw = transpose3(inv3(lattice));
  } catch {
    throw new UnfoldingError(
      'INVALID_WAVECAR_HEADER',
      'WAVECAR lattice matrix is singular or ill-conditioned.',
    );
  }

  const bCart: Mat3 = [
    scale3(bRaw[0], VASP_TPI),
    scale3(bRaw[1], VASP_TPI),
    scale3(bRaw[2], VASP_TPI),
  ];

  const b00 = bCart[0][0];
  const b01 = bCart[0][1];
  const b02 = bCart[0][2];
  const b10 = bCart[1][0];
  const b11 = bCart[1][1];
  const b12 = bCart[1][2];
  const b20 = bCart[2][0];
  const b21 = bCart[2][1];
  const b22 = bCart[2][2];

  const sqrtCutRy = Math.sqrt(encut / VASP_RYTOEV);
  const halfMax = [0, 0, 0] as [number, number, number];
  for (let i = 0; i < 3; i++) {
    const aNorm = norm3(lattice[i]!);
    const baseHalf = Math.ceil(sqrtCutRy / (VASP_TPI / (aNorm / VASP_AUTOA)));
    const kShiftPad = Math.abs(kFrac[i]!) > 0.5 ? Math.ceil(Math.abs(kFrac[i]!)) : 0;
    halfMax[i] = baseHalf + kShiftPad;
  }

  const fx = buildFftFreqAxis(halfMax[0]);
  const fy = buildFftFreqAxis(halfMax[1]);
  const fz = buildFftFreqAxis(halfMax[2]);

  const kx = kFrac[0];
  const ky = kFrac[1];
  const kz = kFrac[2];

  const gList: number[] = [];

  for (let iz = 0; iz < fz.length; iz++) {
    const gz = fz[iz]!;
    if (gammaHalfAxis === 'z' && gz < 0) continue;

    const kgz = gz + kz;
    const zcx = kgz * b20;
    const zcy = kgz * b21;
    const zcz = kgz * b22;

    for (let iy = 0; iy < fy.length; iy++) {
      const gy = fy[iy]!;
      if (gammaHalfAxis === 'z' && gz === 0 && gy < 0) continue;

      const kgy = gy + ky;
      const yzcx = zcx + kgy * b10;
      const yzcy = zcy + kgy * b11;
      const yzcz = zcz + kgy * b12;

      for (let ix = 0; ix < fx.length; ix++) {
        const gx = fx[ix]!;

        if (gammaHalfAxis === 'x') {
          if (gx < 0) continue;
          if (gx === 0 && gy < 0) continue;
          if (gx === 0 && gy === 0 && gz < 0) continue;
        } else if (gammaHalfAxis === 'z') {
          if (gz === 0 && gy === 0 && gx < 0) continue;
        }

        const kgx = gx + kx;
        const cx = yzcx + kgx * b00;
        const cy = yzcy + kgx * b01;
        const cz = yzcz + kgx * b02;

        const ke = hsqdtm * (cx * cx + cy * cy + cz * cz);
        if (ke < encut) {
          gList.push(gx, gy, gz);
        }
      }
    }
  }

  return Int32Array.from(gList);
}

/**
 * Generate G-vectors for a specific k-point matching `expectedNplw`, using
 * `header.usedFallbackHsqdtm` first and falling back to +/-1 WaveTrans boundary
 * verification if needed.
 */
export function generateMatchedGvectorsForKPoint(
  header: WavecarHeader,
  ikpt: number,
): Int32Array {
  const base = ikpt * 3;
  const kFrac: Vec3 = [
    header.kPointsFrac[base] ?? 0,
    header.kPointsFrac[base + 1] ?? 0,
    header.kPointsFrac[base + 2] ?? 0,
  ];
  const nplw = header.nplws[ikpt] ?? 0;
  const expectedNG = header.isSpinorSoc ? nplw / 2 : nplw;

  const primaryHsqdtm = header.usedFallbackHsqdtm
    ? WAVETRANS_FALLBACK_HSQDTM
    : VASP_HSQDTM;
  const secondaryHsqdtm = header.usedFallbackHsqdtm
    ? VASP_HSQDTM
    : WAVETRANS_FALLBACK_HSQDTM;

  const primaryG = generateGvectors(header.lattice, header.encut, kFrac, {
    gammaHalfAxis: header.isGammaOnly ? header.gammaHalfAxis : undefined,
    hsqdtm: primaryHsqdtm,
  });
  const primaryCount = primaryG.length / 3;
  if (primaryCount === expectedNG) {
    return primaryG;
  }

  // Only invoke secondary constant for +/-1 cutoff sphere boundary discrepancy
  if (Math.abs(primaryCount - expectedNG) <= 1) {
    const fallbackG = generateGvectors(header.lattice, header.encut, kFrac, {
      gammaHalfAxis: header.isGammaOnly ? header.gammaHalfAxis : undefined,
      hsqdtm: secondaryHsqdtm,
    });
    if (fallbackG.length / 3 === expectedNG) {
      return fallbackG;
    }
  }

  throw new UnfoldingError(
    'NPLW_MISMATCH',
    `Plane-wave count mismatch at k-point ${ikpt}: WAVECAR nplw=${nplw}, expected nG=${expectedNG}, generated nG=${primaryCount}.`,
  );
}

export interface ReadWavecarHeaderOptions {
  /** Override Gamma-only half-grid axis ('auto' | 'x' | 'z'). Default 'auto'. */
  readonly gammaHalfAxis?: 'auto' | GammaHalfAxis;
  readonly signal?: AbortSignal;
}

interface DetectedWavecarMode {
  readonly isSpinorSoc: boolean;
  readonly isGammaOnly: boolean;
  readonly gammaHalfAxis?: GammaHalfAxis;
  readonly usedFallbackHsqdtm: boolean;
}

function tryClassifyFullGridCount(
  nGFull: number,
  nplw: number,
  spinMode: 1 | 2,
): 'standard' | 'soc' | 'gamma' | null {
  if (nGFull === nplw) return 'standard';
  if (spinMode === 1 && 2 * nGFull === nplw) return 'soc';
  if (nGFull === 2 * nplw - 1) return 'gamma';
  return null;
}

function isNearSphereBoundary(nGFull: number, nplw: number, spinMode: 1 | 2): boolean {
  if (Math.abs(nGFull - nplw) <= 1) return true;
  if (spinMode === 1 && Math.abs(2 * nGFull - nplw) <= 2) return true;
  if (Math.abs(nGFull - (2 * nplw - 1)) <= 2) return true;
  return false;
}

function detectWavecarModeAtFirstKPoint(
  lattice: Mat3,
  encut: number,
  k0: Vec3,
  nplw0: number,
  spinMode: 1 | 2,
  requestedGammaHalf: 'auto' | GammaHalfAxis,
): DetectedWavecarMode {
  const probeWithHsqdtm = (
    hsqdtm: number,
    usedFallbackHsqdtm: boolean,
  ): { readonly mode: DetectedWavecarMode | null; readonly nGFull: number } => {
    const fullG = generateGvectors(lattice, encut, k0, { hsqdtm });
    const nGFull = fullG.length / 3;
    const kind = tryClassifyFullGridCount(nGFull, nplw0, spinMode);

    if (kind === 'standard') {
      return {
        nGFull,
        mode: {
          isSpinorSoc: false,
          isGammaOnly: false,
          usedFallbackHsqdtm,
        },
      };
    }

    if (kind === 'soc') {
      return {
        nGFull,
        mode: {
          isSpinorSoc: true,
          isGammaOnly: false,
          usedFallbackHsqdtm,
        },
      };
    }

    if (kind === 'gamma') {
      const axesToTry: readonly GammaHalfAxis[] =
        requestedGammaHalf === 'auto' ? ['x', 'z'] : [requestedGammaHalf];
      for (const axis of axesToTry) {
        const halfG = generateGvectors(lattice, encut, k0, {
          gammaHalfAxis: axis,
          hsqdtm,
        });
        if (halfG.length / 3 === nplw0) {
          return {
            nGFull,
            mode: {
              isSpinorSoc: false,
              isGammaOnly: true,
              gammaHalfAxis: axis,
              usedFallbackHsqdtm,
            },
          };
        }
      }
    }

    return { nGFull, mode: null };
  };

  const primary = probeWithHsqdtm(VASP_HSQDTM, false);
  if (primary.mode) {
    return primary.mode;
  }

  if (isNearSphereBoundary(primary.nGFull, nplw0, spinMode)) {
    const fallback = probeWithHsqdtm(WAVETRANS_FALLBACK_HSQDTM, true);
    if (fallback.mode) {
      return fallback.mode;
    }
  }

  throw new UnfoldingError(
    'NPLW_MISMATCH',
    `Unable to match WAVECAR plane-wave count at k-point 0 (nplw=${nplw0}, generated full nG=${primary.nGFull}, spinMode=${spinMode}).`,
  );
}

function isKnownRtag(value: number): boolean {
  return (
    value === WAVECAR_RTAG_SINGLE ||
    value === WAVECAR_RTAG_DOUBLE ||
    value === WAVECAR_RTAG_VASP5_SINGLE ||
    value === WAVECAR_RTAG_VASP5_DOUBLE
  );
}

/**
 * Parse WAVECAR Record 0, Record 1, and all k-point headers via O(1) slice reads.
 * Does NOT read plane-wave coefficient records.
 */
export async function readWavecarHeader(
  reader: BinarySliceReader,
  options: ReadWavecarHeaderOptions = {},
): Promise<WavecarHeader> {
  throwIfAborted(options.signal);

  if (!Number.isFinite(reader.byteLength) || reader.byteLength < 128) {
    throw new UnfoldingError(
      'INVALID_WAVECAR_HEADER',
      `WAVECAR file "${reader.sourceLabel}" is too small (${reader.byteLength} bytes).`,
    );
  }

  // Record 0: [recl, nspin, rtag] (3 x float64 LE = 24 bytes)
  const rec0 = await readExactSlice(reader, 0, 24, 'Record 0');
  const rawRecl = rec0.getFloat64(0, true);
  const rawNspin = rec0.getFloat64(8, true);
  const rawRtag = rec0.getFloat64(16, true);

  if (!isKnownRtag(rawRtag)) {
    const beRtag = rec0.getFloat64(16, false);
    if (isKnownRtag(beRtag)) {
      throw new UnfoldingError(
        'INVALID_WAVECAR_HEADER',
        `Big-endian WAVECAR format detected (rtag=${beRtag}); only little-endian WAVECAR is supported.`,
      );
    }
    throw new UnfoldingError(
      'INVALID_WAVECAR_HEADER',
      `Invalid WAVECAR rtag in Record 0: ${rawRtag}.`,
    );
  }

  if (rawRtag === WAVECAR_RTAG_VASP5_SINGLE || rawRtag === WAVECAR_RTAG_VASP5_DOUBLE) {
    throw new UnfoldingError(
      'UNSUPPORTED_VASP5_RTAG',
      `VASP 5.x special WAVECAR format (rtag=${rawRtag}) is not supported; expected 45200 or 45210.`,
    );
  }

  const rtag: 45200 | 45210 =
    rawRtag === WAVECAR_RTAG_SINGLE ? WAVECAR_RTAG_SINGLE : WAVECAR_RTAG_DOUBLE;
  const precision = rtag === WAVECAR_RTAG_SINGLE ? 'single' : 'double';
  const bytesPerComplex: 8 | 16 = rtag === WAVECAR_RTAG_SINGLE ? 8 : 16;

  if (
    !Number.isFinite(rawRecl) ||
    Math.round(rawRecl) !== rawRecl ||
    rawRecl < 24 ||
    rawRecl > MAX_WAVECAR_RECL_BYTES ||
    rawRecl >= reader.byteLength
  ) {
    throw new UnfoldingError(
      'INVALID_WAVECAR_HEADER',
      `Invalid WAVECAR record length recl=${rawRecl} (fileSize=${reader.byteLength}).`,
    );
  }
  const recl = rawRecl;

  if (rawNspin !== 1 && rawNspin !== 2) {
    throw new UnfoldingError(
      'INVALID_WAVECAR_HEADER',
      `Invalid WAVECAR spin mode nspin=${rawNspin}; expected 1 or 2.`,
    );
  }
  const spinMode: 1 | 2 = rawNspin;

  // Record 1: [nkpts, nbands, encut, Acell(9), efermi] (13 x float64 LE = 104 bytes)
  throwIfAborted(options.signal);
  const rec1 = await readExactSlice(reader, recl, 104, 'Record 1');
  const rawNkpts = rec1.getFloat64(0, true);
  const rawNbands = rec1.getFloat64(8, true);
  const encut = rec1.getFloat64(16, true);

  if (
    !Number.isFinite(rawNkpts) ||
    Math.round(rawNkpts) !== rawNkpts ||
    rawNkpts < 1 ||
    rawNkpts > MAX_WAVECAR_KPTS
  ) {
    throw new UnfoldingError(
      'INVALID_WAVECAR_HEADER',
      `Invalid WAVECAR k-point count nkpts=${rawNkpts}.`,
    );
  }
  if (
    !Number.isFinite(rawNbands) ||
    Math.round(rawNbands) !== rawNbands ||
    rawNbands < 1 ||
    rawNbands > MAX_WAVECAR_BANDS
  ) {
    throw new UnfoldingError(
      'INVALID_WAVECAR_HEADER',
      `Invalid WAVECAR band count nbands=${rawNbands}.`,
    );
  }
  const nKpoints = rawNkpts;
  const nBands = rawNbands;

  if (nKpoints * nBands > MAX_WAVECAR_ENTRIES) {
    throw new UnfoldingError(
      'INVALID_WAVECAR_HEADER',
      `WAVECAR entry count (${nKpoints} x ${nBands}) exceeds safe memory limit (${MAX_WAVECAR_ENTRIES}).`,
    );
  }
  if (!Number.isFinite(encut) || encut <= 0 || encut > MAX_WAVECAR_ENCUT_EV) {
    throw new UnfoldingError(
      'INVALID_WAVECAR_HEADER',
      `Invalid WAVECAR cutoff energy encut=${encut} eV.`,
    );
  }

  const lattice: Mat3 = [
    [rec1.getFloat64(24, true), rec1.getFloat64(32, true), rec1.getFloat64(40, true)],
    [rec1.getFloat64(48, true), rec1.getFloat64(56, true), rec1.getFloat64(64, true)],
    [rec1.getFloat64(72, true), rec1.getFloat64(80, true), rec1.getFloat64(88, true)],
  ];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      if (!Number.isFinite(lattice[r]![c])) {
        throw new UnfoldingError(
          'INVALID_WAVECAR_HEADER',
          'WAVECAR lattice contains non-finite values.',
        );
      }
    }
  }
  try {
    inv3(lattice);
  } catch {
    throw new UnfoldingError(
      'INVALID_WAVECAR_HEADER',
      'WAVECAR lattice matrix is singular or degenerate.',
    );
  }

  const eFermi = rec1.getFloat64(96, true);
  if (!Number.isFinite(eFermi)) {
    throw new UnfoldingError(
      'INVALID_WAVECAR_HEADER',
      `WAVECAR Fermi energy is not finite (${eFermi}).`,
    );
  }

  const kHeaderByteLength = (4 + 3 * nBands) * 8;
  const lastHeaderRec = getWavecarKHeaderRecordIndex(
    spinMode - 1,
    nKpoints - 1,
    nKpoints,
    nBands,
  );
  if (lastHeaderRec * recl + kHeaderByteLength > reader.byteLength) {
    throw new UnfoldingError(
      'INVALID_WAVECAR_HEADER',
      `WAVECAR file size (${reader.byteLength} bytes) is smaller than declared record layout.`,
    );
  }

  const nplws = new Int32Array(nKpoints);
  const kPointsFrac = new Float64Array(nKpoints * 3);
  const energiesUp = new Float64Array(nKpoints * nBands);
  const energiesDown = spinMode === 2 ? new Float64Array(nKpoints * nBands) : null;
  const occupationsUp = new Float32Array(nKpoints * nBands);
  const occupationsDown = spinMode === 2 ? new Float32Array(nKpoints * nBands) : null;

  for (let ispin = 0; ispin < spinMode; ispin++) {
    const targetEnergies = ispin === 0 ? energiesUp : energiesDown!;
    const targetOcc = ispin === 0 ? occupationsUp : occupationsDown!;

    for (let ikpt = 0; ikpt < nKpoints; ikpt++) {
      throwIfAborted(options.signal);
      const recIdx = getWavecarKHeaderRecordIndex(ispin, ikpt, nKpoints, nBands);
      const view = await readExactSlice(
        reader,
        recIdx * recl,
        kHeaderByteLength,
        `k-point header (spin=${ispin}, k=${ikpt})`,
      );

      const rawNplw = view.getFloat64(0, true);
      if (
        !Number.isFinite(rawNplw) ||
        Math.round(rawNplw) !== rawNplw ||
        rawNplw < 1 ||
        rawNplw > MAX_WAVECAR_NPLW
      ) {
        throw new UnfoldingError(
          'INVALID_WAVECAR_HEADER',
          `Invalid plane-wave count nplw=${rawNplw} at spin=${ispin}, k=${ikpt}.`,
        );
      }
      const nplw = rawNplw;

      // Ensure last band record for this k-point is within file bounds
      const lastBandEnd =
        getWavecarBandRecordOffset(recl, ispin, ikpt, nBands - 1, nKpoints, nBands) +
        nplw * bytesPerComplex;
      if (lastBandEnd > reader.byteLength) {
        throw new UnfoldingError(
          'INVALID_WAVECAR_HEADER',
          `WAVECAR truncated before band coefficients at spin=${ispin}, k=${ikpt}.`,
        );
      }

      if (ispin === 0) {
        nplws[ikpt] = nplw;
        const kBase = ikpt * 3;
        const kx = view.getFloat64(8, true);
        const ky = view.getFloat64(16, true);
        const kz = view.getFloat64(24, true);
        if (!Number.isFinite(kx) || !Number.isFinite(ky) || !Number.isFinite(kz)) {
          throw new UnfoldingError(
            'INVALID_WAVECAR_HEADER',
            `Non-finite k-point coordinate at k=${ikpt}.`,
          );
        }
        kPointsFrac[kBase] = kx;
        kPointsFrac[kBase + 1] = ky;
        kPointsFrac[kBase + 2] = kz;
      } else if (nplw !== nplws[ikpt]) {
        throw new UnfoldingError(
          'NPLW_MISMATCH',
          `Spin-down nplw (${nplw}) does not match spin-up nplw (${nplws[ikpt]}) at k=${ikpt}.`,
        );
      }

      const rowBase = ikpt * nBands;
      for (let b = 0; b < nBands; b++) {
        const bandOffset = (4 + 3 * b) * 8;
        targetEnergies[rowBase + b] = view.getFloat64(bandOffset, true);
        // bandOffset + 8 is imaginary part of eigenvalue (0 in VASP)
        targetOcc[rowBase + b] = view.getFloat64(bandOffset + 16, true);
      }
    }
  }

  const k0: Vec3 = [kPointsFrac[0] ?? 0, kPointsFrac[1] ?? 0, kPointsFrac[2] ?? 0];
  const mode = detectWavecarModeAtFirstKPoint(
    lattice,
    encut,
    k0,
    nplws[0] ?? 0,
    spinMode,
    options.gammaHalfAxis ?? 'auto',
  );

  return {
    recl,
    spinMode,
    rtag,
    precision,
    bytesPerComplex,
    nKpoints,
    nBands,
    encut,
    lattice,
    eFermi,
    isSpinorSoc: mode.isSpinorSoc,
    isGammaOnly: mode.isGammaOnly,
    ...(mode.gammaHalfAxis ? { gammaHalfAxis: mode.gammaHalfAxis } : {}),
    usedFallbackHsqdtm: mode.usedFallbackHsqdtm,
    nplws,
    kPointsFrac,
    energiesUp,
    energiesDown,
    occupationsUp,
    occupationsDown,
  };
}

/**
 * Read a single band's plane-wave complex coefficients via O(1) slice access.
 * Returns interleaved [re0, im0, re1, im1, ...] of length 2 * nplw.
 */
export async function readWavecarBandCoeffs(
  reader: BinarySliceReader,
  header: WavecarHeader,
  ispin: number,
  ikpt: number,
  iband: number,
): Promise<Float32Array | Float64Array> {
  const nplw = header.nplws[ikpt] ?? 0;
  const byteLength = nplw * header.bytesPerComplex;
  const offset = getWavecarBandRecordOffset(
    header.recl,
    ispin,
    ikpt,
    iband,
    header.nKpoints,
    header.nBands,
  );
  const view = await readExactSlice(
    reader,
    offset,
    byteLength,
    `band coefficients (spin=${ispin}, k=${ikpt}, band=${iband})`,
  );

  const nFloats = nplw * 2;
  if (header.precision === 'single') {
    const out = new Float32Array(nFloats);
    for (let i = 0; i < nFloats; i++) {
      out[i] = view.getFloat32(i * 4, true);
    }
    return out;
  }

  const out = new Float64Array(nFloats);
  for (let i = 0; i < nFloats; i++) {
    out[i] = view.getFloat64(i * 8, true);
  }
  return out;
}
