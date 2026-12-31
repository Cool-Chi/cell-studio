import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StructureState } from '../core';
import type { InteractionMode } from '../editor';
import { useI18n } from '../i18n';
import {
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  EMPTY_HIGHLIGHT_ANNOTATIONS,
  buildLatticePlanes,
  buildRenderScene,
  buildVectorField,
  collectHighlightedMeasurementAtoms,
  pruneMeasurementsForInstances,
  resolveElementColor,
  resolveMeasurements,
  type AxisPreset,
  type ColorPaletteId,
  type MeasurementMode,
  type MeasurementRecord,
  type RenderAtomInstance,
  type VectorFieldData,
  type ViewerSettings,
} from '../viewer';
import { createViewportActionsController } from './viewport/viewportActions';
import {
  loadApplyElementColorGlobally,
  loadGlobalColorPalette,
  loadGlobalElementColors,
} from './viewport/viewportColorStorage';
import {
  buildTier1SceneSettings,
  computeLatticePlaneGeoKey,
  createInitialViewerSettings,
  deriveLegacyMeasurementKeys,
  pruneHiddenAtomIdsForStructure,
  pruneHighlightAnnotationsForStructure,
  pruneVectorFieldForStructure,
  reconcileBondSpecsForStructure,
  resolveMeasurementAtoms,
} from './viewport/viewportSettingsRules';
import {
  EMPTY_LATTICE_PLANES,
  EMPTY_MEASUREMENTS,
  EMPTY_MEASUREMENT_KEYS,
  type DisambiguationState,
  type UseViewportSettingsParams,
  type UseViewportSettingsReturn,
  type ViewportRuntimeContext,
} from './viewport/viewportSettingsTypes';

export {
  APPLY_ELEMENT_COLOR_GLOBALLY_STORAGE_KEY,
  GLOBAL_COLOR_PALETTE_STORAGE_KEY,
  GLOBAL_ELEMENT_COLORS_STORAGE_KEY,
} from './viewport/viewportSettingsTypes';
export type {
  BaseAxis,
  BondSpecPatch,
  DisambiguationState,
  DisplayStyleTransitionResult,
  ElementColorMutationResult,
  HydrateViewportSessionInput,
  StorageLike,
  UseViewportSettingsParams,
  UseViewportSettingsReturn,
} from './viewport/viewportSettingsTypes';
export {
  applyElementColorOverride,
  applyResetAllElementColors,
  applyResetElementColor,
  loadApplyElementColorGlobally,
  loadGlobalColorPalette,
  loadGlobalElementColors,
  saveApplyElementColorGlobally,
  saveGlobalColorPalette,
  saveGlobalElementColors,
} from './viewport/viewportColorStorage';
export {
  applyAddBondSpec,
  applyDisplayStyleTransition,
  applyRemoveBondSpec,
  applyUpdateBondSpec,
  buildTier1SceneSettings,
  commitMeasurementPickState,
  deriveLegacyMeasurementKeys,
  hideAtomIdsInSettings,
  pruneHiddenAtomIdsForStructure,
  pruneHighlightAnnotationsForStructure,
  pruneMeasurementsForHiddenAtoms,
  reconcileBondSpecsForStructure,
  removeMeasurementById,
  resolveNextMeasurementCycleState,
  showAtomIdsInSettings,
} from './viewport/viewportSettingsRules';

function useLatestRef<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

export function useViewportSettings({
  editor,
  setEditor,
  viewportRef,
  onInfoNotice,
}: UseViewportSettingsParams): UseViewportSettingsReturn {
  const { t } = useI18n();
  const tRef = useLatestRef(t);
  const setEditorRef = useLatestRef(setEditor);
  const viewportRefRef = useLatestRef(viewportRef);

  const [globalColorPalette, setGlobalColorPalette] = useState<ColorPaletteId>(loadGlobalColorPalette);
  const [hasCustomColorPalette, setHasCustomColorPaletteState] = useState<boolean>(false);
  const [polyhedraAutoEnabled, setPolyhedraAutoEnabledState] = useState<boolean>(false);
  const globalColorPaletteRef = useLatestRef(globalColorPalette);
  const hasCustomColorPaletteRef = useLatestRef(hasCustomColorPalette);
  const polyhedraAutoEnabledRef = useLatestRef(polyhedraAutoEnabled);

  const [settings, setSettings] = useState<ViewerSettings>(() =>
    createInitialViewerSettings(editor.current, globalColorPaletteRef.current),
  );
  const [globalElementColors, setGlobalElementColors] = useState<Readonly<Record<string, string>>>(
    loadGlobalElementColors,
  );
  const [applyElementColorGlobally, setApplyElementColorGloballyState] = useState<boolean>(
    loadApplyElementColorGlobally,
  );
  const settingsRef = useLatestRef(settings);
  const globalElementColorsRef = useLatestRef(globalElementColors);
  const applyElementColorGloballyRef = useLatestRef(applyElementColorGlobally);

  const [vectorField, setVectorField] = useState<VectorFieldData | null>(null);
  const [interactionMode, setInteractionMode] = useState<InteractionMode>('inspect');
  const [boxSelectMode, setBoxSelectModeState] = useState<boolean>(false);
  const [lastPickedAtom, setLastPickedAtom] = useState<RenderAtomInstance | null>(null);
  const [measurementMode, setMeasurementModeState] = useState<MeasurementMode>('distance');
  const [measurements, setMeasurementsState] = useState<readonly MeasurementRecord[]>(
    EMPTY_MEASUREMENTS,
  );
  const [pendingMeasurementKeys, setPendingMeasurementKeysState] = useState<readonly string[]>(
    EMPTY_MEASUREMENT_KEYS,
  );
  const [disambiguation, setDisambiguation] = useState<DisambiguationState | null>(null);
  const [activeAxisPreset, setActiveAxisPreset] = useState<AxisPreset | null>(null);

  const vectorFieldRef = useLatestRef(vectorField);
  const interactionModeRef = useLatestRef(interactionMode);
  const boxSelectModeRef = useLatestRef(boxSelectMode);
  const measurementModeRef = useLatestRef(measurementMode);
  const measurementsRef = useLatestRef(measurements);
  const pendingMeasurementKeysRef = useLatestRef(pendingMeasurementKeys);
  const disambiguationRef = useLatestRef(disambiguation);
  const activeAxisPresetRef = useLatestRef(activeAxisPreset);
  const multiSelectModeRef = useLatestRef(editor.multiSelectMode);
  const skipPruneForStructureRef = useRef<StructureState | null>(null);
  const skipPruneMeasurementsForStructureRef = useRef<StructureState | null>(null);
  const skipBondReconcileForStructureRef = useRef<StructureState | null>(null);

  const structure = editor.current;
  const prevStructureRef = useRef<StructureState>(structure);
  const prevMeasurementStructureRef = useRef<StructureState>(structure);
  const structureRef = useLatestRef(structure);

  // Sync Tailwind v4 `.dark` class and PWA theme-color meta tag with ViewerSettings.theme
  useEffect(() => {
    const isDark = settings.theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = isDark ? '#0B0D10' : '#F5F7FA';
  }, [settings.theme]);

  // Tier 1: Isolate geometry/topology/color-affecting settings so changing pure shader fields
  // (shadingStyle, silhouetteOutline, depthCueing), latticePlanes, or vectorOverlay
  // NEVER reruns buildRenderScene or recomputes bonds/polyhedra.
  const sceneSettings = useMemo<ViewerSettings>(
    () => buildTier1SceneSettings(settingsRef.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      settings.style,
      settings.showBoundaryAtoms,
      settings.showBonds,
      settings.boundaryTolerance,
      settings.bondTolerance,
      settings.atomRadiusScale,
      settings.bondRadius,
      settings.customCutoffs,
      settings.bondSpecs,
      settings.bondRulesMode,
      settings.completeBoundaryLigands,
      settings.showPolyhedra,
      settings.completeBoundaryPolyhedra,
      settings.polyhedronRules,
      settings.colorPalette,
      settings.elementColorOverrides,
      settings.hiddenAtomIds,
    ],
  );

  // Pure deterministic visual projection (includes selectedAtomIds and 3-tier element colors)
  const sceneData = useMemo(
    () => buildRenderScene(structure, sceneSettings, editor.selectedAtomIds, undefined, globalElementColors),
    [structure, sceneSettings, editor.selectedAtomIds, globalElementColors],
  );

  // Tier 2: Dedicated Miller-index lattice planes memo keyed on geometry signature only so
  // editing color/opacity/showBorder updates Three.js materials without re-clipping polygons.
  const latticePlaneRules = settings.latticePlanes ?? EMPTY_LATTICE_PLANES;
  const latticePlaneRulesRef = useLatestRef(latticePlaneRules);
  const latticePlaneGeoKey = useMemo(
    () => computeLatticePlaneGeoKey(latticePlaneRules),
    [latticePlaneRules],
  );
  const latticePlanesData = useMemo(
    () => buildLatticePlanes(structure.lattice, latticePlaneRulesRef.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [structure.lattice, latticePlaneGeoKey],
  );

  // Tier 3: Dedicated 3D vector overlay memo (never triggers atoms/bonds/polyhedra rebuilds)
  const vectorOverlaySettings = settings.vectorOverlay ?? DEFAULT_VECTOR_OVERLAY_SETTINGS;
  const vectorFieldRenderData = useMemo(
    () => buildVectorField(sceneData.atoms, vectorField, vectorOverlaySettings),
    [sceneData.atoms, vectorField, vectorOverlaySettings],
  );

  // Prune or clear vectorField when atoms are deleted or replaced (StrictMode-safe: notice outside updater)
  useEffect(() => {
    if (skipPruneForStructureRef.current === structure) {
      skipPruneForStructureRef.current = null;
      return;
    }
    skipPruneForStructureRef.current = null;

    const pruned = pruneVectorFieldForStructure(vectorFieldRef.current, structure);
    if (!pruned.changed) return;

    vectorFieldRef.current = pruned.next;
    setVectorField(pruned.next);
    if (pruned.next === null) {
      onInfoNotice((curr) => curr ?? tRef.current('runtime.vectorOverlayCleared'));
    }
  }, [structure, onInfoNotice]);

  // Reconcile M9.9 bondSpecs whenever structure edits occur (substitution, supercell, slab, undo/redo)
  useEffect(() => {
    if (prevStructureRef.current === structure) return;
    prevStructureRef.current = structure;
    if (skipBondReconcileForStructureRef.current === structure) {
      skipBondReconcileForStructureRef.current = null;
      return;
    }
    skipBondReconcileForStructureRef.current = null;

    setSettings((prev) => {
      const nextSpecs = reconcileBondSpecsForStructure(structure, prev.bondSpecs, prev.bondRulesMode);
      const nextHidden = pruneHiddenAtomIdsForStructure(prev.hiddenAtomIds, structure);
      const nextHighlights = pruneHighlightAnnotationsForStructure(prev.highlightAnnotations, structure);
      if (
        nextSpecs === prev.bondSpecs &&
        nextHidden === prev.hiddenAtomIds &&
        nextHighlights === prev.highlightAnnotations
      ) {
        return prev;
      }
      return {
        ...prev,
        ...(nextSpecs !== prev.bondSpecs ? { bondSpecs: nextSpecs } : {}),
        ...(nextHidden !== prev.hiddenAtomIds ? { hiddenAtomIds: nextHidden } : {}),
        ...(nextHighlights !== prev.highlightAnnotations
          ? { highlightAnnotations: nextHighlights }
          : {}),
      };
    });
  }, [structure]);

  const atomByKey = useMemo(
    () => new Map(sceneData.atoms.map((a) => [a.instanceKey, a])),
    [sceneData.atoms],
  );
  const atomByKeyRef = useLatestRef<ReadonlyMap<string, RenderAtomInstance>>(atomByKey);

  // Prune invalid measurement records and clear in-progress picks when structure changes (edits/undo/redo)
  useEffect(() => {
    if (prevMeasurementStructureRef.current === structure) return;
    prevMeasurementStructureRef.current = structure;
    if (skipPruneMeasurementsForStructureRef.current === structure) {
      skipPruneMeasurementsForStructureRef.current = null;
      return;
    }
    skipPruneMeasurementsForStructureRef.current = null;

    if (pendingMeasurementKeysRef.current.length > 0) {
      pendingMeasurementKeysRef.current = EMPTY_MEASUREMENT_KEYS;
      setPendingMeasurementKeysState(EMPTY_MEASUREMENT_KEYS);
    }

    const prevRecords = measurementsRef.current;
    const prunedRecords = pruneMeasurementsForInstances(prevRecords, atomByKey);
    if (prunedRecords !== prevRecords) {
      measurementsRef.current = prunedRecords;
      setMeasurementsState(prunedRecords);
    }
  }, [structure, atomByKey]);

  const resolvedMeasurements = useMemo(
    () => resolveMeasurements(measurements, atomByKey),
    [measurements, atomByKey],
  );

  const pendingMeasurementAtoms = useMemo(
    () => resolveMeasurementAtoms(pendingMeasurementKeys, atomByKey),
    [pendingMeasurementKeys, atomByKey],
  );

  const highlightedMeasurementAtoms = useMemo(
    () => collectHighlightedMeasurementAtoms(resolvedMeasurements, pendingMeasurementAtoms),
    [resolvedMeasurements, pendingMeasurementAtoms],
  );

  const measurementKeys = useMemo(
    () => deriveLegacyMeasurementKeys(measurements, pendingMeasurementKeys),
    [measurements, pendingMeasurementKeys],
  );

  const measurementAtoms = useMemo(
    () => resolveMeasurementAtoms(measurementKeys, atomByKey),
    [measurementKeys, atomByKey],
  );

  // Reactive callback: preserves live M9.5 palette linkage in downstream electronic channel memos
  const resolveEffectiveElementColor = useCallback(
    (symbol: string) =>
      resolveElementColor(
        symbol,
        settings.colorPalette ?? 'cpk',
        globalElementColors,
        settings.elementColorOverrides,
      ),
    [settings.colorPalette, globalElementColors, settings.elementColorOverrides],
  );

  // Strictly ref-only + useState-setter context for ADR-064 callback identity stability
  const actions = useMemo(() => {
    const runtimeCtx: ViewportRuntimeContext = {
      refs: {
        setEditorRef,
        viewportRefRef,
        structureRef,
        multiSelectModeRef,
        settingsRef,
        globalColorPaletteRef,
        hasCustomColorPaletteRef,
        polyhedraAutoEnabledRef,
        globalElementColorsRef,
        applyElementColorGloballyRef,
        vectorFieldRef,
        interactionModeRef,
        boxSelectModeRef,
        measurementModeRef,
        measurementsRef,
        pendingMeasurementKeysRef,
        disambiguationRef,
        activeAxisPresetRef,
        atomByKeyRef,
        skipPruneForStructureRef,
        skipPruneMeasurementsForStructureRef,
        skipBondReconcileForStructureRef,
      },
      setters: {
        setSettings,
        setPolyhedraAutoEnabledState,
        setGlobalColorPalette,
        setHasCustomColorPaletteState,
        setGlobalElementColors,
        setApplyElementColorGloballyState,
        setVectorField,
        setInteractionMode,
        setBoxSelectModeState,
        setLastPickedAtom,
        setMeasurementModeState,
        setMeasurementsState,
        setPendingMeasurementKeysState,
        setDisambiguation,
        setActiveAxisPreset,
      },
    };
    return createViewportActionsController(runtimeCtx);
  }, []);

  const highlightAnnotations = settings.highlightAnnotations ?? EMPTY_HIGHLIGHT_ANNOTATIONS;

  return useMemo(
    () => ({
      settings,
      setSettings,
      polyhedraAutoEnabled,
      globalColorPalette,
      hasCustomColorPalette,
      globalElementColors,
      applyElementColorGlobally,
      resolveEffectiveElementColor,
      vectorField,
      setVectorField,
      interactionMode,
      setInteractionMode,
      boxSelectMode,
      lastPickedAtom,
      setLastPickedAtom,
      measurementMode,
      measurements,
      pendingMeasurementKeys,
      resolvedMeasurements,
      pendingMeasurementAtoms,
      highlightedMeasurementAtoms,
      measurementKeys,
      measurementAtoms,
      disambiguation,
      setDisambiguation,
      activeAxisPreset,
      setActiveAxisPreset,
      sceneData,
      latticePlaneRules,
      latticePlanesData,
      vectorOverlaySettings,
      vectorFieldRenderData,
      highlightAnnotations,
      ...actions,
    }),
    [
      settings,
      polyhedraAutoEnabled,
      globalColorPalette,
      hasCustomColorPalette,
      globalElementColors,
      applyElementColorGlobally,
      resolveEffectiveElementColor,
      vectorField,
      interactionMode,
      boxSelectMode,
      lastPickedAtom,
      measurementMode,
      measurements,
      pendingMeasurementKeys,
      resolvedMeasurements,
      pendingMeasurementAtoms,
      highlightedMeasurementAtoms,
      measurementKeys,
      measurementAtoms,
      disambiguation,
      activeAxisPreset,
      sceneData,
      latticePlaneRules,
      latticePlanesData,
      vectorOverlaySettings,
      vectorFieldRenderData,
      highlightAnnotations,
      actions,
    ],
  );
}
