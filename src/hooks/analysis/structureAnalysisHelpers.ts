import {
  analyzeStructure,
  toBatchAnalysisRow,
  type BatchAnalysisRow,
  type CutoffMode,
  type StructureAnalysisOptions,
} from '../../analysis';
import {
  collectCalculationNodes,
  findProjectNodeById,
  type ProjectIndex,
} from '../../project';
import {
  EMPTY_PER_TAB_ANALYSIS_SETTINGS,
  type AnalysisReferenceMode,
  type BatchBenchmarkComputation,
  type PerTabAnalysisSettings,
  type ProjectBatchNodeList,
  type SharedAnalysisSettings,
  type StructureAnalysisStoreState,
  type WorkspaceTabAnalysisSource,
} from './structureAnalysisTypes';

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

  if (projectReferenceNodeId && !selectedNodeIds.has(projectReferenceNodeId)) {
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

export function resolveDisplayStructureName(
  sourceLabel: string,
  formula: string,
  structureComment: string,
): string {
  return sourceLabel.trim() || formula || structureComment.trim() || 'Structure';
}

export function resolveReferenceModeAfterProjectChange(
  prev: AnalysisReferenceMode,
): AnalysisReferenceMode {
  return prev === 'project-ref' || prev === 'sibling-poscar' ? 'auto' : prev;
}

export function resolveReferenceModeAfterActiveSwitch(
  prev: AnalysisReferenceMode,
): AnalysisReferenceMode {
  return prev === 'sibling-poscar' ? 'auto' : prev;
}

export function normalizeFormulaUnitsZ(z: number | undefined): number | undefined {
  return z !== undefined && Number.isInteger(z) && z > 0 ? z : undefined;
}

export function normalizeCovalentScale(scale: number | undefined): number | undefined {
  return scale !== undefined && Number.isFinite(scale) && scale > 0
    ? Math.min(1.5, Math.max(1.0, scale))
    : undefined;
}
