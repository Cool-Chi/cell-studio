/**
 * Headless TypeScript data model for the CellStudio M9.7 project file tree
 * and zero-dependency lazy ZIP archive reader.
 *
 * Architecture invariant: zero React, Three.js, DOM, Node.js, or WASM dependencies.
 */

export type VaspFileRole = 'structure' | 'config' | 'electronic' | 'energy' | 'other';

export type ProjectSourceType = 'folder' | 'zip';

export type ProjectFilterMode = 'all' | 'has-structure' | 'has-contcar';

/**
 * Minimal sliceable binary source contract compatible with browser `File` / `Blob`
 * and headless unit-test doubles without importing DOM globals.
 */
export interface ZipBlobLike {
  readonly size: number;
  slice(start?: number, end?: number): {
    arrayBuffer(): Promise<ArrayBuffer>;
    stream?: () => ReadableStream<Uint8Array>;
  };
}

export type ZipErrorCode =
  | 'INVALID_SIGNATURE'
  | 'ZIP64_UNSUPPORTED'
  | 'ENCRYPTED_ENTRY'
  | 'UNSUPPORTED_COMPRESSION'
  | 'CORRUPT_ARCHIVE'
  | 'UNSUPPORTED_RUNTIME';

export type ZipUnreadableReason =
  | 'encrypted'
  | 'unsupported-compression'
  | 'zip64-entry';

export interface ZipEntryRecord {
  /** Safe normalized forward-slash relative path inside the archive. */
  readonly path: string;
  readonly compressionMethod: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
  readonly generalPurposeFlags: number;
  readonly crc32: number;
  /** Optional raw filename byte length recorded in the Central Directory header. */
  readonly fileNameByteLength?: number;
  readonly readable: boolean;
  readonly unreadableReason: ZipUnreadableReason | null;
}

export interface ZipIndexResult {
  readonly entries: readonly ZipEntryRecord[];
  readonly totalEntryCount: number;
  readonly unreadableEntryCount: number;
  readonly skippedUnsafePathCount: number;
}

/**
 * Unified raw file descriptor fed into `scanProjectFiles` from either a folder
 * listing (`webkitRelativePath`) or a lazily indexed `.zip` Central Directory.
 */
export interface RawProjectFileInput {
  readonly path: string;
  readonly size: number;
  /**
   * Whether `size` reflects a real probed byte count (`true` or omitted) or a `0`
   * placeholder from a fast directory-handle scan that skipped `getFile()` (`false`).
   */
  readonly sizeKnown?: boolean;
  /** Optional file modification timestamp in milliseconds since Unix epoch. */
  readonly lastModified?: number;
  /** Optional hint indicating a `KPOINTS` file uses VASP Line-mode syntax. */
  readonly kpointsLineMode?: boolean;
}

export interface ProjectFileEntry {
  /** Normalized project-relative path (unique identifier within the project). */
  readonly id: string;
  readonly name: string;
  /** Display path relative to the unwrapped project root. */
  readonly relativePath: string;
  /** Original normalized path prior to outer container unwrapping, for exact source lookup. */
  readonly sourcePath: string;
  readonly size: number;
  /**
   * `false` when produced by a fast directory-handle scan without `getFile()`.
   * Omitted or `true` means `size` is known (ZIP, legacy folder, or probed handle).
   */
  readonly sizeKnown?: boolean;
  readonly role: VaspFileRole;
  /** Whether this file's text content has been persisted in local cache (Phase 2). */
  readonly cached: boolean;
  /** Optional file modification timestamp in milliseconds since Unix epoch. */
  readonly lastModified?: number;
  /** Optional hint indicating a `KPOINTS` file uses VASP Line-mode syntax. */
  readonly kpointsLineMode?: boolean;
}

export interface CalculationRoleFlags {
  readonly hasContcar: boolean;
  readonly hasPoscar: boolean;
  readonly hasOtherStructure: boolean;
  readonly hasDos: boolean;
  readonly hasBand: boolean;
  readonly hasEnergy: boolean;
  readonly hasConfig: boolean;
}

export interface CalculationBundle {
  /** Automatically elected representative structure path (`relativePath`), or `null` if none readable. */
  readonly primaryStructurePath: string | null;
  /** All loadable structure files in this directory, sorted by election priority. */
  readonly structureFiles: readonly ProjectFileEntry[];
  /** `true` when `CONTCAR` exists with 0 bytes and election fell back to another structure (e.g. `POSCAR`). */
  readonly emptyContcarFallback: boolean;
  readonly roleFlags: CalculationRoleFlags;
  /** All non-blacklisted files directly inside this directory. */
  readonly files: readonly ProjectFileEntry[];
}

export interface ProjectTreeNode {
  /** Directory relative path (or `.` for synthetic root calculation node). */
  readonly id: string;
  readonly name: string;
  readonly relativePath: string;
  readonly isCalculation: boolean;
  readonly calculation: CalculationBundle | null;
  readonly children: readonly ProjectTreeNode[];
  /** Total calculation nodes in this subtree, including this node when `isCalculation` is true. */
  readonly descendantCalculationCount: number;
}

export interface CommonSubfolderSummary {
  readonly name: string;
  readonly count: number;
}

export interface ProjectIndex {
  readonly id: string;
  readonly name: string;
  readonly sourceType: ProjectSourceType;
  readonly importedAt: number;
  readonly rootNodes: readonly ProjectTreeNode[];
  readonly calculationCount: number;
  readonly ignoredLargeFileCount: number;
  readonly commonSubfolderNames: readonly CommonSubfolderSummary[];
}

export interface ScanProjectOptions {
  readonly projectName: string;
  readonly sourceType: ProjectSourceType;
  readonly projectId?: string;
  readonly importedAt?: number;
}

/**
 * Semantic VASP workflow stage classification for directory-level electronic grouping.
 */
export type StageKind = 'band' | 'dos' | 'scf' | 'relax' | 'conv' | 'generic';

export type ElectronicGroupTier = 'primary' | 'auxiliary';

export type ElectronicGroupRule =
  | 'material-container'
  | 'flat-electronic'
  | 'task-first'
  | 'auxiliary-candidate';

export interface ElectronicGroupCapabilities {
  readonly hasBand: boolean;
  readonly hasDos: boolean;
  readonly hasProcar: boolean;
  readonly hasKpoints: boolean;
  readonly hasStructure: boolean;
  readonly hasFermi: boolean;
}

export interface ElectronicGroupOverride {
  readonly bandNodeId?: string | null;
  readonly dosNodeId?: string | null;
  readonly fermiNodeId?: string | null;
}

export interface ElectronicGroup {
  /** Stable unique identifier for the electronic structure group. */
  readonly id: string;
  /** Collision-free display path relative to project root (joined by ` / `). */
  readonly displayName: string;
  /** Enclosing material container node ID, or `null` for unwrapped root / task-first groups. */
  readonly containerNodeId: string | null;
  readonly tier: ElectronicGroupTier;
  readonly rule: ElectronicGroupRule;
  /** Variant suffix label (e.g. `pbe`, `HSE`) when a material container holds multiple variants. */
  readonly variantSuffix: string | null;
  /** Peer variant group IDs under the same material container, if multi-variant. */
  readonly siblingVariantIds?: readonly string[];
  readonly bandNodeId: string | null;
  readonly dosNodeId: string | null;
  readonly scfNodeId: string | null;
  readonly relaxNodeId: string | null;
  readonly fermiNodeId: string | null;
  readonly fermiSourceKind: 'doscar' | 'outcar' | null;
  readonly fermiSourceStage: StageKind | 'local' | null;
  readonly structureNodeId: string | null;
  /** Concise single-line summary of paired source directories/files. */
  readonly sourceSummary: string;
  readonly capabilities: ElectronicGroupCapabilities;
  readonly hasManualOverride: boolean;
}

export type ProjectSourceKind =
  | 'directory-handle'
  | 'zip-handle'
  | 'folder-upload'
  | 'zip-upload';

/**
 * Multi-project registry metadata stored in IndexedDB v3 `projects` store.
 */
export interface ProjectRegistryEntry {
  readonly projectId: string;
  readonly name: string;
  readonly sourceKind: ProjectSourceKind;
  readonly createdAt: number;
  readonly lastOpenedAt: number;
  readonly fileCount: number;
  readonly nodeCount: number;
  readonly cachedFileBytes: number;
  readonly cachedElectronicBytes: number;
  readonly hasPersistedHandle: boolean;
  readonly rootPathLabel: string;
}

/**
 * Cross-project dynamic storage budget and current byte usage snapshot.
 */
export interface ProjectCacheQuotaSummary {
  readonly projectCount: number;
  readonly usedFileBytes: number;
  readonly effectiveFileBudgetBytes: number;
  readonly usedElectronicBytes: number;
  readonly effectiveElectronicBudgetBytes: number;
  readonly totalUsedBytes: number;
  readonly totalEffectiveBudgetBytes: number;
  readonly browserUsageBytes: number | null;
  readonly browserQuotaBytes: number | null;
}
