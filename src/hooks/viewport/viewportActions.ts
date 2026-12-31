import type { StructureState } from '../../core';
import {
  applySelectionMode,
  clearSelection,
  resolveBoxSelectionApplyMode,
  setSelectedAtomIds,
  toggleAtomSelection,
  type InteractionMode,
} from '../../editor';
import type { BoxSelectCommitPayload, PickScreenPoint } from '../../renderer';
import {
  DEFAULT_BOND_HIGHLIGHT_THICKNESS,
  EMPTY_HIGHLIGHT_ANNOTATIONS,
  detectBondSpecs,
  hasAnyHighlightAnnotations,
  promoteMeasurementToHighlight as promoteMeasurementToHighlightState,
  removeHighlightAnnotationFromState,
  toggleAngleHighlightSectorInState,
  upsertAngleHighlight,
  upsertAtomHighlights,
  upsertBondHighlight,
  type AxisPreset,
  type BondSpec,
  type ColorPaletteId,
  type HighlightAnnotationState,
  type HitCandidate,
  type MeasurementMode,
  type ResolvedMeasurement,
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
  cloneMeasurementRecords,
  commitMeasurementPickState,
  deriveLegacyMeasurementKeys,
  hideAtomIdsInSettings,
  mergeSettingsPatchWithBondMode,
  pruneMeasurementsForHiddenAtoms,
  removeMeasurementById,
  resolveNextMeasurementCycleState,
  showAtomIdsInSettings,
} from './viewportSettingsRules';
import {
  EMPTY_ELEMENT_COLORS,
  EMPTY_HIDDEN_ATOM_IDS,
  EMPTY_MEASUREMENTS,
  EMPTY_MEASUREMENT_KEYS,
  type BaseAxis,
  type BondSpecPatch,
  type HydrateViewportSessionInput,
  type ViewportActionsController,
  type ViewportRuntimeContext,
  type ViewportStateSetter,
} from './viewportSettingsTypes';

let nextMeasurementIdCounter = 1;

function createMeasurementId(): string {
  return `meas-${nextMeasurementIdCounter++}`;
}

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

  const setBoxSelectMode = (enabled: boolean): void => {
    refs.boxSelectModeRef.current = enabled;
    setters.setBoxSelectModeState(enabled);
    if (enabled) {
      if (refs.interactionModeRef.current !== 'inspect') {
        refs.interactionModeRef.current = 'inspect';
        setters.setInteractionMode('inspect');
      }
      refs.disambiguationRef.current = null;
      setters.setDisambiguation(null);
    }
  };

  const handleToggleBoxSelectMode = (): void => {
    setBoxSelectMode(!refs.boxSelectModeRef.current);
  };

  const resolveCandidateAtomId = (candidate: HitCandidate): string | null => {
    if (candidate.atomId) return candidate.atomId;
    const inst = refs.atomByKeyRef.current.get(candidate.instanceKey);
    if (inst) return inst.atomId;
    return refs.structureRef.current.atoms[candidate.atomIndex]?.id ?? null;
  };

  const setMeasurementMode = (mode: MeasurementMode): void => {
    refs.measurementModeRef.current = mode;
    setters.setMeasurementModeState(mode);
    if (refs.pendingMeasurementKeysRef.current.length > 0) {
      refs.pendingMeasurementKeysRef.current = EMPTY_MEASUREMENT_KEYS;
      setters.setPendingMeasurementKeysState(EMPTY_MEASUREMENT_KEYS);
    }
  };

  const removeMeasurement = (id: string): void => {
    const prev = refs.measurementsRef.current;
    const next = removeMeasurementById(prev, id);
    if (next === prev) return;
    refs.measurementsRef.current = next;
    setters.setMeasurementsState(next);
  };

  const clearPendingMeasurement = (): void => {
    if (refs.pendingMeasurementKeysRef.current.length === 0) return;
    refs.pendingMeasurementKeysRef.current = EMPTY_MEASUREMENT_KEYS;
    setters.setPendingMeasurementKeysState(EMPTY_MEASUREMENT_KEYS);
  };

  const clearAllMeasurements = (): void => {
    if (refs.measurementsRef.current.length > 0) {
      refs.measurementsRef.current = EMPTY_MEASUREMENTS;
      setters.setMeasurementsState(EMPTY_MEASUREMENTS);
    }
    if (refs.pendingMeasurementKeysRef.current.length > 0) {
      refs.pendingMeasurementKeysRef.current = EMPTY_MEASUREMENT_KEYS;
      setters.setPendingMeasurementKeysState(EMPTY_MEASUREMENT_KEYS);
    }
  };

  const setMeasurementKeys: ViewportStateSetter<readonly string[]> = (valueOrUpdater) => {
    const prevLegacy = deriveLegacyMeasurementKeys(
      refs.measurementsRef.current,
      refs.pendingMeasurementKeysRef.current,
    );
    const nextKeys =
      typeof valueOrUpdater === 'function' ? valueOrUpdater(prevLegacy) : valueOrUpdater;
    if (nextKeys.length === 0) {
      clearAllMeasurements();
      return;
    }
    const copy = [...nextKeys];
    refs.pendingMeasurementKeysRef.current = copy;
    setters.setPendingMeasurementKeysState(copy);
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
      const result = commitMeasurementPickState({
        mode: refs.measurementModeRef.current,
        measurements: refs.measurementsRef.current,
        pendingKeys: refs.pendingMeasurementKeysRef.current,
        pickedKey: candidate.instanceKey,
        createId: createMeasurementId,
      });
      if (result.measurements !== refs.measurementsRef.current) {
        refs.measurementsRef.current = result.measurements;
        setters.setMeasurementsState(result.measurements);
      }
      if (result.pendingKeys !== refs.pendingMeasurementKeysRef.current) {
        refs.pendingMeasurementKeysRef.current = result.pendingKeys;
        setters.setPendingMeasurementKeysState(result.pendingKeys);
      }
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

    if (candidates.length === 1 || !point.altKey) {
      setters.setDisambiguation(null);
      commitAtomPick(candidates[0]!, isToggleMode);
      return;
    }

    // Alt+Click with multiple raycast hits opens the disambiguation menu (ADR-084).
    // Store isToggleMode captured at click time so releasing Shift before menu click keeps intent.
    setters.setDisambiguation({
      candidates,
      x: point.clientX,
      y: point.clientY,
      isToggleMode,
    });
  };

  const handleViewportBoxSelect = (payload: BoxSelectCommitPayload): void => {
    const applyMode = resolveBoxSelectionApplyMode({
      triggeredByExplicitMode: payload.triggeredByExplicitMode,
      shiftKey: payload.shiftKey,
      altKey: payload.altKey,
      multiSelectMode: refs.multiSelectModeRef.current,
    });
    const boxIds = new Set(payload.atomIds);
    refs.setEditorRef.current((prev) =>
      setSelectedAtomIds(prev, applySelectionMode(prev.selectedAtomIds, boxIds, applyMode)),
    );
    refs.disambiguationRef.current = null;
    setters.setDisambiguation(null);
    setters.setLastPickedAtom(null);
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
    refs.skipPruneMeasurementsForStructureRef.current = snapshot.structure;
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
    refs.interactionModeRef.current = snapshot.interactionMode;
    setters.setInteractionMode(snapshot.interactionMode);
    refs.boxSelectModeRef.current = false;
    setters.setBoxSelectModeState(false);

    const nextMode: MeasurementMode = snapshot.measurementMode ?? 'distance';
    const nextMeasurements = snapshot.measurements
      ? cloneMeasurementRecords(snapshot.measurements)
      : EMPTY_MEASUREMENTS;
    const nextPending =
      snapshot.pendingMeasurementKeys !== undefined
        ? [...snapshot.pendingMeasurementKeys]
        : snapshot.measurements === undefined && snapshot.measurementKeys.length > 0
          ? [...snapshot.measurementKeys]
          : EMPTY_MEASUREMENT_KEYS;

    refs.measurementModeRef.current = nextMode;
    setters.setMeasurementModeState(nextMode);
    refs.measurementsRef.current = nextMeasurements;
    setters.setMeasurementsState(nextMeasurements);
    refs.pendingMeasurementKeysRef.current = nextPending;
    setters.setPendingMeasurementKeysState(nextPending);

    refs.activeAxisPresetRef.current = snapshot.activeAxisPreset;
    setters.setActiveAxisPreset(snapshot.activeAxisPreset);
    setters.setLastPickedAtom(null);
    refs.disambiguationRef.current = null;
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
    refs.interactionModeRef.current = mode;
    setters.setInteractionMode(mode);
    if (mode !== 'inspect') {
      refs.boxSelectModeRef.current = false;
      setters.setBoxSelectModeState(false);
    }
    refs.disambiguationRef.current = null;
    setters.setDisambiguation(null);
  };

  const handleCycleMeasurementMode = (): void => {
    const next = resolveNextMeasurementCycleState(
      refs.interactionModeRef.current,
      refs.measurementModeRef.current,
    );
    refs.interactionModeRef.current = next.interactionMode;
    setters.setInteractionMode(next.interactionMode);
    if (next.interactionMode !== 'inspect') {
      refs.boxSelectModeRef.current = false;
      setters.setBoxSelectModeState(false);
    }
    refs.measurementModeRef.current = next.measurementMode;
    setters.setMeasurementModeState(next.measurementMode);
    if (refs.pendingMeasurementKeysRef.current.length > 0) {
      refs.pendingMeasurementKeysRef.current = EMPTY_MEASUREMENT_KEYS;
      setters.setPendingMeasurementKeysState(EMPTY_MEASUREMENT_KEYS);
    }
    refs.disambiguationRef.current = null;
    setters.setDisambiguation(null);
  };

  const hideAtoms = (ids: readonly string[]): void => {
    if (ids.length === 0) return;

    const structure = refs.structureRef.current;
    const { settings: nextSettings, newlyHiddenIds } = hideAtomIdsInSettings(
      refs.settingsRef.current,
      ids,
      structure,
    );

    if (nextSettings !== refs.settingsRef.current) {
      refs.settingsRef.current = nextSettings;
      setters.setSettings((prev) => hideAtomIdsInSettings(prev, ids, refs.structureRef.current).settings);
    }

    const activeHiddenSet = new Set<string>(newlyHiddenIds);
    const currentHidden = nextSettings.hiddenAtomIds ?? EMPTY_HIDDEN_ATOM_IDS;
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i]!;
      if (currentHidden.includes(id)) {
        activeHiddenSet.add(id);
      }
    }
    if (activeHiddenSet.size === 0) return;

    // Remove hidden atoms from active selection without touching StructureState, isDirty, or Undo/Redo (ADR-066)
    refs.setEditorRef.current((prev) => {
      let hasOverlap = false;
      for (const id of activeHiddenSet) {
        if (prev.selectedAtomIds.has(id)) {
          hasOverlap = true;
          break;
        }
      }
      if (!hasOverlap) return prev;
      const remaining: string[] = [];
      for (const id of prev.selectedAtomIds) {
        if (!activeHiddenSet.has(id)) {
          remaining.push(id);
        }
      }
      return setSelectedAtomIds(prev, remaining);
    });

    setters.setLastPickedAtom((prev) =>
      prev && activeHiddenSet.has(prev.atomId) ? null : prev,
    );

    if (refs.disambiguationRef.current !== null) {
      refs.disambiguationRef.current = null;
      setters.setDisambiguation(null);
    }

    const pruned = pruneMeasurementsForHiddenAtoms(
      refs.measurementsRef.current,
      refs.pendingMeasurementKeysRef.current,
      activeHiddenSet,
      structure,
      refs.atomByKeyRef.current,
    );
    if (pruned.measurements !== refs.measurementsRef.current) {
      refs.measurementsRef.current = pruned.measurements;
      setters.setMeasurementsState(pruned.measurements);
    }
    if (pruned.pendingKeys !== refs.pendingMeasurementKeysRef.current) {
      refs.pendingMeasurementKeysRef.current = pruned.pendingKeys;
      setters.setPendingMeasurementKeysState(pruned.pendingKeys);
    }
  };

  const showAtoms = (ids: readonly string[]): void => {
    if (ids.length === 0) return;
    const nextSettings = showAtomIdsInSettings(refs.settingsRef.current, ids);
    if (nextSettings === refs.settingsRef.current) return;
    refs.settingsRef.current = nextSettings;
    setters.setSettings((prev) => showAtomIdsInSettings(prev, ids));
  };

  const toggleAtomVisibility = (id: string): void => {
    const currentHidden = refs.settingsRef.current.hiddenAtomIds ?? EMPTY_HIDDEN_ATOM_IDS;
    if (currentHidden.includes(id)) {
      showAtoms([id]);
    } else {
      hideAtoms([id]);
    }
  };

  const showAllAtoms = (): void => {
    const currentHidden = refs.settingsRef.current.hiddenAtomIds ?? EMPTY_HIDDEN_ATOM_IDS;
    if (currentHidden.length === 0) return;
    const nextSettings: ViewerSettings = {
      ...refs.settingsRef.current,
      hiddenAtomIds: EMPTY_HIDDEN_ATOM_IDS,
    };
    refs.settingsRef.current = nextSettings;
    setters.setSettings((prev) =>
      (prev.hiddenAtomIds?.length ?? 0) === 0
        ? prev
        : { ...prev, hiddenAtomIds: EMPTY_HIDDEN_ATOM_IDS },
    );
  };

  const buildValidAtomIdSet = (): ReadonlySet<string> => {
    const atoms = refs.structureRef.current.atoms;
    const set = new Set<string>();
    for (let i = 0; i < atoms.length; i += 1) {
      set.add(atoms[i]!.id);
    }
    return set;
  };

  const updateHighlightAnnotations = (
    updater: (prev: HighlightAnnotationState) => HighlightAnnotationState,
  ): void => {
    const prevAnnotations = refs.settingsRef.current.highlightAnnotations ?? EMPTY_HIGHLIGHT_ANNOTATIONS;
    const nextAnnotations = updater(prevAnnotations);
    if (nextAnnotations === prevAnnotations) return;
    refs.settingsRef.current = {
      ...refs.settingsRef.current,
      highlightAnnotations: nextAnnotations,
    };
    setters.setSettings((prev) => {
      const current = prev.highlightAnnotations ?? EMPTY_HIGHLIGHT_ANNOTATIONS;
      const updated = updater(current);
      return updated === current ? prev : { ...prev, highlightAnnotations: updated };
    });
  };

  const addAtomHighlights = (atomIds: readonly string[], colorHex: string): void => {
    if (atomIds.length === 0) return;
    const validIds = buildValidAtomIdSet();
    updateHighlightAnnotations((prev) => upsertAtomHighlights(prev, atomIds, colorHex, validIds));
  };

  const addBondHighlight = (
    atomIdA: string,
    atomIdB: string,
    colorHex: string,
    thicknessMultiplier: number = DEFAULT_BOND_HIGHLIGHT_THICKNESS,
  ): void => {
    const validIds = buildValidAtomIdSet();
    updateHighlightAnnotations((prev) =>
      upsertBondHighlight(prev, atomIdA, atomIdB, colorHex, thicknessMultiplier, validIds),
    );
  };

  const addAngleHighlight = (
    atomIdA: string,
    vertexAtomId: string,
    atomIdC: string,
    colorHex: string,
    showSector = true,
    instanceKeys?: readonly [string, string, string],
  ): void => {
    const validIds = buildValidAtomIdSet();
    updateHighlightAnnotations((prev) =>
      upsertAngleHighlight(
        prev,
        atomIdA,
        vertexAtomId,
        atomIdC,
        colorHex,
        showSector,
        instanceKeys,
        validIds,
      ),
    );
  };

  const promoteMeasurementToHighlight = (
    measurement: ResolvedMeasurement,
    colorHex: string,
    thicknessMultiplier: number = DEFAULT_BOND_HIGHLIGHT_THICKNESS,
    showSector = true,
  ): void => {
    const validIds = buildValidAtomIdSet();
    updateHighlightAnnotations((prev) =>
      promoteMeasurementToHighlightState(
        prev,
        measurement,
        colorHex,
        thicknessMultiplier,
        showSector,
        validIds,
      ),
    );
  };

  const toggleAngleHighlightSector = (id: string): void => {
    updateHighlightAnnotations((prev) => toggleAngleHighlightSectorInState(prev, id));
  };

  const removeHighlightAnnotation = (kind: 'atom' | 'bond' | 'angle', id: string): void => {
    updateHighlightAnnotations((prev) => removeHighlightAnnotationFromState(prev, kind, id));
  };

  const clearHighlightAnnotations = (): void => {
    const current = refs.settingsRef.current.highlightAnnotations;
    if (!hasAnyHighlightAnnotations(current)) return;
    refs.settingsRef.current = {
      ...refs.settingsRef.current,
      highlightAnnotations: EMPTY_HIGHLIGHT_ANNOTATIONS,
    };
    setters.setSettings((prev) =>
      !hasAnyHighlightAnnotations(prev.highlightAnnotations)
        ? prev
        : { ...prev, highlightAnnotations: EMPTY_HIGHLIGHT_ANNOTATIONS },
    );
  };

  return {
    setPolyhedraAutoEnabled,
    setHasCustomColorPalette,
    setBoxSelectMode,
    handleToggleBoxSelectMode,
    setMeasurementMode,
    setMeasurementKeys,
    removeMeasurement,
    clearAllMeasurements,
    clearPendingMeasurement,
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
    handleViewportBoxSelect,
    handleDisambiguationSelect,
    handleAxisClick,
    handleResetView,
    handleToggleMode,
    handleCycleMeasurementMode,
    hideAtoms,
    showAtoms,
    toggleAtomVisibility,
    showAllAtoms,
    addAtomHighlights,
    addBondHighlight,
    addAngleHighlight,
    promoteMeasurementToHighlight,
    toggleAngleHighlightSector,
    removeHighlightAnnotation,
    clearHighlightAnnotations,
  };
}
