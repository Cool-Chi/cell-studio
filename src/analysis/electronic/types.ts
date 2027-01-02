/**
 * Headless TypeScript data contracts for VASP electronic structure analysis.
 *
 * Pure data layer: zero React, DOM, Three.js, Node, or WASM dependencies.
 */
import type { Mat3, StructureState, Vec3 } from '../../core/types';

export type SpinMode = 1 | 2;

export type FermiSource =
  | 'sibling-doscar'
  | 'sibling-outcar'
  | 'local-doscar'
  | 'local-outcar'
  | 'vbm'
  | 'manual';

export type OrbitalShell = 's' | 'p' | 'd' | 'f' | 'tot';

export type LorbitMode = 10 | 11;

export interface KPathTick {
  readonly kDist: number;
  readonly label: string;
  readonly isDiscontinuity: boolean;
}

export interface KpointsSegment {
  readonly startFrac: Vec3;
  readonly endFrac: Vec3;
  readonly startLabel: string;
  readonly endLabel: string;
  readonly startIndex: number;
  readonly endIndex: number;
}

export interface KpointsLineModeData {
  readonly comment: string;
  readonly pointsPerSegment: number;
  readonly coordMode: 'Reciprocal' | 'Cartesian';
  readonly segments: readonly KpointsSegment[];
  readonly segmentBreaks: readonly number[];
}

export interface BandStructureData {
  readonly spinMode: SpinMode;
  readonly nKpoints: number;
  readonly nBands: number;
  readonly nElectrons: number | null;
  /** Flattened fractional k-point coordinates of length nKpoints * 3. */
  readonly kPointsFrac: Float64Array;
  /** Cumulative k-path distances of length nKpoints (1/Angstrom if corrected, else fractional). */
  readonly kDistances: Float64Array;
  /** K-point indices where path discontinuities occur; do not connect k-1 to k. */
  readonly segmentBreaks: readonly number[];
  /** Formatted high-symmetry point ticks along kDistances. */
  readonly ticks: readonly KPathTick[];
  /** Unshifted spin-up energies (eV), flattened [kpt][band] of length nKpoints * nBands. */
  readonly energiesUp: Float64Array;
  /** Unshifted spin-down energies (eV) when spinMode === 2. */
  readonly energiesDown: Float64Array | null;
  /** Spin-up occupation numbers, flattened [kpt][band], when available. */
  readonly occupationsUp: Float32Array | null;
  /** Spin-down occupation numbers when spinMode === 2 and available. */
  readonly occupationsDown: Float32Array | null;
  /** True when kDistances were computed using the crystal reciprocal lattice matrix. */
  readonly reciprocalCorrected: boolean;
  /** Number of non-zero-weight SCF k-points filtered out in hybrid (e.g. HSE06) mixed-weight mode. */
  readonly filteredScfKpoints?: number;
}

export interface OrbitalBasis {
  readonly lorbit: LorbitMode;
  readonly hasFOrbitals: boolean;
  readonly labels: readonly string[];
  readonly shellOf: Readonly<Record<string, OrbitalShell>>;
}

export interface ProjectedBandData {
  readonly spinMode: SpinMode;
  readonly nKpoints: number;
  readonly nBands: number;
  /** Unique species names in POSCAR/CONTCAR order, or ['All'] when no structure is provided. */
  readonly speciesNames: readonly string[];
  /** Canonical orbital labels (e.g. ['s', 'p', 'd'] or 9/16 lm-decomposed labels). */
  readonly orbitalLabels: readonly string[];
  readonly orbitalBasis: OrbitalBasis;
  /** Flat Float32Array indexed as [species][orbital][kpt][band]. */
  readonly weightsUp: Float32Array;
  /** Flat Float32Array indexed as [species][orbital][kpt][band] when spinMode === 2. */
  readonly weightsDown: Float32Array | null;
  /** Number of non-zero-weight SCF k-points filtered out in hybrid (e.g. HSE06) mixed-weight mode. */
  readonly filteredScfKpoints?: number;
  /** True when four-component non-collinear SOC blocks (or explicit SOC context) were detected. */
  readonly isNonCollinear?: boolean;
}

export interface DosPartialTruncationWarning {
  readonly parsedIonCount: number;
  readonly expectedIonCount: number;
}

export interface DosData {
  readonly spinMode: SpinMode;
  readonly nGrid: number;
  readonly eFermi: number;
  /** Raw energy grid in eV (unshifted). */
  readonly energies: Float64Array;
  readonly totalUp: Float32Array;
  readonly totalDown: Float32Array | null;
  readonly hasPartial: boolean;
  readonly speciesNames: readonly string[];
  readonly orbitalLabels: readonly string[];
  readonly orbitalBasis: OrbitalBasis | null;
  /** Flat Float32Array indexed as [species][orbital][grid]. */
  readonly partialUp: Float32Array | null;
  /** Flat Float32Array indexed as [species][orbital][grid] when spinMode === 2. */
  readonly partialDown: Float32Array | null;
  /** Non-empty parser warnings (e.g. truncated partial DOS blocks). */
  readonly warnings?: readonly string[];
  /** Present when partial DOS blocks were declared or started but truncated before reading all ions. */
  readonly partialTruncation?: DosPartialTruncationWarning;
}

export interface BandExtremum {
  readonly energy: number;
  readonly kIndex: number;
  readonly kDist: number;
  readonly kLabel: string | null;
  readonly bandIndex: number;
  readonly spin: 'up' | 'down';
}

export interface BandGapPair {
  readonly vbm: BandExtremum;
  readonly cbm: BandExtremum;
  readonly isDirect: boolean;
  readonly gapEv: number;
}

export interface SpinGapInfo {
  readonly isMetal: boolean;
  readonly gapEv: number;
  readonly isDirect: boolean;
  readonly vbm: BandExtremum | null;
  readonly cbm: BandExtremum | null;
  readonly vbmCandidates: readonly BandExtremum[];
  readonly cbmCandidates: readonly BandExtremum[];
  readonly degeneratePairs: readonly BandGapPair[];
}

export interface BandGapResult {
  readonly overall: SpinGapInfo;
  readonly spinUp: SpinGapInfo;
  readonly spinDown: SpinGapInfo | null;
}

export interface FermiCandidate {
  readonly eFermi: number;
  readonly label?: string;
}

export interface FermiResolutionInput {
  readonly siblingDoscar?: FermiCandidate | number | null;
  readonly siblingOutcar?: FermiCandidate | number | null;
  readonly localDoscar?: FermiCandidate | number | null;
  readonly localOutcar?: FermiCandidate | number | null;
  readonly vbmEnergy?: number | null;
  readonly manualEFermi?: number | null;
  readonly preferredMode?: 'auto' | 'vbm' | 'manual';
}

export interface ResolvedFermiResult {
  readonly eFermi: number | null;
  readonly source: FermiSource | null;
  readonly sourceLabel: string | null;
  readonly nonScfWarning: boolean;
}

export interface ElectronicStructureContext {
  readonly lattice?: Mat3 | null;
  readonly structure?: StructureState | null;
  readonly speciesPerIon?: readonly string[] | null;
  readonly poscarText?: string | null;
  readonly kpoints?: KpointsLineModeData | null;
  readonly kpointsText?: string | null;
  /** Optional hint indicating a non-collinear SOC calculation (vasp_ncl). */
  readonly isNonCollinear?: boolean;
}

export class ElectronicParseError extends Error {
  readonly line?: number;

  constructor(message: string, line?: number) {
    super(line !== undefined ? `Line ${line}: ${message}` : message);
    this.name = 'ElectronicParseError';
    this.line = line;
  }
}

export const ORBITAL_LABELS_LORBIT10: readonly string[] = ['s', 'p', 'd'];

export const ORBITAL_LABELS_LORBIT10_F: readonly string[] = ['s', 'p', 'd', 'f'];

export const ORBITAL_LABELS_LORBIT11: readonly string[] = [
  's',
  'py',
  'pz',
  'px',
  'dxy',
  'dyz',
  'dz2',
  'dxz',
  'dx2-y2',
];

export const ORBITAL_LABELS_LORBIT11_F: readonly string[] = [
  's',
  'py',
  'pz',
  'px',
  'dxy',
  'dyz',
  'dz2',
  'dxz',
  'dx2-y2',
  'fy3x2',
  'fxyz',
  'fyz2',
  'fz3',
  'fxz2',
  'fzx2',
  'fx3',
];

const ORBITAL_ALIAS_MAP: Readonly<Record<string, string>> = {
  'x2-y2': 'dx2-y2',
  'dx2': 'dx2-y2',
  'z2': 'dz2',
  'y(3x2-y2)': 'fy3x2',
  'xyz': 'fxyz',
  'yz2': 'fyz2',
  'z3': 'fz3',
  'xz2': 'fxz2',
  'z(x2-y2)': 'fzx2',
  'x(x2-3y2)': 'fx3',
};

/** Normalize VASP orbital header labels so DOSCAR and PROCAR use identical names. */
export function normalizeOrbitalLabel(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  return ORBITAL_ALIAS_MAP[cleaned] ?? cleaned;
}

/** Map a canonical orbital label to its angular momentum shell ('s' | 'p' | 'd' | 'f' | 'tot'). */
export function getOrbitalShell(label: string): OrbitalShell {
  const normalized = normalizeOrbitalLabel(label);
  if (normalized === 'tot' || normalized === 'total') return 'tot';
  if (normalized.startsWith('s')) return 's';
  if (normalized.startsWith('p')) return 'p';
  if (normalized.startsWith('d')) return 'd';
  if (normalized.startsWith('f')) return 'f';
  return 'tot';
}

/** Construct an OrbitalBasis descriptor from canonical orbital labels. */
export function createOrbitalBasis(labels: readonly string[]): OrbitalBasis {
  const normalized = labels.map(normalizeOrbitalLabel);
  const shellOf: Record<string, OrbitalShell> = {};
  let hasFOrbitals = false;
  for (const label of normalized) {
    const shell = getOrbitalShell(label);
    shellOf[label] = shell;
    if (shell === 'f') {
      hasFOrbitals = true;
    }
  }
  const lorbit: LorbitMode = normalized.length >= 9 ? 11 : 10;
  return {
    lorbit,
    hasFOrbitals,
    labels: normalized,
    shellOf,
  };
}

/** Return indices within `labels` belonging to the requested shell ('tot' returns all indices). */
export function getOrbitalIndicesForShell(
  labels: readonly string[],
  shell: OrbitalShell,
): number[] {
  const indices: number[] = [];
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i];
    if (label === undefined) continue;
    if (shell === 'tot' || getOrbitalShell(label) === shell) {
      indices.push(i);
    }
  }
  return indices;
}

/** Flat index into BandStructureData.energies* / occupations* ([kpt][band]). */
export function getBandValueIndex(kIndex: number, bandIndex: number, nBands: number): number {
  return kIndex * nBands + bandIndex;
}

/** Flat index into ProjectedBandData.weights* ([species][orbital][kpt][band]). */
export function getProjectedWeightIndex(
  speciesIndex: number,
  orbitalIndex: number,
  kIndex: number,
  bandIndex: number,
  nOrbitals: number,
  nKpoints: number,
  nBands: number,
): number {
  return (((speciesIndex * nOrbitals + orbitalIndex) * nKpoints + kIndex) * nBands) + bandIndex;
}

/** Flat index into DosData.partial* ([species][orbital][grid]). */
export function getPartialDosIndex(
  speciesIndex: number,
  orbitalIndex: number,
  gridIndex: number,
  nOrbitals: number,
  nGrid: number,
): number {
  return (speciesIndex * nOrbitals + orbitalIndex) * nGrid + gridIndex;
}
