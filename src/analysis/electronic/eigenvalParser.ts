/**
 * Headless VASP EIGENVAL parser.
 *
 * Supports ISPIN=1 and ISPIN=2, 2/3/4/5-column band rows (with or without
 * occupation numbers), Fortran D exponent notation, and optional reciprocal
 * lattice / Line-mode KPOINTS enrichment.
 */
import {
  buildKPathTicks,
  computeReciprocalKDistances,
  extractFloats,
  findZeroWeightKpointIndices,
  resolveElectronicContext,
  stripBom,
} from './fermiAndReciprocal';
import {
  ElectronicParseError,
  getBandValueIndex,
  type BandStructureData,
  type ElectronicStructureContext,
  type SpinMode,
} from './types';

/**
 * Maximum number of `(k-point, band)` eigenvalue entries allowed in `parseEigenval`
 * (5,000,000 entries, ~40 MB per spin channel in Float64Array) to guard against
 * corrupted or malicious headers causing RangeError / browser OOM.
 */
export const MAX_EIGENVAL_ENTRIES = 5_000_000;

function allocateFloat64Checked(length: number, line: number, label: string): Float64Array {
  try {
    return new Float64Array(length);
  } catch (err) {
    throw new ElectronicParseError(
      `Failed to allocate EIGENVAL ${label} buffer (${length} elements): ${
        err instanceof Error ? err.message : String(err)
      }`,
      line,
    );
  }
}

function allocateFloat32Checked(length: number, line: number, label: string): Float32Array {
  try {
    return new Float32Array(length);
  } catch (err) {
    throw new ElectronicParseError(
      `Failed to allocate EIGENVAL ${label} buffer (${length} elements): ${
        err instanceof Error ? err.message : String(err)
      }`,
      line,
    );
  }
}

function nextNonEmptyLineIndex(lines: readonly string[], startIndex: number): number {
  let idx = startIndex;
  while (idx < lines.length) {
    if ((lines[idx] ?? '').trim() !== '') {
      return idx;
    }
    idx++;
  }
  return -1;
}

const FIXED_HEADER_WIDTHS: readonly number[] = [5, 7, 6, 8];

function trySliceFixedWidthInts(rawLine: string, expectedCount: number): string[] | null {
  for (const width of FIXED_HEADER_WIDTHS) {
    const minLen = expectedCount * width;
    if (rawLine.length < minLen) continue;
    if (rawLine.slice(minLen).trim() !== '') continue;
    const slices: string[] = [];
    let valid = true;
    for (let i = 0; i < expectedCount; i++) {
      const part = rawLine.slice(i * width, (i + 1) * width).trim();
      if (!/^[+-]?\d+$/.test(part)) {
        valid = false;
        break;
      }
      slices.push(part);
    }
    if (valid) return slices;
  }
  return null;
}

/**
 * Parse an EIGENVAL integer header line (Line 1: 4I5 or Line 6: 3I5), falling back
 * to Fortran fixed-width slicing when large supercell counts glue adjacent fields.
 */
function parseHeaderIntegers(rawLine: string, expectedCount: number): string[] | null {
  const tokens = rawLine.trim().split(/\s+/).filter((t) => t.length > 0);
  if (tokens.length >= expectedCount) {
    return tokens;
  }

  const fixedExact = trySliceFixedWidthInts(rawLine, expectedCount);
  if (fixedExact) return fixedExact;

  const trimmedStart = rawLine.trimStart();
  if (trimmedStart !== rawLine) {
    const fixedTrimmed = trySliceFixedWidthInts(trimmedStart, expectedCount);
    if (fixedTrimmed) return fixedTrimmed;
  }

  // Handle Line 1 duplicated NIONS gluing even with non-standard trailing spacing (e.g. "1000010000 1 2")
  if (expectedCount === 4 && tokens.length === 3) {
    const first = tokens[0]!;
    if (/^\d{10,}$/.test(first) && first.length % 2 === 0) {
      const half = first.length / 2;
      const left = first.slice(0, half);
      const right = first.slice(half);
      if (left === right) {
        return [left, right, tokens[1]!, tokens[2]!];
      }
    }
  }

  return null;
}

/** Parse a VASP EIGENVAL text into an immutable BandStructureData object. */
export function parseEigenval(
  text: string,
  context?: ElectronicStructureContext,
): BandStructureData {
  const lines = stripBom(text).split(/\r\n|\r|\n/);
  if (lines.length < 7) {
    throw new ElectronicParseError('EIGENVAL is too short (fewer than 7 lines)', lines.length || 1);
  }

  // Line 1: N_ions N_ions N_blocks ISPIN
  const line1Tokens = parseHeaderIntegers(lines[0] ?? '', 4);
  if (!line1Tokens || line1Tokens.length < 4) {
    throw new ElectronicParseError('EIGENVAL header line 1 must contain 4 integers', 1);
  }
  const rawIspin = Number(line1Tokens[3]);
  if (rawIspin !== 1 && rawIspin !== 2) {
    throw new ElectronicParseError(`Unsupported ISPIN value "${line1Tokens[3] ?? ''}" in EIGENVAL`, 1);
  }
  let spinMode: SpinMode = rawIspin;

  // Line 6: N_electrons N_kpoints N_bands
  const line6Tokens = parseHeaderIntegers(lines[5] ?? '', 3);
  if (!line6Tokens || line6Tokens.length < 3) {
    throw new ElectronicParseError(
      'EIGENVAL line 6 must contain N_electrons, N_kpoints, and N_bands',
      6,
    );
  }
  const nElectronsParsed = Number(line6Tokens[0]);
  const nKpoints = Number(line6Tokens[1]);
  const nBands = Number(line6Tokens[2]);

  if (!Number.isSafeInteger(nKpoints) || nKpoints <= 0) {
    throw new ElectronicParseError(`Invalid k-point count "${line6Tokens[1] ?? ''}"`, 6);
  }
  if (!Number.isSafeInteger(nBands) || nBands <= 0) {
    throw new ElectronicParseError(`Invalid band count "${line6Tokens[2] ?? ''}"`, 6);
  }

  const totalEntries = nKpoints * nBands;
  if (
    nKpoints > MAX_EIGENVAL_ENTRIES ||
    nBands > MAX_EIGENVAL_ENTRIES ||
    !Number.isSafeInteger(totalEntries) ||
    totalEntries > MAX_EIGENVAL_ENTRIES ||
    !Number.isSafeInteger(nKpoints * 3)
  ) {
    throw new ElectronicParseError(
      `EIGENVAL dimensions (${nKpoints} k-points x ${nBands} bands) exceed safe limit (${MAX_EIGENVAL_ENTRIES} entries)`,
      6,
    );
  }

  const minRequiredLines = 6 + nKpoints * (1 + nBands);
  if (lines.length < minRequiredLines) {
    throw new ElectronicParseError(
      `EIGENVAL truncated: header declares ${nKpoints} k-points x ${nBands} bands (requires at least ${minRequiredLines} lines, found ${lines.length})`,
      lines.length,
    );
  }

  const nElectrons = Number.isFinite(nElectronsParsed) ? nElectronsParsed : null;
  const kPointsFrac = allocateFloat64Checked(nKpoints * 3, 6, 'k-points');
  const kWeights = allocateFloat64Checked(nKpoints, 6, 'k-weights');
  kWeights.fill(Number.NaN);
  const seenKWeights = new Uint8Array(nKpoints);
  const energiesUp = allocateFloat64Checked(totalEntries, 6, 'energiesUp');
  let energiesDown: Float64Array | null =
    spinMode === 2 ? allocateFloat64Checked(totalEntries, 6, 'energiesDown') : null;
  let occupationsUp: Float32Array | null = null;
  let occupationsDown: Float32Array | null = null;

  let cursor = 6;
  for (let k = 0; k < nKpoints; k++) {
    const kLineIdx = nextNonEmptyLineIndex(lines, cursor);
    if (kLineIdx === -1) {
      throw new ElectronicParseError(
        `Unexpected end of EIGENVAL while reading k-point ${k + 1}/${nKpoints}`,
        lines.length,
      );
    }
    const kFloats = extractFloats(lines[kLineIdx] ?? '');
    if (kFloats.length < 3) {
      throw new ElectronicParseError(
        `Invalid k-point header at k-point ${k + 1}: expected at least 3 coordinates`,
        kLineIdx + 1,
      );
    }
    const kBase = k * 3;
    kPointsFrac[kBase] = kFloats[0]!;
    kPointsFrac[kBase + 1] = kFloats[1]!;
    kPointsFrac[kBase + 2] = kFloats[2]!;
    if (kFloats.length >= 4 && Number.isFinite(kFloats[3])) {
      kWeights[k] = kFloats[3]!;
      seenKWeights[k] = 1;
    }

    cursor = kLineIdx + 1;

    for (let b = 0; b < nBands; b++) {
      const bLineIdx = nextNonEmptyLineIndex(lines, cursor);
      if (bLineIdx === -1) {
        throw new ElectronicParseError(
          `Unexpected end of EIGENVAL at k-point ${k + 1}, band ${b + 1}/${nBands}`,
          lines.length,
        );
      }
      const cols = extractFloats(lines[bLineIdx] ?? '');
      if (cols.length < 2) {
        throw new ElectronicParseError(
          `Expected at least 2 numeric columns for band ${b + 1}`,
          bLineIdx + 1,
        );
      }

      // If header declared ISPIN=1 but band rows clearly have 5 columns (idx, eUp, eDown, occUp, occDown), promote
      if (k === 0 && b === 0 && spinMode === 1 && cols.length >= 5) {
        spinMode = 2;
        energiesDown = allocateFloat64Checked(totalEntries, bLineIdx + 1, 'energiesDown');
      }

      const idx = getBandValueIndex(k, b, nBands);

      if (spinMode === 1) {
        energiesUp[idx] = cols[1]!;
        if (cols.length >= 3) {
          if (!occupationsUp) {
            occupationsUp = allocateFloat32Checked(totalEntries, bLineIdx + 1, 'occupationsUp');
          }
          occupationsUp[idx] = cols[2]!;
        }
      } else {
        if (cols.length < 3) {
          throw new ElectronicParseError(
            `Expected at least 3 columns for ISPIN=2 band ${b + 1}, got ${cols.length}`,
            bLineIdx + 1,
          );
        }
        energiesUp[idx] = cols[1]!;
        energiesDown![idx] = cols[2]!;

        if (cols.length >= 5) {
          if (!occupationsUp) {
            occupationsUp = allocateFloat32Checked(totalEntries, bLineIdx + 1, 'occupationsUp');
          }
          if (!occupationsDown) {
            occupationsDown = allocateFloat32Checked(totalEntries, bLineIdx + 1, 'occupationsDown');
          }
          occupationsUp[idx] = cols[3]!;
          occupationsDown[idx] = cols[4]!;
        } else if (cols.length === 4) {
          if (!occupationsUp) {
            occupationsUp = allocateFloat32Checked(totalEntries, bLineIdx + 1, 'occupationsUp');
          }
          occupationsUp[idx] = cols[3]!;
        }
      }

      cursor = bLineIdx + 1;
    }
  }

  let finalNKpoints = nKpoints;
  let finalKPointsFrac = kPointsFrac;
  let finalEnergiesUp = energiesUp;
  let finalEnergiesDown = energiesDown;
  let finalOccupationsUp = occupationsUp;
  let finalOccupationsDown = occupationsDown;
  let filteredScfKpoints = 0;

  // Hybrid-functional (e.g. HSE06) mixed-weight filtering: keep only zero-weight path k-points
  const keptIndices = findZeroWeightKpointIndices(kWeights, seenKWeights);
  if (keptIndices !== null) {
    finalNKpoints = keptIndices.length;
    filteredScfKpoints = nKpoints - finalNKpoints;
    const keptEntries = finalNKpoints * nBands;
    finalKPointsFrac = new Float64Array(finalNKpoints * 3);
    finalEnergiesUp = new Float64Array(keptEntries);
    finalEnergiesDown = energiesDown ? new Float64Array(keptEntries) : null;
    finalOccupationsUp = occupationsUp ? new Float32Array(keptEntries) : null;
    finalOccupationsDown = occupationsDown ? new Float32Array(keptEntries) : null;

    for (let nk = 0; nk < finalNKpoints; nk++) {
      const oldK = keptIndices[nk]!;
      const oldKBase = oldK * 3;
      const newKBase = nk * 3;
      finalKPointsFrac[newKBase] = kPointsFrac[oldKBase]!;
      finalKPointsFrac[newKBase + 1] = kPointsFrac[oldKBase + 1]!;
      finalKPointsFrac[newKBase + 2] = kPointsFrac[oldKBase + 2]!;

      const oldBandBase = oldK * nBands;
      const newBandBase = nk * nBands;
      finalEnergiesUp.set(energiesUp.subarray(oldBandBase, oldBandBase + nBands), newBandBase);
      if (finalEnergiesDown && energiesDown) {
        finalEnergiesDown.set(
          energiesDown.subarray(oldBandBase, oldBandBase + nBands),
          newBandBase,
        );
      }
      if (finalOccupationsUp && occupationsUp) {
        finalOccupationsUp.set(
          occupationsUp.subarray(oldBandBase, oldBandBase + nBands),
          newBandBase,
        );
      }
      if (finalOccupationsDown && occupationsDown) {
        finalOccupationsDown.set(
          occupationsDown.subarray(oldBandBase, oldBandBase + nBands),
          newBandBase,
        );
      }
    }
  }

  const resolved = resolveElectronicContext(context);
  const kpointsMatchesCount =
    resolved.kpoints !== null &&
    resolved.kpoints.segments.length * resolved.kpoints.pointsPerSegment === finalNKpoints;
  const segmentBreaks = kpointsMatchesCount ? resolved.kpoints!.segmentBreaks : [];
  const { kDistances, reciprocalCorrected } = computeReciprocalKDistances(
    finalKPointsFrac,
    resolved.lattice,
    segmentBreaks,
  );
  const ticks = buildKPathTicks(
    kDistances,
    kpointsMatchesCount ? resolved.kpoints : null,
    finalKPointsFrac,
  );

  return {
    spinMode,
    nKpoints: finalNKpoints,
    nBands,
    nElectrons,
    kPointsFrac: finalKPointsFrac,
    kDistances,
    segmentBreaks,
    ticks,
    energiesUp: finalEnergiesUp,
    energiesDown: finalEnergiesDown,
    occupationsUp: finalOccupationsUp,
    occupationsDown: finalOccupationsDown,
    reciprocalCorrected,
    ...(filteredScfKpoints > 0 ? { filteredScfKpoints } : {}),
  };
}
