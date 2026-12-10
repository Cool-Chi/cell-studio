/**
 * Data types for the M4 crystal symmetry analysis and standardization layer.
 *
 * All `@spglib/moyo-wasm` details are isolated behind `SymmetryEngine`.
 */
import type { Mat3, StructureState, Vec3 } from '../core';

/** Maximum atom count for automatic symmetry analysis when opening the Symmetry tab. */
export const SYMMETRY_AUTO_ATOM_LIMIT = 500;

export type CrystalSystem =
  | 'Triclinic'
  | 'Monoclinic'
  | 'Orthorhombic'
  | 'Tetragonal'
  | 'Trigonal'
  | 'Hexagonal'
  | 'Cubic';

export interface WyckoffOrbit {
  /** Unique orbit identifier directly from `MoyoDataset.orbits[i]`. */
  readonly orbitId: number;
  /** Wyckoff letter (e.g. `"a"`, `"b"`, `"c"`). */
  readonly wyckoffLetter: string;
  /** Number of atoms in this orbit within the analyzed cell. */
  readonly multiplicity: number;
  /** Formatted display label `${multiplicity}${wyckoffLetter}` (e.g. `"1a"`, `"3c"`, `"4c"`). */
  readonly label: string;
  /** Site-symmetry symbol (e.g. `"m-3m"`, `"4/mmm"`, `".m."`). */
  readonly siteSymmetry: string;
  /** Normalized element symbol for atoms in this orbit. */
  readonly element: string;
  /** Raw VASP species label for representative atom in this orbit. */
  readonly rawLabel: string;
  /** 0-based indices into input `StructureState.atoms`. */
  readonly atomIndices: readonly number[];
  /** Corresponding physical `AtomSite.id` values. */
  readonly atomIds: readonly string[];
  /** Representative wrapped fractional coordinates in `[0, 1)`. */
  readonly representativeFrac: Vec3;
}

export interface SymmetryAnalysisResult {
  /** International Tables space group number (1–230). */
  readonly spaceGroupNumber: number;
  /** Hermann–Mauguin international symbol (e.g. `"Pm-3m"`). */
  readonly internationalSymbol: string;
  /** ITA Hall number (1–530). */
  readonly hallNumber: number;
  /** Hall symbol string (e.g. `"-P 4 2 3"`). */
  readonly hallSymbol: string;
  readonly crystalSystem: CrystalSystem;
  readonly pearsonSymbol: string;
  /** Distance tolerance (Å) used for this analysis. */
  readonly symprec: number;
  /** Number of detected space-group symmetry operations. */
  readonly operationCount: number;
  /** Wyckoff orbits grouped strictly by `orbitId`. */
  readonly orbits: readonly WyckoffOrbit[];
  /** Per-atom `orbitId` aligned 1:1 with input `StructureState.atoms`. */
  readonly atomOrbitIds: readonly number[];
}

export interface StandardizedCellAtom {
  readonly element: string;
  readonly rawLabel: string;
  readonly frac: Vec3;
}

export interface StandardizedCellData {
  readonly mode: 'conventional' | 'primitive';
  readonly lattice: Mat3;
  readonly atoms: readonly StandardizedCellAtom[];
  readonly spaceGroupNumber: number;
  readonly internationalSymbol: string;
}

export interface SymmetryEngine {
  readonly isReady: () => boolean;
  readonly init: (wasmBytes?: BufferSource) => Promise<void>;
  readonly analyze: (state: StructureState, symprec?: number) => Promise<SymmetryAnalysisResult>;
  readonly standardize: (
    state: StructureState,
    mode: 'conventional' | 'primitive',
    symprec?: number,
  ) => Promise<StandardizedCellData>;
}
