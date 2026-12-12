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
  const line1Tokens = (lines[0] ?? '').trim().split(/\s+/);
  if (line1Tokens.length < 4) {
    throw new ElectronicParseError('EIGENVAL header line 1 must contain 4 integers', 1);
  }
  const rawIspin = Number(line1Tokens[3]);
  if (rawIspin !== 1 && rawIspin !== 2) {
    throw new ElectronicParseError(`Unsupported ISPIN value "${line1Tokens[3] ?? ''}" in EIGENVAL`, 1);
  }
  let spinMode: SpinMode = rawIspin;

  // Line 6: N_electrons N_kpoints N_bands
  const line6Tokens = (lines[5] ?? '').trim().split(/\s+/);
  if (line6Tokens.length < 3) {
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

  const resolved = resolveElectronicContext(context);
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

  return {
    spinMode,
    nKpoints,
    nBands,
    nElectrons,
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
}
