import type { StructureState } from '../../core';
import {
  clearSelection,
  setSelectedAtomIds,
  toggleAtomSelection,
  type InteractionMode,
} from '../../editor';
import type { PickScreenPoint } from '../../renderer';
import {
  detectBondSpecs,
  type AxisPreset,
  type BondSpec,
  type ColorPaletteId,
  type HitCandidate,
  type ViewerSettings,
} from '../../viewer';
import {
  applyElementColorOverride,
  applyResetAllElementColors,
  applyResetElementColor,
  saveApplyElementColorGlobally,
  saveGlobalColorPalette,
  saveGlobalElementColors,
} from './viewportColorStorage';
import {
  applyAddBondSpec,
  applyDisplayStyleTransition,
  applyRemoveBondSpec,
  applyUpdateBondSpec,
  buildHydratedViewportSettings,
  mergeSettingsPatchWithBondMode,
} from './viewportSettingsRules';
import {
  EMPTY_ELEMENT_COLORS,
  type BaseAxis,
  type BondSpecPatch,
  type HydrateViewportSessionInput,
  type ViewportActionsController,
  type ViewportRuntimeContext,
} from './viewportSettingsTypes';

/**
 * Pure TypeScript controller factory for viewport picking, display/bond settings,
 * camera presets, session hydration, and StrictMode-safe palette/element color mutations.
 */
export function createViewportActionsController(
  ctx: ViewportRuntimeContext,
): ViewportActionsController {
  const { refs, setters } = ctx;

  const setPolyhedraAutoEnabled = (enabled: boolean): void => {
    refs.polyhedraAutoEnabledRef.current = enabled;
    setters.setPolyhedraAutoEnabledState(enabled);
  };

  const setHasCustomColorPalette = (custom: boolean): void => {
    refs.hasCustomColorPaletteRef.current = custom;
    setters.setHasCustomColorPaletteState(custom);
  };

  const resolveCandidateAtomId = (candidate: HitCandidate): string | null => {
    if (candidate.atomId) return candidate.atomId;
    const inst = refs.atomByKeyRef.current.get(candidate.instanceKey);
    if (inst) return inst.atomId;
    return refs.structureRef.current.atoms[candidate.atomIndex]?.id ?? null;
  };

  const commitAtomPick = (candidate: HitCandidate, isToggleMode: boolean): void => {
    if (refs.interactionModeRef.current === 'inspect') {
      const atomId = resolveCandidateAtomId(candidate);
      if (!atomId) return;
      setters.setLastPickedAtom(refs.atomByKeyRef.current.get(candidate.instanceKey) ?? null);
      refs.setEditorRef.current((prev) =>
        isToggleMode ? toggleAtomSelection(prev, atomId) : setSelectedAtomIds(prev, [atomId]),
      );
    } else {
      // Measure mode: 4th atom automatically resets and starts a new measurement at point 1
      setters.setMeasurementKeys((prev) =>
        prev.length >= 3 ? [candidate.instanceKey] : [...prev, candidate.instanceKey],
      );
    }
  };

  const handleViewportPick = (
    candidates: readonly HitCandidate[],
    point: PickScreenPoint,
  ): void => {
    const isToggleMode =
      refs.multiSelectModeRef.current || point.shiftKey || point.ctrlKey || point.metaKey;

    if (candidates.length === 0) {
      setters.setDisambiguation(null);
      if (refs.interactionModeRef.current === 'inspect' && !isToggleMode) {
        refs.setEditorRef.current((prev) => clearSelection(prev));
        setters.setLastPickedAtom(null);
      }
      return;
    }

    if (candidates.length === 1) {
      setters.setDisambiguation(null);
      commitAtomPick(candidates[0]!, isToggleMode);
      return;
    }

    // Store isToggleMode captured at click time so releasing Shift before menu click keeps intent.
    setters.setDisambiguation({
      candidates,
      x: point.clientX,
      y: point.clientY,
      isToggleMode,
    });
  };

  const handleDisambiguationSelect = (candidate: HitCandidate): void => {
    const isToggleMode = refs.disambiguationRef.current?.isToggleMode ?? false;
    commitAtomPick(candidate, isToggleMode);
    setters.setDisambiguation(null);
  };

  const handleUpdateSettings = (patch: Partial<ViewerSettings>): void => {
    const manualPolyhedraInteraction =
      patch.showPolyhedra !== undefined || patch.polyhedronRules !== undefined;

    if (manualPolyhedraInteraction) {
      setPolyhedraAutoEnabled(false);
    }

    if (patch.style !== undefined && !manualPolyhedraInteraction) {
      const transitioned = applyDisplayStyleTransition({
        structure: refs.structureRef.current,
        prevSettings: refs.settingsRef.current,
        nextStyle: patch.style,
        polyhedraAutoEnabled: refs.polyhedraAutoEnabledRef.current,
      });
      setPolyhedraAutoEnabled(transitioned.polyhedraAutoEnabled);

      const { style: _style, ...restPatch } = patch;
      const mergedNext = mergeSettingsPatchWithBondMode(transitioned.settings, restPatch);
      refs.settingsRef.current = mergedNext;
      setters.setSettings((prev) => ({ ...prev, ...mergedNext }));
      return;
    }

    setters.setSettings((prev) => mergeSettingsPatchWithBondMode(prev, patch));
  };

  const handleUpdateBondSpec = (id: string, patch: BondSpecPatch): void => {
    setters.setSettings((prev) => {
      const base = prev.bondSpecs ?? detectBondSpecs(refs.structureRef.current);
      const nextSpecs = applyUpdateBondSpec(base, id, patch);
      return nextSpecs === base ? prev : { ...prev, bondSpecs: nextSpecs, bondRulesMode: 'custom' };
    });
  };

  const handleAddBondSpec = (
    elementA: string,
    elementB: string,
    overrides?: BondSpecPatch,
  ): void => {
    setters.setSettings((prev) => {
      const base = prev.bondSpecs ?? detectBondSpecs(refs.structureRef.current);
      const nextSpecs = applyAddBondSpec(
        refs.structureRef.current,
        base,
        elementA,
        elementB,
        overrides,
      );
      return { ...prev, bondSpecs: nextSpecs, bondRulesMode: 'custom' };
    });
  };

  const handleRemoveBondSpec = (id: string): void => {
    setters.setSettings((prev) => {
      const base = prev.bondSpecs ?? detectBondSpecs(refs.structureRef.current);
      const nextSpecs = applyRemoveBondSpec(base, id);
      return nextSpecs === base ? prev : { ...prev, bondSpecs: nextSpecs, bondRulesMode: 'custom' };
    });
  };

  const handleSetBondSpecs = (specs: readonly BondSpec[]): void => {
    setters.setSettings((prev) => ({
      ...prev,
      bondSpecs: specs.map((spec) => ({ ...spec })),
      bondRulesMode: 'custom',
    }));
  };

  const resetBondSpecsAuto = (): void => {
    setters.setSettings((prev) => ({
      ...prev,
      bondSpecs: detectBondSpecs(refs.structureRef.current),
      bondRulesMode: 'auto',
      customCutoffs: {},
    }));
  };

  const markBondSpecsHydrated = (targetStructure: StructureState): void => {
    refs.skipBondReconcileForStructureRef.current = targetStructure;
  };

  const handleAxisClick = (axis: BaseAxis): void => {
    const posPreset = `+${axis}` as AxisPreset;
    const negPreset = `-${axis}` as AxisPreset;
    const nextPreset = refs.activeAxisPresetRef.current === posPreset ? negPreset : posPreset;
    refs.activeAxisPresetRef.current = nextPreset;
    setters.setActiveAxisPreset(nextPreset);
    refs.viewportRefRef.current.current?.alignToAxis(nextPreset);
  };

  const handleResetView = (): void => {
    refs.activeAxisPresetRef.current = null;
    setters.setActiveAxisPreset(null);
    refs.viewportRefRef.current.current?.resetView();
  };

  const hydrateViewportSession = (snapshot: HydrateViewportSessionInput): void => {
    refs.skipPruneForStructureRef.current = snapshot.structure;
    refs.skipBondReconcileForStructureRef.current = snapshot.structure;
    setPolyhedraAutoEnabled(snapshot.polyhedraAutoEnabled ?? false);
    setHasCustomColorPalette(snapshot.hasCustomColorPalette ?? false);

    const hydratedSettings = buildHydratedViewportSettings(
      snapshot,
      refs.globalColorPaletteRef.current,
    );
    refs.settingsRef.current = hydratedSettings;
    setters.setSettings(hydratedSettings);
    refs.vectorFieldRef.current = snapshot.vectorField;
    setters.setVectorField(snapshot.vectorField);
    setters.setInteractionMode(snapshot.interactionMode);
    setters.setMeasurementKeys(snapshot.measurementKeys);
    setters.setActiveAxisPreset(snapshot.activeAxisPreset);
    setters.setLastPickedAtom(null);
    setters.setDisambiguation(null);
  };

  const handleSetColorPalette = (
    palette: ColorPaletteId,
  ): { readonly syncedGlobally: boolean } => {
    if (refs.applyElementColorGloballyRef.current) {
      refs.globalColorPaletteRef.current = palette;
      setters.setGlobalColorPalette(palette);
      saveGlobalColorPalette(palette);
      setHasCustomColorPalette(false);
      setters.setSettings((prev) =>
        prev.colorPalette === palette ? prev : { ...prev, colorPalette: palette },
      );
      return { syncedGlobally: true };
    }
    setHasCustomColorPalette(true);
    setters.setSettings((prev) =>
      prev.colorPalette === palette ? prev : { ...prev, colorPalette: palette },
    );
    return { syncedGlobally: false };
  };

  const handleSetApplyElementColorGlobally = (enabled: boolean): void => {
    refs.applyElementColorGloballyRef.current = enabled;
    setters.setApplyElementColorGloballyState(enabled);
    saveApplyElementColorGlobally(enabled);
  };

  const handleSetElementColor = (
    symbol: string,
    hex: string,
    applyGloballyOverride?: boolean,
  ): void => {
    const effectiveGlobal = applyGloballyOverride ?? refs.applyElementColorGloballyRef.current;
    if (effectiveGlobal) {
      const globalMutation = applyElementColorOverride({
        symbol,
        hex,
        applyGlobally: true,
        globalElementColors: refs.globalElementColorsRef.current,
        tabElementColors: EMPTY_ELEMENT_COLORS,
      });
      if (!globalMutation.changed) return;
      const nextGlobal = globalMutation.globalElementColors;
      refs.globalElementColorsRef.current = nextGlobal;
      setters.setGlobalElementColors(nextGlobal);
      saveGlobalElementColors(nextGlobal);

      setters.setSettings((prev) => {
        const tabMutation = applyElementColorOverride({
          symbol,
          hex,
          applyGlobally: true,
          globalElementColors: nextGlobal,
          tabElementColors: prev.elementColorOverrides ?? EMPTY_ELEMENT_COLORS,
        });
        return { ...prev, elementColorOverrides: tabMutation.tabElementColors };
      });
      return;
    }

    setters.setSettings((prev) => {
      const result = applyElementColorOverride({
        symbol,
        hex,
        applyGlobally: false,
        globalElementColors: refs.globalElementColorsRef.current,
        tabElementColors: prev.elementColorOverrides ?? EMPTY_ELEMENT_COLORS,
      });
      return result.changed ? { ...prev, elementColorOverrides: result.tabElementColors } : prev;
    });
  };

  const handleResetElementColor = (symbol: string, applyGloballyOverride?: boolean): void => {
    const effectiveGlobal = applyGloballyOverride ?? refs.applyElementColorGloballyRef.current;
    if (effectiveGlobal) {
      const globalMutation = applyResetElementColor({
        symbol,
        applyGlobally: true,
        globalElementColors: refs.globalElementColorsRef.current,
        tabElementColors: EMPTY_ELEMENT_COLORS,
      });
      const nextGlobal = globalMutation.globalElementColors;
      refs.globalElementColorsRef.current = nextGlobal;
      setters.setGlobalElementColors(nextGlobal);
      saveGlobalElementColors(nextGlobal);

      setters.setSettings((prev) => {
        const result = applyResetElementColor({
          symbol,
          applyGlobally: true,
          globalElementColors: nextGlobal,
          tabElementColors: prev.elementColorOverrides ?? EMPTY_ELEMENT_COLORS,
        });
        if (!result.changed && !globalMutation.changed) return prev;
        return { ...prev, elementColorOverrides: result.tabElementColors };
      });
      return;
    }

    setters.setSettings((prev) => {
      const result = applyResetElementColor({
        symbol,
        applyGlobally: false,
        globalElementColors: refs.globalElementColorsRef.current,
        tabElementColors: prev.elementColorOverrides ?? EMPTY_ELEMENT_COLORS,
      });
      return result.changed ? { ...prev, elementColorOverrides: result.tabElementColors } : prev;
    });
  };

  const handleResetAllElementColors = (applyGloballyOverride?: boolean): void => {
    const effectiveGlobal = applyGloballyOverride ?? refs.applyElementColorGloballyRef.current;
    if (effectiveGlobal) {
      refs.globalElementColorsRef.current = {};
      setters.setGlobalElementColors({});
      saveGlobalElementColors({});
      setters.setSettings((prev) => {
        const prevOverrides = prev.elementColorOverrides ?? EMPTY_ELEMENT_COLORS;
        return Object.keys(prevOverrides).length === 0
          ? prev
          : { ...prev, elementColorOverrides: {} };
      });
      return;
    }

    setters.setSettings((prev) => {
      const result = applyResetAllElementColors({
        applyGlobally: false,
        globalElementColors: refs.globalElementColorsRef.current,
        tabElementColors: prev.elementColorOverrides ?? EMPTY_ELEMENT_COLORS,
      });
      return result.changed ? { ...prev, elementColorOverrides: result.tabElementColors } : prev;
    });
  };

  const handleToggleMode = (mode: InteractionMode): void => {
    setters.setInteractionMode(mode);
    setters.setDisambiguation(null);
  };

  return {
    setPolyhedraAutoEnabled,
    setHasCustomColorPalette,
    handleSetColorPalette,
    handleSetApplyElementColorGlobally,
    handleSetElementColor,
    handleResetElementColor,
    handleResetAllElementColors,
    hydrateViewportSession,
    markBondSpecsHydrated,
    handleUpdateSettings,
    handleUpdateBondSpec,
    handleAddBondSpec,
    handleRemoveBondSpec,
    handleSetBondSpecs,
    resetBondSpecsAuto,
    handleViewportPick,
    handleDisambiguationSelect,
    handleAxisClick,
    handleResetView,
    handleToggleMode,
  };
}
