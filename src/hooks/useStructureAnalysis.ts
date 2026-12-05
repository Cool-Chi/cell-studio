import { useCallback, useEffect, useMemo, useState } from 'react';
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

export interface WorkspaceTabAnalysisSource {
  readonly id: string;
  readonly formula: string;
  readonly sourceLabel: string;
  readonly isActive: boolean;
  readonly structure: StructureState;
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
 * Pure batch benchmark aggregator across all open workspace tabs.
 * Inherits shared Shannon radius overrides plus each tab's formulaUnitsZ and siteAssignments,
 * while applying a uniform cutoffMode across every compared structure.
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
}

export interface UseStructureAnalysisReturn {
  readonly report: StructureAnalysisReport | null;
  readonly referenceTabId: string | null;
  readonly isSelfReference: boolean;
  readonly sharedSettings: SharedAnalysisSettings;
  readonly activeTabSettings: PerTabAnalysisSettings;
  readonly perTabSettingsByTabId: Readonly<Record<string, PerTabAnalysisSettings>>;
  readonly setReferenceTabId: (tabId: string | null) => void;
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

export function useStructureAnalysis({
  activeTabId,
  analysisTabs,
  structure,
  sourceLabel,
  formula,
  isAnalysisTabActive = true,
}: UseStructureAnalysisParams): UseStructureAnalysisReturn {
  const [store, setStore] = useState<StructureAnalysisStoreState>(
    createInitialAnalysisStoreState,
  );

  const tabIdsKey = useMemo(
    () => analysisTabs.map((tab) => tab.id).join('\0'),
    [analysisTabs],
  );

  useEffect(() => {
    const validIds = tabIdsKey ? tabIdsKey.split('\0') : [];
    setStore((prev) => reconcileAnalysisStoreWithTabs(prev, validIds));
  }, [tabIdsKey]);

  const activeTabSettings = store.byTabId[activeTabId] ?? EMPTY_PER_TAB_ANALYSIS_SETTINGS;

  const { effectiveReferenceTabId, referenceTab, isSelfReference } = useMemo(
    () => resolveReferenceTabSource(analysisTabs, activeTabId, store.shared.referenceTabId),
    [analysisTabs, activeTabId, store.shared.referenceTabId],
  );

  const structureName = sourceLabel.trim() || formula || structure.comment.trim() || 'Structure';
  const referenceName = referenceTab
    ? referenceTab.sourceLabel.trim() || referenceTab.formula
    : undefined;

  const report = useMemo<StructureAnalysisReport | null>(() => {
    if (!isAnalysisTabActive) return null;
    const options = buildStructureAnalysisOptions({
      structureName,
      referenceName,
      shared: store.shared,
      perTab: activeTabSettings,
    });
    return analyzeStructure(structure, referenceTab?.structure ?? null, options);
  }, [
    isAnalysisTabActive,
    structure,
    structureName,
    referenceTab,
    referenceName,
    store.shared,
    activeTabSettings,
  ]);

  const updateActiveTabSettings = useCallback(
    (updater: (prev: PerTabAnalysisSettings) => PerTabAnalysisSettings) => {
      setStore((prev) => {
        const current = prev.byTabId[activeTabId] ?? EMPTY_PER_TAB_ANALYSIS_SETTINGS;
        const next = updater(current);
        if (next === current) return prev;
        return {
          ...prev,
          byTabId: {
            ...prev.byTabId,
            [activeTabId]: next,
          },
        };
      });
    },
    [activeTabId],
  );

  const setReferenceTabId = useCallback((tabId: string | null) => {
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
    setStore((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev.byTabId, activeTabId)) {
        return prev;
      }
      const nextByTabId = { ...prev.byTabId };
      delete nextByTabId[activeTabId];
      return {
        ...prev,
        byTabId: nextByTabId,
      };
    });
  }, [activeTabId]);

  return {
    report,
    referenceTabId: effectiveReferenceTabId,
    isSelfReference,
    sharedSettings: store.shared,
    activeTabSettings,
    perTabSettingsByTabId: store.byTabId,
    setReferenceTabId,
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
  };
}
