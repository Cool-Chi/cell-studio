/**
 * Streaming and synchronous headless VASP PROCAR parser.
 *
 * Key guarantees:
 * - Processes AsyncIterable<Uint8Array> chunk-by-chunk through a line state machine
 *   and accumulates weights straight into flat pre-allocated Float32Array buffers
 *   ([species][orbital][kpt][band]) to prevent OOM on 100 MB+ files.
 * - Uses regex float extraction (/-?\d+\.\d+/g with optional Fortran exponent) to
 *   handle VASP glued negative signs (e.g. "0.50000000-0.50000000") without NaN.
 * - Supports ISPIN=1 and ISPIN=2, safely skips SOC magnetization (mx, my, mz) and
 *   LORBIT=12 phase sub-blocks, and reconstructs full BandStructureData when EIGENVAL
 *   is absent.
 */
import {
  buildKPathTicks,
  buildSpeciesIndexMap,
  computeReciprocalKDistances,
  parseVaspFloat,
  resolveElectronicContext,
} from './fermiAndReciprocal';
import {
  ElectronicParseError,
  createOrbitalBasis,
  getBandValueIndex,
  getProjectedWeightIndex,
  normalizeOrbitalLabel,
  type BandStructureData,
  type ElectronicStructureContext,
  type ProjectedBandData,
  type SpinMode,
} from './types';

export interface ProcarParseOptions extends ElectronicStructureContext {
  readonly totalBytes?: number | null;
  readonly onProgress?: (bytesRead: number, totalBytes: number | null) => void;
  readonly signal?: AbortSignal;
  /** Minimum interval in ms between streamed progress emissions and paint yields (default: 55). */
  readonly progressIntervalMs?: number;
  /** Yield to the macrotask queue after throttled progress callbacks so UI frames can paint (default: true). */
  readonly yieldOnProgress?: boolean;
}

export interface ProcarParseResult {
  readonly projected: ProjectedBandData;
  readonly bandStructure: BandStructureData;
}

/**
 * Maximum `(k-point, band)` eigenvalue entries allowed in `PROCAR` (5,000,000).
 */
export const MAX_PROCAR_BAND_ENTRIES = 5_000_000;

/**
 * Maximum projected weight elements (`nSpecies * nOrbitals * nKpoints * nBands`)
 * per spin channel in `PROCAR` (64,000,000 Float32 elements, ~256 MB per spin).
 * Accommodates large supercells (e.g., 10 species x 16 orbitals x 400 k-points x 1000 bands)
 * while guarding against corrupted headers causing RangeError or browser OOM.
 */
export const MAX_PROCAR_WEIGHT_ELEMENTS = 64_000_000;

/** Maximum ion count allowed in `PROCAR` header to prevent Int32Array OOM. */
export const MAX_PROCAR_IONS = 1_000_000;

const PROCAR_HEADER_RE =
  /#\s*of\s+k-points\s*:\s*(\d+).*?#\s*of\s+bands\s*:\s*(\d+).*?#\s*of\s+ions\s*:\s*(\d+)/i;
const KPOINT_LINE_RE = /^k-point\s+(\d+)\s*:\s*(.*)$/i;
const BAND_LINE_RE = /^band\s+(\d+)\s*#(.*)$/i;
const ION_ROW_RE = /^(\d+)\s+(.*)$/;
const DECIMAL_FLOAT_RE = /-?\d+\.\d+(?:[eEdD][+-]?\d+)?/g;

function extractDecimalFloats(segment: string): number[] {
  DECIMAL_FLOAT_RE.lastIndex = 0;
  const out: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = DECIMAL_FLOAT_RE.exec(segment)) !== null) {
    const val = parseVaspFloat(match[0]);
    if (val !== null) {
      out.push(val);
    }
  }
  return out;
}

function createAbortError(): Error {
  const err = new Error('PROCAR parsing aborted');
  err.name = 'AbortError';
  return err;
}

function allocateProcarBuffer<T extends Float64Array | Float32Array | Uint8Array>(
  ctor: new (length: number) => T,
  length: number,
  line: number,
  label: string,
): T {
  try {
    return new ctor(length);
  } catch (err) {
    throw new ElectronicParseError(
      `Failed to allocate PROCAR ${label} buffer (${length} elements): ${
        err instanceof Error ? err.message : String(err)
      }`,
      line,
    );
  }
}

interface ProcarStateMachine {
  feedLine(rawLine: string): void;
  finalize(): ProcarParseResult;
}

function createProcarStateMachine(options?: ProcarParseOptions): ProcarStateMachine {
  const resolved = resolveElectronicContext(options);

  let headerCount = 0;
  let spinMode: SpinMode = 1;
  let currentSpin: 0 | 1 = 0;
  let nKpoints = 0;
  let nBands = 0;
  let nIons = 0;
  let nSpecies = 1;
  let nOrbitals = 0;

  let speciesNames: readonly string[] = ['All'];
  let ionToSpecies: Int32Array = new Int32Array(0);
  let orbitalLabels: readonly string[] = [];

  let kPointsFrac: Float64Array | null = null;
  let energiesUp: Float64Array | null = null;
  let energiesDown: Float64Array | null = null;
  let occupationsUp: Float32Array | null = null;
  let occupationsDown: Float32Array | null = null;
  let weightsUp: Float32Array | null = null;
  let weightsDown: Float32Array | null = null;

  let seenKpointsUp: Uint8Array | null = null;
  let seenKpointsDown: Uint8Array | null = null;
  let seenBandsUp: Uint8Array | null = null;
  let seenBandsDown: Uint8Array | null = null;
  let seenKpointsUpCount = 0;
  let seenKpointsDownCount = 0;
  let seenBandsUpCount = 0;
  let seenBandsDownCount = 0;

  let currentKIndex = -1;
  let currentBandIndex = -1;
  let hasSeenIonHeaderForBand = false;
  let inFirstIonBlock = false;
  let ionsReadInCurrentBand = 0;
  let lineNumber = 0;

  function ensureWeightBuffers(): void {
    if (nOrbitals === 0 || nKpoints === 0 || nBands === 0) return;
    const kbTotal = nKpoints * nBands;
    const speciesOrbitals = nSpecies * nOrbitals;
    const totalWeights = speciesOrbitals * kbTotal;
    if (
      !Number.isSafeInteger(speciesOrbitals) ||
      !Number.isSafeInteger(totalWeights) ||
      totalWeights <= 0 ||
      totalWeights > MAX_PROCAR_WEIGHT_ELEMENTS
    ) {
      throw new ElectronicParseError(
        `PROCAR projection dimensions (${nSpecies} species x ${nOrbitals} orbitals x ${nKpoints} k-points x ${nBands} bands) exceed safe memory limit (${MAX_PROCAR_WEIGHT_ELEMENTS} elements)`,
        lineNumber,
      );
    }
    if (!weightsUp) {
      weightsUp = allocateProcarBuffer(Float32Array, totalWeights, lineNumber, 'weightsUp');
    }
    if (spinMode === 2 && !weightsDown) {
      weightsDown = allocateProcarBuffer(Float32Array, totalWeights, lineNumber, 'weightsDown');
    }
  }

  function feedLine(rawLine: string): void {
    lineNumber++;
    const line =
      lineNumber === 1 && rawLine.startsWith('\uFEFF')
        ? rawLine.slice(1).trim()
        : rawLine.trim();
    if (line === '') return;

    // 1. Header block: "# of k-points: ... # of bands: ... # of ions: ..."
    if (line.charCodeAt(0) === 35 /* '#' */) {
      const headerMatch = PROCAR_HEADER_RE.exec(line);
      if (!headerMatch) return;

      const parsedK = Number(headerMatch[1]);
      const parsedB = Number(headerMatch[2]);
      const parsedI = Number(headerMatch[3]);
      if (
        !Number.isSafeInteger(parsedK) ||
        parsedK <= 0 ||
        !Number.isSafeInteger(parsedB) ||
        parsedB <= 0 ||
        !Number.isSafeInteger(parsedI) ||
        parsedI <= 0
      ) {
        throw new ElectronicParseError('Invalid PROCAR dimensions header', lineNumber);
      }

      if (parsedI > MAX_PROCAR_IONS) {
        throw new ElectronicParseError(
          `PROCAR ion count (${parsedI}) exceeds safe memory limit (${MAX_PROCAR_IONS})`,
          lineNumber,
        );
      }

      const kbTotal = parsedK * parsedB;
      if (
        parsedK > MAX_PROCAR_BAND_ENTRIES ||
        parsedB > MAX_PROCAR_BAND_ENTRIES ||
        !Number.isSafeInteger(kbTotal) ||
        kbTotal > MAX_PROCAR_BAND_ENTRIES ||
        !Number.isSafeInteger(parsedK * 3)
      ) {
        throw new ElectronicParseError(
          `PROCAR dimensions (${parsedK} k-points x ${parsedB} bands) exceed safe memory limit (${MAX_PROCAR_BAND_ENTRIES} entries)`,
          lineNumber,
        );
      }

      if (headerCount === 0) {
        nKpoints = parsedK;
        nBands = parsedB;
        nIons = parsedI;
        try {
          const speciesMap = buildSpeciesIndexMap(nIons, resolved.speciesPerIon);
          speciesNames = speciesMap.speciesNames;
          ionToSpecies = speciesMap.ionToSpecies;
          nSpecies = speciesNames.length;
        } catch (err) {
          throw new ElectronicParseError(
            `Failed to allocate PROCAR ion species map (${nIons} ions): ${
              err instanceof Error ? err.message : String(err)
            }`,
            lineNumber,
          );
        }

        kPointsFrac = allocateProcarBuffer(Float64Array, nKpoints * 3, lineNumber, 'kPointsFrac');
        energiesUp = allocateProcarBuffer(Float64Array, kbTotal, lineNumber, 'energiesUp');
        occupationsUp = allocateProcarBuffer(Float32Array, kbTotal, lineNumber, 'occupationsUp');
        seenKpointsUp = allocateProcarBuffer(Uint8Array, nKpoints, lineNumber, 'seenKpointsUp');
        seenBandsUp = allocateProcarBuffer(Uint8Array, kbTotal, lineNumber, 'seenBandsUp');
        currentSpin = 0;
        headerCount = 1;
      } else if (headerCount === 1) {
        if (parsedK !== nKpoints || parsedB !== nBands || parsedI !== nIons) {
          throw new ElectronicParseError(
            'PROCAR spin-down block dimensions do not match spin-up block',
            lineNumber,
          );
        }
        spinMode = 2;
        currentSpin = 1;
        headerCount = 2;
        energiesDown = allocateProcarBuffer(Float64Array, kbTotal, lineNumber, 'energiesDown');
        occupationsDown = allocateProcarBuffer(
          Float32Array,
          kbTotal,
          lineNumber,
          'occupationsDown',
        );
        seenKpointsDown = allocateProcarBuffer(Uint8Array, nKpoints, lineNumber, 'seenKpointsDown');
        seenBandsDown = allocateProcarBuffer(Uint8Array, kbTotal, lineNumber, 'seenBandsDown');
        ensureWeightBuffers();
      } else {
        // Unexpected third header: ignore further blocks defensively
        headerCount++;
      }

      currentKIndex = -1;
      currentBandIndex = -1;
      hasSeenIonHeaderForBand = false;
      inFirstIonBlock = false;
      ionsReadInCurrentBand = 0;
      return;
    }

    if (headerCount === 0 || headerCount > 2) return;

    // 2. k-point line (handles glued negative signs via regex decimal float scan)
    const firstChar = line.charCodeAt(0);
    if (firstChar === 107 /* 'k' */ || firstChar === 75 /* 'K' */) {
      const kMatch = KPOINT_LINE_RE.exec(line);
      if (kMatch) {
        const kOneBased = Number(kMatch[1]);
        const kIdx =
          Number.isSafeInteger(kOneBased) && kOneBased >= 1 && kOneBased <= nKpoints
            ? kOneBased - 1
            : currentKIndex + 1;
        currentKIndex = kIdx;
        currentBandIndex = -1;
        hasSeenIonHeaderForBand = false;
        inFirstIonBlock = false;
        ionsReadInCurrentBand = 0;

        if (kIdx >= 0 && kIdx < nKpoints) {
          if (currentSpin === 0 && kPointsFrac) {
            const rest = kMatch[2] ?? '';
            const weightPos = rest.toLowerCase().indexOf('weight');
            const coordSlice = weightPos >= 0 ? rest.slice(0, weightPos) : rest;
            const coords = extractDecimalFloats(coordSlice);
            if (coords.length < 3) {
              throw new ElectronicParseError(
                `Expected 3 k-point coordinates on k-point ${kIdx + 1}`,
                lineNumber,
              );
            }
            const kBase = kIdx * 3;
            kPointsFrac[kBase] = coords[0]!;
            kPointsFrac[kBase + 1] = coords[1]!;
            kPointsFrac[kBase + 2] = coords[2]!;
            if (seenKpointsUp && seenKpointsUp[kIdx] === 0) {
              seenKpointsUp[kIdx] = 1;
              seenKpointsUpCount++;
            }
          } else if (currentSpin === 1 && seenKpointsDown && seenKpointsDown[kIdx] === 0) {
            seenKpointsDown[kIdx] = 1;
            seenKpointsDownCount++;
          }
        }
        return;
      }
    }

    // 3. band line: "band   1 # energy   -10.12345678 # occ.  2.00000000"
    if (firstChar === 98 /* 'b' */ || firstChar === 66 /* 'B' */) {
      const bMatch = BAND_LINE_RE.exec(line);
      if (bMatch) {
        const bOneBased = Number(bMatch[1]);
        const bIdx =
          Number.isSafeInteger(bOneBased) && bOneBased >= 1 && bOneBased <= nBands
            ? bOneBased - 1
            : currentBandIndex + 1;
        currentBandIndex = bIdx;
        hasSeenIonHeaderForBand = false;
        inFirstIonBlock = false;
        ionsReadInCurrentBand = 0;

        if (
          currentKIndex >= 0 &&
          currentKIndex < nKpoints &&
          bIdx >= 0 &&
          bIdx < nBands
        ) {
          const nums = extractDecimalFloats(bMatch[2] ?? '');
          if (nums.length >= 1) {
            const idx = getBandValueIndex(currentKIndex, bIdx, nBands);
            if (currentSpin === 0) {
              energiesUp![idx] = nums[0]!;
              if (nums.length >= 2) {
                occupationsUp![idx] = nums[1]!;
              }
              if (seenBandsUp && seenBandsUp[idx] === 0) {
                seenBandsUp[idx] = 1;
                seenBandsUpCount++;
              }
            } else {
              energiesDown![idx] = nums[0]!;
              if (nums.length >= 2) {
                occupationsDown![idx] = nums[1]!;
              }
              if (seenBandsDown && seenBandsDown[idx] === 0) {
                seenBandsDown[idx] = 1;
                seenBandsDownCount++;
              }
            }
          }
        }
        return;
      }
    }

    // 4. ion orbital column header: "ion s py pz px dxy dyz dz2 dxz x2-y2 tot"
    if (firstChar === 105 /* 'i' */ || firstChar === 73 /* 'I' */) {
      if (/^ion\s+/i.test(line)) {
        if (hasSeenIonHeaderForBand) {
          // Second ion header inside the same band belongs to LORBIT=12 phase sub-block: skip
          inFirstIonBlock = false;
          return;
        }
        const tokens = line.split(/\s+/).slice(1);
        if (tokens.length > 0 && tokens[tokens.length - 1]!.toLowerCase() === 'tot') {
          tokens.pop();
        }
        const normalized = tokens.map(normalizeOrbitalLabel);
        if (normalized.length === 0) {
          throw new ElectronicParseError('PROCAR ion header contains no orbital columns', lineNumber);
        }
        if (nOrbitals === 0) {
          orbitalLabels = normalized;
          nOrbitals = normalized.length;
        }
        ensureWeightBuffers();
        hasSeenIonHeaderForBand = true;
        inFirstIonBlock = true;
        ionsReadInCurrentBand = 0;
        return;
      }
    }

    // 5. tot line ends the first (total intensity) ion sub-block; subsequent SOC mx/my/mz rows are skipped
    if (firstChar === 116 /* 't' */ || firstChar === 84 /* 'T' */) {
      if (/^tot\b/i.test(line)) {
        inFirstIonBlock = false;
        return;
      }
    }

    // 6. Ion weight row inside the first sub-block only
    if (!inFirstIonBlock || currentKIndex < 0 || currentBandIndex < 0) {
      return;
    }

    if (firstChar >= 48 && firstChar <= 57 /* '0'..'9' */) {
      const rowMatch = ION_ROW_RE.exec(line);
      if (!rowMatch) return;

      const ionOneBased = Number(rowMatch[1]);
      if (!Number.isSafeInteger(ionOneBased) || ionOneBased < 1 || ionOneBased > nIons) {
        return;
      }
      const ionIdx = ionOneBased - 1;
      const values = extractDecimalFloats(rowMatch[2] ?? '');
      if (values.length < nOrbitals) {
        throw new ElectronicParseError(
          `Expected at least ${nOrbitals} orbital weights for ion ${ionOneBased}, got ${values.length}`,
          lineNumber,
        );
      }

      const targetWeights = currentSpin === 0 ? weightsUp : weightsDown;
      if (targetWeights) {
        const speciesIdx = ionToSpecies[ionIdx] ?? 0;
        for (let o = 0; o < nOrbitals; o++) {
          const dst = getProjectedWeightIndex(
            speciesIdx,
            o,
            currentKIndex,
            currentBandIndex,
            nOrbitals,
            nKpoints,
            nBands,
          );
          targetWeights[dst] = (targetWeights[dst] ?? 0) + (values[o] ?? 0);
        }
      }

      ionsReadInCurrentBand++;
      if (ionsReadInCurrentBand >= nIons) {
        // Also guards single-ion SOC files where VASP omits the 'tot' separator line
        inFirstIonBlock = false;
      }
    }
  }

  function finalize(): ProcarParseResult {
    if (headerCount === 0 || !kPointsFrac || !energiesUp) {
      throw new ElectronicParseError('No valid PROCAR "# of k-points" header found');
    }
    if (nOrbitals === 0 || !weightsUp) {
      throw new ElectronicParseError('No valid PROCAR orbital projection block found');
    }

    const expectedBands = nKpoints * nBands;
    if (seenKpointsUpCount < nKpoints || seenBandsUpCount < expectedBands) {
      throw new ElectronicParseError(
        `Truncated PROCAR (spin-up): parsed ${seenKpointsUpCount}/${nKpoints} k-points and ${seenBandsUpCount}/${expectedBands} band entries`,
        lineNumber,
      );
    }
    if (spinMode === 2 && (seenKpointsDownCount < nKpoints || seenBandsDownCount < expectedBands)) {
      throw new ElectronicParseError(
        `Truncated PROCAR (spin-down): parsed ${seenKpointsDownCount}/${nKpoints} k-points and ${seenBandsDownCount}/${expectedBands} band entries`,
        lineNumber,
      );
    }
    if (inFirstIonBlock && ionsReadInCurrentBand < nIons) {
      throw new ElectronicParseError(
        `Truncated PROCAR ion projection block at k-point ${currentKIndex + 1}, band ${currentBandIndex + 1}: parsed ${ionsReadInCurrentBand}/${nIons} ions`,
        lineNumber,
      );
    }

    const kpointsMatchesCount =
      resolved.kpoints !== null &&
      resolved.kpoints.segments.length * resolved.kpoints.pointsPerSegment === nKpoints;
    const segmentBreaks = kpointsMatchesCount ? resolved.kpoints!.segmentBreaks : [];
    const { kDistances, reciprocalCorrected } = computeReciprocalKDistances(
      kPointsFrac,
      resolved.lattice,
      segmentBreaks,
    );
    const ticks = buildKPathTicks(
      kDistances,
      kpointsMatchesCount ? resolved.kpoints : null,
      kPointsFrac,
    );

    const projected: ProjectedBandData = {
      spinMode,
      nKpoints,
      nBands,
      speciesNames,
      orbitalLabels,
      orbitalBasis: createOrbitalBasis(orbitalLabels),
      weightsUp,
      weightsDown,
    };

    const bandStructure: BandStructureData = {
      spinMode,
      nKpoints,
      nBands,
      nElectrons: null,
      kPointsFrac,
      kDistances,
      segmentBreaks,
      ticks,
      energiesUp,
      energiesDown,
      occupationsUp,
      occupationsDown,
      reciprocalCorrected,
    };

    return { projected, bandStructure };
  }

  return { feedLine, finalize };
}

const DEFAULT_PROCAR_PROGRESS_INTERVAL_MS = 55;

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

/**
 * Parse a PROCAR byte stream chunk-by-chunk without holding the full file in memory.
 */
export async function parseProcarStream(
  chunks: AsyncIterable<Uint8Array>,
  options?: ProcarParseOptions,
): Promise<ProcarParseResult> {
  const machine = createProcarStateMachine(options);
  const decoder = new TextDecoder('utf-8');
  const totalBytes = options?.totalBytes ?? null;
  const onProgress = options?.onProgress;
  const intervalMs =
    typeof options?.progressIntervalMs === 'number' &&
    Number.isFinite(options.progressIntervalMs) &&
    options.progressIntervalMs >= 0
      ? options.progressIntervalMs
      : DEFAULT_PROCAR_PROGRESS_INTERVAL_MS;
  const shouldYield = options?.yieldOnProgress !== false;
  let bytesRead = 0;
  let lastReportedBytes = -1;
  let lastEmitMs = getMonotonicNowMs();
  let carry = '';

  for await (const chunk of chunks) {
    if (options?.signal?.aborted) {
      throw createAbortError();
    }
    bytesRead += chunk.byteLength;
    const decoded = decoder.decode(chunk, { stream: true });
    let combined = carry + decoded;

    let start = 0;
    let newlineIdx = combined.indexOf('\n', start);
    while (newlineIdx !== -1) {
      const lineEnd =
        newlineIdx > start && combined.charCodeAt(newlineIdx - 1) === 13 /* '\r' */
          ? newlineIdx - 1
          : newlineIdx;
      machine.feedLine(combined.slice(start, lineEnd));
      start = newlineIdx + 1;
      newlineIdx = combined.indexOf('\n', start);
    }

    carry = start < combined.length ? combined.slice(start) : '';
    combined = '';

    const nowMs = getMonotonicNowMs();
    if (nowMs - lastEmitMs >= intervalMs) {
      if (onProgress) {
        onProgress(bytesRead, totalBytes);
        lastReportedBytes = bytesRead;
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

  if (onProgress && bytesRead !== lastReportedBytes) {
    onProgress(bytesRead, totalBytes);
  }

  const tail = carry + decoder.decode();
  if (tail.length > 0) {
    let start = 0;
    let newlineIdx = tail.indexOf('\n', start);
    while (newlineIdx !== -1) {
      const lineEnd =
        newlineIdx > start && tail.charCodeAt(newlineIdx - 1) === 13
          ? newlineIdx - 1
          : newlineIdx;
      machine.feedLine(tail.slice(start, lineEnd));
      start = newlineIdx + 1;
      newlineIdx = tail.indexOf('\n', start);
    }
    if (start < tail.length) {
      const lastLine =
        tail.charCodeAt(tail.length - 1) === 13
          ? tail.slice(start, tail.length - 1)
          : tail.slice(start);
      machine.feedLine(lastLine);
    }
  }

  return machine.finalize();
}

/**
 * Parse a PROCAR text synchronously using the same line-by-line state machine.
 */
export function parseProcarText(
  text: string,
  options?: ProcarParseOptions,
): ProcarParseResult {
  const machine = createProcarStateMachine(options);
  const len = text.length;
  let start = 0;

  while (start < len) {
    if (options?.signal?.aborted) {
      throw createAbortError();
    }
    const newlineIdx = text.indexOf('\n', start);
    if (newlineIdx === -1) {
      const lastLine =
        text.charCodeAt(len - 1) === 13 ? text.slice(start, len - 1) : text.slice(start);
      machine.feedLine(lastLine);
      break;
    }
    const lineEnd =
      newlineIdx > start && text.charCodeAt(newlineIdx - 1) === 13
        ? newlineIdx - 1
        : newlineIdx;
    machine.feedLine(text.slice(start, lineEnd));
    start = newlineIdx + 1;
  }

  options?.onProgress?.(len, options.totalBytes ?? len);
  return machine.finalize();
}
