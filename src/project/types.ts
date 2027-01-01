/**
 * Headless TypeScript data model for the CellStudio M9.7 project file tree
 * and zero-dependency lazy ZIP archive reader.
 *
 * Architecture invariant: zero React, Three.js, DOM, Node.js, or WASM dependencies.
 */

export type VaspFileRole = 'structure' | 'config' | 'electronic' | 'energy' | 'other';

export type ProjectFileCategory =
  | 'structure'
  | 'electronic'
  | 'energy'
  | 'config'
  | 'script'
  | 'document'
  | 'data'
  | 'log'
  | 'other';

export type TextPreviewMode = 'full' | 'tail';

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
  /** Fine-grained scientific/VASP file category for read-only file explorer views. */
  readonly fileCategory?: ProjectFileCategory;
  /** Whether the file is safe to display in a read-only text previewer. */
  readonly isTextViewable?: boolean;
  /** Recommended text preview loading strategy (`'tail'` for large logs like `OUTCAR`/`OSZICAR`). */
  readonly preferredPreviewMode?: TextPreviewMode;
  /** Whether this file's text content has been persisted in local cache (Phase 2). */
  readonly cached: boolean;
  /** Optional file modification timestamp in milliseconds since Unix epoch. */
  readonly lastModified?: number;
  /** Optional hint indicating a `KPOINTS` file uses VASP Line-mode syntax. */
  readonly kpointsLineMode?: boolean;
}

export interface ProjectRawTreeNode {
  /** Directory relative path (or `.` for synthetic root holding direct files). */
  readonly id: string;
  readonly name: string;
  readonly relativePath: string;
  /** All non-blacklisted files directly inside this directory, naturally sorted. */
  readonly files: readonly ProjectFileEntry[];
  /** Non-empty subdirectories, naturally sorted. */
  readonly children: readonly ProjectRawTreeNode[];
}

export interface CalculationRoleFlags {
  readonly hasContcar: boolean;
  readonly hasPoscar: boolean;
  readonly hasOtherStructure: boolean;
  readonly hasDos: boolean;
  readonly hasBand: boolean;
  readonly hasEnergy: boolean;
  readonly hasConfig: boolean;
  /** True when this directory contains a potentially non-empty `WAVECAR` binary file. */
  readonly hasWavecar?: boolean;
}

export interface CalculationBundle {
  /** Automatically elected representative structure path (`relativePath`), or `null` if none readable. */
  readonly primaryStructurePath: string | null;
  /** All loadable structure files in this directory, sorted by election priority. */
  readonly structureFiles: readonly ProjectFileEntry[];
  /** `true` when `CONTCAR` exists with 0 bytes and election fell back to another structure (e.g. `POSCAR`). */
  readonly emptyContcarFallback: boolean;
  readonly roleFlags: CalculationRoleFlags;
  /** All non-blacklisted files directly inside this directory (strictly excludes `WAVECAR`). */
  readonly files: readonly ProjectFileEntry[];
  /**
   * Isolated `WAVECAR` binary file descriptor kept separate from `files` and `rawRootNodes`
   * so text viewers and IndexedDB file caches never touch GB-scale wavefunction binaries.
   */
  readonly wavecarFile?: ProjectFileEntry | null;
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
  /** Optional display name for a root-level material in Overview / Band & DOS (defaults to `name`). */
  readonly rootMaterialName?: string;
  readonly sourceType: ProjectSourceType;
  readonly importedAt: number;
  readonly rootNodes: readonly ProjectTreeNode[];
  /**
   * Optional full non-blacklisted raw directory tree (preserving pure text/script/config
   * directories pruned from `rootNodes`) for the read-only raw file explorer.
   */
  readonly rawRootNodes?: readonly ProjectRawTreeNode[];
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
  readonly hasWavecar?: boolean;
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

export interface OverviewMaterialCapabilities {
  readonly has3D: boolean;
  readonly hasBand: boolean;
  readonly hasDos: boolean;
  readonly hasProcar: boolean;
  readonly hasWavecar?: boolean;
}

export interface OverviewMaterialNode {
  readonly kind: 'material';
  /** Stable unique material node identifier. */
  readonly id: string;
  /** Leaf display name shown within its parent folder. */
  readonly name: string;
  /** Collision-free full material display path joined with ` / `. */
  readonly displayName: string;
  /** Canonical material relative path relative to project root (`''` for root material). */
  readonly relativePath: string;
  /** Primary 3D calculation node ID (elected in `relax > scf > band > dos > fallback` order). */
  readonly primaryStructureNodeId: string | null;
  /** Elected representative structure file path (`relativePath`), respecting 0-byte `CONTCAR` fallback. */
  readonly primaryStructurePath: string | null;
  /** Same-directory structure file switching candidates (`CONTCAR`, `POSCAR`, `.cif`, `.xyz`, etc.). */
  readonly structureCandidates: readonly ProjectFileEntry[];
  /** `true` when `CONTCAR` was 0 bytes and election fell back to another structure file. */
  readonly emptyContcarFallback: boolean;
  /** Linked `ElectronicGroup.id`, or `null` for pure 3D / non-electronic material containers. */
  readonly electronicGroupId: string | null;
  readonly capabilities: OverviewMaterialCapabilities;
  /** `true` for `conv`/`test` subtrees and `ADR-040` auxiliary groups (e.g. `bulk/*`). */
  readonly isAuxiliary: boolean;
  /** All constituent calculation node IDs aggregated into this material item. */
  readonly memberNodeIds: readonly string[];
}

export interface OverviewFolderNode {
  readonly kind: 'folder';
  /** Stable unique folder identifier anchored to the terminal folder path (`folder::<relativePath>`). */
  readonly id: string;
  /** Folder display name (joined with ` / ` when Compact Folders merges a pure-folder chain). */
  readonly name: string;
  /** Deepest canonical relative path represented by this folder node. */
  readonly relativePath: string;
  /** Ordered directory name segments merged into this folder node (`length > 1` when compacted). */
  readonly segments: readonly string[];
  /** Canonical relative paths from outermost to terminal segment merged into this folder node. */
  readonly compactedPaths: readonly string[];
  readonly children: readonly OverviewTreeNode[];
  readonly materialCount: number;
  readonly primaryMaterialCount: number;
  readonly auxiliaryMaterialCount: number;
}

export type OverviewTreeNode = OverviewFolderNode | OverviewMaterialNode;

export interface ProjectOverviewTree {
  readonly rootNodes: readonly OverviewTreeNode[];
  readonly totalMaterialCount: number;
  readonly primaryMaterialCount: number;
  readonly auxiliaryMaterialCount: number;
}

export interface FilterOverviewTreeOptions {
  readonly query?: string;
  readonly showAuxiliary?: boolean;
  /** Re-run Compact Folders after pruning filtered/auxiliary branches (default: `true`). */
  readonly compactAfterFilter?: boolean;
}
