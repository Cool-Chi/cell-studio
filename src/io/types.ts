/**
 * Pure TypeScript data types for the M5 multi-format I/O and project archive layer.
 *
 * Architecture invariant: zero Three.js, React, DOM, WASM, or Node.js dependencies;
 * depends exclusively on `../core` and `../viewer` types.
 */
import type { StructureState, Vec3 } from '../core';
import type { ProjectionMode, VectorFieldData, ViewerSettings } from '../viewer';

export type ImportFormat = 'poscar' | 'cif' | 'xyz' | 'project';

export type IoWarningCode =
  | 'CIF_MISSING_SYMOPS_ASSUMED_P1'
  | 'CIF_PARTIAL_OCCUPANCY'
  | 'CIF_DUPLICATE_SITE_MERGED'
  | 'CIF_MULTIPLE_DATA_BLOCKS'
  | 'XYZ_GENERATED_BBOX'
  | 'XYZ_MULTIFRAME_FIRST_ONLY'
  | 'XYZ_LEFT_HANDED_LATTICE'
  | 'ARCHIVE_UNKNOWN_FIELDS_IGNORED';

export interface IoWarning {
  readonly code: IoWarningCode;
  readonly message: string;
}

export interface StructureImportMetadata {
  readonly dataBlockName?: string;
  readonly spaceGroupHint?: string;
  readonly totalFrames?: number;
}

export interface StructureImportResult {
  readonly format: Exclude<ImportFormat, 'project'>;
  readonly structure: StructureState;
  readonly warnings: readonly IoWarning[];
  readonly metadata?: StructureImportMetadata;
}

export interface XyzParseOptions {
  /** Single-side vacuum padding (Å) for non-periodic XYZ bounding box (default 5.0). */
  readonly vacuumPadding?: number;
  /** Minimum bounding-box edge length (Å) for non-periodic XYZ (default 10.0). */
  readonly minBoxEdge?: number;
}

export interface XyzExportOptions {
  /** Write Extended XYZ header with Lattice and Properties (default true). */
  readonly extended?: boolean;
  /** Decimal precision for coordinates and lattice values (default 8). */
  readonly precision?: number;
  /** Optional custom comment line (plain XYZ) or trailing comment (Extended XYZ). */
  readonly comment?: string;
}

export interface CifExportOptions {
  /** CIF data block identifier after `data_` (default 'cellstudio_structure'). */
  readonly dataBlockName?: string;
  /** Decimal precision for cell parameters and fractional coordinates (default 8). */
  readonly precision?: number;
}

export interface CameraSnapshotState {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly up: Vec3;
  readonly projection: ProjectionMode;
  readonly orthoHalfHeight: number;
  readonly fov: number;
}

export interface ProjectArchiveV1 {
  readonly schemaVersion: 1;
  readonly appName: 'CellStudio';
  readonly savedAt: string;
  readonly sourceLabel: string;
  readonly structure: {
    readonly base: StructureState;
    readonly current: StructureState;
  };
  readonly viewerSettings: ViewerSettings;
  readonly cameraState: CameraSnapshotState | null;
  readonly symmetry: {
    readonly symprec: number;
  };
  /** Optional M6 per-atom 3D vector field (degrades cleanly to null for M5 archives). */
  readonly vectorField?: VectorFieldData | null;
}

export interface ProjectArchiveDeserializeResult {
  readonly archive: ProjectArchiveV1;
  readonly warnings: readonly IoWarning[];
}
