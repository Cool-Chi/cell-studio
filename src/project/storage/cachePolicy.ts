/**
 * Pure cache planning, error classification, path normalization, and LRU eviction
 * policy helpers for CellStudio project storage.
 *
 * Headless purity guarantee: zero IndexedDB, DOM, React, Three.js, or WASM imports.
 */
import { collectCalculationNodes } from '../projectScanner';
import type { ProjectFileEntry, ProjectIndex, ProjectTreeNode } from '../types';
import {
  MAX_CACHED_ELECTRONIC_FILE_BYTES,
  MAX_CACHED_FILE_BYTES,
  MAX_PROJECT_CACHE_BYTES,
  type CachedProjectFileRecord,
  type ElectronicCacheEntrySummary,
  type ProjectCacheMode,
  type ProjectStorageLimits,
  type StorageEstimateLike,
  type StructureCachePlan,
  type StructureCachePlanItem,
} from './storageTypes';

const CACHEABLE_LIGHT_ELECTRONIC_NAMES = new Set(['kpoints', 'eigenval', 'doscar']);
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

/**
 * Pure immutable transform that updates `cached` flags across every file entry
 * in a `ProjectIndex` to match the set of persisted `relativePath` keys.
 */
export function applyCachedFlagsToProjectIndex(
  index: ProjectIndex,
  cachedPaths: ReadonlySet<string>,
): ProjectIndex {
  const nextRootNodes = updateTreeNodesCachedFlag(index.rootNodes, cachedPaths);
  if (nextRootNodes === index.rootNodes) return index;
  return {
    ...index,
    rootNodes: nextRootNodes,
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
