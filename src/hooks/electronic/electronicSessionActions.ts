import { extractFermiFromOutcarText } from '../../analysis/electronic';
import {
  classifyStandaloneFileRole,
  createEmptyStash,
  filterRemainingUncachedFiles,
  parseStructureTextSafe,
  readBrowserFileTailText,
  stripBom,
} from './electronicLoadHelpers';
import {
  applyElectronicChannelColorOverride,
  buildChannelId,
  buildChannelLabel,
  buildDefaultChannels,
  buildShellPresetChannels,
  clearPersistedElectronicPlotPrefs,
  computeNextGapMarkerPlotSettings,
  resolveElectronicPrefsStorage,
  savePersistedElectronicPlotPrefs,
} from './electronicPlotPrefs';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  EMPTY_RAW_FERMI_INPUTS,
  IDLE_PROGRESS,
  OUTCAR_TAIL_BYTES,
  type ElectronicGroupLoaderController,
  type ElectronicPlotSettings,
  type ElectronicRawStash,
  type ElectronicSessionActionsController,
  type ElectronicWorkspaceRuntimeContext,
} from './electronicWorkspaceTypes';

/**
 * Pure TypeScript controller factory for standalone file drop/merge loading,
 * workspace reset, projection channel mutations, and StrictMode-safe plot settings.
 */
export function createElectronicSessionActionsController(
  ctx: ElectronicWorkspaceRuntimeContext,
  groupLoader: ElectronicGroupLoaderController,
): ElectronicSessionActionsController {
  const { refs, setters } = ctx;

  const loadStandaloneElectronicFiles: ElectronicSessionActionsController['loadStandaloneElectronicFiles'] =
    async (filesInput, opts) => {
      const files = Array.from(filesInput);
      if (files.length === 0) return false;

      refs.abortControllerRef.current?.abort();
      const controller = new AbortController();
      refs.abortControllerRef.current = controller;
      const reqSeq = ++refs.requestSeqRef.current;

      const shouldReplace = Boolean(opts?.replace);
      const baseStash: ElectronicRawStash = shouldReplace
        ? createEmptyStash()
        : { ...refs.stashRef.current };

      const nextStandaloneName =
        files.length === 1
          ? (files[0]?.name ?? refs.tRef.current('runtime.electronicStandaloneGroupName'))
          : refs.tRef.current('runtime.electronicStandaloneGroupName');
      const currentSourceMode = refs.sourceModeRef.current;
      const nextSessionMeta =
        shouldReplace || currentSourceMode === 'none'
          ? {
              sourceMode: 'standalone' as const,
              groupId: null,
              groupName: nextStandaloneName,
              activeGroup: null,
              activeBundle: null,
              activeProjectTarget: null,
            }
          : {
              sourceMode: currentSourceMode,
              groupId: refs.groupIdRef.current,
              groupName: refs.groupNameRef.current,
              activeGroup: refs.activeGroupRef.current,
              activeBundle: refs.activeBundleRef.current,
              activeProjectTarget: refs.activeProjectTargetRef.current,
            };

      if (shouldReplace) {
        refs.activeProjectTargetRef.current = null;
        setters.setActiveGroup(null);
        setters.setActiveBundle(null);
        setters.setGroupId(null);
        setters.setLoadedFromBinaryCache(false);
      }

      setters.setStatus('loading');
      if (shouldReplace || currentSourceMode === 'none') {
        setters.setSourceMode('standalone');
        setters.setGroupName(nextStandaloneName);
      }
      setters.setErrorMessage(null);
      setters.setProgress({
        active: true,
        phase: 'reading',
        fileName: files[0]?.name ?? null,
        bytesRead: 0,
        totalBytes: null,
        percent: null,
      });

      const warnings: string[] = [];
      let matchedCount = 0;

      for (const file of files) {
        if (reqSeq !== refs.requestSeqRef.current || controller.signal.aborted) {
          return false;
        }

        const role = classifyStandaloneFileRole(file.name);
        if (!role) {
          warnings.push(
            refs.tRef.current('runtime.electronicSkippedFile', { name: file.name }),
          );
          continue;
        }
        matchedCount += 1;

        if (role === 'procar') {
          baseStash.procarFile = file;
          baseStash.procarProjectSource = null;
          baseStash.procarProjected = null;
          baseStash.procarBandStructure = null;
          baseStash.procarContextKey = null;
          baseStash.procarMeta = {
            role: 'procar',
            name: file.name,
            path: file.name,
            size: file.size,
            status: 'loaded',
          };
          continue;
        }

        if (role === 'outcar') {
          const tail = await readBrowserFileTailText(file, OUTCAR_TAIL_BYTES);
          if (reqSeq !== refs.requestSeqRef.current || controller.signal.aborted) {
            return false;
          }
          const ef = extractFermiFromOutcarText(tail);
          if (ef !== null) {
            baseStash.outcarFermi = ef;
            baseStash.outcarIsSibling = false;
            baseStash.outcarMeta = {
              role: 'outcar',
              name: file.name,
              path: file.name,
              size: file.size,
              status: 'loaded',
            };
          } else {
            warnings.push(
              refs.tRef.current('runtime.electronicNoFermiInOutcar', { name: file.name }),
            );
          }
          continue;
        }

        const text = stripBom(await file.text());
        if (reqSeq !== refs.requestSeqRef.current || controller.signal.aborted) {
          return false;
        }

        if (role === 'structure') {
          const parsedStruct = parseStructureTextSafe(text, file.name);
          if (parsedStruct) {
            baseStash.structure = parsedStruct;
            baseStash.structureMeta = {
              role: 'structure',
              name: file.name,
              path: file.name,
              size: file.size,
              status: 'loaded',
            };
          } else {
            warnings.push(
              refs.tRef.current('runtime.electronicParseStructureFailed', {
                name: file.name,
              }),
            );
          }
        } else if (role === 'kpoints') {
          baseStash.kpointsText = text;
          baseStash.kpointsMeta = {
            role: 'kpoints',
            name: file.name,
            path: file.name,
            size: file.size,
            status: 'loaded',
          };
        } else if (role === 'eigenval') {
          baseStash.eigenvalText = text;
          baseStash.eigenvalMeta = {
            role: 'eigenval',
            name: file.name,
            path: file.name,
            size: file.size,
            status: 'loaded',
          };
        } else if (role === 'doscar') {
          baseStash.doscarText = text;
          baseStash.doscarIsSibling = false;
          baseStash.doscarMeta = {
            role: 'doscar',
            name: file.name,
            path: file.name,
            size: file.size,
            status: 'loaded',
          };
        }
      }

      if (matchedCount === 0) {
        setters.setProgress(IDLE_PROGRESS);
        if (!groupLoader.restoreCommittedSessionSnapshot()) {
          setters.setStatus('error');
        }
        setters.setErrorMessage(
          warnings[0] ?? refs.tRef.current('runtime.electronicNoRecognizedFiles'),
        );
        return false;
      }

      refs.stashRef.current = baseStash;

      const remainingUncached = filterRemainingUncachedFiles(
        refs.uncachedFilesRef.current,
        baseStash,
      );

      return await groupLoader.rebuildFromStash(
        reqSeq,
        controller.signal,
        shouldReplace ? [] : remainingUncached,
        warnings,
        null,
        {
          isSameGroup: !shouldReplace,
          nextGroupId: shouldReplace ? null : refs.loadedGroupIdRef.current,
          sessionMeta: nextSessionMeta,
        },
      );
    };

  const clearElectronicWorkspace: ElectronicSessionActionsController['clearElectronicWorkspace'] =
    () => {
      refs.requestSeqRef.current += 1;
      refs.abortControllerRef.current?.abort();
      refs.abortControllerRef.current = null;
      refs.stashRef.current = createEmptyStash();
      refs.loadedGroupIdRef.current = null;
      refs.activeProjectTargetRef.current = null;
      refs.committedSessionSnapshotRef.current = null;
      setters.setStatus('idle');
      setters.setSourceMode('none');
      setters.setGroupId(null);
      setters.setGroupName(null);
      setters.setStructureFormula(null);
      setters.setActiveGroup(null);
      setters.setActiveBundle(null);
      setters.setLoadedFromBinaryCache(false);
      setters.setNeedsHandleReconnect(false);
      setters.setLoadedFiles([]);
      setters.setUncachedFiles([]);
      setters.setProgress(IDLE_PROGRESS);
      setters.setErrorMessage(null);
      setters.setWarningMessages([]);
      setters.setBandData(null);
      setters.setProjectedBand(null);
      setters.setDosData(null);
      setters.setFermiMode('auto');
      setters.setManualEFermi(null);
      setters.setRawFermiInputs(EMPTY_RAW_FERMI_INPUTS);
      setters.setChannelsState([]);
      setters.setColorOverrides(EMPTY_ELECTRONIC_COLOR_OVERRIDES);
      const nextPlotSettings: ElectronicPlotSettings = {
        ...refs.plotSettingsRef.current,
        energyWindow: null,
        dosMax: DEFAULT_ELECTRONIC_PLOT_SETTINGS.dosMax,
        activeGapPairIndex: 0,
      };
      refs.plotSettingsRef.current = nextPlotSettings;
      setters.setPlotSettings(nextPlotSettings);
    };

  const toggleProjectionChannel: ElectronicSessionActionsController['toggleProjectionChannel'] =
    (channelId) => {
      setters.setChannelsState((prev) =>
        prev.map((ch) => (ch.id === channelId ? { ...ch, enabled: !ch.enabled } : ch)),
      );
    };

  const addProjectionChannel: ElectronicSessionActionsController['addProjectionChannel'] = (
    species,
    orbital,
    customColor = null,
  ) => {
    const cleanSpecies = species.trim();
    const cleanOrbital = orbital.trim() || 'tot';
    if (!cleanSpecies) return;
    const id = buildChannelId(cleanSpecies, cleanOrbital);
    if (customColor !== null) {
      setters.setColorOverrides((prev) =>
        applyElectronicChannelColorOverride(prev, id, customColor),
      );
    }
    setters.setChannelsState((prev) => {
      if (prev.some((ch) => ch.id === id)) {
        return prev.map((ch) =>
          ch.id === id
            ? {
                ...ch,
                enabled: true,
                customColor: customColor !== null ? customColor : ch.customColor,
              }
            : ch,
        );
      }
      return [
        ...prev,
        {
          id,
          species: cleanSpecies,
          orbital: cleanOrbital,
          label: buildChannelLabel(cleanSpecies, cleanOrbital),
          enabled: true,
          customColor,
        },
      ];
    });
  };

  const removeProjectionChannel: ElectronicSessionActionsController['removeProjectionChannel'] =
    (channelId) => {
      setters.setChannelsState((prev) => prev.filter((ch) => ch.id !== channelId));
    };

  const setProjectionChannelColor: ElectronicSessionActionsController['setProjectionChannelColor'] =
    (channelId, color) => {
      setters.setColorOverrides((prev) =>
        applyElectronicChannelColorOverride(prev, channelId, color),
      );
      setters.setChannelsState((prev) =>
        prev.map((ch) => (ch.id === channelId ? { ...ch, customColor: color } : ch)),
      );
    };

  const resetProjectionChannelColors: ElectronicSessionActionsController['resetProjectionChannelColors'] =
    () => {
      setters.setColorOverrides(EMPTY_ELECTRONIC_COLOR_OVERRIDES);
      setters.setChannelsState((prev) =>
        prev.map((ch) => (ch.customColor === null ? ch : { ...ch, customColor: null })),
      );
    };

  const applyProjectionPreset: ElectronicSessionActionsController['applyProjectionPreset'] = (
    preset,
  ) => {
    const speciesList = refs.availableSpeciesRef.current;
    const orbitalList = refs.availableOrbitalsRef.current;
    if (speciesList.length === 0) return;
    if (preset === 'by-element') {
      setters.setChannelsState(buildDefaultChannels(speciesList));
      return;
    }
    setters.setChannelsState(buildShellPresetChannels(speciesList, orbitalList));
  };

  // Phase 2A StrictMode-safe updater: persists outside any React setState updater callback.
  const updatePlotSettings: ElectronicSessionActionsController['updatePlotSettings'] = (
    patch,
  ) => {
    const next: ElectronicPlotSettings = { ...refs.plotSettingsRef.current, ...patch };
    refs.plotSettingsRef.current = next;
    setters.setPlotSettings(next);
    savePersistedElectronicPlotPrefs(
      next,
      resolveElectronicPrefsStorage(refs.plotPrefsStorageRef.current),
    );
  };

  const cycleGapMarkerPair: ElectronicSessionActionsController['cycleGapMarkerPair'] = () => {
    const next = computeNextGapMarkerPlotSettings(
      refs.plotSettingsRef.current,
      refs.bandDataRef.current,
      refs.dosDataRef.current,
      refs.bandGapRef.current,
    );
    refs.plotSettingsRef.current = next;
    setters.setPlotSettings(next);
  };

  const resetPlotSettings: ElectronicSessionActionsController['resetPlotSettings'] = () => {
    clearPersistedElectronicPlotPrefs(
      resolveElectronicPrefsStorage(refs.plotPrefsStorageRef.current),
    );
    refs.plotSettingsRef.current = DEFAULT_ELECTRONIC_PLOT_SETTINGS;
    setters.setPlotSettings(DEFAULT_ELECTRONIC_PLOT_SETTINGS);
  };

  const setPreviewContainerSize: ElectronicSessionActionsController['setPreviewContainerSize'] =
    (next) => {
      setters.setPreviewContainerSizeState((prev) => {
        if (next === null) return prev === null ? prev : null;
        const w = Math.round(next.width);
        const h = Math.round(next.height);
        if (w <= 0 || h <= 0) return prev;
        if (prev && Math.abs(prev.width - w) < 1 && Math.abs(prev.height - h) < 1) {
          return prev;
        }
        return { width: w, height: h };
      });
    };

  return {
    loadStandaloneElectronicFiles,
    clearElectronicWorkspace,
    toggleProjectionChannel,
    addProjectionChannel,
    removeProjectionChannel,
    setProjectionChannelColor,
    resetProjectionChannelColors,
    applyProjectionPreset,
    updatePlotSettings,
    cycleGapMarkerPair,
    resetPlotSettings,
    setPreviewContainerSize,
  };
}
