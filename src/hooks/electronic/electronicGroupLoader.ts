import {
  applyManualGroupOverride,
  resolveElectronicBundle,
  resolveElectronicBundleForGroup,
  type ElectronicGroup,
  type ResolvedElectronicBundle,
} from '../../project';
import { formatChemicalFormula } from '../useEditorSession';
import {
  buildLoadedFilesFromBundle,
  buildRawFermiInputsFromCachedEntry,
  buildRawFermiInputsFromStash,
  collectBundleSourcePaths,
  collectDosWarnings,
  computeBundleCacheKey,
  createEmptyStash,
  extractSpeciesForChannels,
  findMatchingGroupForNodeId,
  parseStructureTextSafe,
  tryReadGuardedElectronicCache,
  writeThroughGuardedElectronicCache,
} from './electronicLoadHelpers';
import {
  resolvePlotSettingsForGroupSwitch,
  syncProjectionChannelsList,
} from './electronicPlotPrefs';
import {
  parseElectronicStash,
  readBundleFilesIntoStash,
} from './electronicStashParser';
import {
  EMPTY_RAW_FERMI_INPUTS,
  IDLE_PROGRESS,
  type CommitElectronicPayloadParams,
  type ElectronicGroupLoaderController,
  type ElectronicGroupTransition,
  type ElectronicSessionMeta,
  type ElectronicWorkspaceRuntimeContext,
} from './electronicWorkspaceTypes';

/**
 * Pure TypeScript controller factory for project electronic group loading,
 * Cache-First / Write-Through orchestration (DW-03), stale-request abort /
 * rollback (DW-02), and manual override loading (DW-06).
 */
export function createElectronicGroupLoaderController(
  ctx: ElectronicWorkspaceRuntimeContext,
): ElectronicGroupLoaderController {
  const { refs, setters } = ctx;

  const isRequestStale = (reqSeq: number, signal: AbortSignal): boolean =>
    reqSeq !== refs.requestSeqRef.current || signal.aborted;

  const syncChannelsForSpecies = (speciesNames: readonly string[]): void => {
    if (speciesNames.length === 0) {
      setters.setChannelsState([]);
      return;
    }
    setters.setChannelsState((prev) => syncProjectionChannelsList(prev, speciesNames));
  };

  const clearLoadedPayloadForError = (): void => {
    refs.stashRef.current = createEmptyStash();
    refs.loadedGroupIdRef.current = null;
    refs.committedSessionSnapshotRef.current = null;
    setters.setBandData(null);
    setters.setProjectedBand(null);
    setters.setDosData(null);
    setters.setStructureFormula(null);
    setters.setRawFermiInputs(EMPTY_RAW_FERMI_INPUTS);
    setters.setChannelsState([]);
    setters.setLoadedFromBinaryCache(false);
  };

  const commitReadyPayload = (p: CommitElectronicPayloadParams): void => {
    setters.setRawFermiInputs(p.rawFermiInputs);
    setters.setLoadedFromBinaryCache(p.loadedFromBinaryCache);
    setters.setNeedsHandleReconnect(p.needsHandleReconnect);
    setters.setStructureFormula(p.structureFormula);
    setters.setBandData(p.band);
    setters.setProjectedBand(p.projected);
    setters.setDosData(p.dos);
    setters.setLoadedFiles(p.loadedFiles);
    setters.setUncachedFiles(p.uncachedFiles);
    setters.setWarningMessages(p.warnings);
    setters.setErrorMessage(null);
    setters.setProgress(IDLE_PROGRESS);
    setters.setStatus('ready');
    refs.loadedGroupIdRef.current = p.nextGroupId;
    if (p.sessionMeta) {
      refs.committedSessionSnapshotRef.current = {
        ...p.sessionMeta,
        loadedFromBinaryCache: p.loadedFromBinaryCache,
        needsHandleReconnect: p.needsHandleReconnect,
        loadedFiles: p.loadedFiles,
        uncachedFiles: p.uncachedFiles,
        warningMessages: p.warnings,
      };
    }
    const nextPlotSettings = resolvePlotSettingsForGroupSwitch(
      refs.plotSettingsRef.current,
      p.isSameGroup,
    );
    refs.plotSettingsRef.current = nextPlotSettings;
    setters.setPlotSettings(nextPlotSettings);
    syncChannelsForSpecies(extractSpeciesForChannels(p.projected, p.dos));
  };

  const restoreCommittedSessionSnapshot = (): boolean => {
    const committed = refs.committedSessionSnapshotRef.current;
    if ((refs.bandDataRef.current !== null || refs.dosDataRef.current !== null) && committed) {
      refs.activeProjectTargetRef.current = committed.activeProjectTarget;
      setters.setSourceMode(committed.sourceMode);
      setters.setGroupId(committed.groupId);
      setters.setGroupName(committed.groupName);
      setters.setActiveGroup(committed.activeGroup);
      setters.setActiveBundle(committed.activeBundle);
      setters.setLoadedFromBinaryCache(committed.loadedFromBinaryCache);
      setters.setNeedsHandleReconnect(committed.needsHandleReconnect);
      setters.setLoadedFiles(committed.loadedFiles);
      setters.setUncachedFiles(committed.uncachedFiles);
      setters.setWarningMessages(committed.warningMessages);
      setters.setStatus('ready');
      return true;
    }
    return false;
  };

  const resetEmptySessionMetadata = (
    nextStatus: 'idle' | 'error',
    errorMsg: string | null,
  ): void => {
    refs.activeProjectTargetRef.current = null;
    setters.setSourceMode('none');
    setters.setGroupId(null);
    setters.setGroupName(null);
    setters.setActiveGroup(null);
    setters.setActiveBundle(null);
    setters.setLoadedFromBinaryCache(false);
    setters.setNeedsHandleReconnect(false);
    setters.setLoadedFiles([]);
    setters.setUncachedFiles([]);
    setters.setWarningMessages([]);
    setters.setProgress(IDLE_PROGRESS);
    setters.setStatus(nextStatus);
    setters.setErrorMessage(errorMsg);
  };

  const failPreLoadError = (message: string): void => {
    refs.requestSeqRef.current += 1;
    refs.abortControllerRef.current?.abort();
    refs.abortControllerRef.current = null;
    clearLoadedPayloadForError();
    resetEmptySessionMetadata('error', message);
  };

  const rebuildFromStash: ElectronicGroupLoaderController['rebuildFromStash'] = async (
    reqSeq,
    signal,
    extraUncached,
    extraWarnings,
    binaryCacheWriteKey = null,
    groupTransition: ElectronicGroupTransition = {
      isSameGroup: true,
      nextGroupId: refs.loadedGroupIdRef.current,
    },
  ): Promise<boolean> => {
    const stash = refs.stashRef.current;
    const parsed = await parseElectronicStash({
      stash,
      extraUncached,
      extraWarnings,
      signal,
      isStale: () => isRequestStale(reqSeq, signal),
      openProjectFileStream: (nodeId, relPath) =>
        refs.openProjectFileStreamRef.current(nodeId, relPath),
      onProgress: setters.setProgress,
      t: refs.tRef.current,
    });
    if (parsed.aborted) return false;

    const { band: nextBand, projected: nextProjected, dos: nextDos, loaded, uncached, warnings } =
      parsed;

    if (nextBand === null && nextDos === null) {
      const promptReconnectNeeded =
        refs.handlePermissionRef.current === 'prompt' && uncached.length > 0;
      clearLoadedPayloadForError();
      setters.setLoadedFiles(loaded);
      setters.setUncachedFiles(uncached);
      setters.setWarningMessages(warnings);
      setters.setNeedsHandleReconnect(promptReconnectNeeded);
      setters.setProgress(IDLE_PROGRESS);
      setters.setStatus('error');
      setters.setErrorMessage(
        promptReconnectNeeded
          ? null
          : (warnings[0] ?? refs.tRef.current('runtime.electronicNoReadableData')),
      );
      return false;
    }

    const nextRawFermiInputs = buildRawFermiInputsFromStash(stash, nextDos);
    const resolvedFormula = stash.structure ? formatChemicalFormula(stash.structure) : null;
    const promptPartialUncached =
      refs.handlePermissionRef.current === 'prompt' && uncached.length > 0;

    commitReadyPayload({
      band: nextBand,
      projected: nextProjected,
      dos: nextDos,
      rawFermiInputs: nextRawFermiInputs,
      structureFormula: resolvedFormula,
      loadedFromBinaryCache: false,
      needsHandleReconnect: promptPartialUncached,
      loadedFiles: loaded,
      uncachedFiles: uncached,
      warnings,
      isSameGroup: groupTransition.isSameGroup,
      nextGroupId: groupTransition.nextGroupId,
      sessionMeta: groupTransition.sessionMeta,
    });

    const activeProjectId = refs.projectIndexRef.current?.id;
    const scopedCacheOptions = activeProjectId
      ? { ...refs.electronicCacheOptionsRef.current, projectId: activeProjectId }
      : refs.electronicCacheOptionsRef.current;

    writeThroughGuardedElectronicCache({
      cacheKey: binaryCacheWriteKey,
      promptPartialUncached,
      cacheSourcePaths: groupTransition.cacheSourcePaths ?? [],
      cacheWriteStartEpoch: groupTransition.cacheWriteStartEpoch ?? 0,
      guard: refs.electronicCacheGuardRef.current,
      cacheOptions: scopedCacheOptions,
      band: nextBand,
      projected: nextProjected,
      dos: nextDos,
      rawFermiInputs: nextRawFermiInputs,
      structureFormula: resolvedFormula,
    });

    return true;
  };

  const loadResolvedProjectBundle = async (
    bundle: ResolvedElectronicBundle,
    matchedGroup: ElectronicGroup | null,
    bypassCache: boolean,
  ): Promise<boolean> => {
    refs.abortControllerRef.current?.abort();
    const controller = new AbortController();
    refs.abortControllerRef.current = controller;
    const reqSeq = ++refs.requestSeqRef.current;

    setters.setStatus('loading');
    setters.setSourceMode('project');
    setters.setGroupId(bundle.groupId);
    setters.setGroupName(bundle.groupName);
    setters.setActiveGroup(matchedGroup);
    setters.setActiveBundle(bundle);
    setters.setLoadedFromBinaryCache(false);
    setters.setNeedsHandleReconnect(false);
    setters.setErrorMessage(null);
    setters.setWarningMessages([]);
    setters.setUncachedFiles([]);
    setters.setProgress({
      active: true,
      phase: 'reading',
      fileName: bundle.groupName,
      bytesRead: 0,
      totalBytes: null,
      percent: null,
    });

    const usesStableHandleKey =
      refs.isHandleMountedRef.current ||
      refs.mountedHandleKindRef.current !== null ||
      refs.handlePermissionRef.current === 'prompt';
    const currentProjectId = refs.projectIndexRef.current?.id ?? null;
    const cacheKey = computeBundleCacheKey(bundle, {
      projectId: currentProjectId,
      stablePathsOnly: usesStableHandleKey,
    });
    const cacheSourcePaths = collectBundleSourcePaths(bundle);
    const pendingSessionMeta: ElectronicSessionMeta = {
      sourceMode: 'project',
      groupId: bundle.groupId,
      groupName: bundle.groupName,
      activeGroup: matchedGroup,
      activeBundle: bundle,
      activeProjectTarget: refs.activeProjectTargetRef.current,
    };

    const scopedReadCacheOptions = currentProjectId
      ? { ...refs.electronicCacheOptionsRef.current, projectId: currentProjectId }
      : refs.electronicCacheOptionsRef.current;

    const cacheResult = await tryReadGuardedElectronicCache({
      cacheKey,
      bypassCache,
      cacheSourcePaths,
      guard: refs.electronicCacheGuardRef.current,
      cacheOptions: scopedReadCacheOptions,
      isStale: () => isRequestStale(reqSeq, controller.signal),
    });
    if (cacheResult.status === 'aborted') return false;

    if (cacheResult.status === 'hit' && cacheResult.data) {
      const cachedData = cacheResult.data;
      let cachedFormula: string | null =
        cachedData.structureFormula !== undefined ? cachedData.structureFormula : null;
      const structSourceForCache = bundle.bandStructureFile ?? bundle.dosStructureFile;
      if (
        cachedData.structureFormula === undefined &&
        structSourceForCache &&
        refs.handlePermissionRef.current !== 'prompt'
      ) {
        const structRes = await refs.readNodeFileTextRef.current(
          structSourceForCache.nodeId,
          structSourceForCache.entry.relativePath,
        );
        if (isRequestStale(reqSeq, controller.signal)) return false;
        if (structRes.ok) {
          const parsedStruct = parseStructureTextSafe(
            structRes.text,
            structSourceForCache.entry.name,
          );
          if (parsedStruct) cachedFormula = formatChemicalFormula(parsedStruct);
        }
      }

      refs.stashRef.current = createEmptyStash();
      const isSameGroup =
        refs.loadedGroupIdRef.current !== null &&
        refs.loadedGroupIdRef.current === bundle.groupId;
      commitReadyPayload({
        band: cachedData.band,
        projected: cachedData.projected,
        dos: cachedData.dos,
        rawFermiInputs: buildRawFermiInputsFromCachedEntry(
          cachedData.fermi,
          cachedData.dos,
          bundle,
        ),
        structureFormula: cachedFormula,
        loadedFromBinaryCache: true,
        needsHandleReconnect: false,
        loadedFiles: buildLoadedFilesFromBundle(bundle),
        uncachedFiles: [],
        warnings: collectDosWarnings(cachedData.dos, refs.tRef.current),
        isSameGroup,
        nextGroupId: bundle.groupId,
        sessionMeta: pendingSessionMeta,
      });
      return true;
    }

    const diskReadStartEpoch = refs.electronicCacheGuardRef.current?.captureReadEpoch() ?? 0;
    const readResult = await readBundleFilesIntoStash({
      bundle,
      readNodeFileText: (nodeId, overridePath) =>
        refs.readNodeFileTextRef.current(nodeId, overridePath),
      readProjectFileTailText: (nodeId, relPath, tailBytes) =>
        refs.readProjectFileTailTextRef.current(nodeId, relPath, tailBytes),
      isStale: () => isRequestStale(reqSeq, controller.signal),
      onProgress: setters.setProgress,
      t: refs.tRef.current,
    });
    if (readResult.aborted) return false;

    const isSameGroup =
      refs.loadedGroupIdRef.current !== null &&
      refs.loadedGroupIdRef.current === bundle.groupId;
    refs.stashRef.current = readResult.stash;
    return await rebuildFromStash(
      reqSeq,
      controller.signal,
      readResult.uncached,
      readResult.warnings,
      cacheKey,
      {
        isSameGroup,
        nextGroupId: bundle.groupId,
        cacheSourcePaths,
        cacheWriteStartEpoch: diskReadStartEpoch,
        sessionMeta: pendingSessionMeta,
      },
    );
  };

  const loadElectronicFromGroup: ElectronicGroupLoaderController['loadElectronicFromGroup'] =
    async (groupOrId, loadOptions) => {
      const index = refs.projectIndexRef.current;
      if (!index) {
        failPreLoadError(refs.tRef.current('runtime.projectNoActive'));
        return false;
      }

      let targetGroup: ElectronicGroup | null = null;
      if (typeof groupOrId === 'string') {
        targetGroup =
          refs.effectiveGroupsRef.current.find((g) => g.id === groupOrId) ?? null;
      } else {
        const override = loadOptions?.ignoreStoredOverride
          ? undefined
          : refs.groupOverridesRef.current?.[groupOrId.id];
        targetGroup =
          override && !groupOrId.hasManualOverride
            ? applyManualGroupOverride(groupOrId, override, index)
            : groupOrId;
      }

      if (!targetGroup) {
        failPreLoadError(refs.tRef.current('runtime.electronicGroupNotFound'));
        return false;
      }

      const bundle = resolveElectronicBundleForGroup(index, targetGroup);
      if (!bundle || (!bundle.hasBand && !bundle.hasDos)) {
        failPreLoadError(refs.tRef.current('runtime.electronicGroupEmpty'));
        return false;
      }

      refs.activeProjectTargetRef.current = { kind: 'group', groupId: targetGroup.id };
      return await loadResolvedProjectBundle(
        bundle,
        targetGroup,
        Boolean(loadOptions?.bypassCache),
      );
    };

  const loadElectronicFromProjectNode: ElectronicGroupLoaderController['loadElectronicFromProjectNode'] =
    async (nodeId) => {
      const index = refs.projectIndexRef.current;
      if (!index) {
        failPreLoadError(refs.tRef.current('runtime.projectNoActive'));
        return false;
      }

      const matchedGroup = findMatchingGroupForNodeId(
        refs.effectiveGroupsRef.current,
        nodeId,
      );
      if (matchedGroup) {
        const groupBundle = resolveElectronicBundleForGroup(index, matchedGroup);
        if (groupBundle && (groupBundle.hasBand || groupBundle.hasDos)) {
          refs.activeProjectTargetRef.current = {
            kind: 'group',
            groupId: matchedGroup.id,
          };
          return await loadResolvedProjectBundle(groupBundle, matchedGroup, false);
        }
      }

      const bundle = resolveElectronicBundle(index, nodeId);
      if (!bundle || (!bundle.hasBand && !bundle.hasDos)) {
        failPreLoadError(refs.tRef.current('runtime.electronicFolderEmpty'));
        return false;
      }

      refs.activeProjectTargetRef.current = { kind: 'node', nodeId };
      return await loadResolvedProjectBundle(bundle, null, false);
    };

  const reloadActiveElectronic: ElectronicGroupLoaderController['reloadActiveElectronic'] =
    async () => {
      const index = refs.projectIndexRef.current;
      const target = refs.activeProjectTargetRef.current;
      if (!index || !target) return false;

      if (target.kind === 'group') {
        const refreshedGroup =
          refs.effectiveGroupsRef.current.find((g) => g.id === target.groupId) ?? null;
        if (refreshedGroup) {
          return await loadElectronicFromGroup(refreshedGroup, { bypassCache: true });
        }
      }

      const fallbackNodeId = target.kind === 'node' ? target.nodeId : target.groupId;
      const bundle = resolveElectronicBundle(index, fallbackNodeId);
      if (!bundle || (!bundle.hasBand && !bundle.hasDos)) return false;
      return await loadResolvedProjectBundle(bundle, null, true);
    };

  const cancelElectronicLoad: ElectronicGroupLoaderController['cancelElectronicLoad'] = () => {
    refs.requestSeqRef.current += 1;
    refs.abortControllerRef.current?.abort();
    refs.abortControllerRef.current = null;
    setters.setProgress(IDLE_PROGRESS);
    setters.setErrorMessage(null);

    if (restoreCommittedSessionSnapshot()) return;
    resetEmptySessionMetadata('idle', null);
  };

  return {
    restoreCommittedSessionSnapshot,
    rebuildFromStash,
    loadElectronicFromGroup,
    loadElectronicFromProjectNode,
    reloadActiveElectronic,
    cancelElectronicLoad,
  };
}
