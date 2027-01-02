/**
 * Pure TypeScript headless controller for band unfolding computation,
 * Cache-First / Write-Through `electronic_cache` persistence (DW-03),
 * AbortController cancellation with committed-state rollback (DW-02 / ADR-073),
 * and RAM-only standalone `WAVECAR` attachment (ADR-038 / ADR-041).
 *
 * Architecture invariant (ADR-067): strictly zero React, DOM, Three.js, or `src/components/` imports.
 */
import {
  parseExplicitUnfoldingKpoints,
  resolveReferenceFermi,
  UnfoldingError,
  type GammaHalfAxis,
  type UnfoldedBandData,
  type UnfoldingDiagnostics,
  type UnfoldingKpointsMetadata,
  type UnfoldingProgress,
} from '../../analysis/electronic';
import type { Mat3 } from '../../core';
import {
  computeUnfoldedCacheKey,
  type ProjectFileEntry,
  type ProjectIndex,
  type ProjectTreeNode,
} from '../../project';
import {
  collectUnfoldingSourcePaths,
  computeBundleCacheKey,
  computeUnfoldingPathHash,
  createEmptyStash,
  deriveFallbackUnfoldingDiagnostics,
  formatUnfoldingEnergyWindowKey,
  stripBom,
  tryReadGuardedUnfoldedCache,
  writeThroughGuardedUnfoldedCache,
} from './electronicLoadHelpers';
import {
  resolveElectronicPrefsStorage,
  savePersistedElectronicPlotPrefs,
} from './electronicPlotPrefs';
import {
  buildStandaloneElectronicCacheKey,
  cloneUnfoldingConfig,
  formatElectronicLeafTitle,
  getActiveElectronicTab,
  openStandaloneElectronicTab,
  updateElectronicTab,
} from './electronicTabs';
import {
  IDLE_PROGRESS,
  MAX_ELECTRONIC_TABS,
  STANDALONE_ELECTRONIC_CACHE_PROJECT_ID,
  type ElectronicLoadedFileItem,
  type ElectronicPlotSettings,
  type ElectronicTabUnfoldingConfig,
  type ElectronicTabsState,
  type ElectronicUnfoldingActionsController,
  type ElectronicWorkspaceRuntimeContext,
  type UnfoldingKPathSpec,
} from './electronicWorkspaceTypes';
import {
  createBandUnfoldingWorkerClient,
  type BinarySliceSourceLike,
} from './unfoldingWorkerClient';

const IDENTITY_MAT3: Mat3 = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

interface ResolvedProjectWavecarSource {
  readonly nodeId: string;
  readonly relativePath: string;
  readonly size: number;
  readonly lastModified?: number;
}

function normalizeRelativePath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '').trim();
}

function findProjectWavecarByPath(
  index: ProjectIndex | null,
  targetPath: string,
): ResolvedProjectWavecarSource | null {
  if (!index) return null;
  const normalizedTarget = normalizeRelativePath(targetPath);
  if (!normalizedTarget) return null;

  const visit = (nodes: readonly ProjectTreeNode[]): ResolvedProjectWavecarSource | null => {
    for (const node of nodes) {
      const wf = node.calculation?.wavecarFile ?? null;
      if (wf && normalizeRelativePath(wf.relativePath) === normalizedTarget) {
        return {
          nodeId: node.id,
          relativePath: wf.relativePath,
          size: wf.size,
          lastModified: wf.lastModified,
        };
      }
      const files = node.calculation?.files ?? [];
      for (const file of files) {
        if (normalizeRelativePath(file.relativePath) === normalizedTarget) {
          return {
            nodeId: node.id,
            relativePath: file.relativePath,
            size: file.size,
            lastModified: file.lastModified,
          };
        }
      }
      if (node.children.length > 0) {
        const hit = visit(node.children);
        if (hit) return hit;
      }
    }
    return null;
  };

  return visit(index.rootNodes);
}

function findProjectFileInNode(
  index: ProjectIndex | null,
  nodeId: string,
  relativePath: string,
): ProjectFileEntry | null {
  if (!index) return null;
  const normalizedTarget = normalizeRelativePath(relativePath);
  const visit = (nodes: readonly ProjectTreeNode[]): ProjectFileEntry | null => {
    for (const node of nodes) {
      if (node.id === nodeId) {
        const wf = node.calculation?.wavecarFile ?? null;
        if (wf && normalizeRelativePath(wf.relativePath) === normalizedTarget) {
          return wf;
        }
        const files = node.calculation?.files ?? [];
        return (
          files.find(
            (f) => normalizeRelativePath(f.relativePath) === normalizedTarget,
          ) ?? null
        );
      }
      if (node.children.length > 0) {
        const hit = visit(node.children);
        if (hit) return hit;
      }
    }
    return null;
  };
  return visit(index.rootNodes);
}

function mergeUniquePaths(
  base: readonly string[],
  additions: readonly string[],
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const p of base) {
    if (p && !seen.has(p)) {
      seen.add(p);
      result.push(p);
    }
  }
  for (const p of additions) {
    if (p && !seen.has(p)) {
      seen.add(p);
      result.push(p);
    }
  }
  return result;
}

function upsertLoadedFileByRole(
  current: readonly ElectronicLoadedFileItem[],
  item: ElectronicLoadedFileItem,
): readonly ElectronicLoadedFileItem[] {
  const filtered = current.filter((existing) => existing.role !== item.role);
  return [...filtered, item];
}

function isAbortLikeError(err: unknown): boolean {
  if (err instanceof UnfoldingError && err.code === 'ABORTED') return true;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

export type UnfoldingErrorGuidanceKind = 'zip-deflate' | 'zip64' | 'permission' | 'generic';

export function classifyUnfoldingErrorMessage(
  message: string | null | undefined,
): UnfoldingErrorGuidanceKind | null {
  if (!message) return null;
  const lower = message.toLowerCase();
  if (lower.includes('deflate') || lower.includes('zip -0')) {
    return 'zip-deflate';
  }
  if (lower.includes('zip64')) {
    return 'zip64';
  }
  if (
    lower.includes('permission') ||
    lower.includes('權限') ||
    lower.includes('授權')
  ) {
    return 'permission';
  }
  return 'generic';
}

function localizeUnfoldingError(err: unknown, t: (key: any, params?: any) => string): string {
  if (err instanceof UnfoldingError) {
    switch (err.code) {
      case 'UNSUPPORTED_VASP5_RTAG':
        return t('runtime.unfoldingUnsupportedVasp5');
      case 'INVALID_WAVECAR_HEADER':
        return t('runtime.unfoldingInvalidWavecarHeader');
      case 'NPLW_MISMATCH':
        return t('runtime.unfoldingNplwMismatch');
      case 'MATRIX_SINGULAR':
        return t('runtime.unfoldingMatrixSingular');
      case 'INVALID_KPATH':
        return t('runtime.unfoldingInvalidKpath');
      default:
        return err.message || t('runtime.unfoldingFailedFallback');
    }
  }
  return err instanceof Error ? err.message : t('runtime.unfoldingFailedFallback');
}

export function createElectronicUnfoldingActionsController(
  ctx: ElectronicWorkspaceRuntimeContext,
): ElectronicUnfoldingActionsController {
  const { refs, setters } = ctx;

  const commitTabsState = (next: ElectronicTabsState): void => {
    refs.tabsStateRef.current = next;
    setters.setTabsState(next);
  };

  const setShowUnfoldedPref = (showUnfolded: boolean): void => {
    const prev = refs.plotSettingsRef.current;
    if (prev.showUnfolded === showUnfolded) return;
    const next: ElectronicPlotSettings = {
      ...prev,
      showUnfolded,
    };
    refs.plotSettingsRef.current = next;
    setters.setPlotSettings(next);
    savePersistedElectronicPlotPrefs(
      next,
      resolveElectronicPrefsStorage(refs.plotPrefsStorageRef.current),
    );
  };

  const syncHotCacheWithUnfolded = (
    tabId: string | null,
    nextUnfolded: UnfoldedBandData | null,
    nextDiagnostics: UnfoldingDiagnostics | null,
    extraSourcePaths: readonly string[] = [],
  ): void => {
    if (!tabId) return;
    const existing = refs.hotCacheRef.current.peek(tabId);
    if (existing) {
      const mergedPaths =
        extraSourcePaths.length > 0
          ? mergeUniquePaths(existing.sourcePaths, extraSourcePaths)
          : existing.sourcePaths;
      refs.hotCacheRef.current.set(tabId, {
        ...existing,
        sourcePaths: mergedPaths,
        unfoldedBand: nextUnfolded,
        unfoldingDiagnostics: nextDiagnostics,
        stash: refs.stashRef.current,
        channelsState: refs.channelsStateRef.current,
        colorOverrides: refs.colorOverridesRef.current,
      });
      return;
    }

    const tab = refs.tabsStateRef.current.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const mergedPaths = mergeUniquePaths(tab.sourcePaths, extraSourcePaths);
    refs.hotCacheRef.current.set(tabId, {
      tabId,
      projectId: tab.projectId,
      groupId: tab.groupId,
      cacheKey: tab.cacheKey,
      sourcePaths: mergedPaths,
      bandData: refs.bandDataRef.current,
      projectedBand: refs.projectedBandRef.current,
      dosData: refs.dosDataRef.current,
      unfoldedBand: nextUnfolded,
      unfoldingDiagnostics: nextDiagnostics,
      rawFermiInputs: refs.rawFermiInputsRef.current,
      structureFormula: refs.structureFormulaRef.current,
      stash: refs.stashRef.current,
      channelsState: refs.channelsStateRef.current,
      colorOverrides: refs.colorOverridesRef.current,
    });
  };

  const commitUnfoldingResult = (params: {
    readonly tabId: string | null;
    readonly unfolded: UnfoldedBandData;
    readonly diagnostics: UnfoldingDiagnostics;
    readonly config: ElectronicTabUnfoldingConfig;
    readonly extraSourcePaths: readonly string[];
  }): void => {
    const { tabId, unfolded, diagnostics, config, extraSourcePaths } = params;
    const clonedConfig = cloneUnfoldingConfig(config)!;

    refs.unfoldedBandRef.current = unfolded;
    refs.unfoldingStatusRef.current = 'ready';
    refs.unfoldingErrorRef.current = null;
    refs.unfoldingConfigRef.current = clonedConfig;
    refs.unfoldingDiagnosticsRef.current = diagnostics;
    refs.committedUnfoldingSnapshotRef.current = {
      tabId,
      unfoldedBand: unfolded,
      unfoldingStatus: 'ready',
      unfoldingError: null,
      unfoldingConfig: clonedConfig,
      unfoldingDiagnostics: diagnostics,
    };

    setters.setUnfoldedBand(unfolded);
    setters.setUnfoldingStatus('ready');
    setters.setUnfoldingError(null);
    setters.setUnfoldingConfig(clonedConfig);
    setters.setUnfoldingDiagnostics(diagnostics);
    setters.setProgress(IDLE_PROGRESS);

    if (refs.statusRef.current === 'idle') {
      refs.statusRef.current = 'ready';
      setters.setStatus('ready');
    }

    if (tabId) {
      const existingTab = refs.tabsStateRef.current.tabs.find((t) => t.id === tabId);
      if (existingTab) {
        const nextTabPaths = mergeUniquePaths(existingTab.sourcePaths, extraSourcePaths);
        commitTabsState(
          updateElectronicTab(refs.tabsStateRef.current, tabId, {
            unfoldingConfig: clonedConfig,
            sourcePaths: nextTabPaths,
            ...(existingTab.status === 'idle' ? { status: 'ready' } : {}),
          }),
        );
      }
      syncHotCacheWithUnfolded(tabId, unfolded, diagnostics, extraSourcePaths);
    }

    setShowUnfoldedPref(true);
  };

  const abortInFlightUnfolding: ElectronicUnfoldingActionsController['abortInFlightUnfolding'] =
    (options) => {
      const wasComputing =
        refs.unfoldingAbortControllerRef.current !== null ||
        refs.unfoldingStatusRef.current === 'computing';

      refs.unfoldingSeqRef.current += 1;
      refs.unfoldingAbortControllerRef.current?.abort();
      refs.unfoldingAbortControllerRef.current = null;

      if (wasComputing) {
        setters.setProgress(IDLE_PROGRESS);
      }

      if (options?.restoreCommitted) {
        const snapshot = refs.committedUnfoldingSnapshotRef.current;
        const activeTabId = refs.tabsStateRef.current.activeTabId;
        if (snapshot && (snapshot.tabId === null || snapshot.tabId === activeTabId)) {
          const restoredConfig = cloneUnfoldingConfig(snapshot.unfoldingConfig);
          refs.unfoldedBandRef.current = snapshot.unfoldedBand;
          refs.unfoldingStatusRef.current = snapshot.unfoldingStatus;
          refs.unfoldingErrorRef.current = snapshot.unfoldingError;
          refs.unfoldingConfigRef.current = restoredConfig;
          refs.unfoldingDiagnosticsRef.current = snapshot.unfoldingDiagnostics;

          setters.setUnfoldedBand(snapshot.unfoldedBand);
          setters.setUnfoldingStatus(snapshot.unfoldingStatus);
          setters.setUnfoldingError(snapshot.unfoldingError);
          setters.setUnfoldingConfig(restoredConfig);
          setters.setUnfoldingDiagnostics(snapshot.unfoldingDiagnostics);

          if (activeTabId) {
            commitTabsState(
              updateElectronicTab(refs.tabsStateRef.current, activeTabId, {
                unfoldingConfig: restoredConfig,
              }),
            );
          }
          return;
        }
      }

      if (wasComputing && refs.unfoldingStatusRef.current === 'computing') {
        const nextStatus = refs.unfoldedBandRef.current ? 'ready' : 'idle';
        refs.unfoldingStatusRef.current = nextStatus;
        refs.unfoldingErrorRef.current = null;
        setters.setUnfoldingStatus(nextStatus);
        setters.setUnfoldingError(null);
      }
    };

  const setUnfoldingConfig: ElectronicUnfoldingActionsController['setUnfoldingConfig'] = (
    config,
  ) => {
    const cloned = cloneUnfoldingConfig(config);
    refs.unfoldingConfigRef.current = cloned;
    setters.setUnfoldingConfig(cloned);

    const activeTab = getActiveElectronicTab(refs.tabsStateRef.current);
    if (!activeTab) return;
    commitTabsState(
      updateElectronicTab(refs.tabsStateRef.current, activeTab.id, {
        unfoldingConfig: cloned,
      }),
    );
  };

  const setUnfoldingGammaHalfAxis: ElectronicUnfoldingActionsController['setUnfoldingGammaHalfAxis'] =
    (axis) => {
      const normalizedAxis: 'auto' | GammaHalfAxis =
        axis === 'x' || axis === 'z' ? axis : 'auto';
      const activeTab = getActiveElectronicTab(refs.tabsStateRef.current);
      const prevConfig = refs.unfoldingConfigRef.current ?? activeTab?.unfoldingConfig ?? null;
      const kpointsMeta =
        refs.stashRef.current.unfoldingKpointsMeta ??
        (refs.stashRef.current.kpointsText
          ? (parseExplicitUnfoldingKpoints(refs.stashRef.current.kpointsText)?.metadata ?? null)
          : null);

      const nextKpathSpec: UnfoldingKPathSpec = prevConfig?.kpathSpec
        ? {
            ...prevConfig.kpathSpec,
            gammaHalfAxis: normalizedAxis,
          }
        : kpointsMeta
          ? {
              vertices: kpointsMeta.vertices,
              pointsPerSegment: kpointsMeta.pointsPerSegment,
              ...(kpointsMeta.scfCount !== undefined
                ? { scfKpointOffset: kpointsMeta.scfCount }
                : {}),
              gammaHalfAxis: normalizedAxis,
            }
          : {
              vertices: [],
              pointsPerSegment: 20,
              gammaHalfAxis: normalizedAxis,
            };

      const nextConfig: ElectronicTabUnfoldingConfig = {
        enabled: prevConfig?.enabled ?? false,
        matrix: prevConfig?.matrix ?? kpointsMeta?.transformMatrix ?? IDENTITY_MAT3,
        kpathSpec: nextKpathSpec,
        wavecarPath: prevConfig?.wavecarPath ?? null,
        unfoldedCacheKey: null,
      };
      setUnfoldingConfig(nextConfig);
    };

  const attachStandaloneWavecar: ElectronicUnfoldingActionsController['attachStandaloneWavecar'] =
    (file) => {
      let currentTabsState = refs.tabsStateRef.current;
      let activeTab = getActiveElectronicTab(currentTabsState);
      let createdNewTab = false;

      if (!activeTab) {
        const opened = openStandaloneElectronicTab(currentTabsState, {
          fullPath: file.name,
          title: formatElectronicLeafTitle(file.name),
        });
        if (!opened.ok) {
          refs.onInfoNoticeRef.current?.(
            refs.tRef.current('electronic.tabLimitReachedNotice', {
              max: MAX_ELECTRONIC_TABS,
            }),
          );
          return;
        }
        createdNewTab = true;
        currentTabsState = opened.state;
        activeTab = opened.tab;
        refs.stashRef.current = createEmptyStash();
        refs.activeLoadedTabIdRef.current = activeTab.id;
        refs.previousCommittedTabIdRef.current = activeTab.id;
        refs.sourceModeRef.current = 'standalone';
        refs.statusRef.current = 'ready';
        refs.groupIdRef.current = null;
        refs.groupNameRef.current = file.name;
        refs.activeGroupRef.current = null;
        refs.activeBundleRef.current = null;
        refs.loadedFilesRef.current = [];
        setters.setSourceMode('standalone');
        setters.setStatus('ready');
        setters.setGroupId(null);
        setters.setGroupName(file.name);
        setters.setActiveGroup(null);
        setters.setActiveBundle(null);
        setters.setErrorMessage(null);
        setters.setProgress(IDLE_PROGRESS);
      }

      const wavecarMeta: ElectronicLoadedFileItem = {
        role: 'wavecar',
        name: file.name,
        path: file.name,
        size: file.size,
        sizeKnown: true,
        status: 'loaded',
      };

      const existingHotStash = refs.hotCacheRef.current.peek(activeTab.id)?.stash;
      const nextStash = {
        ...(existingHotStash ?? refs.stashRef.current),
        wavecarFile: file,
        wavecarMeta,
      };
      refs.stashRef.current = nextStash;

      const nextLoadedFiles = upsertLoadedFileByRole(
        createdNewTab ? [] : refs.loadedFilesRef.current,
        wavecarMeta,
      );
      refs.loadedFilesRef.current = nextLoadedFiles;
      setters.setLoadedFiles(nextLoadedFiles);

      const prevConfig = refs.unfoldingConfigRef.current ?? activeTab.unfoldingConfig;
      const nextConfig: ElectronicTabUnfoldingConfig = {
        enabled: prevConfig?.enabled ?? false,
        matrix: prevConfig ? prevConfig.matrix : IDENTITY_MAT3,
        kpathSpec: prevConfig?.kpathSpec ?? null,
        wavecarPath: file.name,
        unfoldedCacheKey: null,
      };
      const clonedConfig = cloneUnfoldingConfig(nextConfig)!;
      refs.unfoldingConfigRef.current = clonedConfig;
      setters.setUnfoldingConfig(clonedConfig);

      const updatedTabs = updateElectronicTab(currentTabsState, activeTab.id, {
        status: createdNewTab ? 'ready' : activeTab.status,
        loadedFiles: nextLoadedFiles,
        unfoldingConfig: clonedConfig,
        errorMessage: null,
      });
      commitTabsState(updatedTabs);

      syncHotCacheWithUnfolded(
        activeTab.id,
        refs.unfoldedBandRef.current,
        refs.unfoldingDiagnosticsRef.current,
      );
    };

  const clearBandUnfolding: ElectronicUnfoldingActionsController['clearBandUnfolding'] = () => {
    abortInFlightUnfolding({ restoreCommitted: false });

    const prevConfig = refs.unfoldingConfigRef.current;
    const nextConfig: ElectronicTabUnfoldingConfig | null = prevConfig
      ? cloneUnfoldingConfig({
          ...prevConfig,
          enabled: false,
          unfoldedCacheKey: null,
        })
      : null;

    refs.unfoldedBandRef.current = null;
    refs.unfoldingStatusRef.current = 'idle';
    refs.unfoldingErrorRef.current = null;
    refs.unfoldingConfigRef.current = nextConfig;
    refs.unfoldingDiagnosticsRef.current = null;
    refs.committedUnfoldingSnapshotRef.current = {
      tabId: refs.tabsStateRef.current.activeTabId,
      unfoldedBand: null,
      unfoldingStatus: 'idle',
      unfoldingError: null,
      unfoldingConfig: nextConfig,
      unfoldingDiagnostics: null,
    };

    setters.setUnfoldedBand(null);
    setters.setUnfoldingStatus('idle');
    setters.setUnfoldingError(null);
    setters.setUnfoldingConfig(nextConfig);
    setters.setUnfoldingDiagnostics(null);

    const activeTab = getActiveElectronicTab(refs.tabsStateRef.current);
    if (activeTab) {
      commitTabsState(
        updateElectronicTab(refs.tabsStateRef.current, activeTab.id, {
          unfoldingConfig: nextConfig,
        }),
      );
      syncHotCacheWithUnfolded(activeTab.id, null, null);
    }

    setShowUnfoldedPref(false);
  };

  const cancelBandUnfolding: ElectronicUnfoldingActionsController['cancelBandUnfolding'] =
    () => {
      abortInFlightUnfolding({ restoreCommitted: true });
    };

  const runBandUnfolding: ElectronicUnfoldingActionsController['runBandUnfolding'] = async (
    input,
  ) => {
    const activeTab = getActiveElectronicTab(refs.tabsStateRef.current);
    const targetTabId = activeTab?.id ?? null;

    // Preserve last committed snapshot before starting a new run (never overwrite with 'computing')
    if (refs.unfoldingStatusRef.current !== 'computing') {
      refs.committedUnfoldingSnapshotRef.current = {
        tabId: targetTabId,
        unfoldedBand: refs.unfoldedBandRef.current,
        unfoldingStatus: refs.unfoldingStatusRef.current,
        unfoldingError: refs.unfoldingErrorRef.current,
        unfoldingConfig: cloneUnfoldingConfig(refs.unfoldingConfigRef.current),
        unfoldingDiagnostics: refs.unfoldingDiagnosticsRef.current,
      };
    }

    const activeBundle = refs.activeBundleRef.current ?? activeTab?.activeBundle ?? null;
    const pendingFolderSource = targetTabId
      ? refs.pendingFolderSourcesRef.current.get(targetTabId) ?? null
      : null;

    const baseConfig = refs.unfoldingConfigRef.current ?? activeTab?.unfoldingConfig ?? null;
    const hasValidBaseKpath = (baseConfig?.kpathSpec?.vertices.length ?? 0) >= 2;

    let kpointsMeta: UnfoldingKpointsMetadata | null =
      refs.stashRef.current.unfoldingKpointsMeta ??
      (refs.stashRef.current.kpointsText
        ? (parseExplicitUnfoldingKpoints(refs.stashRef.current.kpointsText)?.metadata ?? null)
        : null);

    // Fallback for legacy v1 IDB base cache entries that lacked `unfoldingKpointsMeta`:
    // lazily read the small KPOINTS file on demand (never persisting raw text to IDB).
    const needsAutoFillMeta =
      !kpointsMeta &&
      !hasValidBaseKpath &&
      (input?.matrix === undefined || input?.kpathSpec === undefined);
    if (needsAutoFillMeta && refs.stashRef.current.kpointsText === null) {
      const kptSource = pendingFolderSource?.bundle.kpoints ?? activeBundle?.kpoints ?? null;
      if (kptSource) {
        const canReadProjectKpoints =
          pendingFolderSource !== null || refs.handlePermissionRef.current !== 'prompt';
        if (canReadProjectKpoints) {
          try {
            const readRes = pendingFolderSource
              ? await pendingFolderSource.readNodeFileText(
                  kptSource.nodeId,
                  kptSource.entry.relativePath,
                )
              : await refs.readNodeFileTextRef.current(
                  kptSource.nodeId,
                  kptSource.entry.relativePath,
                );
            if (targetTabId !== null && refs.tabsStateRef.current.activeTabId !== targetTabId) {
              return false;
            }
            if (readRes.ok) {
              const parsedMeta =
                parseExplicitUnfoldingKpoints(stripBom(readRes.text))?.metadata ?? null;
              if (parsedMeta) {
                kpointsMeta = parsedMeta;
                refs.stashRef.current.unfoldingKpointsMeta = parsedMeta;
              }
            }
          } catch {
            // Non-fatal: fall through to standard missing-config error if metadata is required
          }
        }
      }
    }

    const effectiveMatrix: Mat3 | null =
      input?.matrix ??
      (hasValidBaseKpath ? baseConfig?.matrix : null) ??
      kpointsMeta?.transformMatrix ??
      baseConfig?.matrix ??
      null;

    const baseKpathSpec: UnfoldingKPathSpec | null =
      input?.kpathSpec !== undefined
        ? input.kpathSpec
        : hasValidBaseKpath
          ? baseConfig!.kpathSpec!
          : kpointsMeta
            ? {
                vertices: kpointsMeta.vertices,
                pointsPerSegment: kpointsMeta.pointsPerSegment,
                ...(kpointsMeta.scfCount !== undefined
                  ? { scfKpointOffset: kpointsMeta.scfCount }
                  : {}),
                ...(baseConfig?.kpathSpec?.energyWindowRel !== undefined
                  ? { energyWindowRel: baseConfig.kpathSpec.energyWindowRel }
                  : {}),
                ...(baseConfig?.kpathSpec?.gammaHalfAxis !== undefined
                  ? { gammaHalfAxis: baseConfig.kpathSpec.gammaHalfAxis }
                  : {}),
              }
            : (baseConfig?.kpathSpec ?? null);

    const effectiveKpathSpec: UnfoldingKPathSpec | null = baseKpathSpec
      ? {
          vertices: baseKpathSpec.vertices,
          pointsPerSegment: baseKpathSpec.pointsPerSegment,
          ...(input?.energyWindowRel !== undefined
            ? { energyWindowRel: input.energyWindowRel }
            : baseKpathSpec.energyWindowRel !== undefined
              ? { energyWindowRel: baseKpathSpec.energyWindowRel }
              : {}),
          ...(input?.gammaHalfAxis !== undefined
            ? { gammaHalfAxis: input.gammaHalfAxis }
            : baseKpathSpec.gammaHalfAxis !== undefined
              ? { gammaHalfAxis: baseKpathSpec.gammaHalfAxis }
              : {}),
          ...(input?.scfKpointOffset !== undefined
            ? { scfKpointOffset: input.scfKpointOffset }
            : baseKpathSpec.scfKpointOffset !== undefined
              ? { scfKpointOffset: baseKpathSpec.scfKpointOffset }
              : {}),
        }
      : null;

    const failImmediate = (message: string): false => {
      const snapshot = refs.committedUnfoldingSnapshotRef.current;
      if (snapshot && (snapshot.tabId === null || snapshot.tabId === targetTabId)) {
        refs.unfoldedBandRef.current = snapshot.unfoldedBand;
        refs.unfoldingDiagnosticsRef.current = snapshot.unfoldingDiagnostics;
        setters.setUnfoldedBand(snapshot.unfoldedBand);
        setters.setUnfoldingDiagnostics(snapshot.unfoldingDiagnostics);
      }
      refs.unfoldingStatusRef.current = 'error';
      refs.unfoldingErrorRef.current = message;
      setters.setUnfoldingStatus('error');
      setters.setUnfoldingError(message);
      setters.setProgress(IDLE_PROGRESS);
      return false;
    };

    if (!effectiveMatrix || !effectiveKpathSpec || effectiveKpathSpec.vertices.length < 2) {
      return failImmediate(refs.tRef.current('runtime.unfoldingMissingConfig'));
    }

    // Resolve WAVECAR source without calling getFile() yet so Cache-First can hit at O(1)
    const standaloneFile: File | null =
      input?.wavecarFile !== undefined
        ? input.wavecarFile
        : refs.stashRef.current.wavecarFile;

    let projectWavecar: ResolvedProjectWavecarSource | null = null;
    let folderWavecar: ResolvedProjectWavecarSource | null = null;
    if (!standaloneFile) {
      const requestedPath = input?.wavecarPath ?? baseConfig?.wavecarPath ?? null;
      if (pendingFolderSource?.bundle.wavecar) {
        const wf = pendingFolderSource.bundle.wavecar;
        if (
          !requestedPath ||
          normalizeRelativePath(wf.entry.relativePath) === normalizeRelativePath(requestedPath)
        ) {
          folderWavecar = {
            nodeId: wf.nodeId,
            relativePath: wf.entry.relativePath,
            size: wf.entry.size,
            lastModified: wf.entry.lastModified,
          };
        }
      }
      if (!folderWavecar) {
        if (requestedPath && input?.wavecarNodeId) {
          const entry = findProjectFileInNode(
            refs.projectIndexRef.current,
            input.wavecarNodeId,
            requestedPath,
          );
          projectWavecar = {
            nodeId: input.wavecarNodeId,
            relativePath: entry?.relativePath ?? requestedPath,
            size: entry?.size ?? 0,
            lastModified: entry?.lastModified,
          };
        } else if (
          requestedPath &&
          activeBundle?.wavecar &&
          normalizeRelativePath(activeBundle.wavecar.entry.relativePath) ===
            normalizeRelativePath(requestedPath)
        ) {
          projectWavecar = {
            nodeId: activeBundle.wavecar.nodeId,
            relativePath: activeBundle.wavecar.entry.relativePath,
            size: activeBundle.wavecar.entry.size,
            lastModified: activeBundle.wavecar.entry.lastModified,
          };
        } else if (requestedPath) {
          projectWavecar = findProjectWavecarByPath(
            refs.projectIndexRef.current,
            requestedPath,
          );
        } else if (activeBundle?.wavecar) {
          projectWavecar = {
            nodeId: activeBundle.wavecar.nodeId,
            relativePath: activeBundle.wavecar.entry.relativePath,
            size: activeBundle.wavecar.entry.size,
            lastModified: activeBundle.wavecar.entry.lastModified,
          };
        }
      }
    }

    if (!standaloneFile && !projectWavecar && !folderWavecar) {
      return failImmediate(refs.tRef.current('runtime.unfoldingNoWavecar'));
    }

    const isFolderWavecar = !standaloneFile && folderWavecar !== null;
    const isProjectWavecar = !standaloneFile && !isFolderWavecar && projectWavecar !== null;
    const wavecarRelativePath = standaloneFile
      ? standaloneFile.name
      : isFolderWavecar
        ? folderWavecar!.relativePath
        : projectWavecar!.relativePath;
    const currentProjectId = isProjectWavecar
      ? (activeTab?.projectId ?? refs.projectIndexRef.current?.id ?? null)
      : STANDALONE_ELECTRONIC_CACHE_PROJECT_ID;

    const usesStableHandleKey =
      isProjectWavecar &&
      (refs.isHandleMountedRef.current ||
        refs.mountedHandleKindRef.current !== null ||
        refs.handlePermissionRef.current === 'prompt');

    const baseCacheKey =
      activeTab?.cacheKey ??
      (isProjectWavecar && activeBundle
        ? computeBundleCacheKey(activeBundle, {
            projectId: currentProjectId,
            stablePathsOnly: usesStableHandleKey,
          })
        : isProjectWavecar
          ? (currentProjectId ?? 'project')
          : buildStandaloneElectronicCacheKey(targetTabId ?? 'standalone'));

    const autoFermi = resolveReferenceFermi({
      ...refs.rawFermiInputsRef.current,
      preferredMode: 'auto',
    });

    const pathHash = computeUnfoldingPathHash(effectiveKpathSpec);
    const energyWindowKey = formatUnfoldingEnergyWindowKey(
      effectiveKpathSpec.energyWindowRel,
    );
    const wavecarKeyPart = standaloneFile
      ? `${standaloneFile.name}:${standaloneFile.size}:${standaloneFile.lastModified ?? 0}`
      : isFolderWavecar
        ? `${folderWavecar!.relativePath}:${folderWavecar!.size}:${folderWavecar!.lastModified ?? 0}`
        : usesStableHandleKey
          ? projectWavecar!.relativePath
          : `${projectWavecar!.relativePath}:${projectWavecar!.size}:${projectWavecar!.lastModified ?? 0}`;

    const unfoldedCacheKey = computeUnfoldedCacheKey(
      baseCacheKey,
      effectiveMatrix,
      pathHash,
      wavecarKeyPart,
      energyWindowKey,
      {
        referenceEFermi: autoFermi.eFermi,
        gammaHalfAxis: effectiveKpathSpec.gammaHalfAxis ?? 'auto',
        scfKpointOffset: effectiveKpathSpec.scfKpointOffset ?? 0,
      },
    );

    const unfoldingSourcePaths = isProjectWavecar
      ? collectUnfoldingSourcePaths(activeBundle, wavecarRelativePath)
      : [unfoldedCacheKey];
    const extraTabSourcePaths = isProjectWavecar ? [wavecarRelativePath] : [];

    const scopedCacheOptions = currentProjectId
      ? { ...refs.electronicCacheOptionsRef.current, projectId: currentProjectId }
      : refs.electronicCacheOptionsRef.current;
    const cacheGuard = isProjectWavecar ? refs.electronicCacheGuardRef.current : undefined;

    const nextConfig: ElectronicTabUnfoldingConfig = {
      enabled: true,
      matrix: effectiveMatrix,
      kpathSpec: effectiveKpathSpec,
      wavecarPath: wavecarRelativePath,
      unfoldedCacheKey,
    };

    // Abort previous in-flight unfolding run and start a fresh sequence
    refs.unfoldingAbortControllerRef.current?.abort();
    const controller = new AbortController();
    refs.unfoldingAbortControllerRef.current = controller;
    const runSeq = ++refs.unfoldingSeqRef.current;

    const isRunStale = (): boolean =>
      runSeq !== refs.unfoldingSeqRef.current ||
      controller.signal.aborted ||
      (targetTabId !== null && refs.tabsStateRef.current.activeTabId !== targetTabId);

    refs.unfoldingStatusRef.current = 'computing';
    refs.unfoldingErrorRef.current = null;
    setters.setUnfoldingStatus('computing');
    setters.setUnfoldingError(null);
    setters.setProgress({
      active: true,
      phase: 'unfolding',
      fileName: wavecarRelativePath,
      bytesRead: 0,
      totalBytes: null,
      percent: 0,
    });

    // 1. Cache-First lookup in IndexedDB `electronic_cache` (0 WAVECAR reads on hit)
    const cacheResult = await tryReadGuardedUnfoldedCache({
      cacheKey: unfoldedCacheKey,
      bypassCache: Boolean(input?.forceRecompute),
      cacheSourcePaths: unfoldingSourcePaths,
      guard: cacheGuard,
      cacheOptions: scopedCacheOptions,
      isStale: isRunStale,
    });
    if (cacheResult.status === 'aborted') {
      return false;
    }
    if (cacheResult.status === 'hit' && cacheResult.unfolded) {
      if (refs.unfoldingAbortControllerRef.current === controller) {
        refs.unfoldingAbortControllerRef.current = null;
      }
      commitUnfoldingResult({
        tabId: targetTabId,
        unfolded: cacheResult.unfolded,
        diagnostics:
          cacheResult.diagnostics ?? deriveFallbackUnfoldingDiagnostics(cacheResult.unfolded),
        config: nextConfig,
        extraSourcePaths: extraTabSourcePaths,
      });
      return true;
    }

    // 2. Cache miss: capture DW-03 write-through epoch before opening WAVECAR
    const writeStartEpoch = cacheGuard?.captureReadEpoch() ?? 0;

    let binarySource: BinarySliceSourceLike;
    if (standaloneFile) {
      binarySource = standaloneFile;
    } else if (isFolderWavecar && pendingFolderSource) {
      const openResult = await pendingFolderSource.openWavecarBinarySource(
        folderWavecar!.relativePath,
      );
      if (isRunStale()) return false;
      if (!openResult.ok) {
        if (refs.unfoldingAbortControllerRef.current === controller) {
          refs.unfoldingAbortControllerRef.current = null;
        }
        return failImmediate(openResult.message);
      }
      binarySource = openResult.kind === 'file' ? openResult.file : openResult.blob;
    } else {
      const openBinary = refs.openProjectBinarySourceRef.current;
      if (!openBinary) {
        if (refs.unfoldingAbortControllerRef.current === controller) {
          refs.unfoldingAbortControllerRef.current = null;
        }
        return failImmediate(refs.tRef.current('runtime.unfoldingNoBinaryOpener'));
      }
      const openResult = await openBinary(
        projectWavecar!.nodeId,
        projectWavecar!.relativePath,
      );
      if (isRunStale()) return false;
      if (!openResult.ok) {
        if (refs.unfoldingAbortControllerRef.current === controller) {
          refs.unfoldingAbortControllerRef.current = null;
        }
        const localizedOpenError =
          openResult.reason === 'zip-deflate-unsupported'
            ? refs.tRef.current('runtime.unfoldingZipDeflateError', {
                name: projectWavecar!.relativePath,
              })
            : openResult.reason === 'zip64-unsupported'
              ? refs.tRef.current('runtime.unfoldingZip64Error', {
                  name: projectWavecar!.relativePath,
                })
              : openResult.reason === 'permission-required'
                ? refs.tRef.current('runtime.unfoldingPermissionError')
                : openResult.message;
        return failImmediate(localizedOpenError);
      }
      binarySource = openResult.kind === 'file' ? openResult.file : openResult.blob;
    }

    if (isRunStale()) return false;

    if (!refs.unfoldingWorkerClientRef.current) {
      refs.unfoldingWorkerClientRef.current = createBandUnfoldingWorkerClient();
    }

    try {
      const computation = await refs.unfoldingWorkerClientRef.current.run({
        source: binarySource,
        params: {
          transformMatrix: effectiveMatrix,
          vertices: effectiveKpathSpec.vertices,
          pointsPerSegment: effectiveKpathSpec.pointsPerSegment,
          referenceEFermi: autoFermi.eFermi,
          ...(effectiveKpathSpec.energyWindowRel !== undefined
            ? { energyWindowRel: effectiveKpathSpec.energyWindowRel }
            : {}),
          ...(effectiveKpathSpec.gammaHalfAxis !== undefined
            ? { gammaHalfAxis: effectiveKpathSpec.gammaHalfAxis }
            : {}),
          ...(effectiveKpathSpec.scfKpointOffset !== undefined
            ? { scfKpointOffset: effectiveKpathSpec.scfKpointOffset }
            : {}),
          sourceLabel: wavecarRelativePath,
        },
        signal: controller.signal,
        forceFallback: refs.forceUnfoldingFallbackRef.current,
        ...(refs.unfoldingWorkerFactoryRef.current
          ? { workerFactory: refs.unfoldingWorkerFactoryRef.current }
          : {}),
        onProgress: (p: UnfoldingProgress) => {
          if (isRunStale()) return;
          const clampedFraction = Math.max(0, Math.min(1, p.fraction));
          setters.setProgress({
            active: true,
            phase: 'unfolding',
            fileName: wavecarRelativePath,
            bytesRead: p.completedSuperKpoints,
            totalBytes: p.totalSuperKpoints > 0 ? p.totalSuperKpoints : null,
            percent: Math.round(clampedFraction * 100),
          });
        },
      });

      if (isRunStale()) return false;

      if (refs.unfoldingAbortControllerRef.current === controller) {
        refs.unfoldingAbortControllerRef.current = null;
      }

      const diagnostics: UnfoldingDiagnostics = {
        warnings: computation.warnings,
        matchedKpoints: computation.matchedKpoints,
        missingKpoints: computation.missingKpoints,
        timeReversalKpoints: computation.timeReversalKpoints,
        wavecarMode: computation.wavecarMode,
        gammaHalfAxis: computation.gammaHalfAxis,
      };

      // Guarded Write-Through of compressed UnfoldedBandData + structured diagnostics (zero raw WAVECAR bytes)
      writeThroughGuardedUnfoldedCache({
        cacheKey: unfoldedCacheKey,
        cacheSourcePaths: unfoldingSourcePaths,
        cacheWriteStartEpoch: writeStartEpoch,
        guard: cacheGuard,
        cacheOptions: scopedCacheOptions,
        unfolded: computation.unfolded,
        unfoldingDiagnostics: diagnostics,
        structureFormula: refs.structureFormulaRef.current,
      });

      commitUnfoldingResult({
        tabId: targetTabId,
        unfolded: computation.unfolded,
        diagnostics,
        config: nextConfig,
        extraSourcePaths: extraTabSourcePaths,
      });
      return true;
    } catch (err) {
      if (refs.unfoldingAbortControllerRef.current === controller) {
        refs.unfoldingAbortControllerRef.current = null;
      }
      if (isRunStale() || isAbortLikeError(err)) {
        return false;
      }
      return failImmediate(localizeUnfoldingError(err, refs.tRef.current));
    }
  };

  return {
    abortInFlightUnfolding,
    runBandUnfolding,
    cancelBandUnfolding,
    clearBandUnfolding,
    attachStandaloneWavecar,
    setUnfoldingConfig,
    setUnfoldingGammaHalfAxis,
  };
}
