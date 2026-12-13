/**
 * High-level multi-project registry, metadata, lightweight structure file cache,
 * dynamic quota governance, read-through single-file cache, UI state patch, and
 * native handle persistence operations with transparent memory fallback.
 */
import type { PersistedProjectHandleRecord } from '../../platform/handleTypes';
import type { ProjectCacheQuotaSummary, ProjectRegistryEntry } from '../types';
import {
  applyCachedFlagsToProjectIndex,
  buildNamespacedFileKey,
  computeDynamicElectronicCacheBudget,
  computeDynamicFileCacheBudget,
  countProjectIndexMetrics,
  deriveProjectSourceKind,
  inferFileCacheTier,
  isDataCloneError,
  isQuotaExceededError,
  measureUtf8Bytes,
  normalizeCachePath,
  normalizeInputFilesMap,
  planCrossProjectCombinedEvictions,
  planCrossProjectFileEvictions,
  planStructureCacheSelection,
} from './cachePolicy';
import { resolveFallbackBackend, resolvePrimaryBackend } from './idbConnection';
import {
  MAX_CACHED_ELECTRONIC_FILE_BYTES,
  MAX_CACHED_FILE_BYTES,
  MAX_GLOBAL_PROJECT_CACHE_BYTES,
  MAX_PROJECT_CACHE_BYTES,
  PROJECT_CACHE_HANDLE_KEY,
  type CacheSingleProjectFileResult,
  type CachedProjectFileRecord,
  type ClearProjectCacheResult,
  type LoadPersistedHandleResult,
  type LoadPersistedProjectResult,
  type PersistedProjectState,
  type PersistedProjectUiPatch,
  type ProjectCacheMode,
  type ProjectCacheWarningCode,
  type ProjectRegistryEntryPatch,
  type ProjectStorageBackend,
  type ProjectStorageMode,
  type ProjectStorageOptions,
  type RemoveProjectResult,
  type SavePersistedHandleResult,
  type SavePersistedProjectResult,
  type StorageEstimateLike,
  type UpdatePersistedProjectUiResult,
} from './storageTypes';

async function resolveStorageEstimate(
  options?: ProjectStorageOptions,
): Promise<StorageEstimateLike | null> {
  try {
    if (options?.estimateStorage) {
      return (await options.estimateStorage()) ?? null;
    }
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      return (await navigator.storage.estimate()) ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

async function syncRegistryCacheBytes(
  backend: ProjectStorageBackend,
  projectIds: Iterable<string>,
): Promise<void> {
  const uniqueIds = Array.from(new Set(projectIds)).filter((id) => id.length > 0);
  if (uniqueIds.length === 0) return;
  if (!backend.getProjectRegistryEntry || !backend.putProjectRegistryEntry) return;

  const allFiles = (await backend.listAllFileRecordsMeta?.()) ?? [];
  const allElectronic = (await backend.listElectronicCacheMeta?.()) ?? [];

  for (const pid of uniqueIds) {
    const existing = await backend.getProjectRegistryEntry(pid);
    if (!existing) continue;
    let cachedFileBytes = 0;
    for (const file of allFiles) {
      if (file.projectId === pid) {
        cachedFileBytes += Math.max(0, file.size);
      }
    }
    let cachedElectronicBytes = 0;
    for (const elec of allElectronic) {
      if (elec.projectId === pid) {
        cachedElectronicBytes += Math.max(0, elec.approxBytes);
      }
    }
    if (
      existing.cachedFileBytes !== cachedFileBytes ||
      existing.cachedElectronicBytes !== cachedElectronicBytes
    ) {
      await backend.putProjectRegistryEntry({
        ...existing,
        cachedFileBytes,
        cachedElectronicBytes,
      });
    }
  }
}

async function executeCombinedEmergencyEviction(
  backend: ProjectStorageBackend,
  activeProjectId: string | null,
  bytesToFree: number,
): Promise<readonly string[]> {
  const existingElectronic = (await backend.listElectronicCacheMeta?.()) ?? [];
  const existingFiles = (await backend.listAllFileRecordsMeta?.()) ?? [];
  const projects = (await backend.listProjects?.()) ?? [];

  const plan = planCrossProjectCombinedEvictions({
    existingElectronic,
    existingFiles,
    projects,
    activeProjectId,
    bytesToFree,
  });

  const affectedProjects = new Set<string>();
  const elecByKey = new Map(existingElectronic.map((e) => [e.key, e]));

  for (const key of plan.evictedElectronicKeys) {
    await backend.deleteElectronicCache?.(key);
    const pid = elecByKey.get(key)?.projectId;
    if (pid) affectedProjects.add(pid);
  }
  for (const file of plan.evictedFileRecords) {
    await backend.deleteFileRecord?.(file.storageKey);
    if (file.projectId) affectedProjects.add(file.projectId);
  }

  return Array.from(affectedProjects);
}

/**
 * List all registered projects ordered by `lastOpenedAt` descending.
 */
export async function listRegisteredProjects(options?: ProjectStorageOptions): Promise<{
  readonly projects: readonly ProjectRegistryEntry[];
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  if (!primary || !primary.listProjects) {
    const projects = (await fallback.listProjects?.()) ?? [];
    return {
      projects,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    const projects = await primary.listProjects();
    if (projects.length > 0) {
      return {
        projects,
        storageMode: primary.mode,
        warning: null,
      };
    }
    const fallbackProjects = (await fallback.listProjects?.()) ?? [];
    if (fallbackProjects.length > 0) {
      return {
        projects: fallbackProjects,
        storageMode: 'memory',
        warning: null,
      };
    }
    return {
      projects: [],
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    const projects = (await fallback.listProjects?.()) ?? [];
    return {
      projects,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}

/**
 * Retrieve the currently persisted active project ID, or `null` if none is active.
 */
export async function getActiveProjectId(
  options?: ProjectStorageOptions,
): Promise<string | null> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  if (!primary || !primary.getActiveProjectId) {
    return (await fallback.getActiveProjectId?.()) ?? null;
  }

  try {
    const primaryId = await primary.getActiveProjectId();
    if (primaryId) return primaryId;
    return (await fallback.getActiveProjectId?.()) ?? null;
  } catch {
    return (await fallback.getActiveProjectId?.()) ?? null;
  }
}

/**
 * Persist a new `activeProjectId` and touch its `lastOpenedAt` timestamp when registered.
 */
export async function setActiveProjectId(
  projectId: string | null,
  options?: ProjectStorageOptions,
): Promise<{
  readonly activeProjectId: string | null;
  readonly storageMode: ProjectStorageMode;
  readonly warning: ProjectCacheWarningCode | null;
}> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const now = options?.now ?? Date.now;

  const applyOnBackend = async (backend: ProjectStorageBackend): Promise<void> => {
    await backend.setActiveProjectId?.(projectId);
    if (projectId && backend.getProjectRegistryEntry && backend.putProjectRegistryEntry) {
      const existing = await backend.getProjectRegistryEntry(projectId);
      if (existing) {
        await backend.putProjectRegistryEntry({
          ...existing,
          lastOpenedAt: now(),
        });
      }
    }
  };

  if (!primary || !primary.setActiveProjectId) {
    await applyOnBackend(fallback);
    return {
      activeProjectId: projectId,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    await applyOnBackend(primary);
    return {
      activeProjectId: projectId,
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    await applyOnBackend(fallback);
    return {
      activeProjectId: projectId,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}

/**
 * Patch metadata fields on an existing `ProjectRegistryEntry`.
 */
export async function updateProjectRegistryMetadata(
  projectId: string,
  patch: ProjectRegistryEntryPatch,
  options?: ProjectStorageOptions,
): Promise<ProjectRegistryEntry | null> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  const applyPatch = async (
    backend: ProjectStorageBackend,
  ): Promise<ProjectRegistryEntry | null> => {
    if (!backend.getProjectRegistryEntry || !backend.putProjectRegistryEntry) return null;
    const existing = await backend.getProjectRegistryEntry(projectId);
    if (!existing) return null;
    const next: ProjectRegistryEntry = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.sourceKind !== undefined ? { sourceKind: patch.sourceKind } : {}),
      ...(patch.lastOpenedAt !== undefined ? { lastOpenedAt: patch.lastOpenedAt } : {}),
      ...(patch.fileCount !== undefined ? { fileCount: patch.fileCount } : {}),
      ...(patch.nodeCount !== undefined ? { nodeCount: patch.nodeCount } : {}),
      ...(patch.cachedFileBytes !== undefined ? { cachedFileBytes: patch.cachedFileBytes } : {}),
      ...(patch.cachedElectronicBytes !== undefined
        ? { cachedElectronicBytes: patch.cachedElectronicBytes }
        : {}),
      ...(patch.hasPersistedHandle !== undefined
        ? { hasPersistedHandle: patch.hasPersistedHandle }
        : {}),
      ...(patch.rootPathLabel !== undefined ? { rootPathLabel: patch.rootPathLabel } : {}),
    };
    await backend.putProjectRegistryEntry(next);
    return next;
  };

  if (!primary) {
    return applyPatch(fallback);
  }
  try {
    const updated = await applyPatch(primary);
    if (updated) return updated;
    return applyPatch(fallback);
  } catch {
    return applyPatch(fallback);
  }
}

/**
 * Compute cross-project dynamic cache quota budgets and current byte usage snapshot.
 */
export async function computeProjectCacheQuotaSummary(
  options?: ProjectStorageOptions,
): Promise<ProjectCacheQuotaSummary> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const estimate = await resolveStorageEstimate(options);

  const readFromBackend = async (
    backend: ProjectStorageBackend,
  ): Promise<ProjectCacheQuotaSummary> => {
    const projects = (await backend.listProjects?.()) ?? [];
    const allFiles = (await backend.listAllFileRecordsMeta?.()) ?? [];
    const allElectronic = (await backend.listElectronicCacheMeta?.()) ?? [];

    const usedFileBytes = allFiles.reduce((sum, item) => sum + Math.max(0, item.size), 0);
    const usedElectronicBytes = allElectronic.reduce(
      (sum, item) => sum + Math.max(0, item.approxBytes),
      0,
    );

    const projectCount = projects.length;
    const effectiveFileBudgetBytes = computeDynamicFileCacheBudget(
      Math.max(1, projectCount),
      estimate,
      {
        perProjectBaseBytes: options?.maxTotalBytes,
        globalHardCapBytes: options?.globalMaxFileBytes,
        freeSpaceRatio: options?.fileFreeSpaceRatio,
      },
    );
    const effectiveElectronicBudgetBytes = computeDynamicElectronicCacheBudget(
      Math.max(1, projectCount),
      estimate,
    );

    const browserUsageBytes =
      estimate && typeof estimate.usage === 'number' && Number.isFinite(estimate.usage)
        ? estimate.usage
        : null;
    const browserQuotaBytes =
      estimate && typeof estimate.quota === 'number' && Number.isFinite(estimate.quota)
        ? estimate.quota
        : null;

    return {
      projectCount,
      usedFileBytes,
      effectiveFileBudgetBytes,
      usedElectronicBytes,
      effectiveElectronicBudgetBytes,
      totalUsedBytes: usedFileBytes + usedElectronicBytes,
      totalEffectiveBudgetBytes: effectiveFileBudgetBytes + effectiveElectronicBudgetBytes,
      browserUsageBytes,
      browserQuotaBytes,
    };
  };

  if (!primary) {
    return readFromBackend(fallback);
  }
  try {
    const primarySummary = await readFromBackend(primary);
    if (primarySummary.projectCount > 0 || primarySummary.totalUsedBytes > 0) {
      return primarySummary;
    }
    const fallbackSummary = await readFromBackend(fallback);
    if (fallbackSummary.projectCount > 0 || fallbackSummary.totalUsedBytes > 0) {
      return fallbackSummary;
    }
    return primarySummary;
  } catch {
    return readFromBackend(fallback);
  }
}

/**
 * Load the persisted project metadata and UI state (`referenceNodeId`,
 * `expandedNodeIds`, `activeNodeId`). Falls back to in-memory cache cleanly.
 */
export async function loadPersistedProject(
  options?: ProjectStorageOptions,
): Promise<LoadPersistedProjectResult> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const targetProjectId = options?.projectId;

  if (!primary) {
    const state = await fallback.loadMeta(targetProjectId);
    return {
      state,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    const state = await primary.loadMeta(targetProjectId);
    if (state) {
      return {
        state,
        storageMode: primary.mode,
        warning: null,
      };
    }
    const fallbackState = await fallback.loadMeta(targetProjectId);
    if (fallbackState) {
      return {
        state: fallbackState,
        storageMode: 'memory',
        warning: null,
      };
    }
    return {
      state: null,
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    const state = await fallback.loadMeta(targetProjectId);
    return {
      state,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}

/**
 * Read a single cached structure file's text by `relativePath`.
 * Checks fallback memory cache first, then the primary IndexedDB backend.
 */
export async function loadCachedProjectFile(
  relativePath: string,
  options?: ProjectStorageOptions,
): Promise<string | null> {
  const targetProjectId = options?.projectId;
  const fallback = resolveFallbackBackend(options);
  const fromFallback = await fallback.getFileText(relativePath, targetProjectId);
  if (fromFallback !== null) {
    return fromFallback;
  }

  const primary = resolvePrimaryBackend(options);
  if (!primary) return null;

  try {
    return await primary.getFileText(relativePath, targetProjectId);
  } catch {
    return null;
  }
}

/**
 * Read-through single-file cache write for handle-lazy projects.
 * Writes ONLY into the `files` store (never rewrites `meta`), enforcing the
 * per-file cap (`<= 2 MB` default), per-project budget (`<= 50 MB` default), and
 * dynamic multi-project global budget with non-active project LRU eviction.
 * Never throws on `QuotaExceededError` or unavailable IndexedDB.
 */
export async function cacheSingleProjectFile(
  relativePath: string,
  text: string,
  options?: ProjectStorageOptions,
): Promise<CacheSingleProjectFileResult> {
  const maxFileBytes = options?.maxFileBytes ?? MAX_CACHED_FILE_BYTES;
  const perProjectBudget = options?.maxTotalBytes ?? MAX_PROJECT_CACHE_BYTES;
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const targetMode = primary && primary.putFileRecord ? primary.mode : 'memory';

  const actualBytes = measureUtf8Bytes(text);
  if (actualBytes <= 0) {
    return {
      cached: false,
      size: 0,
      storageMode: targetMode,
      warning: null,
    };
  }

  if (actualBytes > maxFileBytes) {
    return {
      cached: false,
      size: actualBytes,
      storageMode: targetMode,
      warning: 'size-limit-skipped',
    };
  }

  const normalizedRelPath = normalizeCachePath(relativePath);
  const estimate = await resolveStorageEstimate(options);

  const checkBudgetAndPut = async (
    backend: ProjectStorageBackend,
  ): Promise<{ readonly cached: boolean; readonly warning: ProjectCacheWarningCode | null }> => {
    if (!backend.putFileRecord) {
      return { cached: false, warning: 'idb-unavailable' };
    }

    const targetPid = options?.projectId ?? (await backend.getActiveProjectId?.()) ?? '';
    const storageKey = targetPid
      ? buildNamespacedFileKey(targetPid, normalizedRelPath)
      : normalizedRelPath;

    const projects = (await backend.listProjects?.()) ?? [];
    const projectCount = Math.max(1, projects.length);
    const globalHardCap =
      options?.globalMaxFileBytes ??
      (options?.maxTotalBytes !== undefined
        ? Math.max(options.maxTotalBytes, projectCount * options.maxTotalBytes)
        : MAX_GLOBAL_PROJECT_CACHE_BYTES);
    const effectiveGlobalBudget = computeDynamicFileCacheBudget(projectCount, estimate, {
      perProjectBaseBytes: perProjectBudget,
      globalHardCapBytes: globalHardCap,
      freeSpaceRatio: options?.fileFreeSpaceRatio,
    });
    const effectivePerProjectLimit = Math.min(perProjectBudget, effectiveGlobalBudget);

    if (backend.listFileRecordsMeta) {
      const existingForProject = await backend.listFileRecordsMeta(targetPid || undefined);
      let usedWithoutSelf = 0;
      for (const item of existingForProject) {
        if (normalizeCachePath(item.path) !== normalizedRelPath) {
          usedWithoutSelf += Math.max(0, item.size);
        }
      }
      if (usedWithoutSelf + actualBytes > effectivePerProjectLimit) {
        return { cached: false, warning: 'budget-limit-reached' };
      }
    }

    const affectedProjectIds = new Set<string>();
    if (targetPid) affectedProjectIds.add(targetPid);

    if (backend.listAllFileRecordsMeta) {
      const allFiles = await backend.listAllFileRecordsMeta();
      const eviction = planCrossProjectFileEvictions({
        existingFiles: allFiles,
        projects,
        activeProjectId: targetPid || null,
        incomingBytes: actualBytes,
        effectiveFileBudgetBytes: effectiveGlobalBudget,
        excludeStorageKeys: new Set([storageKey]),
        excludeProjectId: targetPid || null,
      });

      const currentGlobalWithoutSelf = allFiles
        .filter((f) => f.storageKey !== storageKey)
        .reduce((sum, f) => sum + Math.max(0, f.size), 0);

      if (currentGlobalWithoutSelf - eviction.freedBytes + actualBytes > effectiveGlobalBudget) {
        return { cached: false, warning: 'budget-limit-reached' };
      }

      for (const evicted of eviction.evictedFiles) {
        await backend.deleteFileRecord?.(evicted.storageKey);
        if (evicted.projectId) affectedProjectIds.add(evicted.projectId);
      }
    }

    const isMultiProject = typeof backend.listProjects === 'function';
    const record: CachedProjectFileRecord = {
      path: isMultiProject ? storageKey : normalizedRelPath,
      text,
      size: actualBytes,
      ...(targetPid ? { projectId: targetPid } : {}),
      relativePath: normalizedRelPath,
      tier: inferFileCacheTier(normalizedRelPath),
    };

    await backend.putFileRecord(record, targetPid || undefined);
    await syncRegistryCacheBytes(backend, affectedProjectIds);
    return { cached: true, warning: null };
  };

  if (!primary || !primary.putFileRecord) {
    const res = await checkBudgetAndPut(fallback);
    return {
      cached: res.cached,
      size: actualBytes,
      storageMode: 'memory',
      warning: res.warning ?? 'idb-unavailable',
    };
  }

  try {
    const res = await checkBudgetAndPut(primary);
    return {
      cached: res.cached,
      size: actualBytes,
      storageMode: primary.mode,
      warning: res.warning,
    };
  } catch (err) {
    if (isQuotaExceededError(err)) {
      // Attempt cross-project emergency eviction once before degrading
      try {
        const activePid = options?.projectId ?? (await primary.getActiveProjectId?.()) ?? null;
        const affected = await executeCombinedEmergencyEviction(
          primary,
          activePid,
          Math.max(actualBytes, 512 * 1024),
        );
        const retry = await checkBudgetAndPut(primary);
        await syncRegistryCacheBytes(primary, affected);
        if (retry.cached) {
          return {
            cached: true,
            size: actualBytes,
            storageMode: primary.mode,
            warning: null,
          };
        }
      } catch {
        // Fall through to memory degradation
      }
    }
    const warning: ProjectCacheWarningCode = isQuotaExceededError(err)
      ? 'quota-exceeded'
      : 'idb-unavailable';
    try {
      await checkBudgetAndPut(fallback);
    } catch {
      // Ignore fallback write errors
    }
    return {
      cached: false,
      size: actualBytes,
      storageMode: 'memory',
      warning,
    };
  }
}

/**
 * Persist a project index and lightweight structure files (`role === 'structure'`,
 * `0 < size <= 2 MB`, up to `50 MB` per-project base and `250 MB` dynamic global cap),
 * registering or updating its `ProjectRegistryEntry` in the IndexedDB v3 `projects` store.
 */
export async function savePersistedProject(
  state: PersistedProjectState,
  files: ReadonlyMap<string, string> | readonly CachedProjectFileRecord[],
  options?: ProjectStorageOptions,
): Promise<SavePersistedProjectResult> {
  const maxFileBytes = options?.maxFileBytes ?? MAX_CACHED_FILE_BYTES;
  const maxElectronicFileBytes =
    options?.maxElectronicFileBytes ?? MAX_CACHED_ELECTRONIC_FILE_BYTES;
  const perProjectMaxBytes = options?.maxTotalBytes ?? MAX_PROJECT_CACHE_BYTES;
  const cacheMode: ProjectCacheMode = options?.cacheMode ?? 'full';
  const now = options?.now ?? Date.now;

  const projectId = options?.projectId ?? state.index.id;
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const estimate = await resolveStorageEstimate(options);

  const inspectBackend = primary ?? fallback;
  let existingProjects: readonly ProjectRegistryEntry[] = [];
  try {
    existingProjects = (await inspectBackend.listProjects?.()) ?? [];
  } catch {
    existingProjects = [];
  }
  const projectedProjectCount = existingProjects.some((p) => p.projectId === projectId)
    ? Math.max(1, existingProjects.length)
    : existingProjects.length + 1;

  const globalHardCap =
    options?.globalMaxFileBytes ??
    (options?.maxTotalBytes !== undefined
      ? Math.max(options.maxTotalBytes, MAX_GLOBAL_PROJECT_CACHE_BYTES)
      : MAX_GLOBAL_PROJECT_CACHE_BYTES);
  const effectiveGlobalFileBudget = computeDynamicFileCacheBudget(projectedProjectCount, estimate, {
    perProjectBaseBytes: perProjectMaxBytes,
    globalHardCapBytes: globalHardCap,
    freeSpaceRatio: options?.fileFreeSpaceRatio,
  });
  const effectivePerProjectBudget = Math.min(perProjectMaxBytes, effectiveGlobalFileBudget);

  const fileTextMap = normalizeInputFilesMap(files);
  const plan = planStructureCacheSelection(state.index, {
    maxFileBytes,
    maxElectronicFileBytes,
    maxTotalBytes: effectivePerProjectBudget,
    cacheMode,
  });

  const acceptedRecords: CachedProjectFileRecord[] = [];
  const acceptedPaths = new Set<string>();
  let totalCachedBytes = 0;
  let skippedOversizeCount = plan.skippedOversizeCount;
  let skippedBudgetCount = plan.skippedBudgetCount;

  for (const item of plan.selected) {
    const text = fileTextMap.get(item.entry.relativePath);
    if (typeof text !== 'string') continue;
    const actualBytes = measureUtf8Bytes(text);
    if (actualBytes <= 0) continue;
    const itemCap = item.tier === 'electronic' ? maxElectronicFileBytes : maxFileBytes;
    if (actualBytes > itemCap) {
      skippedOversizeCount += 1;
      continue;
    }
    if (totalCachedBytes + actualBytes > effectivePerProjectBudget) {
      skippedBudgetCount += 1;
      continue;
    }
    const normalizedRelPath = normalizeCachePath(item.entry.relativePath);
    acceptedRecords.push({
      path: normalizedRelPath,
      text,
      size: actualBytes,
      projectId,
      relativePath: normalizedRelPath,
      tier: item.tier,
    });
    acceptedPaths.add(item.entry.relativePath);
    totalCachedBytes += actualBytes;
  }

  const warnings: ProjectCacheWarningCode[] = [];
  if (skippedOversizeCount > 0) {
    warnings.push('size-limit-skipped');
  }
  if (skippedBudgetCount > 0) {
    warnings.push('budget-limit-reached');
  }

  const updatedIndex = applyCachedFlagsToProjectIndex(
    state.index.id === projectId ? state.index : { ...state.index, id: projectId },
    acceptedPaths,
  );
  const updatedState: PersistedProjectState = {
    ...state,
    index: updatedIndex,
  };

  const cleanupStaleStores = async (target: ProjectStorageBackend): Promise<void> => {
    if (!options?.preserveElectronicCache) {
      try {
        await target.clearElectronicCache?.(projectId);
      } catch {
        // Ignore cleanup failures
      }
    }
    if (options?.preserveHandle) {
      // Adopt legacy unowned `'active'` handle into this projectId if not yet scoped
      try {
        const scoped = await target.loadHandle?.(projectId);
        if (!scoped) {
          const allHandles = (await target.listHandles?.()) ?? [];
          const legacyActive = allHandles.find(
            (h) => h.key === PROJECT_CACHE_HANDLE_KEY && (!h.projectId || h.projectId === projectId),
          );
          if (legacyActive) {
            await target.saveHandle?.(
              { ...legacyActive, key: projectId, projectId },
              projectId,
            );
          }
        }
      } catch {
        // Ignore handle adoption failures
      }
    } else {
      try {
        await target.clearHandle?.(projectId);
      } catch {
        // Ignore cleanup failures
      }
    }
  };

  const enforceCrossProjectFileQuotaAndPersist = async (
    target: ProjectStorageBackend,
  ): Promise<ProjectRegistryEntry> => {
    const affectedEvictedProjects = new Set<string>();
    const targetProjects = (await target.listProjects?.()) ?? [];

    if (target.listAllFileRecordsMeta) {
      const existingAllFiles = await target.listAllFileRecordsMeta();
      const nonSelfFiles = existingAllFiles.filter((f) => f.projectId !== projectId);
      const eviction = planCrossProjectFileEvictions({
        existingFiles: nonSelfFiles,
        projects: targetProjects,
        activeProjectId: projectId,
        incomingBytes: totalCachedBytes,
        effectiveFileBudgetBytes: effectiveGlobalFileBudget,
        excludeProjectId: projectId,
      });
      for (const evicted of eviction.evictedFiles) {
        await target.deleteFileRecord?.(evicted.storageKey);
        if (evicted.projectId) affectedEvictedProjects.add(evicted.projectId);
      }
    }

    await target.saveProject(updatedState, acceptedRecords);
    await target.setActiveProjectId?.(projectId);
    await cleanupStaleStores(target);

    const existingEntry = (await target.getProjectRegistryEntry?.(projectId)) ?? null;
    const persistedHandle = (await target.loadHandle?.(projectId)) ?? null;
    const electronicEntries = (await target.listElectronicCacheMeta?.(projectId)) ?? [];
    const cachedElectronicBytes = electronicEntries.reduce(
      (sum, entry) => sum + Math.max(0, entry.approxBytes),
      0,
    );
    const { fileCount, nodeCount } = countProjectIndexMetrics(updatedIndex);
    const timestamp = now();

    const registryEntry: ProjectRegistryEntry = {
      projectId,
      name: updatedIndex.name,
      sourceKind:
        options?.sourceKind ??
        existingEntry?.sourceKind ??
        deriveProjectSourceKind(updatedIndex.sourceType, persistedHandle?.kind ?? null),
      createdAt: existingEntry?.createdAt ?? (updatedIndex.importedAt || timestamp),
      lastOpenedAt: timestamp,
      fileCount,
      nodeCount,
      cachedFileBytes: totalCachedBytes,
      cachedElectronicBytes,
      hasPersistedHandle: Boolean(persistedHandle),
      rootPathLabel:
        options?.rootPathLabel ??
        persistedHandle?.name ??
        existingEntry?.rootPathLabel ??
        updatedIndex.name,
    };

    await target.putProjectRegistryEntry?.(registryEntry);
    if (affectedEvictedProjects.size > 0) {
      await syncRegistryCacheBytes(target, affectedEvictedProjects);
    }
    return registryEntry;
  };

  if (!primary) {
    const registryEntry = await enforceCrossProjectFileQuotaAndPersist(fallback);
    warnings.push('idb-unavailable');
    return {
      persisted: false,
      storageMode: 'memory',
      cachedFileCount: acceptedRecords.length,
      skippedOversizeCount,
      skippedBudgetCount,
      totalCachedBytes,
      warnings,
      state: updatedState,
      registryEntry,
    };
  }

  try {
    const registryEntry = await enforceCrossProjectFileQuotaAndPersist(primary);
    await fallback.clear();
    return {
      persisted: primary.mode === 'indexeddb',
      storageMode: primary.mode,
      cachedFileCount: acceptedRecords.length,
      skippedOversizeCount,
      skippedBudgetCount,
      totalCachedBytes,
      warnings,
      state: updatedState,
      registryEntry,
    };
  } catch (err) {
    if (isQuotaExceededError(err)) {
      try {
        const affected = await executeCombinedEmergencyEviction(
          primary,
          projectId,
          Math.max(totalCachedBytes, 1024 * 1024),
        );
        const registryEntry = await enforceCrossProjectFileQuotaAndPersist(primary);
        await syncRegistryCacheBytes(primary, affected);
        await fallback.clear();
        return {
          persisted: primary.mode === 'indexeddb',
          storageMode: primary.mode,
          cachedFileCount: acceptedRecords.length,
          skippedOversizeCount,
          skippedBudgetCount,
          totalCachedBytes,
          warnings,
          state: updatedState,
          registryEntry,
        };
      } catch {
        // Fall through to memory degradation
      }
    }
    const registryEntry = await enforceCrossProjectFileQuotaAndPersist(fallback);
    warnings.push(isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable');
    return {
      persisted: false,
      storageMode: 'memory',
      cachedFileCount: acceptedRecords.length,
      skippedOversizeCount,
      skippedBudgetCount,
      totalCachedBytes,
      warnings,
      state: updatedState,
      registryEntry,
    };
  }
}

/**
 * Lightweight metadata-only update for project UI state (`referenceNodeId`,
 * `expandedNodeIds`, `activeNodeId`, `groupOverrides`) without rewriting cached files.
 */
export async function updatePersistedProjectUiState(
  patch: PersistedProjectUiPatch,
  options?: ProjectStorageOptions,
): Promise<UpdatePersistedProjectUiResult> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const targetProjectId = options?.projectId;

  const applyPatch = (current: PersistedProjectState): PersistedProjectState => ({
    ...current,
    ...(patch.index !== undefined ? { index: patch.index } : {}),
    ...(patch.referenceNodeId !== undefined
      ? { referenceNodeId: patch.referenceNodeId }
      : {}),
    ...(patch.expandedNodeIds !== undefined
      ? { expandedNodeIds: [...patch.expandedNodeIds] }
      : {}),
    ...(patch.activeNodeId !== undefined ? { activeNodeId: patch.activeNodeId } : {}),
    ...(patch.groupOverrides !== undefined
      ? { groupOverrides: { ...patch.groupOverrides } }
      : {}),
  });

  const syncIndexMetricsOnRegistry = async (
    backend: ProjectStorageBackend,
    nextState: PersistedProjectState,
  ): Promise<void> => {
    if (!patch.index || !backend.getProjectRegistryEntry || !backend.putProjectRegistryEntry) {
      return;
    }
    const existing = await backend.getProjectRegistryEntry(nextState.index.id);
    if (!existing) return;
    const { fileCount, nodeCount } = countProjectIndexMetrics(nextState.index);
    await backend.putProjectRegistryEntry({
      ...existing,
      name: nextState.index.name,
      fileCount,
      nodeCount,
    });
  };

  if (!primary) {
    const current = await fallback.loadMeta(targetProjectId);
    if (!current) {
      return { updated: false, storageMode: 'memory', warning: 'idb-unavailable' };
    }
    const nextState = applyPatch(current);
    await fallback.updateMeta(nextState, targetProjectId ?? nextState.index.id);
    await syncIndexMetricsOnRegistry(fallback, nextState);
    return { updated: true, storageMode: 'memory', warning: 'idb-unavailable' };
  }

  try {
    const current = await primary.loadMeta(targetProjectId);
    if (current) {
      const nextState = applyPatch(current);
      await primary.updateMeta(nextState, targetProjectId ?? nextState.index.id);
      await syncIndexMetricsOnRegistry(primary, nextState);
      return { updated: true, storageMode: primary.mode, warning: null };
    }
    const fallbackCurrent = await fallback.loadMeta(targetProjectId);
    if (fallbackCurrent) {
      const nextState = applyPatch(fallbackCurrent);
      await fallback.updateMeta(nextState, targetProjectId ?? nextState.index.id);
      await syncIndexMetricsOnRegistry(fallback, nextState);
      return { updated: true, storageMode: 'memory', warning: null };
    }
    return { updated: false, storageMode: primary.mode, warning: null };
  } catch (err) {
    const warning: ProjectCacheWarningCode = isQuotaExceededError(err)
      ? 'quota-exceeded'
      : 'idb-unavailable';
    const fallbackCurrent = await fallback.loadMeta(targetProjectId);
    if (fallbackCurrent) {
      const nextState = applyPatch(fallbackCurrent);
      await fallback.updateMeta(nextState, targetProjectId ?? nextState.index.id);
      await syncIndexMetricsOnRegistry(fallback, nextState);
      return { updated: true, storageMode: 'memory', warning };
    }
    return { updated: false, storageMode: 'memory', warning };
  }
}

/**
 * Clear ONLY cached files (`files`) and binary electronic cache (`electronic_cache`)
 * for a single project while strictly preserving its `projects` registry entry,
 * directory tree `meta`, and persisted native handle (`handles`).
 */
export async function clearProjectCacheData(
  projectId: string,
  options?: ProjectStorageOptions,
): Promise<ClearProjectCacheResult> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  const clearOnBackend = async (backend: ProjectStorageBackend): Promise<void> => {
    await backend.clearProjectFiles?.(projectId);
    await backend.clearElectronicCache?.(projectId);
    const meta = await backend.loadMeta(projectId);
    if (meta) {
      const uncachedIndex = applyCachedFlagsToProjectIndex(meta.index, new Set());
      if (uncachedIndex !== meta.index) {
        await backend.updateMeta({ ...meta, index: uncachedIndex }, projectId);
      }
    }
    if (backend.getProjectRegistryEntry && backend.putProjectRegistryEntry) {
      const entry = await backend.getProjectRegistryEntry(projectId);
      if (entry) {
        await backend.putProjectRegistryEntry({
          ...entry,
          cachedFileBytes: 0,
          cachedElectronicBytes: 0,
        });
      }
    }
  };

  await clearOnBackend(fallback);
  if (!primary) {
    return {
      cleared: true,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    await clearOnBackend(primary);
    return {
      cleared: true,
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    return {
      cleared: false,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}

/**
 * Remove a registered project completely across all 5 stores (`projects`, `meta`,
 * `files`, `handles`, `electronic_cache`) and resolve the next fallback active project
 * (most recently opened remaining project, or `null` if none remain).
 */
export async function removePersistedProject(
  projectId: string,
  options?: ProjectStorageOptions,
): Promise<RemoveProjectResult> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  const removeOnBackend = async (
    backend: ProjectStorageBackend,
  ): Promise<string | null> => {
    const activeBefore = (await backend.getActiveProjectId?.()) ?? null;
    if (backend.deleteProjectData) {
      await backend.deleteProjectData(projectId);
    } else {
      await backend.clear();
    }
    const remaining = (await backend.listProjects?.()) ?? [];
    let nextActiveId: string | null = activeBefore;
    if (activeBefore === projectId || !activeBefore) {
      nextActiveId = remaining[0]?.projectId ?? null;
      await backend.setActiveProjectId?.(nextActiveId);
    }
    return nextActiveId;
  };

  const fallbackNextId = await removeOnBackend(fallback);
  if (!primary) {
    return {
      removed: true,
      nextActiveProjectId: fallbackNextId,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    const nextActiveProjectId = await removeOnBackend(primary);
    return {
      removed: true,
      nextActiveProjectId,
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    return {
      removed: false,
      nextActiveProjectId: fallbackNextId,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}

/**
 * Clear persisted project data. When `options.projectId` is provided, removes only
 * that project; otherwise wipes all stores across IndexedDB and fallback memory.
 */
export async function clearPersistedProject(options?: ProjectStorageOptions): Promise<void> {
  if (options?.projectId) {
    await removePersistedProject(options.projectId, options);
    return;
  }

  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  await fallback.clear();
  await fallback.clearHandle?.();
  await fallback.clearElectronicCache?.();
  if (!primary) return;

  try {
    await primary.clear();
  } catch {
    // Ignore storage clear errors when IndexedDB is blocked or unavailable
  }
  try {
    await primary.clearHandle?.();
  } catch {
    // Ignore handle clear failures
  }
  try {
    await primary.clearElectronicCache?.();
  } catch {
    // Ignore electronic cache clear failures
  }
}

/**
 * Persist a File System Access handle into the IndexedDB `handles` store scoped by `projectId`.
 * Gracefully skips when the runtime cannot structured-clone handles (`DataCloneError`).
 */
export async function savePersistedProjectHandle(
  record: PersistedProjectHandleRecord,
  options?: ProjectStorageOptions,
): Promise<SavePersistedHandleResult> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const targetProjectId =
    options?.projectId ??
    record.projectId ??
    (record.key !== PROJECT_CACHE_HANDLE_KEY ? record.key : undefined);

  const markRegistryHandle = async (backend: ProjectStorageBackend): Promise<void> => {
    const pid = targetProjectId ?? (await backend.getActiveProjectId?.()) ?? undefined;
    if (!pid || !backend.getProjectRegistryEntry || !backend.putProjectRegistryEntry) return;
    const entry = await backend.getProjectRegistryEntry(pid);
    if (!entry) return;
    await backend.putProjectRegistryEntry({
      ...entry,
      hasPersistedHandle: true,
      sourceKind: record.kind === 'directory' ? 'directory-handle' : 'zip-handle',
      rootPathLabel: record.name || entry.rootPathLabel,
    });
  };

  if (!primary || !primary.saveHandle) {
    await fallback.saveHandle?.(record, targetProjectId);
    await markRegistryHandle(fallback);
    return {
      saved: false,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    await primary.saveHandle(record, targetProjectId);
    await markRegistryHandle(primary);
    await fallback.clearHandle?.(targetProjectId);
    return {
      saved: true,
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    if (isDataCloneError(err)) {
      await fallback.saveHandle?.(record, targetProjectId);
      return {
        saved: false,
        storageMode: 'memory',
        warning: 'handle-uncloneable',
      };
    }
    await fallback.saveHandle?.(record, targetProjectId);
    return {
      saved: false,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}

/**
 * Load a persisted File System Access handle record (scoped by `options.projectId`
 * or falling back to active project), or `null` if none exists.
 */
export async function loadPersistedProjectHandle(
  options?: ProjectStorageOptions,
): Promise<LoadPersistedHandleResult> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const targetProjectId = options?.projectId;

  if (!primary || !primary.loadHandle) {
    const record = (await fallback.loadHandle?.(targetProjectId)) ?? null;
    return {
      record,
      storageMode: 'memory',
      warning: 'idb-unavailable',
    };
  }

  try {
    const record = await primary.loadHandle(targetProjectId);
    if (record) {
      return {
        record,
        storageMode: primary.mode,
        warning: null,
      };
    }
    const fallbackRecord = (await fallback.loadHandle?.(targetProjectId)) ?? null;
    if (fallbackRecord) {
      return {
        record: fallbackRecord,
        storageMode: 'memory',
        warning: null,
      };
    }
    return {
      record: null,
      storageMode: primary.mode,
      warning: null,
    };
  } catch (err) {
    const record = (await fallback.loadHandle?.(targetProjectId)) ?? null;
    return {
      record,
      storageMode: 'memory',
      warning: isQuotaExceededError(err) ? 'quota-exceeded' : 'idb-unavailable',
    };
  }
}

/**
 * List all persisted File System Access handle records across registered projects.
 */
export async function listPersistedProjectHandles(
  options?: ProjectStorageOptions,
): Promise<readonly PersistedProjectHandleRecord[]> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);

  if (!primary || !primary.listHandles) {
    return (await fallback.listHandles?.()) ?? [];
  }

  try {
    const records = await primary.listHandles();
    if (records.length > 0) return records;
    return (await fallback.listHandles?.()) ?? [];
  } catch {
    return (await fallback.listHandles?.()) ?? [];
  }
}

/**
 * Delete a persisted File System Access handle record for a specific project (or active project).
 */
export async function deletePersistedProjectHandle(
  options?: ProjectStorageOptions,
): Promise<void> {
  const primary = resolvePrimaryBackend(options);
  const fallback = resolveFallbackBackend(options);
  const targetProjectId = options?.projectId;

  const clearOnBackend = async (backend: ProjectStorageBackend): Promise<void> => {
    await backend.clearHandle?.(targetProjectId);
    const pid = targetProjectId ?? (await backend.getActiveProjectId?.()) ?? undefined;
    if (pid && backend.getProjectRegistryEntry && backend.putProjectRegistryEntry) {
      const entry = await backend.getProjectRegistryEntry(pid);
      if (entry && entry.hasPersistedHandle) {
        await backend.putProjectRegistryEntry({
          ...entry,
          hasPersistedHandle: false,
        });
      }
    }
  };

  await clearOnBackend(fallback);
  if (!primary) return;
  try {
    await clearOnBackend(primary);
  } catch {
    // Ignore handle clear errors
  }
}

