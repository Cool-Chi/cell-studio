/**
 * Headless VASP DOSCAR parser and integral-conserving Gaussian smearing filter.
 *
 * Supports ISPIN=1 and ISPIN=2, LORBIT=10/11 (with or without f orbitals),
 * non-collinear SOC 4-component (tot, mx, my, mz) safe total intensity extraction,
 * and POSCAR/CONTCAR species aggregation into compact Float32Array buffers.
 */
import {
  buildSpeciesIndexMap,
  extractFloats,
  resolveElectronicContext,
  stripBom,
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

export interface DoscarParseOptions {
  /** Explicit hint indicating a non-collinear SOC calculation (vasp_ncl). */
  readonly isNonCollinear?: boolean;
}

interface PartialColumnLayout {
  readonly orbitalLabels: readonly string[];
  readonly stride: 1 | 2 | 4;
}

function detectPartialColumnLayout(
  dataCols: number,
  spinMode: SpinMode,
  lines: readonly string[],
  firstIonHeaderLine: number,
  nIons: number,
  nGrid: number,
  isNonCollinear?: boolean,
): PartialColumnLayout | null {
  if (dataCols <= 0) return null;

  if (spinMode === 2) {
    if (dataCols === 6) return { orbitalLabels: ORBITAL_LABELS_LORBIT10, stride: 2 };
    if (dataCols === 8) return { orbitalLabels: ORBITAL_LABELS_LORBIT10_F, stride: 2 };
    if (dataCols === 18) return { orbitalLabels: ORBITAL_LABELS_LORBIT11, stride: 2 };
    if (dataCols === 32) return { orbitalLabels: ORBITAL_LABELS_LORBIT11_F, stride: 2 };
    if (dataCols % 2 === 0) {
      const nOrb = dataCols / 2;
      const fallbackLabels = Array.from({ length: nOrb }, (_, idx) => `orb${idx}`);
      return { orbitalLabels: fallbackLabels, stride: 2 };
    }
    return null;
  }

  // spinMode === 1 (collinear or non-collinear SOC)
  if (dataCols === 3) return { orbitalLabels: ORBITAL_LABELS_LORBIT10, stride: 1 };
  if (dataCols === 4) return { orbitalLabels: ORBITAL_LABELS_LORBIT10_F, stride: 1 };
  if (dataCols === 9) return { orbitalLabels: ORBITAL_LABELS_LORBIT11, stride: 1 };
  if (dataCols === 12) return { orbitalLabels: ORBITAL_LABELS_LORBIT10, stride: 4 };
  if (dataCols === 36) return { orbitalLabels: ORBITAL_LABELS_LORBIT11, stride: 4 };
  if (dataCols === 64) return { orbitalLabels: ORBITAL_LABELS_LORBIT11_F, stride: 4 };

  if (dataCols === 16) {
    // Disambiguate collinear LORBIT=11+f (16 orbitals, stride 1) vs SOC LORBIT=10+f (4*4, stride 4)
    if (isNonCollinear === true) {
      return { orbitalLabels: ORBITAL_LABELS_LORBIT10_F, stride: 4 };
    }
    if (isNonCollinear === false) {
      return { orbitalLabels: ORBITAL_LABELS_LORBIT11_F, stride: 1 };
    }
    // Without an explicit hint, scan the full energy grid across complete ion blocks
    const blockSpan = nGrid + 1;
    for (let ion = 0; ion < nIons; ion++) {
      const ionHeaderIdx = firstIonHeaderLine + ion * blockSpan;
      if (ionHeaderIdx + blockSpan > lines.length) {
        break;
      }
      for (let g = 0; g < nGrid; g++) {
        const vals = extractFloats(lines[ionHeaderIdx + 1 + g] ?? '');
        for (let c = 1; c < vals.length; c++) {
          if ((c - 1) % 4 !== 0 && (vals[c] ?? 0) < -1e-7) {
            return { orbitalLabels: ORBITAL_LABELS_LORBIT10_F, stride: 4 };
          }
        }
      }
    }
    return { orbitalLabels: ORBITAL_LABELS_LORBIT11_F, stride: 1 };
  }

  // Fallback for non-standard column counts
  const fallbackLabels = Array.from({ length: dataCols }, (_, idx) => `orb${idx}`);
  return { orbitalLabels: fallbackLabels, stride: 1 };
}

/** Parse a VASP DOSCAR text into an immutable DosData object. */
export function parseDoscar(
  text: string,
  context?: ElectronicStructureContext,
  options?: DoscarParseOptions,
): DosData {
  const isNonCollinear = options?.isNonCollinear ?? context?.isNonCollinear;
  const lines = stripBom(text).split(/\r\n|\r|\n/);
  if (lines.length < 7) {
    throw new ElectronicParseError('DOSCAR is too short (fewer than 7 lines)', lines.length || 1);
  }

  const line1Nums = extractFloats(lines[0] ?? '');
  if (line1Nums.length < 1) {
    throw new ElectronicParseError('DOSCAR header line 1 missing ion count', 1);
  }
  const nIons = Math.round(line1Nums[0]!);
  if (!Number.isSafeInteger(nIons) || nIons <= 0) {
    throw new ElectronicParseError(`Invalid ion count "${line1Nums[0]}" in DOSCAR`, 1);
  }

  // Line 6: E_max E_min NEDOS E_fermi weight
  const headerNums = extractFloats(lines[5] ?? '');
  if (headerNums.length < 4) {
    throw new ElectronicParseError(
      'DOSCAR line 6 must contain E_max, E_min, NEDOS, and E_fermi',
      6,
    );
  }
  const nGrid = Math.round(headerNums[2]!);
  const eFermi = headerNums[3]!;
  if (!Number.isSafeInteger(nGrid) || nGrid <= 0) {
    throw new ElectronicParseError(`Invalid NEDOS grid count "${headerNums[2]}"`, 6);
  }
  if (!Number.isFinite(eFermi)) {
    throw new ElectronicParseError('Invalid E_fermi value in DOSCAR line 6', 6);
  }

  if (lines.length < 6 + nGrid) {
    throw new ElectronicParseError(
      `DOSCAR truncated: expected ${nGrid} total DOS lines, found ${Math.max(0, lines.length - 6)}`,
      lines.length,
    );
  }

  const firstTotalCols = extractFloats(lines[6] ?? '');
  let spinMode: SpinMode;
  if (firstTotalCols.length >= 5) {
    spinMode = 2;
  } else if (firstTotalCols.length >= 3) {
    spinMode = 1;
  } else {
    throw new ElectronicParseError(
      `Invalid Total DOS column count (${firstTotalCols.length}) on line 7`,
      7,
    );
  }

  const energies = new Float64Array(nGrid);
  const totalUp = new Float32Array(nGrid);
  const totalDown: Float32Array | null = spinMode === 2 ? new Float32Array(nGrid) : null;

  for (let g = 0; g < nGrid; g++) {
    const lineIdx = 6 + g;
    const cols = extractFloats(lines[lineIdx] ?? '');
    if (cols.length < (spinMode === 2 ? 5 : 3)) {
      throw new ElectronicParseError(
        `Truncated Total DOS row at grid index ${g}`,
        lineIdx + 1,
      );
    }
    energies[g] = cols[0]!;
    totalUp[g] = cols[1]!;
    if (spinMode === 2) {
      totalDown![g] = cols[2]!;
    }
  }

  const headerDeclaresPartial = line1Nums.length >= 3 && Math.round(line1Nums[2]!) === 1;

  // Check if partial DOS blocks follow Total DOS
  const firstIonHeaderLine = 6 + nGrid;
  const blockSpan = nGrid + 1;
  let hasPartial = false;
  let speciesNames: readonly string[] = [];
  let orbitalLabels: readonly string[] = [];
  let orbitalBasis: OrbitalBasis | null = null;
  let partialUp: Float32Array | null = null;
  let partialDown: Float32Array | null = null;
  const warnings: string[] = [];
  let partialTruncation: DosPartialTruncationWarning | undefined;

  let hasTrailingPartialContent = false;
  for (let i = firstIonHeaderLine; i < lines.length; i++) {
    if ((lines[i] ?? '').trim() !== '') {
      hasTrailingPartialContent = true;
      break;
    }
  }

  if (hasTrailingPartialContent || headerDeclaresPartial) {
    let parsedIonCount = 0;
    const hasFirstIonBlock =
      firstIonHeaderLine + blockSpan <= lines.length &&
      (lines[firstIonHeaderLine] ?? '').trim() !== '' &&
      (lines[firstIonHeaderLine + 1] ?? '').trim() !== '';

    if (hasFirstIonBlock) {
      const firstPartialRow = extractFloats(lines[firstIonHeaderLine + 1] ?? '');
      const dataCols = firstPartialRow.length - 1;
      const layout = detectPartialColumnLayout(
        dataCols,
        spinMode,
        lines,
        firstIonHeaderLine,
        nIons,
        nGrid,
        isNonCollinear,
      );

      if (layout) {
        const resolved = resolveElectronicContext(context);
        const { speciesNames: mappedSpecies, ionToSpecies } = buildSpeciesIndexMap(
          nIons,
          resolved.speciesPerIon,
        );
        const nSpecies = mappedSpecies.length;
        const nOrbitals = layout.orbitalLabels.length;
        const totalPartialLen = nSpecies * nOrbitals * nGrid;

        const pUp = new Float32Array(totalPartialLen);
        const pDown: Float32Array | null =
          spinMode === 2 ? new Float32Array(totalPartialLen) : null;

        for (let ion = 0; ion < nIons; ion++) {
          const ionHeaderIdx = firstIonHeaderLine + ion * blockSpan;
          if (ionHeaderIdx + blockSpan > lines.length) {
            break;
          }
          const speciesIdx = ionToSpecies[ion] ?? 0;

          for (let g = 0; g < nGrid; g++) {
            const rowIdx = ionHeaderIdx + 1 + g;
            const cols = extractFloats(lines[rowIdx] ?? '');
            if (cols.length < 1 + dataCols) {
              throw new ElectronicParseError(
                `Truncated Partial DOS row for ion ${ion + 1}, grid ${g}`,
                rowIdx + 1,
              );
            }

            if (spinMode === 2) {
              for (let o = 0; o < nOrbitals; o++) {
                const dst = getPartialDosIndex(speciesIdx, o, g, nOrbitals, nGrid);
                const colBase = 1 + o * 2;
                pUp[dst] = (pUp[dst] ?? 0) + (cols[colBase] ?? 0);
                pDown![dst] = (pDown![dst] ?? 0) + (cols[colBase + 1] ?? 0);
              }
            } else {
              for (let o = 0; o < nOrbitals; o++) {
                const dst = getPartialDosIndex(speciesIdx, o, g, nOrbitals, nGrid);
                const colBase = 1 + o * layout.stride;
                pUp[dst] = (pUp[dst] ?? 0) + (cols[colBase] ?? 0);
              }
            }
          }
          parsedIonCount++;
        }

        if (parsedIonCount === nIons) {
          hasPartial = true;
          speciesNames = mappedSpecies;
          orbitalLabels = layout.orbitalLabels;
          orbitalBasis = createOrbitalBasis(layout.orbitalLabels);
          partialUp = pUp;
          partialDown = pDown;
        }
      }
    }

    if (!hasPartial) {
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
