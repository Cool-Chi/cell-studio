/**
 * Headless TypeScript data contracts for VASP band unfolding (Popescu & Zunger 2012).
 *
 * Pure data layer: zero React, DOM, Three.js, Worker, File/Blob, Node, or WASM dependencies.
 */
import type { Mat3, Vec3 } from '../../../core/types';
import type { KPathTick, SpinMode } from '../types';

export type UnfoldingColorMode = 'monochrome' | 'weight-colormap' | 'projected';

export type GammaHalfAxis = 'x' | 'z';

export type WavecarMode = 'standard' | 'gamma' | 'soc';

export type WavecarPrecision = 'single' | 'double';

export type UnfoldingErrorCode =
  | 'UNSUPPORTED_VASP5_RTAG'
  | 'INVALID_WAVECAR_HEADER'
  | 'NPLW_MISMATCH'
  | 'MATRIX_SINGULAR'
  | 'INVALID_KPATH'
  | 'ABORTED';

export class UnfoldingError extends Error {
  readonly code: UnfoldingErrorCode;

  constructor(code: UnfoldingErrorCode, message: string) {
    super(message);
    this.name = 'UnfoldingError';
    this.code = code;
  }
}

export type UnfoldingWarningCode =
  | 'NON_INTEGER_SUPERCELL_MATRIX'
  | 'TIME_REVERSAL_KPOINT_MATCH'
  | 'MISSING_SUPERCELL_KPOINT'
  | 'FALLBACK_HSQDTM_USED'
  | 'SCF_OFFSET_OUT_OF_RANGE';

export interface UnfoldingWarning {
  readonly code: UnfoldingWarningCode;
  readonly message: string;
  readonly details?: Readonly<Record<string, number | string>>;
}

export interface UnfoldingDiagnostics {
  readonly warnings: readonly UnfoldingWarning[];
  readonly matchedKpoints: number;
  readonly missingKpoints: number;
  readonly timeReversalKpoints: number;
  readonly wavecarMode: WavecarMode;
  readonly gammaHalfAxis: GammaHalfAxis | undefined;
}

/**
 * Abstract O(1) random-access binary slice reader.
 * Decouples headless WAVECAR parsing from File, Blob, ZIP Store slices, and test buffers.
 */
export interface BinarySliceReader {
  readonly byteLength: number;
  readonly sourceLabel: string;
  readSlice(offset: number, length: number): Promise<ArrayBuffer>;
}

export interface WavecarHeader {
  readonly recl: number;
  readonly spinMode: SpinMode;
  readonly rtag: 45200 | 45210;
  readonly precision: WavecarPrecision;
  readonly bytesPerComplex: 8 | 16;
  readonly nKpoints: number;
  readonly nBands: number;
  readonly encut: number;
  /** Row-vector supercell lattice matrix A_S (Angstrom). */
  readonly lattice: Mat3;
  readonly eFermi: number;
  readonly isSpinorSoc: boolean;
  readonly isGammaOnly: boolean;
  readonly gammaHalfAxis?: GammaHalfAxis;
  /** True when WAVETRANS_INV_HSQDTM fallback was needed to match WAVECAR nplws. */
  readonly usedFallbackHsqdtm: boolean;
  /** Plane-wave count per supercell k-point (length = nKpoints). */
  readonly nplws: Int32Array;
  /** Flattened supercell fractional k-point coordinates (length = nKpoints * 3). */
  readonly kPointsFrac: Float64Array;
  /** Unshifted spin-up eigenvalues in eV, flattened [kpt * nBands + band]. */
  readonly energiesUp: Float64Array;
  /** Unshifted spin-down eigenvalues in eV when spinMode === 2. */
  readonly energiesDown: Float64Array | null;
  /** Spin-up occupation numbers, flattened [kpt * nBands + band]. */
  readonly occupationsUp: Float32Array;
  /** Spin-down occupation numbers when spinMode === 2. */
  readonly occupationsDown: Float32Array | null;
}

export interface UnfoldingKPathVertex {
  readonly label: string;
  readonly frac: Vec3;
  /** Starts a new disconnected sub-path at this vertex when true. */
  readonly breakBefore?: boolean;
}

export interface SampledPrimitiveKPath {
  readonly nPrimKpoints: number;
  /** Flattened primitive fractional k-points (length = nPrimKpoints * 3). */
  readonly kPointsPrimFrac: Float64Array;
  /** Cumulative reciprocal path distance in primitive B_p (1/Angstrom). */
  readonly kDistances: Float64Array;
  readonly segmentBreaks: readonly number[];
  readonly ticks: readonly KPathTick[];
  /** Vertex label aligned to each sampled point (empty string for interior points). */
  readonly pointLabels: readonly string[];
}

export interface FoldedKPoint {
  readonly primFrac: Vec3;
  /** Continuous supercell k-point K_c = k_p * M^T. */
  readonly superContinuous: Vec3;
  /** Integer supercell reciprocal shift G_0 = round(K_c). */
  readonly g0: Vec3;
  /** Folded supercell k-point K_0 = K_c - G_0 in [-0.5, 0.5]^3. */
  readonly superFolded: Vec3;
}

export interface MatrixInferenceResult {
  readonly rawMatrix: Mat3;
  readonly integerMatrix: Mat3;
  readonly determinant: number;
  readonly maxResidual: number;
  readonly isNearInteger: boolean;
  readonly warning: UnfoldingWarning | null;
}

export interface SupercellKMatchResult {
  /** Matched WAVECAR supercell k-point index per primitive k-point (-1 if missing). */
  readonly primToSuperKIndex: Int32Array;
  /** 1 if primitive k-point i matched via time-reversal -K_s, 0 otherwise. */
  readonly matchedByTimeReversal: Uint8Array;
  /**
   * Flattened integer shift G_eff per primitive k-point (length = nPrimKpoints * 3).
   * Direct match: G_eff = round(K_c - K_s).
   * Time-reversal match: G_eff = round(K_c + K_s).
   */
  readonly gShiftPerPrimK: Int32Array;
  readonly matchedCount: number;
  readonly timeReversalCount: number;
  readonly missingCount: number;
  readonly warnings: readonly UnfoldingWarning[];
}

export interface UnfoldedBandData {
  readonly spinMode: SpinMode;
  readonly isSpinorSoc: boolean;
  readonly isGammaOnly: boolean;
  readonly gammaHalfAxis?: GammaHalfAxis;
  readonly nPrimKpoints: number;
  readonly nSuperBands: number;
  /** 3x3 integer supercell transformation matrix M (A_S = M * A_p). */
  readonly transformMatrix: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ];
  /** Primitive reciprocal k-path distances, coordinates, breaks, and ticks. */
  readonly kDistances: Float64Array;
  readonly kPointsPrimFrac: Float64Array;
  readonly segmentBreaks: readonly number[];
  readonly ticks: readonly KPathTick[];
  /** Matched supercell WAVECAR / PROCAR k-point index per primitive k-point (-1 if missing). */
  readonly primToSuperKIndex: Int32Array;
  /** [primK * nSuperBands + band] absolute energy in eV. */
  readonly energiesUp: Float64Array;
  readonly energiesDown: Float64Array | null;
  /** [primK * nSuperBands + band] Popescu-Zunger spectral weight P in [0, 1]. */
  readonly weightsUp: Float32Array;
  readonly weightsDown: Float32Array | null;
  readonly eFermiFromWavecar: number | null;
  /** Computed relative energy window around reference E_F (null means all bands). */
  readonly computedEnergyWindowRel: readonly [number, number] | null;
}

export interface UnfoldingProgress {
  readonly phase: 'header' | 'unfolding';
  readonly completedSuperKpoints: number;
  readonly totalSuperKpoints: number;
  readonly fraction: number;
}

export interface UnfoldWavecarOptions {
  readonly reader: BinarySliceReader;
  readonly transformMatrix: Mat3;
  readonly vertices?: readonly UnfoldingKPathVertex[];
  readonly pointsPerSegment?: number;
  readonly sampledPath?: SampledPrimitiveKPath;
  readonly primitiveLattice?: Mat3 | null;
  readonly referenceEFermi?: number | null;
  /** Relative energy window [minRel, maxRel] in eV; default [-12, 12]; null computes all bands. */
  readonly energyWindowRel?: readonly [number, number] | null;
  /** Gamma-only half-grid axis selection ('auto' | 'x' | 'z'). Default 'auto'. */
  readonly gammaHalfAxis?: 'auto' | GammaHalfAxis;
  /** Hybrid/HSE06 SCF mesh prefix length; when > 0, restricts matching to [offset, nSuper). */
  readonly scfKpointOffset?: number;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: UnfoldingProgress) => void;
  readonly kMatchTolerance?: number;
}

export interface UnfoldingComputationResult {
  readonly unfolded: UnfoldedBandData;
  readonly header: WavecarHeader;
  readonly warnings: readonly UnfoldingWarning[];
  readonly matchedKpoints: number;
  readonly missingKpoints: number;
  readonly timeReversalKpoints: number;
  readonly wavecarMode: WavecarMode;
  readonly gammaHalfAxis: GammaHalfAxis | undefined;
}

export interface ExplicitKpointEntry {
  readonly frac: Vec3;
  readonly weight: number;
  readonly label?: string;
}

export type UnfoldingKpointsMode = 'pbe' | 'hybrid';

export interface UnfoldingKpointsMetadata {
  readonly version: 1;
  readonly transformMatrix: Mat3;
  readonly pointsPerSegment: number;
  readonly vertices: readonly UnfoldingKPathVertex[];
  readonly scfCount?: number;
}

export interface GenerateUnfoldingKpointsOptions {
  readonly transformMatrix: Mat3;
  readonly vertices: readonly UnfoldingKPathVertex[];
  readonly pointsPerSegment?: number;
  readonly mode?: UnfoldingKpointsMode;
  /** Default k-point weight for standard PBE explicit Reciprocal mode (default 1.0, optional 0.0). */
  readonly pbeWeight?: number;
  /** Pre-parsed SCF k-points for Hybrid/HSE06 mode. */
  readonly scfKpoints?: readonly ExplicitKpointEntry[];
  /** Optional raw IBZKPT or explicit KPOINTS text parsed automatically in Hybrid mode. */
  readonly ibzkptText?: string | null;
  /** Deduplicate folded supercell k-points (default true). */
  readonly deduplicate?: boolean;
  /** Optional primitive lattice for computing reciprocal kDistances on the sampled path. */
  readonly primitiveLattice?: Mat3 | null;
}

export interface GeneratedUnfoldingKpointsResult {
  /** Unix LF, BOM-free VASP KPOINTS text. */
  readonly content: string;
  readonly metadataLine: string;
  readonly mode: UnfoldingKpointsMode;
  readonly nPrimKpoints: number;
  readonly nUniqueSuperKpoints: number;
  readonly nScfKpoints: number;
  readonly totalKpoints: number;
  readonly uniqueSuperKpoints: readonly ExplicitKpointEntry[];
  readonly primToUniqueSuperIndex: Int32Array;
  readonly sampledPath: SampledPrimitiveKPath;
}

export interface ParsedExplicitKpoints {
  readonly comment: string;
  readonly metadata: UnfoldingKpointsMetadata | null;
  readonly coordMode: 'Reciprocal' | 'Cartesian';
  readonly entries: readonly ExplicitKpointEntry[];
  /** Index of the first zero-weight k-point entry, or -1 if all entries have nonzero weight. */
  readonly zeroWeightStartIndex: number;
}

export type BravaisPresetId =
  | 'cubic-p'
  | 'cubic-f'
  | 'cubic-i'
  | 'tetragonal-p'
  | 'orthorhombic-p'
  | 'hexagonal'
  | 'trigonal-r';

export interface BravaisPathPreset {
  readonly id: BravaisPresetId;
  readonly name: string;
  readonly symbol: string;
  readonly vertices: readonly UnfoldingKPathVertex[];
  readonly recommendedPointsPerSegment: number;
}

export interface BravaisDetectionResult {
  readonly presetId: BravaisPresetId;
  readonly preset: BravaisPathPreset;
  readonly confidence: 'exact' | 'fallback';
  readonly latticeParams: {
    readonly a: number;
    readonly b: number;
    readonly c: number;
    readonly alpha: number;
    readonly beta: number;
    readonly gamma: number;
  };
}
