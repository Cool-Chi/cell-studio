/**
 * Reciprocal lattice geometry, Line-mode KPOINTS parsing, OUTCAR Fermi extraction,
 * and non-SCF safe Fermi-level provenance resolution.
 *
 * Row-vector convention: lattice rows are a1, a2, a3 (Angstrom);
 * reciprocal lattice rows are B = 2*pi * (A^-1)^T (1/Angstrom), so k_cart = k_frac * B.
 */
import { inv3, norm3, scale3, transpose3, vecMat3 } from '../../core/math';
import { parsePoscar } from '../../core/poscarParser';
import type { Mat3, StructureState, Vec3 } from '../../core/types';
import {
  ElectronicParseError,
  type ElectronicStructureContext,
  type FermiCandidate,
  type FermiResolutionInput,
  type KPathTick,
  type KpointsLineModeData,
  type KpointsSegment,
  type ResolvedFermiResult,
} from './types';

const TWO_PI = 2 * Math.PI;
const DISCONTINUITY_TOL = 1e-5;
export const HSE_ZERO_WEIGHT_TOL = 1e-12;
const VASP_FLOAT_RE =
  /^[+-]?(?:(?:\d+\.\d*|\.\d+)(?:[eEdD][+-]?\d+|[+-]\d{2,3})?|\d+(?:[eEdD][+-]?\d+)?)$/;
const FLOAT_SCAN_RE =
  /[+-]?(?:(?:\d+\.\d*|\.\d+)(?:[eEdD][+-]?\d+|[+-]\d{2,3}(?![\d.]))?|\d+(?:[eEdD][+-]?\d+)?)/g;
const OUTCAR_FERMI_RE =
  /E-fermi\s*:\s*([+-]?(?:(?:\d+\.\d*|\.\d+)(?:[eEdD][+-]?\d+|[+-]\d{2,3}(?![\d.]))?|\d+(?:[eEdD][+-]?\d+)?))/gi;
const OUTCAR_NONCOLLINEAR_TRUE_RE = /\b(?:LNONCOLLINEAR|LSORBIT)\s*=\s*T\b/i;
const OUTCAR_NONCOLLINEAR_FALSE_RE = /\bLNONCOLLINEAR\s*=\s*F\b/i;

/** Parse a VASP numeric token supporting Fortran D/d and omitted-E exponents (e.g. 0.1234-105). */
export function parseVaspFloat(token: string): number | null {
  const trimmed = token.trim();
  if (!VASP_FLOAT_RE.test(trimmed)) return null;
  let normalized = trimmed.replace(/[dD]/, 'e');
  if (!/[eE]/.test(normalized)) {
    normalized = normalized.replace(/(\.\d*)([+-]\d{2,3})$/, '$1e$2');
  }
  const val = Number(normalized);
  return Number.isFinite(val) ? val : null;
}

/** Scan all VASP/Fortran floating-point numbers from a text line. */
export function extractFloats(line: string): number[] {
  FLOAT_SCAN_RE.lastIndex = 0;
  const out: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = FLOAT_SCAN_RE.exec(line)) !== null) {
    const val = parseVaspFloat(match[0]);
    if (val !== null) {
      out.push(val);
    }
  }
  return out;
}

/**
 * Detect hybrid-functional (e.g. HSE06) mixed-weight k-point lists containing both
 * non-zero SCF mesh weights (`w > 1e-12`) and zero-weight high-symmetry path points
 * (`|w| <= 1e-12`).
 *
 * Requires every k-point in `kWeights` to carry a finite parsed weight (callers should
 * initialize `kWeights` with `NaN` and/or pass a `seenMask`), preventing sparse or
 * partial inputs from mistaking uninitialized zeros for zero-weight path points.
 * Returns kept zero-weight indices when mixed, or `null` when all weights are non-zero,
 * all zero, or incomplete.
 */
export function findZeroWeightKpointIndices(
  kWeights: Float64Array,
  seenMask?: Uint8Array | null,
): number[] | null {
  const n = kWeights.length;
  if (n === 0) return null;
  if (seenMask && seenMask.length < n) return null;

  let hasPositive = false;
  let hasZero = false;
  const zeroIndices: number[] = [];

  for (let k = 0; k < n; k++) {
    if (seenMask && seenMask[k] !== 1) return null;
    const w = kWeights[k]!;
    if (!Number.isFinite(w)) return null;
    if (Math.abs(w) <= HSE_ZERO_WEIGHT_TOL) {
      hasZero = true;
      zeroIndices.push(k);
    } else if (w > HSE_ZERO_WEIGHT_TOL) {
      hasPositive = true;
    }
  }

  if (!hasPositive || !hasZero || zeroIndices.length === 0) {
    return null;
  }
  return zeroIndices;
}

/** Strip UTF-8 BOM if present. */
export function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

/**
 * Compute the reciprocal lattice matrix B = 2*pi * (A^-1)^T in row-vector convention.
 * Rows of B are b1, b2, b3 (1/Angstrom) satisfying a_i . b_j = 2*pi * delta_ij.
 */
export function computeReciprocalLattice(lattice: Mat3): Mat3 {
  const invT = transpose3(inv3(lattice));
  return [
    scale3(invT[0], TWO_PI),
    scale3(invT[1], TWO_PI),
    scale3(invT[2], TWO_PI),
  ];
}

export interface ReciprocalKDistanceResult {
  readonly kDistances: Float64Array;
  readonly reciprocalCorrected: boolean;
}

/**
 * Compute cumulative k-path distances along a fractional k-point sequence.
 *
 * When `lattice` is provided and invertible, distances are computed in true
 * reciprocal space (1/Angstrom) via B = 2*pi * (A^-1)^T. Otherwise falls back to
 * fractional Euclidean distances and reports `reciprocalCorrected: false`.
 * At every index listed in `breaks`, distance does not accumulate across the jump.
 */
export function computeReciprocalKDistances(
  kPointsFrac: Float64Array,
  lattice?: Mat3 | null,
  breaks?: readonly number[],
): ReciprocalKDistanceResult {
  const nKpoints = Math.floor(kPointsFrac.length / 3);
  const kDistances = new Float64Array(nKpoints);
  if (nKpoints === 0) {
    return { kDistances, reciprocalCorrected: lattice != null };
  }

  let reciprocalBasis: Mat3 | null = null;
  if (lattice) {
    try {
      reciprocalBasis = computeReciprocalLattice(lattice);
    } catch {
      reciprocalBasis = null;
    }
  }

  const breakSet = new Set<number>(breaks ?? []);
  kDistances[0] = 0;

  for (let i = 1; i < nKpoints; i++) {
    if (breakSet.has(i)) {
      kDistances[i] = kDistances[i - 1] ?? 0;
      continue;
    }
    const prevBase = (i - 1) * 3;
    const currBase = i * 3;
    const dkFrac: Vec3 = [
      (kPointsFrac[currBase] ?? 0) - (kPointsFrac[prevBase] ?? 0),
      (kPointsFrac[currBase + 1] ?? 0) - (kPointsFrac[prevBase + 1] ?? 0),
      (kPointsFrac[currBase + 2] ?? 0) - (kPointsFrac[prevBase + 2] ?? 0),
    ];
    const step = reciprocalBasis
      ? norm3(vecMat3(dkFrac, reciprocalBasis))
      : norm3(dkFrac);
    kDistances[i] = (kDistances[i - 1] ?? 0) + step;
  }

  return {
    kDistances,
    reciprocalCorrected: reciprocalBasis !== null,
  };
}

/** Normalize common VASP KPOINTS high-symmetry point labels (G / GAMMA / \Gamma -> Γ). */
export function normalizeKLabel(rawLabel: string): string {
  const stripped = rawLabel.replace(/^[\s!#]+/, '').trim();
  if (stripped === '') return '';

  // Take the first label token if trailing comments exist after whitespace
  const firstToken = stripped.split(/\s+/)[0] ?? '';
  const cleaned = firstToken.replace(/[{}$]/g, '');
  const lower = cleaned.toLowerCase();

  if (
    cleaned === 'G' ||
    cleaned === 'g' ||
    cleaned === 'Γ' ||
    lower === 'gamma' ||
    lower === '\\gamma'
  ) {
    return 'Γ';
  }
  if (lower === '\\sigma') return 'Σ';
  if (lower === '\\delta') return 'Δ';
  if (lower === '\\lambda') return 'Λ';

  return cleaned;
}

function parseKpointEndpointLine(
  line: string,
  lineNumber: number,
): { readonly frac: Vec3; readonly label: string } {
  // Separate explicit comment markers (! or #) first so digits in labels are never read as coordinates
  const commentMatch = line.match(/[!#]/);
  const coordPart = commentMatch?.index !== undefined ? line.slice(0, commentMatch.index) : line;
  const commentLabel =
    commentMatch?.index !== undefined ? line.slice(commentMatch.index + 1) : '';

  FLOAT_SCAN_RE.lastIndex = 0;
  const nums: number[] = [];
  let lastEnd = 0;
  let match: RegExpExecArray | null;
  while (nums.length < 3 && (match = FLOAT_SCAN_RE.exec(coordPart)) !== null) {
    const val = parseVaspFloat(match[0]);
    if (val === null) {
      throw new ElectronicParseError(`Invalid KPOINTS coordinate "${match[0]}"`, lineNumber);
    }
    nums.push(val);
    lastEnd = match.index + match[0].length;
  }

  if (nums.length < 3) {
    throw new ElectronicParseError(
      `Expected 3 k-point coordinates, found ${nums.length}`,
      lineNumber,
    );
  }

  const trailingInline = coordPart.slice(lastEnd).trim();
  const rawLabel = commentLabel.trim() !== '' ? commentLabel : trailingInline;

  return {
    frac: [nums[0]!, nums[1]!, nums[2]!],
    label: normalizeKLabel(rawLabel),
  };
}

/**
 * Parse a VASP Line-mode KPOINTS file.
 * Returns null if line 3 does not start with 'L' / 'l' (e.g. Monkhorst-Pack or Gamma mesh).
 */
export function parseKpointsLineMode(text: string): KpointsLineModeData | null {
  const lines = stripBom(text).split(/\r\n|\r|\n/);
  if (lines.length < 5) {
    return null;
  }

  const comment = (lines[0] ?? '').trim();
  const modeLine = (lines[2] ?? '').trim();
  if (!modeLine || (modeLine[0] !== 'L' && modeLine[0] !== 'l')) {
    return null;
  }

  const nTokens = (lines[1] ?? '').trim().split(/\s+/);
  const pointsPerSegment = Number(nTokens[0]);
  if (!Number.isSafeInteger(pointsPerSegment) || pointsPerSegment <= 0) {
    throw new ElectronicParseError(
      `Invalid KPOINTS points-per-segment value "${nTokens[0] ?? ''}"`,
      2,
    );
  }

  const coordLine = (lines[3] ?? '').trim();
  const coordChar = coordLine.charAt(0).toUpperCase();
  let coordMode: 'Reciprocal' | 'Cartesian';
  if (coordChar === 'R' || coordChar === 'D') {
    coordMode = 'Reciprocal';
  } else if (coordChar === 'C' || coordChar === 'K') {
    coordMode = 'Cartesian';
  } else {
    throw new ElectronicParseError(
      `Unsupported KPOINTS coordinate mode "${coordLine}"`,
      4,
    );
  }

  const endpoints: Array<{ readonly frac: Vec3; readonly label: string }> = [];
  for (let i = 4; i < lines.length; i++) {
    const trimmed = (lines[i] ?? '').trim();
    if (trimmed === '' || trimmed.startsWith('!') || trimmed.startsWith('#')) {
      continue;
    }
    endpoints.push(parseKpointEndpointLine(lines[i] ?? '', i + 1));
  }

  if (endpoints.length < 2 || endpoints.length % 2 !== 0) {
    throw new ElectronicParseError(
      `Line-mode KPOINTS requires pairs of endpoints, found ${endpoints.length}`,
      lines.length,
    );
  }

  const segments: KpointsSegment[] = [];
  const segmentBreaks: number[] = [];

  for (let s = 0; s < endpoints.length / 2; s++) {
    const start = endpoints[s * 2]!;
    const end = endpoints[s * 2 + 1]!;
    const startIndex = s * pointsPerSegment;
    const endIndex = startIndex + pointsPerSegment - 1;

    if (s > 0) {
      const prevEnd = segments[s - 1]!.endFrac;
      const jump = norm3([
        start.frac[0] - prevEnd[0],
        start.frac[1] - prevEnd[1],
        start.frac[2] - prevEnd[2],
      ]);
      if (jump > DISCONTINUITY_TOL) {
        segmentBreaks.push(startIndex);
      }
    }

    segments.push({
      startFrac: start.frac,
      endFrac: end.frac,
      startLabel: start.label,
      endLabel: end.label,
      startIndex,
      endIndex,
    });
  }

  return {
    comment,
    pointsPerSegment,
    coordMode,
    segments,
    segmentBreaks,
  };
}

function isOriginFrac(kPointsFrac: Float64Array, index: number): boolean {
  const base = index * 3;
  return (
    Math.abs(kPointsFrac[base] ?? 0) <= 1e-5 &&
    Math.abs(kPointsFrac[base + 1] ?? 0) <= 1e-5 &&
    Math.abs(kPointsFrac[base + 2] ?? 0) <= 1e-5
  );
}

/**
 * Build formatted high-symmetry k-path ticks from parsed Line-mode KPOINTS and kDistances.
 * At segment discontinuities, merges labels as "A|B" (e.g. "X|K") with isDiscontinuity = true.
 */
export function buildKPathTicks(
  kDistances: Float64Array,
  kpoints?: KpointsLineModeData | null,
  kPointsFrac?: Float64Array,
): KPathTick[] {
  const nKpoints = kDistances.length;
  if (nKpoints === 0) return [];

  if (
    kpoints &&
    kpoints.segments.length > 0 &&
    kpoints.segments.length * kpoints.pointsPerSegment === nKpoints
  ) {
    const ticks: KPathTick[] = [];
    const breakSet = new Set<number>(kpoints.segmentBreaks);
    const segs = kpoints.segments;

    const firstSeg = segs[0]!;
    ticks.push({
      kDist: kDistances[0] ?? 0,
      label: firstSeg.startLabel || 'k0',
      isDiscontinuity: false,
    });

    for (let s = 1; s < segs.length; s++) {
      const prevSeg = segs[s - 1]!;
      const currSeg = segs[s]!;
      const kIdx = currSeg.startIndex;
      const kDist = kDistances[kIdx] ?? 0;
      const isDisc = breakSet.has(kIdx);

      if (isDisc) {
        const left = prevSeg.endLabel || '?';
        const right = currSeg.startLabel || '?';
        const merged = left === right ? left : `${left}|${right}`;
        ticks.push({
          kDist,
          label: merged,
          isDiscontinuity: true,
        });
      } else {
        const label = currSeg.startLabel || prevSeg.endLabel || `k${kIdx}`;
        ticks.push({
          kDist,
          label,
          isDiscontinuity: false,
        });
      }
    }

    const lastSeg = segs[segs.length - 1]!;
    ticks.push({
      kDist: kDistances[nKpoints - 1] ?? 0,
      label: lastSeg.endLabel || `k${nKpoints - 1}`,
      isDiscontinuity: false,
    });

    return ticks;
  }

  // Fallback when KPOINTS is omitted or does not match k-point count
  const startLabel =
    kPointsFrac && isOriginFrac(kPointsFrac, 0) ? 'Γ' : 'k0';
  if (nKpoints === 1) {
    return [{ kDist: kDistances[0] ?? 0, label: startLabel, isDiscontinuity: false }];
  }
  const endLabel =
    kPointsFrac && isOriginFrac(kPointsFrac, nKpoints - 1) ? 'Γ' : `k${nKpoints - 1}`;
  return [
    { kDist: kDistances[0] ?? 0, label: startLabel, isDiscontinuity: false },
    { kDist: kDistances[nKpoints - 1] ?? 0, label: endLabel, isDiscontinuity: false },
  ];
}

/**
 * Extract the last `E-fermi : <float>` value from an OUTCAR string or 256 KB tail slice.
 */
export function extractFermiFromOutcarText(text: string): number | null {
  OUTCAR_FERMI_RE.lastIndex = 0;
  let lastVal: number | null = null;
  let match: RegExpExecArray | null;
  while ((match = OUTCAR_FERMI_RE.exec(text)) !== null) {
    const parsed = parseVaspFloat(match[1] ?? '');
    if (parsed !== null) {
      lastVal = parsed;
    }
  }
  return lastVal;
}

/**
 * Detect whether an OUTCAR text or tail slice explicitly indicates a non-collinear
 * SOC calculation (`LNONCOLLINEAR = T` or `LSORBIT = T`). Returns `undefined` when
 * the tag is absent from the slice so downstream PROCAR/DOSCAR hints remain active.
 */
export function extractNonCollinearFromOutcarText(text: string): boolean | undefined {
  if (OUTCAR_NONCOLLINEAR_TRUE_RE.test(text)) {
    return true;
  }
  if (OUTCAR_NONCOLLINEAR_FALSE_RE.test(text)) {
    return false;
  }
  return undefined;
}

/**
 * Extract E_fermi from line 6 of a VASP DOSCAR file by scanning only the first 6
 * newline boundaries (avoiding full-file `.split()` allocations).
 */
export function extractFermiFromDoscarText(text: string): number | null {
  const len = text.length;
  let pos = len > 0 && text.charCodeAt(0) === 0xfeff ? 1 : 0;

  for (let lineIdx = 0; lineIdx < 5; lineIdx++) {
    let foundNewline = false;
    while (pos < len) {
      const ch = text.charCodeAt(pos);
      if (ch === 10 /* '\n' */) {
        pos++;
        foundNewline = true;
        break;
      }
      if (ch === 13 /* '\r' */) {
        pos++;
        if (pos < len && text.charCodeAt(pos) === 10 /* '\n' */) {
          pos++;
        }
        foundNewline = true;
        break;
      }
      pos++;
    }
    if (!foundNewline || pos >= len) {
      return null;
    }
  }

  const line6Start = pos;
  while (pos < len) {
    const ch = text.charCodeAt(pos);
    if (ch === 10 /* '\n' */ || ch === 13 /* '\r' */) {
      break;
    }
    pos++;
  }

  const nums = extractFloats(text.slice(line6Start, pos));
  if (nums.length < 4) return null;
  const fermi = nums[3];
  return fermi !== undefined && Number.isFinite(fermi) ? fermi : null;
}

function normalizeCandidate(
  candidate: FermiCandidate | number | null | undefined,
  defaultLabel: string,
): { readonly eFermi: number; readonly label: string } | null {
  if (candidate === null || candidate === undefined) return null;
  if (typeof candidate === 'number') {
    return Number.isFinite(candidate) ? { eFermi: candidate, label: defaultLabel } : null;
  }
  if (!Number.isFinite(candidate.eFermi)) return null;
  return {
    eFermi: candidate.eFermi,
    label: candidate.label ?? defaultLabel,
  };
}

/**
 * Resolve reference Fermi energy following VASP non-SCF band structure best practices:
 * 1. Sibling dos/DOSCAR (nonScfWarning = false)
 * 2. Sibling scf/OUTCAR (nonScfWarning = false)
 * 3. Local DOSCAR (nonScfWarning = true)
 * 4. Local OUTCAR (nonScfWarning = true)
 * Optional explicit overrides: 'vbm' or 'manual'.
 */
export function resolveReferenceFermi(input: FermiResolutionInput): ResolvedFermiResult {
  const mode = input.preferredMode ?? 'auto';

  if (mode === 'manual') {
    if (input.manualEFermi !== null && input.manualEFermi !== undefined && Number.isFinite(input.manualEFermi)) {
      return {
        eFermi: input.manualEFermi,
        source: 'manual',
        sourceLabel: 'Manual',
        nonScfWarning: false,
      };
    }
    return { eFermi: null, source: null, sourceLabel: null, nonScfWarning: false };
  }

  if (mode === 'vbm') {
    if (input.vbmEnergy !== null && input.vbmEnergy !== undefined && Number.isFinite(input.vbmEnergy)) {
      return {
        eFermi: input.vbmEnergy,
        source: 'vbm',
        sourceLabel: 'VBM',
        nonScfWarning: false,
      };
    }
    return { eFermi: null, source: null, sourceLabel: null, nonScfWarning: false };
  }

  const siblingDos = normalizeCandidate(input.siblingDoscar, 'dos/DOSCAR');
  if (siblingDos) {
    return {
      eFermi: siblingDos.eFermi,
      source: 'sibling-doscar',
      sourceLabel: siblingDos.label,
      nonScfWarning: false,
    };
  }

  const siblingOut = normalizeCandidate(input.siblingOutcar, 'scf/OUTCAR');
  if (siblingOut) {
    return {
      eFermi: siblingOut.eFermi,
      source: 'sibling-outcar',
      sourceLabel: siblingOut.label,
      nonScfWarning: false,
    };
  }

  const localDos = normalizeCandidate(input.localDoscar, 'DOSCAR');
  if (localDos) {
    return {
      eFermi: localDos.eFermi,
      source: 'local-doscar',
      sourceLabel: localDos.label,
      nonScfWarning: true,
    };
  }

  const localOut = normalizeCandidate(input.localOutcar, 'OUTCAR');
  if (localOut) {
    return {
      eFermi: localOut.eFermi,
      source: 'local-outcar',
      sourceLabel: localOut.label,
      nonScfWarning: true,
    };
  }

  if (input.vbmEnergy !== null && input.vbmEnergy !== undefined && Number.isFinite(input.vbmEnergy)) {
    return {
      eFermi: input.vbmEnergy,
      source: 'vbm',
      sourceLabel: 'VBM',
      nonScfWarning: false,
    };
  }

  if (input.manualEFermi !== null && input.manualEFermi !== undefined && Number.isFinite(input.manualEFermi)) {
    return {
      eFermi: input.manualEFermi,
      source: 'manual',
      sourceLabel: 'Manual',
      nonScfWarning: false,
    };
  }

  return {
    eFermi: null,
    source: null,
    sourceLabel: null,
    nonScfWarning: false,
  };
}

export interface ResolvedStructureContext {
  readonly lattice: Mat3 | null;
  readonly speciesPerIon: readonly string[] | null;
  readonly kpoints: KpointsLineModeData | null;
}

/** Resolve optional lattice, species list, and KPOINTS from caller context options. */
export function resolveElectronicContext(
  context?: ElectronicStructureContext,
): ResolvedStructureContext {
  let structure: StructureState | null = context?.structure ?? null;
  if (!structure && context?.poscarText) {
    try {
      structure = parsePoscar(context.poscarText);
    } catch {
      structure = null;
    }
  }

  const lattice: Mat3 | null = context?.lattice ?? structure?.lattice ?? null;
  const speciesPerIon: readonly string[] | null =
    context?.speciesPerIon ??
    (structure ? structure.atoms.map((atom) => atom.element) : null);

  let kpoints: KpointsLineModeData | null = context?.kpoints ?? null;
  if (!kpoints && context?.kpointsText) {
    kpoints = parseKpointsLineMode(context.kpointsText);
  }

  return { lattice, speciesPerIon, kpoints };
}

export interface SpeciesIndexMap {
  readonly speciesNames: readonly string[];
  readonly ionToSpecies: Int32Array;
}

/**
 * Map each ion index (0..nIons-1) to a unique species index in POSCAR/CONTCAR order.
 * Falls back to a single 'All' species when no matching species list is supplied.
 */
export function buildSpeciesIndexMap(
  nIons: number,
  speciesPerIon?: readonly string[] | null,
): SpeciesIndexMap {
  const ionToSpecies = new Int32Array(nIons);
  if (!speciesPerIon || speciesPerIon.length !== nIons || nIons === 0) {
    return {
      speciesNames: ['All'],
      ionToSpecies,
    };
  }

  const speciesNames: string[] = [];
  const nameToIdx = new Map<string, number>();

  for (let i = 0; i < nIons; i++) {
    const sym = speciesPerIon[i] ?? 'All';
    let idx = nameToIdx.get(sym);
    if (idx === undefined) {
      idx = speciesNames.length;
      nameToIdx.set(sym, idx);
      speciesNames.push(sym);
    }
    ionToSpecies[i] = idx;
  }

  return { speciesNames, ionToSpecies };
}
