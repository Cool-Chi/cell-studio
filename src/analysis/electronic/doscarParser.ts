/**
 * Headless streaming and synchronous VASP DOSCAR parser and integral-conserving
 * Gaussian smearing filter.
 *
 * Supports ISPIN=1 and ISPIN=2, LORBIT=10/11 (with or without f orbitals),
 * non-collinear SOC 4-component (tot, mx, my, mz) safe total intensity extraction
 * (including single-pass 16-column unhinted compaction), ADR-068 OOM dimension
 * guards, EOF partial truncation retention, and POSCAR/CONTCAR species aggregation
 * into compact Float32Array buffers.
 */
import {
  buildSpeciesIndexMap,
  resolveElectronicContext,
} from './fermiAndReciprocal';
import {
  ElectronicParseError,
  ORBITAL_LABELS_LORBIT10,
  ORBITAL_LABELS_LORBIT10_F,
  ORBITAL_LABELS_LORBIT11,
  ORBITAL_LABELS_LORBIT11_F,
  createOrbitalBasis,
  getPartialDosIndex,
  type DosData,
  type DosPartialTruncationWarning,
  type ElectronicStructureContext,
  type OrbitalBasis,
  type SpinMode,
} from './types';
import {
  ByteLineScanner,
  VaspFloatRowBuffer,
  encodeUtf8,
  scanVaspFloats,
  skipLeadingAsciiWhitespace,
} from './vaspNumberScanner';

/** Maximum ion count allowed in `DOSCAR` header to prevent Int32Array OOM (ADR-068). */
export const MAX_DOSCAR_IONS = 1_000_000;

/** Maximum energy grid count (`NEDOS`) allowed in `DOSCAR` header (ADR-068). */
export const MAX_DOSCAR_GRID = 500_000;

/**
 * Maximum partial DOS elements (`nSpecies * nOrbitals * nGrid`) per spin channel
 * (64,000,000 Float32 elements, ~256 MB per spin) to guard against RangeError / OOM (ADR-068).
 */
export const MAX_DOSCAR_PARTIAL_ELEMENTS = 64_000_000;

const DEFAULT_DOSCAR_PROGRESS_INTERVAL_MS = 55;

export interface DoscarParseOptions {
  /** Explicit hint indicating a non-collinear SOC calculation (vasp_ncl). */
  readonly isNonCollinear?: boolean;
}

export interface DoscarStreamParseOptions extends DoscarParseOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (loadedBytes: number, totalBytes?: number) => void;
  readonly totalBytes?: number;
  /** Minimum interval in ms between streamed progress emissions and paint yields (default: 55). */
  readonly progressIntervalMs?: number;
  /** Yield to the macrotask queue after throttled progress callbacks so UI frames can paint (default: true). */
  readonly yieldOnProgress?: boolean;
}

interface StaticPartialLayout {
  readonly orbitalLabels: readonly string[];
  readonly stride: 1 | 2 | 4;
  readonly ambiguous16Col: boolean;
}

function createAbortError(): Error {
  const err = new Error('DOSCAR parsing aborted');
  err.name = 'AbortError';
  return err;
}

function allocateDoscarBuffer<T extends Float64Array | Float32Array | Int32Array>(
  ctor: new (length: number) => T,
  length: number,
  line: number,
  label: string,
): T {
  try {
    return new ctor(length);
  } catch (err) {
    throw new ElectronicParseError(
      `Failed to allocate DOSCAR ${label} buffer (${length} elements): ${
        err instanceof Error ? err.message : String(err)
      }`,
      line,
    );
  }
}

function getMonotonicNowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function yieldToEventLoop(): Promise<void> {
  if (typeof setTimeout === 'function') {
    return new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
  return Promise.resolve();
}

function resolvePartialColumnLayout(
  dataCols: number,
  spinMode: SpinMode,
  isNonCollinear?: boolean,
): StaticPartialLayout | null {
  if (dataCols <= 0) return null;

  if (spinMode === 2) {
    if (dataCols === 6) return { orbitalLabels: ORBITAL_LABELS_LORBIT10, stride: 2, ambiguous16Col: false };
    if (dataCols === 8) return { orbitalLabels: ORBITAL_LABELS_LORBIT10_F, stride: 2, ambiguous16Col: false };
    if (dataCols === 18) return { orbitalLabels: ORBITAL_LABELS_LORBIT11, stride: 2, ambiguous16Col: false };
    if (dataCols === 32) return { orbitalLabels: ORBITAL_LABELS_LORBIT11_F, stride: 2, ambiguous16Col: false };
    if (dataCols % 2 === 0) {
      const nOrb = dataCols / 2;
      const fallbackLabels = Array.from({ length: nOrb }, (_, idx) => `orb${idx}`);
      return { orbitalLabels: fallbackLabels, stride: 2, ambiguous16Col: false };
    }
    return null;
  }

  // spinMode === 1 (collinear or non-collinear SOC)
  if (dataCols === 3) return { orbitalLabels: ORBITAL_LABELS_LORBIT10, stride: 1, ambiguous16Col: false };
  if (dataCols === 4) return { orbitalLabels: ORBITAL_LABELS_LORBIT10_F, stride: 1, ambiguous16Col: false };
  if (dataCols === 9) return { orbitalLabels: ORBITAL_LABELS_LORBIT11, stride: 1, ambiguous16Col: false };
  if (dataCols === 12) return { orbitalLabels: ORBITAL_LABELS_LORBIT10, stride: 4, ambiguous16Col: false };
  if (dataCols === 36) return { orbitalLabels: ORBITAL_LABELS_LORBIT11, stride: 4, ambiguous16Col: false };
  if (dataCols === 64) return { orbitalLabels: ORBITAL_LABELS_LORBIT11_F, stride: 4, ambiguous16Col: false };

  if (dataCols === 16) {
    // Disambiguate collinear LORBIT=11+f (16 orbitals, stride 1) vs SOC LORBIT=10+f (4*4, stride 4)
    if (isNonCollinear === true) {
      return { orbitalLabels: ORBITAL_LABELS_LORBIT10_F, stride: 4, ambiguous16Col: false };
    }
    if (isNonCollinear === false) {
      return { orbitalLabels: ORBITAL_LABELS_LORBIT11_F, stride: 1, ambiguous16Col: false };
    }
    // Single-pass ambiguous mode: accumulate all 16 columns and compact to 4 in finalize() if negative mx/my/mz appears
    return { orbitalLabels: ORBITAL_LABELS_LORBIT11_F, stride: 1, ambiguous16Col: true };
  }

  const fallbackLabels = Array.from({ length: dataCols }, (_, idx) => `orb${idx}`);
  return { orbitalLabels: fallbackLabels, stride: 1, ambiguous16Col: false };
}

type PartialPhase =
  | 'await_first_ion_header'
  | 'trailing_blank_only'
  | 'await_ion_header'
  | 'in_ion_rows'
  | 'done';

interface DoscarStateMachine {
  feedLineBytes(bytes: Uint8Array, start: number, end: number): void;
  finalize(): DosData;
}

function createDoscarStateMachine(
  context?: ElectronicStructureContext,
  options?: DoscarParseOptions,
): DoscarStateMachine {
  const isNonCollinear = options?.isNonCollinear ?? context?.isNonCollinear;
  const rowBuf = new VaspFloatRowBuffer(128);

  let lineNumber = 0;
  let nIons = 0;
  let headerDeclaresPartial = false;
  let nGrid = 0;
  let eFermi = 0;

  let spinMode: SpinMode = 1;
  let totalRowsRead = 0;
  let energies: Float64Array | null = null;
  let totalUp: Float32Array | null = null;
  let totalDown: Float32Array | null = null;

  let partialPhase: PartialPhase = 'await_first_ion_header';
  let hasTrailingPartialContent = false;
  let partialInitialized = false;
  let dataCols = 0;
  let allocOrbitals = 0;
  let stride: 1 | 2 | 4 = 1;
  let ambiguous16Col = false;
  let detectedNegativeMag = false;
  let resolvedOrbitalLabels: readonly string[] = [];
  let mappedSpecies: readonly string[] = [];
  let ionToSpecies: Int32Array = new Int32Array(0);
  let nSpecies = 0;
  let pUp: Float32Array | null = null;
  let pDown: Float32Array | null = null;

  let parsedIonCount = 0;
  let currentIonIdx = 0;
  let currentIonGrid = 0;

  function initPartialBuffers(firstRowColCount: number): void {
    const dc = firstRowColCount - 1;
    const layout = resolvePartialColumnLayout(dc, spinMode, isNonCollinear);
    if (!layout) {
      throw new ElectronicParseError(
        `Invalid Partial DOS column count (${firstRowColCount}) for ion 1, grid 0`,
        lineNumber,
      );
    }

    const resolved = resolveElectronicContext(context);
    try {
      const speciesMap = buildSpeciesIndexMap(nIons, resolved.speciesPerIon);
      mappedSpecies = speciesMap.speciesNames;
      ionToSpecies = speciesMap.ionToSpecies;
      nSpecies = mappedSpecies.length;
    } catch (err) {
      throw new ElectronicParseError(
        `Failed to allocate DOSCAR ion species map (${nIons} ions): ${
          err instanceof Error ? err.message : String(err)
        }`,
        lineNumber,
      );
    }

    dataCols = dc;
    resolvedOrbitalLabels = layout.orbitalLabels;
    allocOrbitals = layout.orbitalLabels.length;
    stride = layout.stride;
    ambiguous16Col = layout.ambiguous16Col;

    const speciesOrbitals = nSpecies * allocOrbitals;
    const totalPartialLen = speciesOrbitals * nGrid;
    if (
      !Number.isSafeInteger(speciesOrbitals) ||
      !Number.isSafeInteger(totalPartialLen) ||
      totalPartialLen <= 0 ||
      totalPartialLen > MAX_DOSCAR_PARTIAL_ELEMENTS
    ) {
      throw new ElectronicParseError(
        `DOSCAR partial DOS dimensions (${nSpecies} species x ${allocOrbitals} orbitals x ${nGrid} grid) exceed safe memory limit (${MAX_DOSCAR_PARTIAL_ELEMENTS} elements)`,
        lineNumber,
      );
    }

    pUp = allocateDoscarBuffer(Float32Array, totalPartialLen, lineNumber, 'partialUp');
    pDown =
      spinMode === 2
        ? allocateDoscarBuffer(Float32Array, totalPartialLen, lineNumber, 'partialDown')
        : null;
    partialInitialized = true;
  }

  function feedLineBytes(bytes: Uint8Array, start: number, end: number): void {
    lineNumber++;

    // Line 1: N_ions N_ions partialFlag ...
    if (lineNumber === 1) {
      const count = scanVaspFloats(bytes, start, end, rowBuf);
      if (count < 1) {
        throw new ElectronicParseError('DOSCAR header line 1 missing ion count', 1);
      }
      const rawIons = rowBuf.data[0]!;
      nIons = Math.round(rawIons);
      if (!Number.isSafeInteger(nIons) || nIons <= 0) {
        throw new ElectronicParseError(`Invalid ion count "${rawIons}" in DOSCAR`, 1);
      }
      if (nIons > MAX_DOSCAR_IONS) {
        throw new ElectronicParseError(
          `DOSCAR ion count (${nIons}) exceeds safe memory limit (${MAX_DOSCAR_IONS})`,
          1,
        );
      }
      headerDeclaresPartial = count >= 3 && Math.round(rowBuf.data[2]!) === 1;
      return;
    }

    // Lines 2..5: cell / volume / POTIM / CAR / system comment
    if (lineNumber <= 5) {
      return;
    }

    // Line 6: E_max E_min NEDOS E_fermi weight
    if (lineNumber === 6) {
      const count = scanVaspFloats(bytes, start, end, rowBuf);
      if (count < 4) {
        throw new ElectronicParseError(
          'DOSCAR line 6 must contain E_max, E_min, NEDOS, and E_fermi',
          6,
        );
      }
      const rawGrid = rowBuf.data[2]!;
      nGrid = Math.round(rawGrid);
      eFermi = rowBuf.data[3]!;
      if (!Number.isSafeInteger(nGrid) || nGrid <= 0) {
        throw new ElectronicParseError(`Invalid NEDOS grid count "${rawGrid}"`, 6);
      }
      if (nGrid > MAX_DOSCAR_GRID) {
        throw new ElectronicParseError(
          `DOSCAR NEDOS grid count (${nGrid}) exceeds safe memory limit (${MAX_DOSCAR_GRID})`,
          6,
        );
      }
      if (!Number.isFinite(eFermi)) {
        throw new ElectronicParseError('Invalid E_fermi value in DOSCAR line 6', 6);
      }
      return;
    }

    // Total DOS block: lines 7 .. 6 + nGrid
    if (totalRowsRead < nGrid) {
      const count = scanVaspFloats(bytes, start, end, rowBuf);
      if (totalRowsRead === 0) {
        if (count >= 5) {
          spinMode = 2;
        } else if (count >= 3) {
          spinMode = 1;
        } else {
          throw new ElectronicParseError(
            `Invalid Total DOS column count (${count}) on line 7`,
            7,
          );
        }
        energies = allocateDoscarBuffer(Float64Array, nGrid, 7, 'energies');
        totalUp = allocateDoscarBuffer(Float32Array, nGrid, 7, 'totalUp');
        totalDown =
          spinMode === 2
            ? allocateDoscarBuffer(Float32Array, nGrid, 7, 'totalDown')
            : null;
      }

      if (count < (spinMode === 2 ? 5 : 3)) {
        throw new ElectronicParseError(
          `Truncated Total DOS row at grid index ${totalRowsRead}`,
          lineNumber,
        );
      }

      energies![totalRowsRead] = rowBuf.data[0]!;
      totalUp![totalRowsRead] = rowBuf.data[1]!;
      if (spinMode === 2) {
        totalDown![totalRowsRead] = rowBuf.data[2]!;
      }
      totalRowsRead++;
      return;
    }

    // Partial DOS blocks after Total DOS
    if (partialPhase === 'done') {
      return;
    }

    if (partialPhase === 'trailing_blank_only') {
      if (skipLeadingAsciiWhitespace(bytes, start, end) < end) {
        hasTrailingPartialContent = true;
      }
      return;
    }

    if (partialPhase === 'await_first_ion_header') {
      if (skipLeadingAsciiWhitespace(bytes, start, end) >= end) {
        partialPhase = 'trailing_blank_only';
        return;
      }
      hasTrailingPartialContent = true;
      currentIonIdx = 0;
      currentIonGrid = 0;
      partialPhase = 'in_ion_rows';
      return;
    }

    if (partialPhase === 'await_ion_header') {
      currentIonGrid = 0;
      partialPhase = 'in_ion_rows';
      return;
    }

    // partialPhase === 'in_ion_rows'
    const count = scanVaspFloats(bytes, start, end, rowBuf);
    if (!partialInitialized) {
      initPartialBuffers(count);
    }

    if (count < 1 + dataCols) {
      throw new ElectronicParseError(
        `Truncated Partial DOS row for ion ${currentIonIdx + 1}, grid ${currentIonGrid}`,
        lineNumber,
      );
    }

    const speciesIdx = ionToSpecies[currentIonIdx] ?? 0;
    const vals = rowBuf.data;

    if (spinMode === 2) {
      for (let o = 0; o < allocOrbitals; o++) {
        const dst = getPartialDosIndex(speciesIdx, o, currentIonGrid, allocOrbitals, nGrid);
        const colBase = 1 + o * 2;
        pUp![dst] = (pUp![dst] ?? 0) + (vals[colBase] ?? 0);
        pDown![dst] = (pDown![dst] ?? 0) + (vals[colBase + 1] ?? 0);
      }
    } else if (ambiguous16Col) {
      for (let o = 0; o < 16; o++) {
        const val = vals[1 + o] ?? 0;
        const dst = getPartialDosIndex(speciesIdx, o, currentIonGrid, 16, nGrid);
        pUp![dst] = (pUp![dst] ?? 0) + val;
        if (!detectedNegativeMag && o % 4 !== 0 && val < -1e-7) {
          detectedNegativeMag = true;
        }
      }
    } else {
      for (let o = 0; o < allocOrbitals; o++) {
        const dst = getPartialDosIndex(speciesIdx, o, currentIonGrid, allocOrbitals, nGrid);
        const colBase = 1 + o * stride;
        pUp![dst] = (pUp![dst] ?? 0) + (vals[colBase] ?? 0);
      }
    }

    currentIonGrid++;
    if (currentIonGrid >= nGrid) {
      parsedIonCount++;
      currentIonIdx++;
      currentIonGrid = 0;
      partialPhase = parsedIonCount >= nIons ? 'done' : 'await_ion_header';
    }
  }

  function finalize(): DosData {
    if (lineNumber < 7) {
      throw new ElectronicParseError('DOSCAR is too short (fewer than 7 lines)', lineNumber || 1);
    }
    if (totalRowsRead < nGrid || !energies || !totalUp) {
      throw new ElectronicParseError(
        `DOSCAR truncated: expected ${nGrid} total DOS lines, found ${totalRowsRead}`,
        lineNumber,
      );
    }

    let hasPartial = false;
    let speciesNames: readonly string[] = [];
    let orbitalLabels: readonly string[] = [];
    let orbitalBasis: OrbitalBasis | null = null;
    let partialUp: Float32Array | null = null;
    let partialDown: Float32Array | null = null;
    const warnings: string[] = [];
    let partialTruncation: DosPartialTruncationWarning | undefined;

    if (hasTrailingPartialContent || headerDeclaresPartial) {
      if (partialInitialized && parsedIonCount === nIons && pUp) {
        hasPartial = true;
        speciesNames = mappedSpecies;
        if (ambiguous16Col && detectedNegativeMag) {
          // Compact 16-column buffer into 4 SOC total-intensity orbitals (o = 0, 4, 8, 12 -> s, p, d, f)
          const compacted = allocateDoscarBuffer(
            Float32Array,
            nSpecies * 4 * nGrid,
            lineNumber,
            'partialUpCompact',
          );
          for (let sp = 0; sp < nSpecies; sp++) {
            for (let o = 0; o < 4; o++) {
              const srcStart = getPartialDosIndex(sp, o * 4, 0, 16, nGrid);
              const dstStart = getPartialDosIndex(sp, o, 0, 4, nGrid);
              compacted.set(pUp.subarray(srcStart, srcStart + nGrid), dstStart);
            }
          }
          orbitalLabels = ORBITAL_LABELS_LORBIT10_F;
          orbitalBasis = createOrbitalBasis(ORBITAL_LABELS_LORBIT10_F);
          partialUp = compacted;
          partialDown = null;
        } else {
          orbitalLabels = resolvedOrbitalLabels;
          orbitalBasis = createOrbitalBasis(resolvedOrbitalLabels);
          partialUp = pUp;
          partialDown = pDown;
        }
      } else {
        partialTruncation = {
          parsedIonCount,
          expectedIonCount: nIons,
        };
        warnings.push(
          `Partial DOS truncated: parsed ${parsedIonCount}/${nIons} complete ion blocks; incomplete PDOS discarded while Total DOS remains available.`,
        );
      }
    }

    return {
      spinMode,
      nGrid,
      eFermi,
      energies,
      totalUp,
      totalDown,
      hasPartial,
      speciesNames,
      orbitalLabels,
      orbitalBasis,
      partialUp,
      partialDown,
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(partialTruncation ? { partialTruncation } : {}),
    };
  }

  return { feedLineBytes, finalize };
}

/**
 * Parse a VASP DOSCAR byte stream in a single pass without holding the full file text in memory.
 */
export async function parseDoscarStream(
  chunks: AsyncIterable<Uint8Array>,
  context?: ElectronicStructureContext,
  options?: DoscarStreamParseOptions,
): Promise<DosData> {
  if (options?.signal?.aborted) {
    throw createAbortError();
  }

  const machine = createDoscarStateMachine(context, options);
  const lineScanner = new ByteLineScanner();
  const totalBytes = options?.totalBytes;
  const onProgress = options?.onProgress;
  const intervalMs =
    typeof options?.progressIntervalMs === 'number' &&
    Number.isFinite(options.progressIntervalMs) &&
    options.progressIntervalMs >= 0
      ? options.progressIntervalMs
      : DEFAULT_DOSCAR_PROGRESS_INTERVAL_MS;
  const shouldYield = options?.yieldOnProgress !== false;

  let loadedBytes = 0;
  let lastReportedBytes = -1;
  let lastEmitMs = getMonotonicNowMs();

  for await (const chunk of chunks) {
    if (options?.signal?.aborted) {
      throw createAbortError();
    }
    loadedBytes += chunk.byteLength;
    lineScanner.feed(chunk, machine.feedLineBytes);

    const nowMs = getMonotonicNowMs();
    if (nowMs - lastEmitMs >= intervalMs) {
      if (onProgress) {
        onProgress(loadedBytes, totalBytes);
        lastReportedBytes = loadedBytes;
      }
      if (shouldYield) {
        await yieldToEventLoop();
        if (options?.signal?.aborted) {
          throw createAbortError();
        }
      }
      lastEmitMs = getMonotonicNowMs();
    }
  }

  if (options?.signal?.aborted) {
    throw createAbortError();
  }

  if (onProgress && loadedBytes !== lastReportedBytes) {
    onProgress(loadedBytes, totalBytes);
  }

  lineScanner.flush(machine.feedLineBytes);
  return machine.finalize();
}

/** Parse a VASP DOSCAR text into an immutable DosData object via the shared single-pass state machine. */
export function parseDoscar(
  text: string,
  context?: ElectronicStructureContext,
  options?: DoscarParseOptions,
): DosData {
  const machine = createDoscarStateMachine(context, options);
  const lineScanner = new ByteLineScanner();
  lineScanner.feed(encodeUtf8(text), machine.feedLineBytes);
  lineScanner.flush(machine.feedLineBytes);
  return machine.finalize();
}

/**
 * Pure normalized Gaussian smearing for a DOS array over an energy grid.
 *
 * Uses trapezoidal grid weights and column-normalized truncated Gaussian kernels
 * (+/- 5*sigma) so that the integrated state area is strictly conserved without
 * mutating the raw input array. Returns an exact copy when sigmaEv <= 0.
 */
export function applyGaussianSmearing(
  values: Float32Array | readonly number[],
  energies: Float64Array | readonly number[],
  sigmaEv: number,
): Float32Array {
  const n = Math.min(values.length, energies.length);
  const out = new Float32Array(n);
  if (n === 0) return out;

  if (!Number.isFinite(sigmaEv) || sigmaEv <= 0 || n === 1) {
    for (let i = 0; i < n; i++) {
      out[i] = values[i] ?? 0;
    }
    return out;
  }

  // Compute trapezoidal integration weights dE[i]
  const dE = new Float64Array(n);
  dE[0] = 0.5 * Math.abs((energies[1] ?? 0) - (energies[0] ?? 0));
  dE[n - 1] = 0.5 * Math.abs((energies[n - 1] ?? 0) - (energies[n - 2] ?? 0));
  for (let i = 1; i < n - 1; i++) {
    dE[i] = 0.5 * Math.abs((energies[i + 1] ?? 0) - (energies[i - 1] ?? 0));
  }

  // Check if energies are monotonically non-decreasing for fast sliding window
  let isAscending = true;
  for (let i = 1; i < n; i++) {
    if ((energies[i] ?? 0) < (energies[i - 1] ?? 0)) {
      isAscending = false;
      break;
    }
  }

  const acc = new Float64Array(n);
  const invTwoSigmaSq = 1 / (2 * sigmaEv * sigmaEv);
  const cutoff = 5 * sigmaEv;

  let left = 0;
  let right = 0;

  for (let j = 0; j < n; j++) {
    const val = values[j] ?? 0;
    const weightJ = dE[j] ?? 0;
    if (val === 0 || weightJ === 0) continue;

    const ej = energies[j] ?? 0;
    const mass = val * weightJ;

    if (isAscending) {
      while (left < n && ej - (energies[left] ?? 0) > cutoff) {
        left++;
      }
      if (right < left) right = left;
      while (right < n && (energies[right] ?? 0) - ej <= cutoff) {
        right++;
      }

      let norm = 0;
      for (let i = left; i < right; i++) {
        const diff = (energies[i] ?? 0) - ej;
        norm += Math.exp(-diff * diff * invTwoSigmaSq) * (dE[i] ?? 0);
      }
      if (norm <= 0) continue;

      const scale = mass / norm;
      for (let i = left; i < right; i++) {
        const diff = (energies[i] ?? 0) - ej;
        acc[i] = (acc[i] ?? 0) + scale * Math.exp(-diff * diff * invTwoSigmaSq);
      }
    } else {
      let norm = 0;
      for (let i = 0; i < n; i++) {
        const diff = (energies[i] ?? 0) - ej;
        if (Math.abs(diff) > cutoff) continue;
        norm += Math.exp(-diff * diff * invTwoSigmaSq) * (dE[i] ?? 0);
      }
      if (norm <= 0) continue;

      const scale = mass / norm;
      for (let i = 0; i < n; i++) {
        const diff = (energies[i] ?? 0) - ej;
        if (Math.abs(diff) > cutoff) continue;
        acc[i] = (acc[i] ?? 0) + scale * Math.exp(-diff * diff * invTwoSigmaSq);
      }
    }
  }

  for (let i = 0; i < n; i++) {
    out[i] = acc[i] ?? 0;
  }
  return out;
}
