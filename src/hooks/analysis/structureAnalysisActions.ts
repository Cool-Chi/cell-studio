import {
  normalizeCovalentScale,
  normalizeFormulaUnitsZ,
} from './structureAnalysisHelpers';
import {
  ANALYSIS_REF_PROJECT_VALUE,
  ANALYSIS_REF_SIBLING_POSCAR_VALUE,
  EMPTY_PER_TAB_ANALYSIS_SETTINGS,
  type PerTabAnalysisSettings,
  type StructureAnalysisActionsController,
  type StructureAnalysisRuntimeContext,
} from './structureAnalysisTypes';

/**
 * Pure TypeScript controller factory for structure analysis reference selection,
 * per-tab cutoff/Z/site overrides, and shared Shannon radius overrides.
 */
export function createStructureAnalysisActionsController(
  ctx: StructureAnalysisRuntimeContext,
): StructureAnalysisActionsController {
  const { refs, setters } = ctx;

  const updateActiveTabSettings = (
    updater: (prev: PerTabAnalysisSettings) => PerTabAnalysisSettings,
  ): void => {
    const targetTabId = refs.activeTabIdRef.current;
    setters.setStore((prev) => {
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
  };

  const clearSharedReferenceTabId = (): void => {
    setters.setStore((prev) =>
      prev.shared.referenceTabId === null
        ? prev
        : { ...prev, shared: { ...prev.shared, referenceTabId: null } },
    );
  };

  const setReferenceTabId: StructureAnalysisActionsController['setReferenceTabId'] = (tabId) => {
    setters.setReferenceLoadError(null);
    setters.setReferenceMode(tabId === null ? 'none' : 'tab');
    setters.setStore((prev) => {
      if (prev.shared.referenceTabId === tabId) return prev;
      return {
        ...prev,
        shared: {
          ...prev.shared,
          referenceTabId: tabId,
        },
      };
    });
  };

  const setReferenceSelectValue: StructureAnalysisActionsController['setReferenceSelectValue'] = (
    value,
  ) => {
    setters.setReferenceLoadError(null);
    if (value === '') {
      setters.setReferenceMode('none');
      clearSharedReferenceTabId();
      return;
    }
    if (value === ANALYSIS_REF_PROJECT_VALUE) {
      setters.setReferenceMode('project-ref');
      clearSharedReferenceTabId();
      return;
    }
    if (value === ANALYSIS_REF_SIBLING_POSCAR_VALUE) {
      setters.setReferenceMode('sibling-poscar');
      clearSharedReferenceTabId();
      return;
    }
    setReferenceTabId(value);
  };

  const setFormulaUnitsZ: StructureAnalysisActionsController['setFormulaUnitsZ'] = (z) => {
    const normalized = normalizeFormulaUnitsZ(z);
    updateActiveTabSettings((prev) => ({
      ...prev,
      formulaUnitsZ: normalized,
    }));
  };

  const setCutoffMode: StructureAnalysisActionsController['setCutoffMode'] = (mode) => {
    updateActiveTabSettings((prev) => ({
      ...prev,
      cutoffMode: mode,
    }));
  };

  const setPairCutoffOverride: StructureAnalysisActionsController['setPairCutoffOverride'] = (
    pairKey,
    value,
  ) => {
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
  };

  const clearPairCutoffOverrides: StructureAnalysisActionsController['clearPairCutoffOverrides'] =
    () => {
      updateActiveTabSettings((prev) => ({
        ...prev,
        pairCutoffOverrides: {},
      }));
    };

  const setCovalentScale: StructureAnalysisActionsController['setCovalentScale'] = (scale) => {
    const normalized = normalizeCovalentScale(scale);
    updateActiveTabSettings((prev) => ({
      ...prev,
      covalentScale: normalized,
    }));
  };

  const setSiteAssignment: StructureAnalysisActionsController['setSiteAssignment'] = (
    element,
    role,
  ) => {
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
  };

  const clearSiteAssignments: StructureAnalysisActionsController['clearSiteAssignments'] = () => {
    updateActiveTabSettings((prev) => ({
      ...prev,
      siteAssignments: {},
    }));
  };

  const setShannonPresetOverride: StructureAnalysisActionsController['setShannonPresetOverride'] = (
    element,
    presetId,
  ) => {
    setters.setStore((prev) => {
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
  };

  const setShannonRadiusOverride: StructureAnalysisActionsController['setShannonRadiusOverride'] = (
    element,
    radius,
  ) => {
    setters.setStore((prev) => {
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
  };

  const clearShannonOverrides: StructureAnalysisActionsController['clearShannonOverrides'] = () => {
    setters.setStore((prev) => ({
      ...prev,
      shared: {
        ...prev.shared,
        shannonPresetOverrides: {},
        shannonRadiusOverrides: {},
      },
    }));
  };

  const resetActiveTabSettings: StructureAnalysisActionsController['resetActiveTabSettings'] =
    () => {
      const targetTabId = refs.activeTabIdRef.current;
      setters.setStore((prev) => {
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
    };

  return {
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
  };
}
