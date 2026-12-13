/**
 * Pure cache planning, error classification, path normalization, and LRU eviction
 * policy helpers for CellStudio project storage.
 *
 * Headless purity guarantee: zero IndexedDB, DOM, React, Three.js, or WASM imports.
 */
import { collectCalculationNodes } from '../projectScanner';
import type {
  ProjectFileEntry,
  ProjectIndex,
  ProjectRawTreeNode,
  ProjectRegistryEntry,
  ProjectSourceKind,
  ProjectSourceType,
  ProjectTreeNode,
} from '../types';
import {
  MAX_CACHED_ELECTRONIC_FILE_BYTES,
  MAX_CACHED_FILE_BYTES,
  MAX_ELECTRONIC_CACHE_FREE_SPACE_RATIO,
  MAX_ELECTRONIC_CACHE_TOTAL_BYTES,
  MAX_GLOBAL_ELECTRONIC_CACHE_BYTES,
  MAX_GLOBAL_PROJECT_CACHE_BYTES,
  MAX_PROJECT_CACHE_BYTES,
  MAX_PROJECT_CACHE_FREE_SPACE_RATIO,
  type CachePlanTier,
  type CachedProjectFileRecord,
  type CrossProjectEvictionPlan,
  type DynamicBudgetLimits,
  type ElectronicCacheEntrySummary,
  type MultiProjectFileSummary,
  type ProjectCacheMode,
  type ProjectStorageLimits,
  type StorageEstimateLike,
  type StructureCachePlan,
  type StructureCachePlanItem,
} from './storageTypes';

const CACHEABLE_LIGHT_ELECTRONIC_NAMES = new Set(['kpoints', 'eigenval', 'doscar']);
const FILE_KEY_SEPARATOR = '::';
const utf8Encoder = new TextEncoder();

/**
 * Returns `true` only for lightweight electronic text files allowed in IndexedDB
 * (`KPOINTS`, `EIGENVAL`, `DOSCAR`). Strictly excludes `PROCAR` and `OUTCAR`.
 */
export function isCacheableElectronicFileName(fileName: string): boolean {
  return CACHEABLE_LIGHT_ELECTRONIC_NAMES.has(fileName.trim().toLowerCase());
}

export function measureUtf8Bytes(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { name?: unknown; code?: unknown };
  return (
    record.name === 'QuotaExceededError' ||
    record.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    record.code === 22 ||
    record.code === 1014
  );
}

export function isDataCloneError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { name?: unknown; code?: unknown };
  return record.name === 'DataCloneError' || record.code === 25;
}

export function normalizeInputFilesMap(
  files: ReadonlyMap<string, string> | readonly CachedProjectFileRecord[],
): ReadonlyMap<string, string> {
  if (files instanceof Map) {
    return files;
  }
  const map = new Map<string, string>();
  for (const record of files as readonly CachedProjectFileRecord[]) {
    map.set(record.path, record.text);
  }
  return map;
}

export function normalizeCachePath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/^\.\//, '')
    .trim();
}

/**
 * Build a collision-free IndexedDB `files` store key scoped to a specific project.
 */
export function buildNamespacedFileKey(projectId: string, relativePath: string): string {
  const normalized = normalizeCachePath(relativePath);
  if (!projectId) return normalized;
  return `${projectId}${FILE_KEY_SEPARATOR}${normalized}`;
}

/**
 * Parse a `files` store key back into `{ projectId, relativePath }`, supporting
 * legacy unprefixed v1/v2 keys via `fallbackProjectId`.
 */
export function parseNamespacedFileKey(
  storageKey: string,
  fallbackProjectId = '',
): { readonly projectId: string; readonly relativePath: string } {
  const sepIndex = storageKey.indexOf(FILE_KEY_SEPARATOR);
  if (sepIndex > 0) {
    return {
      projectId: storageKey.slice(0, sepIndex),
      relativePath: normalizeCachePath(storageKey.slice(sepIndex + FILE_KEY_SEPARATOR.length)),
    };
  }
  return {
    projectId: fallbackProjectId,
    relativePath: normalizeCachePath(storageKey),
  };
}

/**
 * Infer cache tier priority for a relative file path when explicit tier metadata is absent.
 */
export function inferFileCacheTier(relativePath: string): CachePlanTier {
  const normalized = normalizeCachePath(relativePath);
  const slashIndex = normalized.lastIndexOf('/');
  const fileName = (slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized).toLowerCase();
  if (isCacheableElectronicFileName(fileName)) {
    return 'electronic';
  }
  if (fileName === 'contcar' || fileName === 'poscar') {
    return 'primary-structure';
  }
  return 'secondary-structure';
}

/**
 * Count total tree nodes and files indexed in a `ProjectIndex`.
 */
export function countProjectIndexMetrics(index: ProjectIndex): {
  readonly fileCount: number;
  readonly nodeCount: number;
} {
  let nodeCount = 0;
  let fileCount = 0;
  const walk = (nodes: readonly ProjectTreeNode[]) => {
    for (const node of nodes) {
      nodeCount += 1;
      if (node.calculation) {
        fileCount += node.calculation.files.length;
      }
      if (node.children.length > 0) {
        walk(node.children);
      }
    }
  };
  walk(index.rootNodes);
  return { fileCount, nodeCount };
}

/**
 * Derive a persisted registry `ProjectSourceKind` from `ProjectIndex.sourceType`
 * and optional persisted handle kind.
 */
export function deriveProjectSourceKind(
  sourceType: ProjectSourceType,
  handleKind?: 'directory' | 'zip' | 'zip-file' | null,
): ProjectSourceKind {
  if (handleKind === 'directory') return 'directory-handle';
  if (handleKind === 'zip' || handleKind === 'zip-file') return 'zip-handle';
  return sourceType === 'zip' ? 'zip-upload' : 'folder-upload';
}

/**
 * Plan which project files should be cached in IndexedDB, enforcing:
 * 1. Tier 1: Primary representative structures (`0 < size <= maxFileBytes`, default 2 MB).
 * 2. Tier 2: Secondary structure files (`0 < size <= maxFileBytes`, default 2 MB).
 * 3. Tier 3 (`cacheMode === 'full'` only): Lightweight electronic text files (`KPOINTS`,
 *    `EIGENVAL`, `DOSCAR` with `0 < size <= maxElectronicFileBytes`, default 4 MB).
 *    In `'handle-light'` mode, Tier 3 electronic text files are skipped completely.
 * 4. Strictly excludes `PROCAR`, `OUTCAR`, `INCAR`, `POTCAR`, and all other large files.
 * 5. Total cumulative bytes capped at `maxTotalBytes` (default 50 MB).
 */
export function planStructureCacheSelection(
  index: ProjectIndex,
  limits?: ProjectStorageLimits,
): StructureCachePlan {
  const maxFileBytes = limits?.maxFileBytes ?? MAX_CACHED_FILE_BYTES;
  const maxElectronicFileBytes =
    limits?.maxElectronicFileBytes ?? MAX_CACHED_ELECTRONIC_FILE_BYTES;
  const maxTotalBytes = limits?.maxTotalBytes ?? MAX_PROJECT_CACHE_BYTES;
  const cacheMode: ProjectCacheMode = limits?.cacheMode ?? 'full';

  if (cacheMode === 'handle-lazy') {
    return {
      selected: [],
      selectedPaths: new Set(),
      plannedBytes: 0,
      skippedOversizeCount: 0,
      skippedBudgetCount: 0,
    };
  }

  const calculationNodes = collectCalculationNodes(index.rootNodes);
  const seenPaths = new Set<string>();
  const primaryTier: StructureCachePlanItem[] = [];
  const secondaryTier: StructureCachePlanItem[] = [];
  const electronicTier: StructureCachePlanItem[] = [];
  let skippedOversizeCount = 0;

  for (const node of calculationNodes) {
    const bundle = node.calculation;
    if (!bundle) continue;

    for (const file of bundle.files) {
      const isStructure = file.role === 'structure';
      const isLightElectronic =
        cacheMode === 'full' && !isStructure && isCacheableElectronicFileName(file.name);
      if (!isStructure && !isLightElectronic) continue;

      if (seenPaths.has(file.relativePath)) continue;
      seenPaths.add(file.relativePath);

      if (file.size <= 0) continue;

      if (isStructure) {
        if (file.size > maxFileBytes) {
          skippedOversizeCount += 1;
          continue;
        }
        const isPrimary = bundle.primaryStructurePath === file.relativePath;
        const item: StructureCachePlanItem = {
          nodeId: node.id,
          entry: file,
          isPrimary,
          tier: isPrimary ? 'primary-structure' : 'secondary-structure',
        };
        if (isPrimary) {
          primaryTier.push(item);
        } else {
          secondaryTier.push(item);
        }
      } else {
        if (file.size > maxElectronicFileBytes) {
          skippedOversizeCount += 1;
          continue;
        }
        electronicTier.push({
          nodeId: node.id,
          entry: file,
          isPrimary: false,
          tier: 'electronic',
        });
      }
    }
  }

  const orderedCandidates = [...primaryTier, ...secondaryTier, ...electronicTier];
  const selected: StructureCachePlanItem[] = [];
  const selectedPaths = new Set<string>();
  let plannedBytes = 0;
  let skippedBudgetCount = 0;

  for (const candidate of orderedCandidates) {
    if (plannedBytes + candidate.entry.size <= maxTotalBytes) {
      selected.push(candidate);
      selectedPaths.add(candidate.entry.relativePath);
      plannedBytes += candidate.entry.size;
    } else {
      skippedBudgetCount += 1;
    }
  }

  return {
    selected,
    selectedPaths,
    plannedBytes,
    skippedOversizeCount,
    skippedBudgetCount,
  };
}

function updateFileEntriesCachedFlag(
  files: readonly ProjectFileEntry[],
  cachedPaths: ReadonlySet<string>,
): readonly ProjectFileEntry[] {
  let changed = false;
  const next = files.map((file) => {
    const nextCached = cachedPaths.has(file.relativePath);
    if (file.cached === nextCached) return file;
    changed = true;
    return { ...file, cached: nextCached };
  });
  return changed ? next : files;
}

function updateTreeNodesCachedFlag(
  nodes: readonly ProjectTreeNode[],
  cachedPaths: ReadonlySet<string>,
): readonly ProjectTreeNode[] {
  let changed = false;
  const nextNodes = nodes.map((node) => {
    const nextChildren = updateTreeNodesCachedFlag(node.children, cachedPaths);
    let nextCalculation = node.calculation;
    if (node.calculation) {
      const nextFiles = updateFileEntriesCachedFlag(node.calculation.files, cachedPaths);
      const nextStructureFiles = updateFileEntriesCachedFlag(
        node.calculation.structureFiles,
        cachedPaths,
      );
      if (
        nextFiles !== node.calculation.files ||
        nextStructureFiles !== node.calculation.structureFiles
      ) {
        nextCalculation = {
          ...node.calculation,
          files: nextFiles,
          structureFiles: nextStructureFiles,
        };
      }
    }
    if (nextChildren === node.children && nextCalculation === node.calculation) {
      return node;
    }
    changed = true;
    return {
      ...node,
      calculation: nextCalculation,
      children: nextChildren,
    };
  });
  return changed ? nextNodes : nodes;
}

function updateRawTreeNodesCachedFlag(
  nodes: readonly ProjectRawTreeNode[],
  cachedPaths: ReadonlySet<string>,
): readonly ProjectRawTreeNode[] {
  let changed = false;
  const nextNodes = nodes.map((node) => {
    const nextFiles = updateFileEntriesCachedFlag(node.files, cachedPaths);
    const nextChildren = updateRawTreeNodesCachedFlag(node.children, cachedPaths);
    if (nextFiles === node.files && nextChildren === node.children) {
      return node;
    }
    changed = true;
    return {
      ...node,
      files: nextFiles,
      children: nextChildren,
    };
  });
  return changed ? nextNodes : nodes;
}

/**
 * Pure immutable transform that updates `cached` flags across every file entry
 * in a `ProjectIndex` to match the set of persisted `relativePath` keys.
 */
export function applyCachedFlagsToProjectIndex(
  index: ProjectIndex,
  cachedPaths: ReadonlySet<string>,
): ProjectIndex {
  const nextRootNodes = updateTreeNodesCachedFlag(index.rootNodes, cachedPaths);
  const nextRawRootNodes = index.rawRootNodes
    ? updateRawTreeNodesCachedFlag(index.rawRootNodes, cachedPaths)
    : index.rawRootNodes;
  if (nextRootNodes === index.rootNodes && nextRawRootNodes === index.rawRootNodes) {
    return index;
  }
  return {
    ...index,
    rootNodes: nextRootNodes,
    ...(index.rawRootNodes ? { rawRootNodes: nextRawRootNodes } : {}),
  };
}

/**
 * Compute effective byte budget from a browser storage estimate:
 * `min(maxTotal, floor(remainingQuota * freeSpaceRatio))`.
 */
export function computeEffectiveBudgetFromEstimate(
  estimate: StorageEstimateLike | null | undefined,
  maxTotal: number,
  freeSpaceRatio: number,
): number {
  if (
    estimate &&
    typeof estimate.quota === 'number' &&
    Number.isFinite(estimate.quota) &&
    estimate.quota > 0
  ) {
    const usage =
      typeof estimate.usage === 'number' && Number.isFinite(estimate.usage) && estimate.usage >= 0
        ? estimate.usage
        : 0;
    const remaining = Math.max(0, estimate.quota - usage);
    const ratioCap = Math.floor(remaining * Math.max(0, Math.min(1, freeSpaceRatio)));
    return Math.max(0, Math.min(maxTotal, ratioCap));
  }
  return Math.max(0, maxTotal);
}

/**
 * Compute the dynamic global budget for lightweight structure/text files across
 * registered projects:
 * `min(max(1, projectCount) * 50 MB, 250 MB, floor(remainingQuota * 0.25))`
 */
export function computeDynamicFileCacheBudget(
  projectCount: number,
  estimate?: StorageEstimateLike | null,
  limits?: DynamicBudgetLimits,
): number {
  const safeCount = Number.isFinite(projectCount) ? Math.max(1, Math.floor(projectCount)) : 1;
  const perProjectBase = Math.max(0, limits?.perProjectBaseBytes ?? MAX_PROJECT_CACHE_BYTES);
  const globalHardCap = Math.max(0, limits?.globalHardCapBytes ?? MAX_GLOBAL_PROJECT_CACHE_BYTES);
  const freeSpaceRatio = limits?.freeSpaceRatio ?? MAX_PROJECT_CACHE_FREE_SPACE_RATIO;
  const scaledCap = Math.min(safeCount * perProjectBase, globalHardCap);
  return computeEffectiveBudgetFromEstimate(estimate, scaledCap, freeSpaceRatio);
}

/**
 * Compute the dynamic global budget for parsed binary electronic cache entries
 * across registered projects:
 * `min(max(1, projectCount) * 80 MB, 320 MB, floor(remainingQuota * 0.25))`
 */
export function computeDynamicElectronicCacheBudget(
  projectCount: number,
  estimate?: StorageEstimateLike | null,
  limits?: DynamicBudgetLimits,
): number {
  const safeCount = Number.isFinite(projectCount) ? Math.max(1, Math.floor(projectCount)) : 1;
  const perProjectBase = Math.max(
    0,
    limits?.perProjectBaseBytes ?? MAX_ELECTRONIC_CACHE_TOTAL_BYTES,
  );
  const globalHardCap = Math.max(
    0,
    limits?.globalHardCapBytes ?? MAX_GLOBAL_ELECTRONIC_CACHE_BYTES,
  );
  const freeSpaceRatio = limits?.freeSpaceRatio ?? MAX_ELECTRONIC_CACHE_FREE_SPACE_RATIO;
  const scaledCap = Math.min(safeCount * perProjectBase, globalHardCap);
  return computeEffectiveBudgetFromEstimate(estimate, scaledCap, freeSpaceRatio);
}

function buildProjectLastOpenedLookup(
  projects: readonly ProjectRegistryEntry[],
): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  for (const project of projects) {
    map.set(project.projectId, project.lastOpenedAt);
  }
  return map;
}

function fileTierEvictionPriority(tier: CachePlanTier): number {
  if (tier === 'electronic') return 0;
  if (tier === 'secondary-structure') return 1;
  return 2;
}

/**
 * Determine which existing `electronic_cache` keys must be evicted in oldest-first
 * LRU order to fit `incomingBytes` within `effectiveBudgetBytes`.
 */
export function selectElectronicLruEvictions(
  existing: readonly ElectronicCacheEntrySummary[],
  incomingKey: string,
  incomingBytes: number,
  effectiveBudgetBytes: number,
): string[] {
  const others = existing
    .filter((item) => item.key !== incomingKey)
    .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);

  let usedBytes = others.reduce((sum, item) => sum + Math.max(0, item.approxBytes), 0);
  const evictKeys: string[] = [];

  for (const candidate of others) {
    if (usedBytes + incomingBytes <= effectiveBudgetBytes) break;
    evictKeys.push(candidate.key);
    usedBytes -= Math.max(0, candidate.approxBytes);
  }

  return evictKeys;
}

/**
 * Plan cross-project LRU evictions for `electronic_cache` entries:
 * 1. Non-active projects' `electronic_cache` first (oldest project `lastOpenedAt`, then oldest `lastAccessedAt`).
 * 2. Active project's `electronic_cache` last (oldest `lastAccessedAt`).
 */
export function planCrossProjectElectronicEvictions(params: {
  readonly existingElectronic: readonly ElectronicCacheEntrySummary[];
  readonly projects: readonly ProjectRegistryEntry[];
  readonly activeProjectId: string | null;
  readonly incomingKey: string;
  readonly incomingBytes: number;
  readonly effectiveElectronicBudgetBytes: number;
}): {
  readonly evictedKeys: readonly string[];
  readonly freedBytes: number;
} {
  const lastOpenedByProject = buildProjectLastOpenedLookup(params.projects);
  const others = params.existingElectronic.filter((item) => item.key !== params.incomingKey);
  let usedBytes = others.reduce((sum, item) => sum + Math.max(0, item.approxBytes), 0);

  if (usedBytes + params.incomingBytes <= params.effectiveElectronicBudgetBytes) {
    return { evictedKeys: [], freedBytes: 0 };
  }

  const nonActive = others
    .filter((item) => !params.activeProjectId || item.projectId !== params.activeProjectId)
    .sort((a, b) => {
      const aOpened = a.projectId ? (lastOpenedByProject.get(a.projectId) ?? 0) : 0;
      const bOpened = b.projectId ? (lastOpenedByProject.get(b.projectId) ?? 0) : 0;
      if (aOpened !== bOpened) return aOpened - bOpened;
      if (a.lastAccessedAt !== b.lastAccessedAt) return a.lastAccessedAt - b.lastAccessedAt;
      return a.savedAt - b.savedAt;
    });

  const active = others
    .filter((item) => Boolean(params.activeProjectId) && item.projectId === params.activeProjectId)
    .sort((a, b) => {
      if (a.lastAccessedAt !== b.lastAccessedAt) return a.lastAccessedAt - b.lastAccessedAt;
      return a.savedAt - b.savedAt;
    });

  const evictedKeys: string[] = [];
  let freedBytes = 0;

  for (const candidate of [...nonActive, ...active]) {
    if (usedBytes + params.incomingBytes <= params.effectiveElectronicBudgetBytes) break;
    const size = Math.max(0, candidate.approxBytes);
    evictedKeys.push(candidate.key);
    usedBytes -= size;
    freedBytes += size;
  }

  return { evictedKeys, freedBytes };
}

/**
 * Plan cross-project LRU evictions for the `files` store so non-active projects'
 * secondary / electronic text files are evicted before primary structures, and the
 * active project's files are preserved. Never touches `projects`, `meta`, or `handles`.
 */
export function planCrossProjectFileEvictions(params: {
  readonly existingFiles: readonly MultiProjectFileSummary[];
  readonly projects: readonly ProjectRegistryEntry[];
  readonly activeProjectId: string | null;
  readonly incomingBytes: number;
  readonly effectiveFileBudgetBytes: number;
  readonly excludeStorageKeys?: ReadonlySet<string>;
  readonly excludeProjectId?: string | null;
}): {
  readonly evictedFiles: readonly MultiProjectFileSummary[];
  readonly freedBytes: number;
} {
  const lastOpenedByProject = buildProjectLastOpenedLookup(params.projects);
  const excludedProject = params.excludeProjectId ?? params.activeProjectId;

  const remainingFiles = params.existingFiles.filter((file) => {
    if (params.excludeStorageKeys?.has(file.storageKey)) return false;
    return true;
  });

  let usedBytes = remainingFiles.reduce((sum, file) => sum + Math.max(0, file.size), 0);
  if (usedBytes + params.incomingBytes <= params.effectiveFileBudgetBytes) {
    return { evictedFiles: [], freedBytes: 0 };
  }

  const nonActiveCandidates = remainingFiles
    .filter((file) => !excludedProject || file.projectId !== excludedProject)
    .sort((a, b) => {
      const aOpened = lastOpenedByProject.get(a.projectId) ?? 0;
      const bOpened = lastOpenedByProject.get(b.projectId) ?? 0;
      if (aOpened !== bOpened) return aOpened - bOpened;
      const tierDiff = fileTierEvictionPriority(a.tier) - fileTierEvictionPriority(b.tier);
      if (tierDiff !== 0) return tierDiff;
      return b.size - a.size;
    });

  const evictedFiles: MultiProjectFileSummary[] = [];
  let freedBytes = 0;

  for (const candidate of nonActiveCandidates) {
    if (usedBytes + params.incomingBytes <= params.effectiveFileBudgetBytes) break;
    const size = Math.max(0, candidate.size);
    evictedFiles.push(candidate);
    usedBytes -= size;
    freedBytes += size;
  }

  return { evictedFiles, freedBytes };
}

/**
 * Plan unified cross-project eviction across `electronic_cache` and `files` when
 * reclaiming a target number of bytes under global quota pressure (`QuotaExceededError`
 * or combined budget cap), strictly following the 3-stage priority order:
 * 1. Non-active projects' `electronic_cache` (oldest `lastOpenedAt`, then `lastAccessedAt`).
 * 2. Non-active projects' `files` (oldest `lastOpenedAt`, electronic/secondary tier before primary).
 * 3. Active project's `electronic_cache` (oldest `lastAccessedAt`).
 * Strictly never evicts `projects`, `meta`, or `handles`.
 */
export function planCrossProjectCombinedEvictions(params: {
  readonly existingElectronic: readonly ElectronicCacheEntrySummary[];
  readonly existingFiles: readonly MultiProjectFileSummary[];
  readonly projects: readonly ProjectRegistryEntry[];
  readonly activeProjectId: string | null;
  readonly bytesToFree: number;
  readonly protectElectronicKey?: string;
}): CrossProjectEvictionPlan {
  if (params.bytesToFree <= 0) {
    return {
      evictedElectronicKeys: [],
      evictedFileRecords: [],
      freedElectronicBytes: 0,
      freedFileBytes: 0,
    };
  }

  const lastOpenedByProject = buildProjectLastOpenedLookup(params.projects);
  const electronicCandidates = params.existingElectronic.filter(
    (item) => item.key !== params.protectElectronicKey,
  );

  const stage1NonActiveElectronic = electronicCandidates
    .filter((item) => !params.activeProjectId || item.projectId !== params.activeProjectId)
    .sort((a, b) => {
      const aOpened = a.projectId ? (lastOpenedByProject.get(a.projectId) ?? 0) : 0;
      const bOpened = b.projectId ? (lastOpenedByProject.get(b.projectId) ?? 0) : 0;
      if (aOpened !== bOpened) return aOpened - bOpened;
      if (a.lastAccessedAt !== b.lastAccessedAt) return a.lastAccessedAt - b.lastAccessedAt;
      return a.savedAt - b.savedAt;
    });

  const stage2NonActiveFiles = params.existingFiles
    .filter((file) => !params.activeProjectId || file.projectId !== params.activeProjectId)
    .sort((a, b) => {
      const aOpened = lastOpenedByProject.get(a.projectId) ?? 0;
      const bOpened = lastOpenedByProject.get(b.projectId) ?? 0;
      if (aOpened !== bOpened) return aOpened - bOpened;
      const tierDiff = fileTierEvictionPriority(a.tier) - fileTierEvictionPriority(b.tier);
      if (tierDiff !== 0) return tierDiff;
      return b.size - a.size;
    });

  const stage3ActiveElectronic = electronicCandidates
    .filter((item) => Boolean(params.activeProjectId) && item.projectId === params.activeProjectId)
    .sort((a, b) => {
      if (a.lastAccessedAt !== b.lastAccessedAt) return a.lastAccessedAt - b.lastAccessedAt;
      return a.savedAt - b.savedAt;
    });

  const evictedElectronicKeys: string[] = [];
  const evictedFileRecords: MultiProjectFileSummary[] = [];
  let freedElectronicBytes = 0;
  let freedFileBytes = 0;

  const totalFreed = () => freedElectronicBytes + freedFileBytes;

  for (const item of stage1NonActiveElectronic) {
    if (totalFreed() >= params.bytesToFree) break;
    evictedElectronicKeys.push(item.key);
    freedElectronicBytes += Math.max(0, item.approxBytes);
  }

  for (const file of stage2NonActiveFiles) {
    if (totalFreed() >= params.bytesToFree) break;
    evictedFileRecords.push(file);
    freedFileBytes += Math.max(0, file.size);
  }

  for (const item of stage3ActiveElectronic) {
    if (totalFreed() >= params.bytesToFree) break;
    evictedElectronicKeys.push(item.key);
    freedElectronicBytes += Math.max(0, item.approxBytes);
  }

  return {
    evictedElectronicKeys,
    evictedFileRecords,
    freedElectronicBytes,
    freedFileBytes,
  };
}

/**
 * Check whether an `electronic_cache` summary entry is affected by any path in
 * `normalizedChanged` / `changedSet` (supporting legacy entries without `sourcePaths`).
 */
export function isElectronicCacheEntryMatchedByPaths(
  summary: ElectronicCacheEntrySummary,
  normalizedChanged: readonly string[],
  changedSet: ReadonlySet<string>,
): boolean {
  if (summary.sourcePaths && summary.sourcePaths.length > 0) {
    return summary.sourcePaths.some((path) => changedSet.has(normalizeCachePath(path)));
  }
  return normalizedChanged.some((path) => summary.key.includes(path));
}

