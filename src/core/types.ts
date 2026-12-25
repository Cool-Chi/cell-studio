/**
 * Core immutable data structures for CellStudio.
 *
 * Conventions (see docs/ARCHITECTURE.md and docs/DECISIONS.md):
 * - Lattice matrix rows are the lattice vectors a1, a2, a3 (Å).
 * - r = f · A,  f = r · A⁻¹  (row-vector convention).
 */

export type Vec3 = readonly [number, number, number];
export type Mat3 = readonly [Vec3, Vec3, Vec3]; // Row vectors: [a1, a2, a3]

export interface SelectiveDynamicsFlags {
  readonly x: boolean;
  readonly y: boolean;
  readonly z: boolean;
}

export interface AtomSite {
  /** Stable unique identifier (deterministic: a1, a2, … / `${parentId}@n1,n2,n3`). */
  readonly id: string;
  /** Normalized element symbol (e.g. "Pb"); equals rawLabel when unknown (e.g. "X1"). */
  readonly element: string;
  /** Original label as found in the file (e.g. "Pb_d", "Cs_sv", "X1"). */
  readonly rawLabel: string;
  /** Fractional coordinates, preserved as-is (may lie outside [0, 1)). */
  readonly frac: Vec3;
  readonly selectiveDynamics?: SelectiveDynamicsFlags;
}

export interface ParseWarning {
  readonly code:
    | 'VASP4_NO_SPECIES'
    | 'LEFT_HANDED_LATTICE'
    | 'NON_CONSECUTIVE_SPECIES'
    | 'COMMENT_TRUNCATED'
    | 'NEGATIVE_VOLUME_SCALING'
    | 'VELOCITY_BLOCK_STRIPPED';
  readonly message: string;
}

export interface StructureState {
  /** POSCAR line 1 comment. */
  readonly comment: string;
  /** Actual lattice vectors after applying the scaling factor (Å). */
  readonly lattice: Mat3;
  /** Atoms in POSCAR order. */
  readonly atoms: readonly AtomSite[];
  readonly hasSelectiveDynamics: boolean;
  readonly originalCoordMode: 'Direct' | 'Cartesian';
  readonly warnings: readonly ParseWarning[];
  /**
   * Species block sequence (raw labels) as found in the source file.
   * Recorded by the parser and preserved by operations; used by the writer
   * to report `speciesOrderChanged`.
   */
  readonly sourceSpeciesOrder?: readonly string[];
}

export interface ExportOptions {
  /** Default 'Direct'. */
  readonly coordMode?: 'Direct' | 'Cartesian';
  /** Default true (merge identical labels into contiguous blocks). */
  readonly mergeSpecies?: boolean;
  /** Default 12 (allowed range 10–16). */
  readonly precision?: number;
  /** Default: state.hasSelectiveDynamics. */
  readonly includeSelectiveDynamics?: boolean;
  /** Label used for grouping and for the species line. Default 'rawLabel'. */
  readonly speciesLabel?: 'rawLabel' | 'element';
}

export interface ExportResult {
  /** Unix LF only, no BOM. */
  readonly content: string;
  readonly speciesOrder: readonly string[];
  readonly speciesCounts: readonly number[];
  /** True when the exported species block sequence differs from the source. */
  readonly speciesOrderChanged: boolean;
}

export interface NeighborResult {
  /** Index of the neighbor in `atoms` (may equal the center index for periodic self-images). */
  readonly index: number;
  readonly id: string;
  readonly element: string;
  /** Distance in Å. */
  readonly distance: number;
  /** Integer lattice shift: neighbor position = frac[index] + imageShift. */
  readonly imageShift: Vec3;
  /** r_neighbor − r_center (Å). */
  readonly deltaCart: Vec3;
}
