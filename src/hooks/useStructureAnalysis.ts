import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  analyzeStructure,
  toBatchAnalysisRow,
  type BatchAnalysisRow,
  type CutoffMode,
  type PerovskiteSiteRole,
  type StructureAnalysisOptions,
  type StructureAnalysisReport,
} from '../analysis';
import type { StructureState } from '../core';
import {
  collectCalculationNodes,
  findProjectNodeById,
  isPotentiallyNonEmptyFile,
  type ProjectIndex,
  type ProjectTreeNode,
} from '../project';
import type { LoadNodeStructureResult } from './useProjectWorkspace';

export const ANALYSIS_REF_PROJECT_VALUE = '__project_ref__';
export const ANALYSIS_REF_SIBLING_POSCAR_VALUE = '__sibling_poscar__';

export type AnalysisReferenceMode =
  | 'auto'
  | 'none'
  | 'project-ref'
  | 'sibling-poscar'
  | 'tab';

export interface WorkspaceTabAnalysisSource {
  readonly id: string;
  readonly formula: string;
  readonly sourceLabel: string;
  readonly isActive: boolean;
  readonly structure: StructureState;
  readonly projectNodeId?: string;
  readonly projectFilePath?: string;
}

export interface ProjectReferenceCandidate {
  readonly nodeId: string;
  readonly filePath: string;
  readonly label: string;
}

export interface SiblingPoscarCandidate {
  readonly nodeId: string;
  readonly filePath: string;
  readonly fileName: string;
  readonly label: string;
}

export interface PerTabAnalysisSettings {
  readonly formulaUnitsZ?: number;
  readonly cutoffMode?: CutoffMode;
  readonly pairCutoffOverrides: Readonly<Record<string, number>>;
  readonly covalentScale?: number;
  readonly siteAssignments: Readonly<Record<string, PerovskiteSiteRole>>;
}

export interface SharedAnalysisSettings {
  readonly referenceTabId: string | null;
  readonly shannonPresetOverrides: Readonly<Record<string, string>>;
  readonly shannonRadiusOverrides: Readonly<Record<string, number>>;
}

export interface StructureAnalysisStoreState {
  readonly shared: SharedAnalysisSettings;
  readonly byTabId: Readonly<Record<string, PerTabAnalysisSettings>>;
}

export const EMPTY_PER_TAB_ANALYSIS_SETTINGS: PerTabAnalysisSettings = Object.freeze({
  pairCutoffOverrides: Object.freeze({}),
  siteAssignments: Object.freeze({}),
});

export function createInitialAnalysisStoreState(): StructureAnalysisStoreState {
  return {
    shared: {
      referenceTabId: null,
      shannonPresetOverrides: {},
      shannonRadiusOverrides: {},
    },
    byTabId: {},
  };
}

/**
 * Pure reconciler: clears referenceTabId if the referenced tab no longer exists,
 * and prunes per-tab settings for closed tabs.
 */
export function reconcileAnalysisStoreWithTabs(
  state: StructureAnalysisStoreState,
  validTabIds: readonly string[],
): StructureAnalysisStoreState {
  const validSet = new Set(validTabIds);
  const nextRefId =
    state.shared.referenceTabId !== null && validSet.has(state.shared.referenceTabId)
      ? state.shared.referenceTabId
      : null;

  let pruned = false;
  const nextByTabId: Record<string, PerTabAnalysisSettings> = {};
  for (const [tabId, settings] of Object.entries(state.byTabId)) {
    if (validSet.has(tabId)) {
      nextByTabId[tabId] = settings;
    } else {
      pruned = true;
    }
  }

  if (nextRefId === state.shared.referenceTabId && !pruned) {
    return state;
  }

  return {
    shared:
      nextRefId === state.shared.referenceTabId
        ? state.shared
        : { ...state.shared, referenceTabId: nextRefId },
    byTabId: pruned ? nextByTabId : state.byTabId,
  };
}

export interface ResolvedReferenceTab {
  readonly effectiveReferenceTabId: string | null;
  readonly referenceTab: WorkspaceTabAnalysisSource | null;
  readonly isSelfReference: boolean;
}

/**
 * Resolve the effective comparison reference tab for the active tab.
 * When referenceTabId === activeTabId, preserves referenceTabId while returning
 * referenceTab = null and isSelfReference = true so switching back to doped tabs
 * retains the user's chosen reference.
 */
export function resolveReferenceTabSource(
  tabs: readonly WorkspaceTabAnalysisSource[],
  activeTabId: string,
  referenceTabId: string | null,
): ResolvedReferenceTab {
  if (referenceTabId === null) {
    return {
      effectiveReferenceTabId: null,
      referenceTab: null,
      isSelfReference: false,
    };
  }
  const matched = tabs.find((tab) => tab.id === referenceTabId) ?? null;
  if (!matched) {
    return {
      effectiveReferenceTabId: null,
      referenceTab: null,
      isSelfReference: false,
    };
  }
  if (matched.id === activeTabId) {
    return {
      effectiveReferenceTabId: matched.id,
      referenceTab: null,
      isSelfReference: true,
    };
  }
  return {
    effectiveReferenceTabId: matched.id,
    referenceTab: matched,
    isSelfReference: false,
  };
}

function getFileBaseName(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function isContcarName(fileName: string): boolean {
  const base = getFileBaseName(fileName).trim();
  return /^contcar($|[._-])/i.test(base) || /\.contcar$/i.test(base);
}

function isPoscarName(fileName: string): boolean {
  const base = getFileBaseName(fileName).trim();
  return /^poscar($|[._-])/i.test(base) || /\.poscar$/i.test(base);
}

/**
 * Pure helper: resolve the pinned Project Reference node into a concrete
 * structure file descriptor when its primary structure path exists.
 */
export function findProjectReferenceCandidate(
  projectIndex: ProjectIndex | null,
  projectReferenceNodeId: string | null,
): ProjectReferenceCandidate | null {
  if (!projectIndex || !projectReferenceNodeId) return null;
  const node = findProjectNodeById(projectIndex.rootNodes, projectReferenceNodeId);
  const primaryPath = node?.calculation?.primaryStructurePath ?? null;
  if (!node || !primaryPath) return null;
  return {
    nodeId: node.id,
    filePath: primaryPath,
    label: node.relativePath,
  };
}

/**
 * Pure helper: when the active workspace tab is viewing a calculation node's
 * CONTCAR and a non-empty POSCAR exists in the same calculation folder, returns
 * that sibling POSCAR for one-click pre-/post-relaxation comparison.
 */
export function findSiblingPoscarCandidate(
  projectIndex: ProjectIndex | null,
  activeProjectNodeId: string | null,
  activeProjectFilePath: string | null,
): SiblingPoscarCandidate | null {
  if (!projectIndex || !activeProjectNodeId || !activeProjectFilePath) return null;
  if (!isContcarName(activeProjectFilePath)) return null;

  const node = findProjectNodeById(projectIndex.rootNodes, activeProjectNodeId);
  const structureFiles = node?.calculation?.structureFiles;
  if (!node || !structureFiles || structureFiles.length < 2) return null;

  const candidates = structureFiles.filter(
    (entry) =>
      entry.relativePath !== activeProjectFilePath &&
      isPotentiallyNonEmptyFile(entry) &&
      isPoscarName(entry.name),
  );
  if (candidates.length === 0) return null;

  // Prefer canonical "POSCAR" over suffixed variants like "POSCAR_init"
  const exactPoscar = candidates.find((entry) => /^poscar$/i.test(entry.name.trim()));
  const chosen = exactPoscar ?? candidates[0]!;
  return {
    nodeId: node.id,
    filePath: chosen.relativePath,
    fileName: chosen.name,
    label: chosen.relativePath,
  };
}

export interface ResolvedAnalysisReference {
  readonly selectValue: string;
  readonly kind: 'none' | 'project-ref' | 'sibling-poscar' | 'tab';
  readonly isSelfReference: boolean;
  readonly selfReferenceKind: 'project' | 'tab' | null;
  readonly inlineReference: {
    readonly structure: StructureState;
    readonly label: string;
  } | null;
  readonly externalRequest: {
    readonly key: string;
    readonly nodeId: string;
    readonly filePath: string;
    readonly label: string;
  } | null;
}

/**
 * Pure reference resolver uniting pinned Project Reference, same-folder POSCAR,
 * and open workspace tabs according to M9.7 Phase 4 precedence rules.
 */
export function resolveEffectiveAnalysisReference(params: {
  readonly mode: AnalysisReferenceMode;
  readonly referenceTabId: string | null;
  readonly analysisTabs: readonly WorkspaceTabAnalysisSource[];
  readonly activeTabId: string;
  readonly activeProjectNodeId: string | null;
  readonly activeProjectFilePath: string | null;
  readonly projectRefCandidate: ProjectReferenceCandidate | null;
  readonly siblingPoscarCandidate: SiblingPoscarCandidate | null;
}): ResolvedAnalysisReference {
  const {
    mode,
    referenceTabId,
    analysisTabs,
    activeTabId,
    activeProjectNodeId,
    activeProjectFilePath,
    projectRefCandidate,
    siblingPoscarCandidate,
  } = params;

  if (mode === 'none') {
    return {
      selectValue: '',
      kind: 'none',
      isSelfReference: false,
      selfReferenceKind: null,
      inlineReference: null,
      externalRequest: null,
    };
  }

  if (mode === 'sibling-poscar' && siblingPoscarCandidate) {
    const openMatch = analysisTabs.find(
      (tab) =>
        tab.id !== activeTabId &&
        tab.projectNodeId === siblingPoscarCandidate.nodeId &&
        tab.projectFilePath === siblingPoscarCandidate.filePath,
    );
    if (openMatch) {
      return {
        selectValue: ANALYSIS_REF_SIBLING_POSCAR_VALUE,
        kind: 'sibling-poscar',
        isSelfReference: false,
        selfReferenceKind: null,
        inlineReference: {
          structure: openMatch.structure,
          label: siblingPoscarCandidate.label,
        },
        externalRequest: null,
      };
    }
    return {
      selectValue: ANALYSIS_REF_SIBLING_POSCAR_VALUE,
      kind: 'sibling-poscar',
      isSelfReference: false,
      selfReferenceKind: null,
      inlineReference: null,
      externalRequest: {
        key: `${siblingPoscarCandidate.nodeId}\0${siblingPoscarCandidate.filePath}`,
        nodeId: siblingPoscarCandidate.nodeId,
        filePath: siblingPoscarCandidate.filePath,
        label: siblingPoscarCandidate.label,
      },
    };
  }

  if (mode === 'tab') {
    const tabResolved = resolveReferenceTabSource(analysisTabs, activeTabId, referenceTabId);
    if (tabResolved.effectiveReferenceTabId !== null) {
      return {
        selectValue: tabResolved.effectiveReferenceTabId,
        kind: 'tab',
        isSelfReference: tabResolved.isSelfReference,
        selfReferenceKind: tabResolved.isSelfReference ? 'tab' : null,
        inlineReference: tabResolved.referenceTab
          ? {
              structure: tabResolved.referenceTab.structure,
              label:
                tabResolved.referenceTab.sourceLabel.trim() ||
                tabResolved.referenceTab.formula,
            }
          : null,
        externalRequest: null,
      };
    }
  }

  if (projectRefCandidate) {
    const isSelfProjectRef =
      activeProjectNodeId !== null &&
      activeProjectNodeId === projectRefCandidate.nodeId &&
      (activeProjectFilePath === null ||
        activeProjectFilePath === projectRefCandidate.filePath);

    if (isSelfProjectRef) {
      return {
        selectValue: ANALYSIS_REF_PROJECT_VALUE,
        kind: 'project-ref',
        isSelfReference: true,
        selfReferenceKind: 'project',
        inlineReference: null,
        externalRequest: null,
      };
    }

    const openMatch = analysisTabs.find(
      (tab) =>
        tab.id !== activeTabId &&
        tab.projectNodeId === projectRefCandidate.nodeId &&
        tab.projectFilePath === projectRefCandidate.filePath,
    );
    if (openMatch) {
      return {
        selectValue: ANALYSIS_REF_PROJECT_VALUE,
        kind: 'project-ref',
        isSelfReference: false,
        selfReferenceKind: null,
        inlineReference: {
          structure: openMatch.structure,
          label: projectRefCandidate.label,
        },
        externalRequest: null,
      };
    }

    return {
      selectValue: ANALYSIS_REF_PROJECT_VALUE,
      kind: 'project-ref',
      isSelfReference: false,
      selfReferenceKind: null,
      inlineReference: null,
      externalRequest: {
        key: `${projectRefCandidate.nodeId}\0${projectRefCandidate.filePath}`,
        nodeId: projectRefCandidate.nodeId,
        filePath: projectRefCandidate.filePath,
        label: projectRefCandidate.label,
      },
    };
  }

  return {
    selectValue: '',
    kind: 'none',
    isSelfReference: false,
    selfReferenceKind: null,
    inlineReference: null,
    externalRequest: null,
  };
}

export interface ProjectBatchNodeList {
  readonly nodes: readonly ProjectTreeNode[];
  readonly autoIncludedReferenceNodeId: string | null;
}

/**
 * Pure helper: collect selected project calculation nodes in tree traversal order
 * and automatically prepend the pinned Project Reference node at the top when it
 * is not already present in the selection set.
 */
export function buildProjectBatchNodeList(
  projectIndex: ProjectIndex | null,
  selectedNodeIds: ReadonlySet<string>,
  projectReferenceNodeId: string | null,
): ProjectBatchNodeList {
  if (!projectIndex || selectedNodeIds.size === 0) {
    return { nodes: [], autoIncludedReferenceNodeId: null };
  }

  const allCalcs = collectCalculationNodes(projectIndex.rootNodes);
  const orderedSelected = allCalcs.filter((node) => selectedNodeIds.has(node.id));

  if (
    projectReferenceNodeId &&
    !selectedNodeIds.has(projectReferenceNodeId)
  ) {
    const refNode = findProjectNodeById(projectIndex.rootNodes, projectReferenceNodeId);
    if (refNode && refNode.isCalculation) {
      return {
        nodes: [refNode, ...orderedSelected],
        autoIncludedReferenceNodeId: refNode.id,
      };
    }
  }

  return {
    nodes: orderedSelected,
    autoIncludedReferenceNodeId: null,
  };
}

export function buildStructureAnalysisOptions(params: {
  readonly structureName: string;
  readonly referenceName?: string;
  readonly shared: SharedAnalysisSettings;
  readonly perTab: PerTabAnalysisSettings;
}): StructureAnalysisOptions {
  const { structureName, referenceName, shared, perTab } = params;
  return {
    structureName,
    ...(referenceName ? { referenceName } : {}),
    ...(perTab.formulaUnitsZ !== undefined ? { formulaUnitsZ: perTab.formulaUnitsZ } : {}),
    ...(perTab.cutoffMode !== undefined ? { cutoffMode: perTab.cutoffMode } : {}),
    ...(Object.keys(perTab.pairCutoffOverrides).length > 0
      ? { pairCutoffOverrides: perTab.pairCutoffOverrides }
      : {}),
    ...(perTab.covalentScale !== undefined ? { covalentScale: perTab.covalentScale } : {}),
    ...(Object.keys(perTab.siteAssignments).length > 0
      ? { siteAssignments: perTab.siteAssignments }
      : {}),
    ...(Object.keys(shared.shannonPresetOverrides).length > 0
      ? { shannonPresetOverrides: shared.shannonPresetOverrides }
      : {}),
    ...(Object.keys(shared.shannonRadiusOverrides).length > 0
      ? { shannonRadiusOverrides: shared.shannonRadiusOverrides }
      : {}),
  };
}

export interface BatchBenchmarkComputation {
  readonly referenceTabId: string | null;
  readonly referenceLabel: string | null;
  readonly rows: readonly BatchAnalysisRow[];
}

/**
 * Pure batch benchmark aggregator across any list of structures (open workspace tabs
 * or selected project calculation nodes). Inherits shared Shannon radius overrides
 * plus any per-item Z and siteAssignments, while applying a uniform cutoffMode.
 */
export function computeBatchBenchmarkRows(params: {
  readonly analysisTabs: readonly WorkspaceTabAnalysisSource[];
  readonly referenceTabId: string | null;
  readonly cutoffMode: CutoffMode;
  readonly sharedSettings: SharedAnalysisSettings;
  readonly perTabSettingsByTabId: Readonly<Record<string, PerTabAnalysisSettings>>;
}): BatchBenchmarkComputation {
  const {
    analysisTabs,
    referenceTabId,
    cutoffMode,
    sharedSettings,
    perTabSettingsByTabId,
  } = params;

  if (analysisTabs.length === 0) {
    return {
      referenceTabId: null,
      referenceLabel: null,
      rows: [],
    };
  }

  const effectiveRefTab =
    (referenceTabId !== null
      ? analysisTabs.find((tab) => tab.id === referenceTabId)
      : undefined) ?? analysisTabs[0]!;

  const referenceLabel = effectiveRefTab.sourceLabel.trim() || effectiveRefTab.formula;

  const rows: BatchAnalysisRow[] = analysisTabs.map((tab) => {
    const isReference = tab.id === effectiveRefTab.id;
    const rawPerTab = perTabSettingsByTabId[tab.id] ?? EMPTY_PER_TAB_ANALYSIS_SETTINGS;
    // Uniform batch cutoff mode across all rows; preserve per-tab Z and manual site assignments
    const batchPerTab: PerTabAnalysisSettings = {
      formulaUnitsZ: rawPerTab.formulaUnitsZ,
      cutoffMode,
      pairCutoffOverrides: {},
      covalentScale: rawPerTab.covalentScale,
      siteAssignments: rawPerTab.siteAssignments,
    };

    const trimmedSource = tab.sourceLabel.trim();
    const structureName = trimmedSource || tab.formula;
    const sourceTag =
      trimmedSource && trimmedSource !== tab.formula ? trimmedSource : undefined;

    const options = buildStructureAnalysisOptions({
      structureName,
      referenceName: isReference ? undefined : referenceLabel,
      shared: sharedSettings,
      perTab: batchPerTab,
    });

    const report = analyzeStructure(
      tab.structure,
      isReference ? null : effectiveRefTab.structure,
      options,
    );

    return toBatchAnalysisRow(report, tab.id, tab.formula, isReference, sourceTag);
  });

  return {
    referenceTabId: effectiveRefTab.id,
    referenceLabel,
    rows,
  };
}

export interface UseStructureAnalysisParams {
  readonly activeTabId: string;
  readonly analysisTabs: readonly WorkspaceTabAnalysisSource[];
  readonly structure: StructureState;
  readonly sourceLabel: string;
  readonly formula: string;
  readonly isAnalysisTabActive?: boolean;
  readonly projectIndex?: ProjectIndex | null;
  readonly projectReferenceNodeId?: string | null;
  readonly loadProjectNodeStructure?: (
    nodeId: string,
    overrideFilePath?: string,
  ) => Promise<LoadNodeStructureResult>;
}

export interface UseStructureAnalysisReturn {
  readonly report: StructureAnalysisReport | null;
  readonly referenceTabId: string | null;
  readonly referenceSelectValue: string;
  readonly isSelfReference: boolean;
  readonly selfReferenceKind: 'project' | 'tab' | null;
  readonly projectReferenceOption: ProjectReferenceCandidate | null;
  readonly siblingPoscarOption: SiblingPoscarCandidate | null;
  readonly isLoadingReference: boolean;
  readonly referenceLoadError: string | null;
  readonly sharedSettings: SharedAnalysisSettings;
  readonly activeTabSettings: PerTabAnalysisSettings;
  readonly perTabSettingsByTabId: Readonly<Record<string, PerTabAnalysisSettings>>;
  readonly setReferenceTabId: (tabId: string | null) => void;
  readonly setReferenceSelectValue: (value: string) => void;
  readonly setFormulaUnitsZ: (z: number | undefined) => void;
  readonly setCutoffMode: (mode: CutoffMode | undefined) => void;
  readonly setPairCutoffOverride: (pairKey: string, value: number | undefined) => void;
  readonly clearPairCutoffOverrides: () => void;
  readonly setCovalentScale: (scale: number | undefined) => void;
  readonly setSiteAssignment: (element: string, role: PerovskiteSiteRole | undefined) => void;
  readonly clearSiteAssignments: () => void;
  readonly setShannonPresetOverride: (element: string, presetId: string | undefined) => void;
  readonly setShannonRadiusOverride: (element: string, radius: number | undefined) => void;
  readonly clearShannonOverrides: () => void;
  readonly resetActiveTabSettings: () => void;
}

interface CachedExternalReference {
  readonly projectId: string;
  readonly key: string;
  readonly structure: StructureState;
  readonly label: string;
}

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
      setReferenceMode((prev) =>
        prev === 'project-ref' || prev === 'sibling-poscar' ? 'auto' : prev,
      );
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
      setReferenceMode((prev) => (prev === 'sibling-poscar' ? 'auto' : prev));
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

  const hasMatchingCachedExternal =
    externalRequestKey !== null &&
    currentProjectId !== null &&
    cachedExternalRef !== null &&
    cachedExternalRef.projectId === currentProjectId &&
    cachedExternalRef.key === externalRequestKey;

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
      setIsLoadingReference(false);
      if (!externalRequestKey) {
        setReferenceLoadError(null);
      }
      return;
    }

    if (hasMatchingCachedExternal) {
      setIsLoadingReference(false);
      setReferenceLoadError(null);
      return;
    }

    const seq = ++loadSeqRef.current;
    setIsLoadingReference(true);
    setReferenceLoadError(null);

    void loadProjectNodeStructure(externalRequestNodeId, externalRequestFilePath)
      .then((result) => {
        if (seq !== loadSeqRef.current) return;
        setIsLoadingReference(false);
        if (!result.ok) {
          setReferenceLoadError(result.message);
          return;
        }
        setCachedExternalRef({
          projectId: currentProjectId,
          key: externalRequestKey,
          structure: result.structure,
          label: externalRequestLabel,
        });
      })
      .catch((err) => {
        if (seq !== loadSeqRef.current) return;
        setIsLoadingReference(false);
        setReferenceLoadError(
          err instanceof Error ? err.message : 'Failed to load reference structure',
        );
      });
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

  const effectiveReferenceStructure = useMemo<{
    readonly structure: StructureState;
    readonly label: string;
  } | null>(() => {
    if (resolvedRef.isSelfReference || resolvedRef.kind === 'none') return null;
    if (resolvedRef.inlineReference) return resolvedRef.inlineReference;
    if (hasMatchingCachedExternal && cachedExternalRef) {
      return {
        structure: cachedExternalRef.structure,
        label: cachedExternalRef.label,
      };
    }
    return null;
  }, [resolvedRef, hasMatchingCachedExternal, cachedExternalRef]);

  const structureName = sourceLabel.trim() || formula || structure.comment.trim() || 'Structure';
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

  const updateActiveTabSettings = useCallback(
    (updater: (prev: PerTabAnalysisSettings) => PerTabAnalysisSettings) => {
      const targetTabId = activeTabIdRef.current;
      setStore((prev) => {
        const current = prev.byTabId[targetTabId] ?? EMPTY_PER_TAB_ANALYSIS_SETTINGS;
        const next = updater(current);
        if (next === current) return prev;
        return {
          ...prev,
          byTabId: {
            ...prev.byTabId,
            [targetTabId]: next,
          },
        };
      });
    },
    [],
  );

  const setReferenceTabId = useCallback((tabId: string | null) => {
    setReferenceLoadError(null);
    setReferenceMode(tabId === null ? 'none' : 'tab');
    setStore((prev) => {
      if (prev.shared.referenceTabId === tabId) return prev;
      return {
        ...prev,
        shared: {
          ...prev.shared,
          referenceTabId: tabId,
        },
      };
    });
  }, []);

  const setReferenceSelectValue = useCallback(
    (value: string) => {
      setReferenceLoadError(null);
      if (value === '') {
        setReferenceMode('none');
        setStore((prev) =>
          prev.shared.referenceTabId === null
            ? prev
            : { ...prev, shared: { ...prev.shared, referenceTabId: null } },
        );
        return;
      }
      if (value === ANALYSIS_REF_PROJECT_VALUE) {
        setReferenceMode('project-ref');
        setStore((prev) =>
          prev.shared.referenceTabId === null
            ? prev
            : { ...prev, shared: { ...prev.shared, referenceTabId: null } },
        );
        return;
      }
      if (value === ANALYSIS_REF_SIBLING_POSCAR_VALUE) {
        setReferenceMode('sibling-poscar');
        setStore((prev) =>
          prev.shared.referenceTabId === null
            ? prev
            : { ...prev, shared: { ...prev.shared, referenceTabId: null } },
        );
        return;
      }
      setReferenceTabId(value);
    },
    [setReferenceTabId],
  );

  const setFormulaUnitsZ = useCallback(
    (z: number | undefined) => {
      const normalized = z !== undefined && Number.isInteger(z) && z > 0 ? z : undefined;
      updateActiveTabSettings((prev) => ({
        ...prev,
        formulaUnitsZ: normalized,
      }));
    },
    [updateActiveTabSettings],
  );

  const setCutoffMode = useCallback(
    (mode: CutoffMode | undefined) => {
      updateActiveTabSettings((prev) => ({
        ...prev,
        cutoffMode: mode,
      }));
    },
    [updateActiveTabSettings],
  );

  const setPairCutoffOverride = useCallback(
    (pairKey: string, value: number | undefined) => {
      updateActiveTabSettings((prev) => {
        const nextOverrides = { ...prev.pairCutoffOverrides };
        if (value === undefined || !Number.isFinite(value) || value <= 0) {
          delete nextOverrides[pairKey];
        } else {
          nextOverrides[pairKey] = value;
        }
        return {
          ...prev,
          pairCutoffOverrides: nextOverrides,
        };
      });
    },
    [updateActiveTabSettings],
  );

  const clearPairCutoffOverrides = useCallback(() => {
    updateActiveTabSettings((prev) => ({
      ...prev,
      pairCutoffOverrides: {},
    }));
  }, [updateActiveTabSettings]);

  const setCovalentScale = useCallback(
    (scale: number | undefined) => {
      const normalized =
        scale !== undefined && Number.isFinite(scale) && scale > 0
          ? Math.min(1.5, Math.max(1.0, scale))
          : undefined;
      updateActiveTabSettings((prev) => ({
        ...prev,
        covalentScale: normalized,
      }));
    },
    [updateActiveTabSettings],
  );

  const setSiteAssignment = useCallback(
    (element: string, role: PerovskiteSiteRole | undefined) => {
      updateActiveTabSettings((prev) => {
        const nextAssignments = { ...prev.siteAssignments };
        if (role === undefined) {
          delete nextAssignments[element];
        } else {
          nextAssignments[element] = role;
        }
        return {
          ...prev,
          siteAssignments: nextAssignments,
        };
      });
    },
    [updateActiveTabSettings],
  );

  const clearSiteAssignments = useCallback(() => {
    updateActiveTabSettings((prev) => ({
      ...prev,
      siteAssignments: {},
    }));
  }, [updateActiveTabSettings]);

  const setShannonPresetOverride = useCallback(
    (element: string, presetId: string | undefined) => {
      setStore((prev) => {
        const nextPresets = { ...prev.shared.shannonPresetOverrides };
        const nextRadii = { ...prev.shared.shannonRadiusOverrides };
        // Selecting a preset clears any manual numeric radius override on the same element
        delete nextRadii[element];
        if (presetId === undefined) {
          delete nextPresets[element];
        } else {
          nextPresets[element] = presetId;
        }
        return {
          ...prev,
          shared: {
            ...prev.shared,
            shannonPresetOverrides: nextPresets,
            shannonRadiusOverrides: nextRadii,
          },
        };
      });
    },
    [],
  );

  const setShannonRadiusOverride = useCallback(
    (element: string, radius: number | undefined) => {
      setStore((prev) => {
        const nextRadii = { ...prev.shared.shannonRadiusOverrides };
        if (radius === undefined || !Number.isFinite(radius) || radius <= 0) {
          delete nextRadii[element];
        } else {
          nextRadii[element] = radius;
        }
        return {
          ...prev,
          shared: {
            ...prev.shared,
            shannonRadiusOverrides: nextRadii,
          },
        };
      });
    },
    [],
  );

  const clearShannonOverrides = useCallback(() => {
    setStore((prev) => ({
      ...prev,
      shared: {
        ...prev.shared,
        shannonPresetOverrides: {},
        shannonRadiusOverrides: {},
      },
    }));
  }, []);

  const resetActiveTabSettings = useCallback(() => {
    const targetTabId = activeTabIdRef.current;
    setStore((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev.byTabId, targetTabId)) {
        return prev;
      }
      const nextByTabId = { ...prev.byTabId };
      delete nextByTabId[targetTabId];
      return {
        ...prev,
        byTabId: nextByTabId,
      };
    });
  }, []);

  const effectiveTabId =
    resolvedRef.kind === 'tab' ? resolvedRef.selectValue : null;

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
      setReferenceTabId,
      setReferenceSelectValue,
      setFormulaUnitsZ,
      setCutoffMode,
      setPairCutoffOverride,
      clearPairCutoffOverrides,
      setCovalentScale,
      setSiteAssignment,
      clearSiteAssignments,
      setShannonPresetOverride,
      setShannonRadiusOverride,
      clearShannonOverrides,
      resetActiveTabSettings,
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
      setReferenceTabId,
      setReferenceSelectValue,
      setFormulaUnitsZ,
      setCutoffMode,
      setPairCutoffOverride,
      clearPairCutoffOverrides,
      setCovalentScale,
      setSiteAssignment,
      clearSiteAssignments,
      setShannonPresetOverride,
      setShannonRadiusOverride,
      clearShannonOverrides,
      resetActiveTabSettings,
    ],
  );
}
