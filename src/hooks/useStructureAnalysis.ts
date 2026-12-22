import { useEffect, useMemo, useRef, useState } from 'react';
import { analyzeStructure, type StructureAnalysisReport } from '../analysis';
import {
  executeExternalReferenceLoad,
  findProjectReferenceCandidate,
  findSiblingPoscarCandidate,
  matchesCachedExternalReference,
  resolveEffectiveAnalysisReference,
  resolveEffectiveReferenceStructure,
} from './analysis/referenceLoader';
import { createStructureAnalysisActionsController } from './analysis/structureAnalysisActions';
import {
  buildStructureAnalysisOptions,
  createInitialAnalysisStoreState,
  reconcileAnalysisStoreWithTabs,
  resolveDisplayStructureName,
  resolveReferenceModeAfterActiveSwitch,
  resolveReferenceModeAfterProjectChange,
} from './analysis/structureAnalysisHelpers';
import {
  EMPTY_PER_TAB_ANALYSIS_SETTINGS,
  type AnalysisReferenceMode,
  type CachedExternalReference,
  type StructureAnalysisRuntimeContext,
  type StructureAnalysisStoreState,
  type UseStructureAnalysisParams,
  type UseStructureAnalysisReturn,
} from './analysis/structureAnalysisTypes';

export {
  ANALYSIS_REF_PROJECT_VALUE,
  ANALYSIS_REF_SIBLING_POSCAR_VALUE,
  EMPTY_PER_TAB_ANALYSIS_SETTINGS,
} from './analysis/structureAnalysisTypes';
export type {
  AnalysisReferenceMode,
  BatchBenchmarkComputation,
  PerTabAnalysisSettings,
  ProjectBatchNodeList,
  ProjectReferenceCandidate,
  ResolvedAnalysisReference,
  ResolvedReferenceTab,
  SharedAnalysisSettings,
  SiblingPoscarCandidate,
  StructureAnalysisStoreState,
  UseStructureAnalysisParams,
  UseStructureAnalysisReturn,
  WorkspaceTabAnalysisSource,
} from './analysis/structureAnalysisTypes';
export {
  buildProjectBatchNodeList,
  buildStructureAnalysisOptions,
  computeBatchBenchmarkRows,
  createInitialAnalysisStoreState,
  reconcileAnalysisStoreWithTabs,
} from './analysis/structureAnalysisHelpers';
export {
  findProjectReferenceCandidate,
  findSiblingPoscarCandidate,
  resolveEffectiveAnalysisReference,
  resolveReferenceTabSource,
} from './analysis/referenceLoader';

export function useStructureAnalysis({
  activeTabId,
  analysisTabs,
  structure,
  sourceLabel,
  formula,
  isAnalysisTabActive = true,
  projectIndex = null,
  projectReferenceNodeId = null,
  loadProjectNodeStructure,
}: UseStructureAnalysisParams): UseStructureAnalysisReturn {
  const [store, setStore] = useState<StructureAnalysisStoreState>(
    createInitialAnalysisStoreState,
  );
  const [referenceMode, setReferenceMode] = useState<AnalysisReferenceMode>('auto');
  const [cachedExternalRef, setCachedExternalRef] =
    useState<CachedExternalReference | null>(null);
  const [isLoadingReference, setIsLoadingReference] = useState<boolean>(false);
  const [referenceLoadError, setReferenceLoadError] = useState<string | null>(null);

  const loadSeqRef = useRef<number>(0);
  const activeTabIdRef = useRef<string>(activeTabId);
  activeTabIdRef.current = activeTabId;
  const prevProjectRefIdRef = useRef<string | null>(projectReferenceNodeId);
  const prevProjectIdRef = useRef<string | null>(projectIndex?.id ?? null);

  const tabIdsKey = useMemo(
    () => analysisTabs.map((tab) => tab.id).join('\0'),
    [analysisTabs],
  );

  useEffect(() => {
    const validIds = tabIdsKey ? tabIdsKey.split('\0') : [];
    setStore((prev) => reconcileAnalysisStoreWithTabs(prev, validIds));
  }, [tabIdsKey]);

  const activeTabSource = useMemo(
    () => analysisTabs.find((tab) => tab.id === activeTabId) ?? null,
    [analysisTabs, activeTabId],
  );
  const activeProjectNodeId = activeTabSource?.projectNodeId ?? null;
  const activeProjectFilePath = activeTabSource?.projectFilePath ?? null;

  // Reset external reference cache when active project changes or clears
  const currentProjectId = projectIndex?.id ?? null;
  useEffect(() => {
    if (prevProjectIdRef.current !== currentProjectId) {
      prevProjectIdRef.current = currentProjectId;
      loadSeqRef.current += 1;
      setCachedExternalRef(null);
      setIsLoadingReference(false);
      setReferenceLoadError(null);
      setReferenceMode(resolveReferenceModeAfterProjectChange);
    }
  }, [currentProjectId]);

  // Q1: Pinning or changing the Project Reference flag immediately aligns Analysis to it
  useEffect(() => {
    if (prevProjectRefIdRef.current !== projectReferenceNodeId) {
      prevProjectRefIdRef.current = projectReferenceNodeId;
      setReferenceMode('auto');
      setReferenceLoadError(null);
      setStore((prev) =>
        prev.shared.referenceTabId === null
          ? prev
          : { ...prev, shared: { ...prev.shared, referenceTabId: null } },
      );
    }
  }, [projectReferenceNodeId]);

  // Q1: Switching active tab or calculation node resets transient same-folder POSCAR mode,
  // while keeping explicit manual 'none' or 'tab' overrides intact.
  const activeSwitchKey = `${activeTabId}\0${activeProjectNodeId ?? ''}\0${activeProjectFilePath ?? ''}`;
  const prevSwitchKeyRef = useRef<string>(activeSwitchKey);
  useEffect(() => {
    if (prevSwitchKeyRef.current !== activeSwitchKey) {
      prevSwitchKeyRef.current = activeSwitchKey;
      setReferenceMode(resolveReferenceModeAfterActiveSwitch);
    }
  }, [activeSwitchKey]);

  const projectReferenceOption = useMemo(
    () => findProjectReferenceCandidate(projectIndex, projectReferenceNodeId),
    [projectIndex, projectReferenceNodeId],
  );

  const siblingPoscarOption = useMemo(
    () =>
      findSiblingPoscarCandidate(
        projectIndex,
        activeProjectNodeId,
        activeProjectFilePath,
      ),
    [projectIndex, activeProjectNodeId, activeProjectFilePath],
  );

  const resolvedRef = useMemo(
    () =>
      resolveEffectiveAnalysisReference({
        mode: referenceMode,
        referenceTabId: store.shared.referenceTabId,
        analysisTabs,
        activeTabId,
        activeProjectNodeId,
        activeProjectFilePath,
        projectRefCandidate: projectReferenceOption,
        siblingPoscarCandidate: siblingPoscarOption,
      }),
    [
      referenceMode,
      store.shared.referenceTabId,
      analysisTabs,
      activeTabId,
      activeProjectNodeId,
      activeProjectFilePath,
      projectReferenceOption,
      siblingPoscarOption,
    ],
  );

  const externalRequest = resolvedRef.externalRequest;
  const externalRequestKey = externalRequest?.key ?? null;
  const externalRequestNodeId = externalRequest?.nodeId ?? null;
  const externalRequestFilePath = externalRequest?.filePath ?? null;
  const externalRequestLabel = externalRequest?.label ?? null;

  const hasMatchingCachedExternal = matchesCachedExternalReference(
    cachedExternalRef,
    currentProjectId,
    externalRequestKey,
  );

  useEffect(() => {
    if (
      !isAnalysisTabActive ||
      !externalRequestKey ||
      !externalRequestNodeId ||
      !externalRequestFilePath ||
      !externalRequestLabel ||
      !currentProjectId ||
      !loadProjectNodeStructure
    ) {
      loadSeqRef.current += 1;
      setIsLoadingReference(false);
      if (!externalRequestKey) {
        setReferenceLoadError(null);
      }
      return;
    }

    if (hasMatchingCachedExternal) {
      loadSeqRef.current += 1;
      setIsLoadingReference(false);
      setReferenceLoadError(null);
      return;
    }

    const seq = ++loadSeqRef.current;
    setIsLoadingReference(true);
    setReferenceLoadError(null);

    executeExternalReferenceLoad({
      projectId: currentProjectId,
      requestKey: externalRequestKey,
      nodeId: externalRequestNodeId,
      filePath: externalRequestFilePath,
      label: externalRequestLabel,
      loadProjectNodeStructure,
      isCurrent: () => seq === loadSeqRef.current,
      onLoadingChange: setIsLoadingReference,
      onError: setReferenceLoadError,
      onLoaded: setCachedExternalRef,
    });

    return () => {
      loadSeqRef.current += 1;
    };
  }, [
    isAnalysisTabActive,
    externalRequestKey,
    externalRequestNodeId,
    externalRequestFilePath,
    externalRequestLabel,
    currentProjectId,
    hasMatchingCachedExternal,
    loadProjectNodeStructure,
  ]);

  const activeTabSettings = store.byTabId[activeTabId] ?? EMPTY_PER_TAB_ANALYSIS_SETTINGS;

  const effectiveReferenceStructure = useMemo(
    () =>
      resolveEffectiveReferenceStructure(
        resolvedRef,
        cachedExternalRef,
        hasMatchingCachedExternal,
      ),
    [resolvedRef, cachedExternalRef, hasMatchingCachedExternal],
  );

  const structureName = resolveDisplayStructureName(sourceLabel, formula, structure.comment);
  const referenceName = effectiveReferenceStructure?.label;

  const report = useMemo<StructureAnalysisReport | null>(() => {
    if (!isAnalysisTabActive) return null;
    const options = buildStructureAnalysisOptions({
      structureName,
      referenceName,
      shared: store.shared,
      perTab: activeTabSettings,
    });
    return analyzeStructure(
      structure,
      effectiveReferenceStructure?.structure ?? null,
      options,
    );
  }, [
    isAnalysisTabActive,
    structure,
    structureName,
    effectiveReferenceStructure,
    referenceName,
    store.shared,
    activeTabSettings,
  ]);

  // Strictly ref-only + useState-setter context for ADR-064 callback identity stability
  const actions = useMemo(() => {
    const runtimeCtx: StructureAnalysisRuntimeContext = {
      refs: { activeTabIdRef },
      setters: { setStore, setReferenceMode, setReferenceLoadError },
    };
    return createStructureAnalysisActionsController(runtimeCtx);
  }, []);

  const effectiveTabId = resolvedRef.kind === 'tab' ? resolvedRef.selectValue : null;

  return useMemo(
    () => ({
      report,
      referenceTabId: effectiveTabId,
      referenceSelectValue: resolvedRef.selectValue,
      isSelfReference: resolvedRef.isSelfReference,
      selfReferenceKind: resolvedRef.selfReferenceKind,
      projectReferenceOption,
      siblingPoscarOption,
      isLoadingReference,
      referenceLoadError,
      sharedSettings: store.shared,
      activeTabSettings,
      perTabSettingsByTabId: store.byTabId,
      ...actions,
    }),
    [
      report,
      effectiveTabId,
      resolvedRef.selectValue,
      resolvedRef.isSelfReference,
      resolvedRef.selfReferenceKind,
      projectReferenceOption,
      siblingPoscarOption,
      isLoadingReference,
      referenceLoadError,
      store.shared,
      activeTabSettings,
      store.byTabId,
      actions,
    ],
  );
}
