/**
 * Structured binary cache codec for parsed VASP electronic structure results.
 *
 * Encodes and validates compact `BandStructureData`, `ProjectedBandData`, `DosData`,
 * and scalar `ResolvedFermiResult` records for direct IndexedDB structured cloning,
 * preserving native `Float64Array` / `Float32Array` buffers without JSON string bloat
 * and without modifying `src/analysis/`.
 *
 * Architecture invariant: zero React, Three.js, DOM, Node.js, or WASM dependencies.
 */
import type {
  BandStructureData,
  DosData,
  FermiSource,
  KPathTick,
  LorbitMode,
  OrbitalBasis,
  OrbitalShell,
  ProjectedBandData,
  ResolvedFermiResult,
  SpinMode,
} from '../analysis/electronic/types';
import type {
  GammaHalfAxis,
  UnfoldedBandData,
  UnfoldingDiagnostics,
  UnfoldingKPathVertex,
  UnfoldingKpointsMetadata,
  UnfoldingWarning,
  UnfoldingWarningCode,
  WavecarMode,
} from '../analysis/electronic/unfolding/types';

export const ELECTRONIC_CACHE_CODEC_VERSION = 1;

export interface ElectronicCacheInput {
  readonly band: BandStructureData | null;
  readonly projected: ProjectedBandData | null;
  readonly dos: DosData | null;
  readonly fermi: ResolvedFermiResult | null;
  readonly unfolded?: UnfoldedBandData | null;
  readonly unfoldingDiagnostics?: UnfoldingDiagnostics | null;
  readonly unfoldingKpointsMeta?: UnfoldingKpointsMetadata | null;
  readonly structureFormula?: string | null;
  readonly savedAt?: number;
}

export interface SerializedOrbitalBasis {
  readonly lorbit: LorbitMode;
  readonly hasFOrbitals: boolean;
  readonly labels: readonly string[];
  readonly shellOf: Readonly<Record<string, OrbitalShell>>;
}

export interface SerializedBandStructure {
  readonly spinMode: SpinMode;
  readonly nKpoints: number;
  readonly nBands: number;
  readonly nElectrons: number | null;
  readonly kPointsFrac: Float64Array;
  readonly kDistances: Float64Array;
  readonly segmentBreaks: readonly number[];
  readonly ticks: readonly KPathTick[];
  readonly energiesUp: Float64Array;
  readonly energiesDown: Float64Array | null;
  readonly occupationsUp: Float32Array | null;
  readonly occupationsDown: Float32Array | null;
  readonly reciprocalCorrected: boolean;
}

export interface SerializedProjectedBand {
  readonly spinMode: SpinMode;
  readonly nKpoints: number;
  readonly nBands: number;
  readonly speciesNames: readonly string[];
  readonly orbitalLabels: readonly string[];
  readonly orbitalBasis: SerializedOrbitalBasis;
  readonly weightsUp: Float32Array;
  readonly weightsDown: Float32Array | null;
}

export interface SerializedDos {
  readonly spinMode: SpinMode;
  readonly nGrid: number;
  readonly eFermi: number;
  readonly energies: Float64Array;
  readonly totalUp: Float32Array;
  readonly totalDown: Float32Array | null;
  readonly hasPartial: boolean;
  readonly speciesNames: readonly string[];
  readonly orbitalLabels: readonly string[];
  readonly orbitalBasis: SerializedOrbitalBasis | null;
  readonly partialUp: Float32Array | null;
  readonly partialDown: Float32Array | null;
  readonly warnings?: readonly string[];
  readonly partialTruncation?: {
    readonly parsedIonCount: number;
    readonly expectedIonCount: number;
  };
}

export interface SerializedFermiResult {
  readonly eFermi: number | null;
  readonly source: FermiSource | null;
  readonly sourceLabel: string | null;
  readonly nonScfWarning: boolean;
}

export interface SerializedUnfoldedBand {
  readonly spinMode: SpinMode;
  readonly isSpinorSoc: boolean;
  readonly isGammaOnly: boolean;
  readonly gammaHalfAxis?: GammaHalfAxis;
  readonly nPrimKpoints: number;
  readonly nSuperBands: number;
  readonly transformMatrix: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ];
  readonly kDistances: Float64Array;
  readonly kPointsPrimFrac: Float64Array;
  readonly segmentBreaks: readonly number[];
  readonly ticks: readonly KPathTick[];
  readonly primToSuperKIndex: Int32Array;
  readonly energiesUp: Float64Array;
  readonly energiesDown: Float64Array | null;
  readonly weightsUp: Float32Array;
  readonly weightsDown: Float32Array | null;
  readonly eFermiFromWavecar: number | null;
  readonly computedEnergyWindowRel: readonly [number, number] | null;
}

export interface SerializedElectronicCachePayload {
  readonly version: number;
  readonly savedAt: number;
  readonly band: SerializedBandStructure | null;
  readonly projected: SerializedProjectedBand | null;
  readonly dos: SerializedDos | null;
  readonly fermi: SerializedFermiResult | null;
  readonly unfolded?: SerializedUnfoldedBand | null;
  readonly unfoldingDiagnostics?: UnfoldingDiagnostics | null;
  readonly unfoldingKpointsMeta?: UnfoldingKpointsMetadata | null;
  readonly structureFormula?: string | null;
}

export interface DecodedElectronicCachePayload {
  readonly version: number;
  readonly savedAt: number;
  readonly band: BandStructureData | null;
  readonly projected: ProjectedBandData | null;
  readonly dos: DosData | null;
  readonly fermi: ResolvedFermiResult | null;
  readonly unfolded: UnfoldedBandData | null;
  readonly unfoldingDiagnostics?: UnfoldingDiagnostics | null;
  readonly unfoldingKpointsMeta?: UnfoldingKpointsMetadata | null;
  readonly structureFormula?: string | null;
}

const VALID_FERMI_SOURCES = new Set<FermiSource>([
  'sibling-doscar',
  'sibling-outcar',
  'local-doscar',
  'local-outcar',
  'vbm',
  'manual',
]);

const VALID_ORBITAL_SHELLS = new Set<OrbitalShell>(['s', 'p', 'd', 'f', 'tot']);

const VALID_WAVECAR_MODES = new Set<WavecarMode>(['standard', 'gamma', 'soc']);

const VALID_UNFOLDING_WARNING_CODES = new Set<UnfoldingWarningCode>([
  'NON_INTEGER_SUPERCELL_MATRIX',
  'TIME_REVERSAL_KPOINT_MATCH',
  'MISSING_SUPERCELL_KPOINT',
  'FALLBACK_HSQDTM_USED',
  'SCF_OFFSET_OUT_OF_RANGE',
]);

/**
 * Construct a deterministic cache key for the `electronic_cache` IndexedDB store.
 */
export function buildElectronicCacheKey(groupId: string, signature: string): string {
  return `${groupId}::${signature}`;
}

export type UnfoldedTransformMatrixInput =
  | readonly [
      readonly [number, number, number],
      readonly [number, number, number],
      readonly [number, number, number],
    ]
  | readonly number[];

function normalizeMatrixNumber(value: number): string {
  if (!Number.isFinite(value)) return 'NaN';
  const cleaned = Object.is(value, -0) || Math.abs(value) === 0 ? 0 : value;
  return Number.isInteger(cleaned) ? String(cleaned) : cleaned.toFixed(6).replace(/\.?0+$/, '');
}

function serializeTransformMatrixKey(matrix: UnfoldedTransformMatrixInput): string {
  if (matrix.length === 3 && Array.isArray(matrix[0])) {
    const m = matrix as readonly [
      readonly [number, number, number],
      readonly [number, number, number],
      readonly [number, number, number],
    ];
    return [
      `${normalizeMatrixNumber(m[0][0])},${normalizeMatrixNumber(m[0][1])},${normalizeMatrixNumber(m[0][2])}`,
      `${normalizeMatrixNumber(m[1][0])},${normalizeMatrixNumber(m[1][1])},${normalizeMatrixNumber(m[1][2])}`,
      `${normalizeMatrixNumber(m[2][0])},${normalizeMatrixNumber(m[2][1])},${normalizeMatrixNumber(m[2][2])}`,
    ].join(';');
  }
  const flat = matrix as readonly number[];
  const rows: string[] = [];
  for (let r = 0; r < 3; r++) {
    rows.push(
      `${normalizeMatrixNumber(flat[r * 3] ?? NaN)},${normalizeMatrixNumber(flat[r * 3 + 1] ?? NaN)},${normalizeMatrixNumber(flat[r * 3 + 2] ?? NaN)}`,
    );
  }
  return rows.join(';');
}

export interface UnfoldedCacheKeyOptions {
  readonly referenceEFermi?: number | null;
  readonly gammaHalfAxis?: 'auto' | GammaHalfAxis;
  readonly scfKpointOffset?: number;
}

function normalizeFermiCacheKey(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'none';
  const rounded = Math.round(value * 10000) / 10000;
  const clean = Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
  return clean.toFixed(4);
}

function normalizeGammaAxisCacheKey(value: 'auto' | GammaHalfAxis | undefined): string {
  return value === 'x' || value === 'z' ? value : 'auto';
}

function normalizeScfOffsetCacheKey(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '0';
  return String(Math.trunc(value));
}

/**
 * Construct a deterministic `electronic_cache` key for compressed unfolded band weights.
 * Incorporates the base group key, 3x3 supercell transformation matrix, primitive k-path
 * hash, normalized `WAVECAR` path, energy window key, normalized reference Fermi level,
 * Gamma-only half-grid axis selection, and Hybrid/HSE06 SCF k-point offset.
 */
export function computeUnfoldedCacheKey(
  baseKey: string,
  transformMatrix: UnfoldedTransformMatrixInput,
  pathHash: string,
  wavecarPath: string,
  energyWindowKey: string,
  options?: UnfoldedCacheKeyOptions,
): string {
  const normalizedWavecarPath = wavecarPath.replace(/\\/g, '/').trim();
  const matrixKey = serializeTransformMatrixKey(transformMatrix);
  const fermiKey = normalizeFermiCacheKey(options?.referenceEFermi);
  const gammaKey = normalizeGammaAxisCacheKey(options?.gammaHalfAxis);
  const scfKey = normalizeScfOffsetCacheKey(options?.scfKpointOffset);
  return `${baseKey}::unfold::m=${matrixKey}::p=${pathHash.trim()}::w=${normalizedWavecarPath}::e=${energyWindowKey.trim()}::ef=${fermiKey}::g=${gammaKey}::scf=${scfKey}`;
}

function cloneFloat64(arr: Float64Array): Float64Array {
  return new Float64Array(arr);
}

function cloneFloat32(arr: Float32Array): Float32Array {
  return new Float32Array(arr);
}

function cloneInt32(arr: Int32Array): Int32Array {
  return new Int32Array(arr);
}

function cloneTransformMatrix(
  matrix: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ],
): readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
] {
  return [
    [matrix[0][0], matrix[0][1], matrix[0][2]],
    [matrix[1][0], matrix[1][1], matrix[1][2]],
    [matrix[2][0], matrix[2][1], matrix[2][2]],
  ];
}

function cloneUnfoldingDiagnostics(
  diag: UnfoldingDiagnostics,
): UnfoldingDiagnostics {
  return {
    warnings: diag.warnings.map((w) => ({
      code: w.code,
      message: w.message,
      ...(w.details ? { details: { ...w.details } } : {}),
    })),
    matchedKpoints: diag.matchedKpoints,
    missingKpoints: diag.missingKpoints,
    timeReversalKpoints: diag.timeReversalKpoints,
    wavecarMode: diag.wavecarMode,
    gammaHalfAxis: diag.gammaHalfAxis,
  };
}

function cloneUnfoldingKpointsMeta(
  meta: UnfoldingKpointsMetadata,
): UnfoldingKpointsMetadata {
  return {
    version: 1,
    transformMatrix: cloneTransformMatrix(meta.transformMatrix),
    pointsPerSegment: meta.pointsPerSegment,
    vertices: meta.vertices.map((v) => ({
      label: v.label,
      frac: [v.frac[0], v.frac[1], v.frac[2]],
      ...(v.breakBefore ? { breakBefore: true } : {}),
    })),
    ...(meta.scfCount !== undefined ? { scfCount: meta.scfCount } : {}),
  };
}

function cloneOrbitalBasis(basis: OrbitalBasis): SerializedOrbitalBasis {
  const shellOf: Record<string, OrbitalShell> = {};
  for (const [key, value] of Object.entries(basis.shellOf)) {
    shellOf[key] = value;
  }
  return {
    lorbit: basis.lorbit,
    hasFOrbitals: basis.hasFOrbitals,
    labels: [...basis.labels],
    shellOf,
  };
}

/**
 * Encode parsed electronic structure data into a compact, immutable structured-clone
 * payload preserving native `Float64Array` / `Float32Array` typed buffers.
 */
export function encodeElectronicCachePayload(
  input: ElectronicCacheInput,
): SerializedElectronicCachePayload {
  const savedAt =
    typeof input.savedAt === 'number' && Number.isFinite(input.savedAt)
      ? input.savedAt
      : Date.now();

  const band: SerializedBandStructure | null = input.band
    ? {
        spinMode: input.band.spinMode,
        nKpoints: input.band.nKpoints,
        nBands: input.band.nBands,
        nElectrons: input.band.nElectrons,
        kPointsFrac: cloneFloat64(input.band.kPointsFrac),
        kDistances: cloneFloat64(input.band.kDistances),
        segmentBreaks: [...input.band.segmentBreaks],
        ticks: input.band.ticks.map((tick) => ({
          kDist: tick.kDist,
          label: tick.label,
          isDiscontinuity: tick.isDiscontinuity,
        })),
        energiesUp: cloneFloat64(input.band.energiesUp),
        energiesDown: input.band.energiesDown ? cloneFloat64(input.band.energiesDown) : null,
        occupationsUp: input.band.occupationsUp ? cloneFloat32(input.band.occupationsUp) : null,
        occupationsDown: input.band.occupationsDown
          ? cloneFloat32(input.band.occupationsDown)
          : null,
        reciprocalCorrected: input.band.reciprocalCorrected,
      }
    : null;

  const projected: SerializedProjectedBand | null = input.projected
    ? {
        spinMode: input.projected.spinMode,
        nKpoints: input.projected.nKpoints,
        nBands: input.projected.nBands,
        speciesNames: [...input.projected.speciesNames],
        orbitalLabels: [...input.projected.orbitalLabels],
        orbitalBasis: cloneOrbitalBasis(input.projected.orbitalBasis),
        weightsUp: cloneFloat32(input.projected.weightsUp),
        weightsDown: input.projected.weightsDown
          ? cloneFloat32(input.projected.weightsDown)
          : null,
      }
    : null;

  const dos: SerializedDos | null = input.dos
    ? {
        spinMode: input.dos.spinMode,
        nGrid: input.dos.nGrid,
        eFermi: input.dos.eFermi,
        energies: cloneFloat64(input.dos.energies),
        totalUp: cloneFloat32(input.dos.totalUp),
        totalDown: input.dos.totalDown ? cloneFloat32(input.dos.totalDown) : null,
        hasPartial: input.dos.hasPartial,
        speciesNames: [...input.dos.speciesNames],
        orbitalLabels: [...input.dos.orbitalLabels],
        orbitalBasis: input.dos.orbitalBasis ? cloneOrbitalBasis(input.dos.orbitalBasis) : null,
        partialUp: input.dos.partialUp ? cloneFloat32(input.dos.partialUp) : null,
        partialDown: input.dos.partialDown ? cloneFloat32(input.dos.partialDown) : null,
        ...(input.dos.warnings && input.dos.warnings.length > 0
          ? { warnings: [...input.dos.warnings] }
          : {}),
        ...(input.dos.partialTruncation
          ? {
              partialTruncation: {
                parsedIonCount: input.dos.partialTruncation.parsedIonCount,
                expectedIonCount: input.dos.partialTruncation.expectedIonCount,
              },
            }
          : {}),
      }
    : null;

  const fermi: SerializedFermiResult | null = input.fermi
    ? {
        eFermi:
          typeof input.fermi.eFermi === 'number' && Number.isFinite(input.fermi.eFermi)
            ? input.fermi.eFermi
            : null,
        source: input.fermi.source,
        sourceLabel: input.fermi.sourceLabel,
        nonScfWarning: Boolean(input.fermi.nonScfWarning),
      }
    : null;

  const unfolded: SerializedUnfoldedBand | null | undefined =
    input.unfolded === undefined
      ? undefined
      : input.unfolded === null
        ? null
        : {
            spinMode: input.unfolded.spinMode,
            isSpinorSoc: Boolean(input.unfolded.isSpinorSoc),
            isGammaOnly: Boolean(input.unfolded.isGammaOnly),
            ...(input.unfolded.gammaHalfAxis !== undefined
              ? { gammaHalfAxis: input.unfolded.gammaHalfAxis }
              : {}),
            nPrimKpoints: input.unfolded.nPrimKpoints,
            nSuperBands: input.unfolded.nSuperBands,
            transformMatrix: cloneTransformMatrix(input.unfolded.transformMatrix),
            kDistances: cloneFloat64(input.unfolded.kDistances),
            kPointsPrimFrac: cloneFloat64(input.unfolded.kPointsPrimFrac),
            segmentBreaks: [...input.unfolded.segmentBreaks],
            ticks: input.unfolded.ticks.map((tick) => ({
              kDist: tick.kDist,
              label: tick.label,
              isDiscontinuity: tick.isDiscontinuity,
            })),
            primToSuperKIndex: cloneInt32(input.unfolded.primToSuperKIndex),
            energiesUp: cloneFloat64(input.unfolded.energiesUp),
            energiesDown: input.unfolded.energiesDown
              ? cloneFloat64(input.unfolded.energiesDown)
              : null,
            weightsUp: cloneFloat32(input.unfolded.weightsUp),
            weightsDown: input.unfolded.weightsDown
              ? cloneFloat32(input.unfolded.weightsDown)
              : null,
            eFermiFromWavecar:
              typeof input.unfolded.eFermiFromWavecar === 'number' &&
              Number.isFinite(input.unfolded.eFermiFromWavecar)
                ? input.unfolded.eFermiFromWavecar
                : null,
            computedEnergyWindowRel: input.unfolded.computedEnergyWindowRel
              ? [
                  input.unfolded.computedEnergyWindowRel[0],
                  input.unfolded.computedEnergyWindowRel[1],
                ]
              : null,
          };

  const unfoldingDiagnostics: UnfoldingDiagnostics | null | undefined =
    input.unfoldingDiagnostics === undefined
      ? undefined
      : input.unfoldingDiagnostics === null
        ? null
        : cloneUnfoldingDiagnostics(input.unfoldingDiagnostics);

  const unfoldingKpointsMeta: UnfoldingKpointsMetadata | null | undefined =
    input.unfoldingKpointsMeta === undefined
      ? undefined
      : input.unfoldingKpointsMeta === null
        ? null
        : cloneUnfoldingKpointsMeta(input.unfoldingKpointsMeta);

  const structureFormula =
    typeof input.structureFormula === 'string' && input.structureFormula.trim().length > 0
      ? input.structureFormula.trim()
      : input.structureFormula === null
        ? null
        : undefined;

  return {
    version: ELECTRONIC_CACHE_CODEC_VERSION,
    savedAt,
    band,
    projected,
    dos,
    fermi,
    ...(unfolded !== undefined ? { unfolded } : {}),
    ...(unfoldingDiagnostics !== undefined ? { unfoldingDiagnostics } : {}),
    ...(unfoldingKpointsMeta !== undefined ? { unfoldingKpointsMeta } : {}),
    ...(structureFormula !== undefined ? { structureFormula } : {}),
  };
}

function estimateStringArrayBytes(strings: readonly string[]): number {
  let total = 32;
  for (const s of strings) {
    total += 16 + s.length * 2;
  }
  return total;
}

function estimateOrbitalBasisBytes(basis: OrbitalBasis | null): number {
  if (!basis) return 0;
  let total = 64 + estimateStringArrayBytes(basis.labels);
  for (const [k, v] of Object.entries(basis.shellOf)) {
    total += 16 + (k.length + v.length) * 2;
  }
  return total;
}

/**
 * Estimate the approximate storage footprint in bytes of an encoded or raw
 * electronic structure cache payload for quota and LRU eviction accounting.
 */
export function estimateElectronicCacheBytes(
  payload: SerializedElectronicCachePayload | ElectronicCacheInput,
): number {
  let bytes = 256;

  if (payload.band) {
    bytes += 128;
    bytes += payload.band.kPointsFrac.byteLength;
    bytes += payload.band.kDistances.byteLength;
    bytes += payload.band.energiesUp.byteLength;
    bytes += payload.band.energiesDown?.byteLength ?? 0;
    bytes += payload.band.occupationsUp?.byteLength ?? 0;
    bytes += payload.band.occupationsDown?.byteLength ?? 0;
    bytes += payload.band.segmentBreaks.length * 8;
    for (const tick of payload.band.ticks) {
      bytes += 32 + tick.label.length * 2;
    }
  }

  if (payload.projected) {
    bytes += 128;
    bytes += payload.projected.weightsUp.byteLength;
    bytes += payload.projected.weightsDown?.byteLength ?? 0;
    bytes += estimateStringArrayBytes(payload.projected.speciesNames);
    bytes += estimateStringArrayBytes(payload.projected.orbitalLabels);
    bytes += estimateOrbitalBasisBytes(payload.projected.orbitalBasis);
  }

  if (payload.dos) {
    bytes += 128;
    bytes += payload.dos.energies.byteLength;
    bytes += payload.dos.totalUp.byteLength;
    bytes += payload.dos.totalDown?.byteLength ?? 0;
    bytes += payload.dos.partialUp?.byteLength ?? 0;
    bytes += payload.dos.partialDown?.byteLength ?? 0;
    bytes += estimateStringArrayBytes(payload.dos.speciesNames);
    bytes += estimateStringArrayBytes(payload.dos.orbitalLabels);
    bytes += estimateOrbitalBasisBytes(payload.dos.orbitalBasis);
  }

  if (payload.fermi) {
    bytes += 64 + (payload.fermi.sourceLabel?.length ?? 0) * 2;
  }

  if (payload.unfolded) {
    bytes += 192;
    bytes += payload.unfolded.kDistances.byteLength;
    bytes += payload.unfolded.kPointsPrimFrac.byteLength;
    bytes += payload.unfolded.primToSuperKIndex.byteLength;
    bytes += payload.unfolded.energiesUp.byteLength;
    bytes += payload.unfolded.energiesDown?.byteLength ?? 0;
    bytes += payload.unfolded.weightsUp.byteLength;
    bytes += payload.unfolded.weightsDown?.byteLength ?? 0;
    bytes += payload.unfolded.segmentBreaks.length * 8;
    for (const tick of payload.unfolded.ticks) {
      bytes += 32 + tick.label.length * 2;
    }
  }

  if (payload.unfoldingDiagnostics) {
    bytes += 96;
    for (const warning of payload.unfoldingDiagnostics.warnings) {
      bytes += 48 + warning.code.length * 2 + warning.message.length * 2;
      if (warning.details) {
        for (const [k, v] of Object.entries(warning.details)) {
          bytes += 16 + k.length * 2 + String(v).length * 2;
        }
      }
    }
  }

  if (payload.unfoldingKpointsMeta) {
    bytes += 128;
    for (const vertex of payload.unfoldingKpointsMeta.vertices) {
      bytes += 48 + vertex.label.length * 2;
    }
  }

  if (typeof payload.structureFormula === 'string') {
    bytes += 16 + payload.structureFormula.length * 2;
  }

  return Math.max(256, Math.ceil(bytes));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSpinMode(value: unknown): value is SpinMode {
  return value === 1 || value === 2;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function toFloat64Array(value: unknown, expectedLength: number): Float64Array | null {
  if (value instanceof Float64Array) {
    return value.length === expectedLength ? new Float64Array(value) : null;
  }
  if (
    ArrayBuffer.isView(value) &&
    Object.prototype.toString.call(value) === '[object Float64Array]'
  ) {
    const view = new Float64Array(
      value.buffer,
      value.byteOffset,
      value.byteLength / Float64Array.BYTES_PER_ELEMENT,
    );
    return view.length === expectedLength ? new Float64Array(view) : null;
  }
  return null;
}

function toFloat32Array(value: unknown, expectedLength: number): Float32Array | null {
  if (value instanceof Float32Array) {
    return value.length === expectedLength ? new Float32Array(value) : null;
  }
  if (
    ArrayBuffer.isView(value) &&
    Object.prototype.toString.call(value) === '[object Float32Array]'
  ) {
    const view = new Float32Array(
      value.buffer,
      value.byteOffset,
      value.byteLength / Float32Array.BYTES_PER_ELEMENT,
    );
    return view.length === expectedLength ? new Float32Array(view) : null;
  }
  return null;
}

function toInt32Array(value: unknown, expectedLength: number): Int32Array | null {
  if (value instanceof Int32Array) {
    return value.length === expectedLength ? new Int32Array(value) : null;
  }
  if (
    ArrayBuffer.isView(value) &&
    Object.prototype.toString.call(value) === '[object Int32Array]'
  ) {
    const view = new Int32Array(
      value.buffer,
      value.byteOffset,
      value.byteLength / Int32Array.BYTES_PER_ELEMENT,
    );
    return view.length === expectedLength ? new Int32Array(view) : null;
  }
  return null;
}

function decodeStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    result.push(item);
  }
  return result;
}

function decodeOrbitalBasis(value: unknown): OrbitalBasis | null {
  if (!isRecord(value)) return null;
  const lorbit = value.lorbit;
  if (lorbit !== 10 && lorbit !== 11) return null;
  if (typeof value.hasFOrbitals !== 'boolean') return null;
  const labels = decodeStringArray(value.labels);
  if (!labels) return null;
  if (!isRecord(value.shellOf)) return null;
  const shellOf: Record<string, OrbitalShell> = {};
  for (const [key, shell] of Object.entries(value.shellOf)) {
    if (typeof shell !== 'string' || !VALID_ORBITAL_SHELLS.has(shell as OrbitalShell)) {
      return null;
    }
    shellOf[key] = shell as OrbitalShell;
  }
  return {
    lorbit,
    hasFOrbitals: value.hasFOrbitals,
    labels,
    shellOf,
  };
}

function decodeBand(raw: unknown): BandStructureData | null {
  if (!isRecord(raw)) return null;
  if (!isSpinMode(raw.spinMode)) return null;
  if (!isNonNegativeInt(raw.nKpoints) || !isNonNegativeInt(raw.nBands)) return null;
  if (
    raw.nElectrons !== null &&
    (typeof raw.nElectrons !== 'number' || !Number.isFinite(raw.nElectrons))
  ) {
    return null;
  }
  if (typeof raw.reciprocalCorrected !== 'boolean') return null;

  const totalSlots = raw.nKpoints * raw.nBands;
  const kPointsFrac = toFloat64Array(raw.kPointsFrac, raw.nKpoints * 3);
  const kDistances = toFloat64Array(raw.kDistances, raw.nKpoints);
  const energiesUp = toFloat64Array(raw.energiesUp, totalSlots);
  if (!kPointsFrac || !kDistances || !energiesUp) return null;

  const energiesDown =
    raw.energiesDown === null ? null : toFloat64Array(raw.energiesDown, totalSlots);
  if (raw.energiesDown !== null && !energiesDown) return null;

  const occupationsUp =
    raw.occupationsUp === null ? null : toFloat32Array(raw.occupationsUp, totalSlots);
  if (raw.occupationsUp !== null && !occupationsUp) return null;

  const occupationsDown =
    raw.occupationsDown === null ? null : toFloat32Array(raw.occupationsDown, totalSlots);
  if (raw.occupationsDown !== null && !occupationsDown) return null;

  if (!Array.isArray(raw.segmentBreaks)) return null;
  const segmentBreaks: number[] = [];
  for (const item of raw.segmentBreaks) {
    if (!isNonNegativeInt(item)) return null;
    segmentBreaks.push(item);
  }

  if (!Array.isArray(raw.ticks)) return null;
  const ticks: KPathTick[] = [];
  for (const item of raw.ticks) {
    if (!isRecord(item)) return null;
    if (
      typeof item.kDist !== 'number' ||
      !Number.isFinite(item.kDist) ||
      typeof item.label !== 'string' ||
      typeof item.isDiscontinuity !== 'boolean'
    ) {
      return null;
    }
    ticks.push({
      kDist: item.kDist,
      label: item.label,
      isDiscontinuity: item.isDiscontinuity,
    });
  }

  return {
    spinMode: raw.spinMode,
    nKpoints: raw.nKpoints,
    nBands: raw.nBands,
    nElectrons: raw.nElectrons,
    kPointsFrac,
    kDistances,
    segmentBreaks,
    ticks,
    energiesUp,
    energiesDown,
    occupationsUp,
    occupationsDown,
    reciprocalCorrected: raw.reciprocalCorrected,
  };
}

function decodeProjected(raw: unknown): ProjectedBandData | null {
  if (!isRecord(raw)) return null;
  if (!isSpinMode(raw.spinMode)) return null;
  if (!isNonNegativeInt(raw.nKpoints) || !isNonNegativeInt(raw.nBands)) return null;

  const speciesNames = decodeStringArray(raw.speciesNames);
  const orbitalLabels = decodeStringArray(raw.orbitalLabels);
  const orbitalBasis = decodeOrbitalBasis(raw.orbitalBasis);
  if (!speciesNames || !orbitalLabels || !orbitalBasis) return null;

  const expectedLength =
    speciesNames.length * orbitalLabels.length * raw.nKpoints * raw.nBands;
  const weightsUp = toFloat32Array(raw.weightsUp, expectedLength);
  if (!weightsUp) return null;

  const weightsDown =
    raw.weightsDown === null ? null : toFloat32Array(raw.weightsDown, expectedLength);
  if (raw.weightsDown !== null && !weightsDown) return null;

  return {
    spinMode: raw.spinMode,
    nKpoints: raw.nKpoints,
    nBands: raw.nBands,
    speciesNames,
    orbitalLabels,
    orbitalBasis,
    weightsUp,
    weightsDown,
  };
}

function decodeDos(raw: unknown): DosData | null {
  if (!isRecord(raw)) return null;
  if (!isSpinMode(raw.spinMode)) return null;
  if (!isNonNegativeInt(raw.nGrid)) return null;
  if (typeof raw.eFermi !== 'number' || !Number.isFinite(raw.eFermi)) return null;
  if (typeof raw.hasPartial !== 'boolean') return null;

  const speciesNames = decodeStringArray(raw.speciesNames);
  const orbitalLabels = decodeStringArray(raw.orbitalLabels);
  if (!speciesNames || !orbitalLabels) return null;

  const orbitalBasis =
    raw.orbitalBasis === null ? null : decodeOrbitalBasis(raw.orbitalBasis);
  if (raw.orbitalBasis !== null && !orbitalBasis) return null;

  const energies = toFloat64Array(raw.energies, raw.nGrid);
  const totalUp = toFloat32Array(raw.totalUp, raw.nGrid);
  if (!energies || !totalUp) return null;

  const totalDown =
    raw.totalDown === null ? null : toFloat32Array(raw.totalDown, raw.nGrid);
  if (raw.totalDown !== null && !totalDown) return null;

  const partialLen = speciesNames.length * orbitalLabels.length * raw.nGrid;
  const partialUp =
    raw.partialUp === null ? null : toFloat32Array(raw.partialUp, partialLen);
  if (raw.partialUp !== null && !partialUp) return null;

  const partialDown =
    raw.partialDown === null ? null : toFloat32Array(raw.partialDown, partialLen);
  if (raw.partialDown !== null && !partialDown) return null;

  const warnings =
    raw.warnings !== undefined ? decodeStringArray(raw.warnings) : null;
  const rawTrunc = raw.partialTruncation;
  const partialTruncation =
    isRecord(rawTrunc) &&
    isNonNegativeInt(rawTrunc.parsedIonCount) &&
    isNonNegativeInt(rawTrunc.expectedIonCount)
      ? {
          parsedIonCount: rawTrunc.parsedIonCount,
          expectedIonCount: rawTrunc.expectedIonCount,
        }
      : undefined;

  return {
    spinMode: raw.spinMode,
    nGrid: raw.nGrid,
    eFermi: raw.eFermi,
    energies,
    totalUp,
    totalDown,
    hasPartial: raw.hasPartial,
    speciesNames,
    orbitalLabels,
    orbitalBasis,
    partialUp,
    partialDown,
    ...(warnings && warnings.length > 0 ? { warnings } : {}),
    ...(partialTruncation ? { partialTruncation } : {}),
  };
}

function decodeFermi(raw: unknown): ResolvedFermiResult | null {
  if (!isRecord(raw)) return null;
  if (
    raw.eFermi !== null &&
    (typeof raw.eFermi !== 'number' || !Number.isFinite(raw.eFermi))
  ) {
    return null;
  }
  if (
    raw.source !== null &&
    (typeof raw.source !== 'string' || !VALID_FERMI_SOURCES.has(raw.source as FermiSource))
  ) {
    return null;
  }
  if (raw.sourceLabel !== null && typeof raw.sourceLabel !== 'string') return null;
  if (typeof raw.nonScfWarning !== 'boolean') return null;

  return {
    eFermi: raw.eFermi,
    source: raw.source as FermiSource | null,
    sourceLabel: raw.sourceLabel,
    nonScfWarning: raw.nonScfWarning,
  };
}

function decodeTransformMatrix(
  raw: unknown,
):
  | readonly [
      readonly [number, number, number],
      readonly [number, number, number],
      readonly [number, number, number],
    ]
  | null {
  if (!Array.isArray(raw) || raw.length !== 3) return null;
  const rows: [number, number, number][] = [];
  for (let r = 0; r < 3; r++) {
    const row = raw[r];
    if (!Array.isArray(row) || row.length !== 3) return null;
    const a = row[0];
    const b = row[1];
    const c = row[2];
    if (
      typeof a !== 'number' ||
      !Number.isFinite(a) ||
      typeof b !== 'number' ||
      !Number.isFinite(b) ||
      typeof c !== 'number' ||
      !Number.isFinite(c)
    ) {
      return null;
    }
    rows.push([a, b, c]);
  }
  return [rows[0]!, rows[1]!, rows[2]!];
}

function decodeUnfolded(raw: unknown): UnfoldedBandData | null {
  if (!isRecord(raw)) return null;
  if (!isSpinMode(raw.spinMode)) return null;
  if (typeof raw.isSpinorSoc !== 'boolean') return null;
  if (typeof raw.isGammaOnly !== 'boolean') return null;
  if (
    raw.gammaHalfAxis !== undefined &&
    raw.gammaHalfAxis !== 'x' &&
    raw.gammaHalfAxis !== 'z'
  ) {
    return null;
  }
  if (!isNonNegativeInt(raw.nPrimKpoints) || !isNonNegativeInt(raw.nSuperBands)) {
    return null;
  }

  const transformMatrix = decodeTransformMatrix(raw.transformMatrix);
  if (!transformMatrix) return null;

  const totalSlots = raw.nPrimKpoints * raw.nSuperBands;
  const kDistances = toFloat64Array(raw.kDistances, raw.nPrimKpoints);
  const kPointsPrimFrac = toFloat64Array(raw.kPointsPrimFrac, raw.nPrimKpoints * 3);
  const primToSuperKIndex = toInt32Array(raw.primToSuperKIndex, raw.nPrimKpoints);
  const energiesUp = toFloat64Array(raw.energiesUp, totalSlots);
  const weightsUp = toFloat32Array(raw.weightsUp, totalSlots);
  if (!kDistances || !kPointsPrimFrac || !primToSuperKIndex || !energiesUp || !weightsUp) {
    return null;
  }

  const energiesDown =
    raw.energiesDown === null ? null : toFloat64Array(raw.energiesDown, totalSlots);
  if (raw.energiesDown !== null && !energiesDown) return null;

  const weightsDown =
    raw.weightsDown === null ? null : toFloat32Array(raw.weightsDown, totalSlots);
  if (raw.weightsDown !== null && !weightsDown) return null;

  if (raw.spinMode === 2 && (!energiesDown || !weightsDown)) return null;
  if (raw.spinMode === 1 && (energiesDown !== null || weightsDown !== null)) return null;

  if (!Array.isArray(raw.segmentBreaks)) return null;
  const segmentBreaks: number[] = [];
  for (const item of raw.segmentBreaks) {
    if (!isNonNegativeInt(item)) return null;
    segmentBreaks.push(item);
  }

  if (!Array.isArray(raw.ticks)) return null;
  const ticks: KPathTick[] = [];
  for (const item of raw.ticks) {
    if (!isRecord(item)) return null;
    if (
      typeof item.kDist !== 'number' ||
      !Number.isFinite(item.kDist) ||
      typeof item.label !== 'string' ||
      typeof item.isDiscontinuity !== 'boolean'
    ) {
      return null;
    }
    ticks.push({
      kDist: item.kDist,
      label: item.label,
      isDiscontinuity: item.isDiscontinuity,
    });
  }

  if (
    raw.eFermiFromWavecar !== null &&
    (typeof raw.eFermiFromWavecar !== 'number' || !Number.isFinite(raw.eFermiFromWavecar))
  ) {
    return null;
  }

  let computedEnergyWindowRel: readonly [number, number] | null = null;
  if (raw.computedEnergyWindowRel !== null) {
    if (
      !Array.isArray(raw.computedEnergyWindowRel) ||
      raw.computedEnergyWindowRel.length !== 2 ||
      typeof raw.computedEnergyWindowRel[0] !== 'number' ||
      !Number.isFinite(raw.computedEnergyWindowRel[0]) ||
      typeof raw.computedEnergyWindowRel[1] !== 'number' ||
      !Number.isFinite(raw.computedEnergyWindowRel[1]) ||
      raw.computedEnergyWindowRel[0] > raw.computedEnergyWindowRel[1]
    ) {
      return null;
    }
    computedEnergyWindowRel = [
      raw.computedEnergyWindowRel[0],
      raw.computedEnergyWindowRel[1],
    ];
  }

  return {
    spinMode: raw.spinMode,
    isSpinorSoc: raw.isSpinorSoc,
    isGammaOnly: raw.isGammaOnly,
    ...(raw.gammaHalfAxis !== undefined ? { gammaHalfAxis: raw.gammaHalfAxis } : {}),
    nPrimKpoints: raw.nPrimKpoints,
    nSuperBands: raw.nSuperBands,
    transformMatrix,
    kDistances,
    kPointsPrimFrac,
    segmentBreaks,
    ticks,
    primToSuperKIndex,
    energiesUp,
    energiesDown,
    weightsUp,
    weightsDown,
    eFermiFromWavecar: raw.eFermiFromWavecar,
    computedEnergyWindowRel,
  };
}

function decodeUnfoldingDiagnostics(raw: unknown): UnfoldingDiagnostics | null {
  if (!isRecord(raw)) return null;
  if (!Array.isArray(raw.warnings)) return null;
  const warnings: UnfoldingWarning[] = [];
  for (const item of raw.warnings) {
    if (!isRecord(item)) return null;
    if (
      typeof item.code !== 'string' ||
      !VALID_UNFOLDING_WARNING_CODES.has(item.code as UnfoldingWarningCode) ||
      typeof item.message !== 'string'
    ) {
      return null;
    }
    let details: Record<string, number | string> | undefined;
    if (item.details !== undefined) {
      if (!isRecord(item.details)) return null;
      details = {};
      for (const [k, v] of Object.entries(item.details)) {
        if (typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))) {
          details[k] = v;
        } else {
          return null;
        }
      }
    }
    warnings.push({
      code: item.code as UnfoldingWarningCode,
      message: item.message,
      ...(details ? { details } : {}),
    });
  }

  if (
    !isNonNegativeInt(raw.matchedKpoints) ||
    !isNonNegativeInt(raw.missingKpoints) ||
    !isNonNegativeInt(raw.timeReversalKpoints)
  ) {
    return null;
  }
  if (
    typeof raw.wavecarMode !== 'string' ||
    !VALID_WAVECAR_MODES.has(raw.wavecarMode as WavecarMode)
  ) {
    return null;
  }
  if (
    raw.gammaHalfAxis !== undefined &&
    raw.gammaHalfAxis !== 'x' &&
    raw.gammaHalfAxis !== 'z'
  ) {
    return null;
  }

  return {
    warnings,
    matchedKpoints: raw.matchedKpoints,
    missingKpoints: raw.missingKpoints,
    timeReversalKpoints: raw.timeReversalKpoints,
    wavecarMode: raw.wavecarMode as WavecarMode,
    gammaHalfAxis: raw.gammaHalfAxis,
  };
}

function decodeUnfoldingKpointsMeta(raw: unknown): UnfoldingKpointsMetadata | null {
  if (!isRecord(raw)) return null;
  if (raw.version !== 1) return null;
  const transformMatrix = decodeTransformMatrix(raw.transformMatrix);
  if (!transformMatrix) return null;
  if (
    typeof raw.pointsPerSegment !== 'number' ||
    !Number.isInteger(raw.pointsPerSegment) ||
    raw.pointsPerSegment < 1
  ) {
    return null;
  }
  if (!Array.isArray(raw.vertices) || raw.vertices.length < 2) return null;
  const vertices: UnfoldingKPathVertex[] = [];
  for (const item of raw.vertices) {
    if (!isRecord(item)) return null;
    if (typeof item.label !== 'string') return null;
    if (!Array.isArray(item.frac) || item.frac.length !== 3) return null;
    const fx = item.frac[0];
    const fy = item.frac[1];
    const fz = item.frac[2];
    if (
      typeof fx !== 'number' ||
      !Number.isFinite(fx) ||
      typeof fy !== 'number' ||
      !Number.isFinite(fy) ||
      typeof fz !== 'number' ||
      !Number.isFinite(fz)
    ) {
      return null;
    }
    if (item.breakBefore !== undefined && typeof item.breakBefore !== 'boolean') {
      return null;
    }
    vertices.push({
      label: item.label,
      frac: [fx, fy, fz],
      ...(item.breakBefore ? { breakBefore: true } : {}),
    });
  }
  if (raw.scfCount !== undefined && !isNonNegativeInt(raw.scfCount)) {
    return null;
  }

  return {
    version: 1,
    transformMatrix,
    pointsPerSegment: raw.pointsPerSegment,
    vertices,
    ...(raw.scfCount !== undefined ? { scfCount: raw.scfCount } : {}),
  };
}

/**
 * Validate and decode a persisted electronic cache payload back into immutable
 * typed domain objects. Returns `null` if the payload is corrupted or incompatible.
 * Backward compatible with v1 records omitting `unfolded`, `unfoldingDiagnostics`,
 * or `unfoldingKpointsMeta`.
 */
export function decodeElectronicCachePayload(
  raw: unknown,
): DecodedElectronicCachePayload | null {
  if (!isRecord(raw)) return null;
  if (raw.version !== ELECTRONIC_CACHE_CODEC_VERSION) return null;
  if (typeof raw.savedAt !== 'number' || !Number.isFinite(raw.savedAt)) return null;

  const band = raw.band === null ? null : decodeBand(raw.band);
  if (raw.band !== null && !band) return null;

  const projected = raw.projected === null ? null : decodeProjected(raw.projected);
  if (raw.projected !== null && !projected) return null;

  const dos = raw.dos === null ? null : decodeDos(raw.dos);
  if (raw.dos !== null && !dos) return null;

  const fermi = raw.fermi === null ? null : decodeFermi(raw.fermi);
  if (raw.fermi !== null && !fermi) return null;

  const hasRawUnfolded = raw.unfolded !== undefined && raw.unfolded !== null;
  const unfolded = hasRawUnfolded ? decodeUnfolded(raw.unfolded) : null;
  if (hasRawUnfolded && !unfolded) return null;

  let unfoldingDiagnostics: UnfoldingDiagnostics | null | undefined;
  if (raw.unfoldingDiagnostics !== undefined) {
    if (raw.unfoldingDiagnostics === null) {
      unfoldingDiagnostics = null;
    } else {
      const decodedDiag = decodeUnfoldingDiagnostics(raw.unfoldingDiagnostics);
      if (!decodedDiag) return null;
      unfoldingDiagnostics = decodedDiag;
    }
  }

  let unfoldingKpointsMeta: UnfoldingKpointsMetadata | null | undefined;
  if (raw.unfoldingKpointsMeta !== undefined) {
    if (raw.unfoldingKpointsMeta === null) {
      unfoldingKpointsMeta = null;
    } else {
      const decodedMeta = decodeUnfoldingKpointsMeta(raw.unfoldingKpointsMeta);
      if (!decodedMeta) return null;
      unfoldingKpointsMeta = decodedMeta;
    }
  }

  if (
    raw.structureFormula !== undefined &&
    raw.structureFormula !== null &&
    typeof raw.structureFormula !== 'string'
  ) {
    return null;
  }
  const structureFormula =
    typeof raw.structureFormula === 'string'
      ? raw.structureFormula
      : raw.structureFormula === null
        ? null
        : undefined;

  return {
    version: raw.version,
    savedAt: raw.savedAt,
    band,
    projected,
    dos,
    fermi,
    unfolded,
    ...(unfoldingDiagnostics !== undefined ? { unfoldingDiagnostics } : {}),
    ...(unfoldingKpointsMeta !== undefined ? { unfoldingKpointsMeta } : {}),
    ...(structureFormula !== undefined ? { structureFormula } : {}),
  };
}
