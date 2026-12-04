import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import {
  clearSelection,
  setSelectedAtomIds,
  toggleAtomSelection,
  type EditorState,
  type InteractionMode,
} from '../editor';
import type { PickScreenPoint } from '../renderer';
import {
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  DEFAULT_VIEWER_SETTINGS,
  buildLatticePlanes,
  buildRenderScene,
  buildVectorField,
  type AxisPreset,
  type HitCandidate,
  type LatticePlaneRule,
  type RenderAtomInstance,
  type RenderLatticePlanesData,
  type RenderSceneData,
  type RenderVectorFieldData,
  type VectorFieldData,
  type VectorOverlaySettings,
  type ViewerSettings,
} from '../viewer';
import type { ViewportCanvasHandle } from '../components';
import type { StructureState, Vec3 } from '../core';

export type BaseAxis = 'a' | 'b' | 'c' | 'a*' | 'b*' | 'c*';

export interface DisambiguationState {
  readonly candidates: readonly HitCandidate[];
  readonly x: number;
  readonly y: number;
  readonly isToggleMode: boolean;
}

const EMPTY_LATTICE_PLANES: readonly LatticePlaneRule[] = [];

export interface UseViewportSettingsParams {
  readonly editor: EditorState;
  readonly setEditor: Dispatch<SetStateAction<EditorState>>;
  readonly viewportRef: RefObject<ViewportCanvasHandle | null>;
  readonly onInfoNotice: Dispatch<SetStateAction<string | null>>;
}

export interface HydrateViewportSessionInput {
  readonly structure: StructureState;
  readonly settings: ViewerSettings;
  readonly vectorField: VectorFieldData | null;
  readonly interactionMode: InteractionMode;
  readonly measurementKeys: readonly string[];
  readonly activeAxisPreset: AxisPreset | null;
}

export interface UseViewportSettingsReturn {
  readonly settings: ViewerSettings;
  readonly setSettings: Dispatch<SetStateAction<ViewerSettings>>;
  readonly vectorField: VectorFieldData | null;
  readonly setVectorField: Dispatch<SetStateAction<VectorFieldData | null>>;
  readonly interactionMode: InteractionMode;
  readonly setInteractionMode: Dispatch<SetStateAction<InteractionMode>>;
  readonly lastPickedAtom: RenderAtomInstance | null;
  readonly setLastPickedAtom: Dispatch<SetStateAction<RenderAtomInstance | null>>;
  readonly measurementKeys: readonly string[];
  readonly setMeasurementKeys: Dispatch<SetStateAction<readonly string[]>>;
  readonly measurementAtoms: readonly RenderAtomInstance[];
  readonly disambiguation: DisambiguationState | null;
  readonly setDisambiguation: Dispatch<SetStateAction<DisambiguationState | null>>;
  readonly activeAxisPreset: AxisPreset | null;
  readonly setActiveAxisPreset: Dispatch<SetStateAction<AxisPreset | null>>;
  readonly sceneData: RenderSceneData;
  readonly latticePlaneRules: readonly LatticePlaneRule[];
  readonly latticePlanesData: RenderLatticePlanesData;
  readonly vectorOverlaySettings: VectorOverlaySettings;
  readonly vectorFieldRenderData: RenderVectorFieldData;
  readonly hydrateViewportSession: (snapshot: HydrateViewportSessionInput) => void;
  readonly handleUpdateSettings: (patch: Partial<ViewerSettings>) => void;
  readonly handleSetCustomCutoff: (pairKey: string, value: number | undefined) => void;
  readonly handleClearCustomCutoffs: () => void;
  readonly handleViewportPick: (
    candidates: readonly HitCandidate[],
    point: PickScreenPoint,
  ) => void;
  readonly handleDisambiguationSelect: (candidate: HitCandidate) => void;
  readonly handleAxisClick: (axis: BaseAxis) => void;
  readonly handleResetView: () => void;
  readonly handleToggleMode: (mode: InteractionMode) => void;
}

export function useViewportSettings({
  editor,
  setEditor,
  viewportRef,
  onInfoNotice,
}: UseViewportSettingsParams): UseViewportSettingsReturn {
  const [settings, setSettings] = useState<ViewerSettings>(DEFAULT_VIEWER_SETTINGS);
  const [vectorField, setVectorField] = useState<VectorFieldData | null>(null);
  const [interactionMode, setInteractionMode] = useState<InteractionMode>('inspect');
  const [lastPickedAtom, setLastPickedAtom] = useState<RenderAtomInstance | null>(null);
  const [measurementKeys, setMeasurementKeys] = useState<readonly string[]>([]);
  const [disambiguation, setDisambiguation] = useState<DisambiguationState | null>(null);
  const [activeAxisPreset, setActiveAxisPreset] = useState<AxisPreset | null>(null);
  const skipPruneForStructureRef = useRef<StructureState | null>(null);

  const structure = editor.current;

  // Sync Tailwind v4 `.dark` class and PWA theme-color meta tag with ViewerSettings.theme
  useEffect(() => {
    const isDark = settings.theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) {
      meta.content = isDark ? '#0B0D10' : '#F5F7FA';
    }
  }, [settings.theme]);

  // Tier 1: Isolate geometry/topology-affecting settings so changing pure style fields,
  // latticePlanes, or vectorOverlay NEVER reruns buildRenderScene or recomputes bonds/polyhedra.
  const sceneSettings = useMemo<ViewerSettings>(
    () => ({
      style: settings.style,
      showUnitCell: true,
      showBoundaryAtoms: settings.showBoundaryAtoms,
      showBonds: settings.showBonds,
      showSelectiveDynamics: true,
      boundaryTolerance: settings.boundaryTolerance,
      bondTolerance: settings.bondTolerance,
      atomRadiusScale: settings.atomRadiusScale,
      bondRadius: settings.bondRadius,
      customCutoffs: settings.customCutoffs,
      projection: 'orthographic',
      theme: 'dark',
      showPolyhedra: settings.showPolyhedra ?? false,
      polyhedronOpacity: 0.42,
      showPolyhedronEdges: true,
      completeBoundaryPolyhedra: settings.completeBoundaryPolyhedra ?? true,
      polyhedronRules: settings.polyhedronRules ?? [],
      latticePlanes: EMPTY_LATTICE_PLANES,
      vectorOverlay: DEFAULT_VECTOR_OVERLAY_SETTINGS,
    }),
    [
      settings.style,
      settings.showBoundaryAtoms,
      settings.showBonds,
      settings.boundaryTolerance,
      settings.bondTolerance,
      settings.atomRadiusScale,
      settings.bondRadius,
      settings.customCutoffs,
      settings.showPolyhedra,
      settings.completeBoundaryPolyhedra,
      settings.polyhedronRules,
    ],
  );

  // Pure deterministic visual projection (includes selectedAtomIds -> isSelected on all PBC images)
  const sceneData = useMemo(
    () => buildRenderScene(structure, sceneSettings, editor.selectedAtomIds),
    [structure, sceneSettings, editor.selectedAtomIds],
  );

  // Tier 2: Dedicated Miller-index lattice planes memo keyed on geometry signature only so
  // editing color/opacity/showBorder updates Three.js materials without re-clipping polygons.
  const latticePlaneRules = settings.latticePlanes ?? EMPTY_LATTICE_PLANES;
  const latticePlaneRulesRef = useRef(latticePlaneRules);
  latticePlaneRulesRef.current = latticePlaneRules;

  const latticePlaneGeoKey = useMemo(
    () =>
      latticePlaneRules
        .map((r) => `${r.id}:${r.h},${r.k},${r.l}:${r.offset}:${r.enabled ? 1 : 0}`)
        .join('|'),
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

  // Prune or clear vectorField when atoms are deleted or replaced (e.g. supercell, slab, standardize)
  useEffect(() => {
    if (skipPruneForStructureRef.current === structure) {
      skipPruneForStructureRef.current = null;
      return;
    }
    skipPruneForStructureRef.current = null;

    setVectorField((prev) => {
      if (!prev) return null;
      const entries = Object.entries(prev.vectorsByAtomId);
      if (entries.length === 0) return prev;

      const validIds = new Set(structure.atoms.map((a) => a.id));
      let removed = 0;
      const surviving: Record<string, Vec3> = {};
      for (const [id, vec] of entries) {
        if (validIds.has(id)) {
          surviving[id] = vec;
        } else {
          removed += 1;
        }
      }
      if (removed === 0) return prev;
      if (Object.keys(surviving).length === 0) {
        onInfoNotice((curr) => curr ?? 'Vector overlay cleared because atom sites were replaced.');
        return null;
      }
      return {
        ...prev,
        vectorsByAtomId: surviving,
      };
    });
  }, [structure, onInfoNotice]);

  const atomByKey = useMemo(
    () => new Map(sceneData.atoms.map((a) => [a.instanceKey, a])),
    [sceneData.atoms],
  );

  const measurementAtoms: readonly RenderAtomInstance[] = useMemo(() => {
    const resolved: RenderAtomInstance[] = [];
    for (const key of measurementKeys) {
      const atom = atomByKey.get(key);
      if (atom) resolved.push(atom);
    }
    return resolved;
  }, [measurementKeys, atomByKey]);

  const resolveCandidateAtomId = useCallback(
    (candidate: HitCandidate): string | null => {
      if (candidate.atomId) return candidate.atomId;
      const inst = atomByKey.get(candidate.instanceKey);
      if (inst) return inst.atomId;
      return editor.current.atoms[candidate.atomIndex]?.id ?? null;
    },
    [atomByKey, editor.current.atoms],
  );

  const commitAtomPick = useCallback(
    (candidate: HitCandidate, isToggleMode: boolean) => {
      if (interactionMode === 'inspect') {
        const atomId = resolveCandidateAtomId(candidate);
        if (!atomId) return;
        const pickedInst = atomByKey.get(candidate.instanceKey) ?? null;
        setLastPickedAtom(pickedInst);
        setEditor((prev) =>
          isToggleMode ? toggleAtomSelection(prev, atomId) : setSelectedAtomIds(prev, [atomId]),
        );
      } else {
        // Measure mode: 4th atom automatically resets and starts a new measurement at point 1
        setMeasurementKeys((prev) =>
          prev.length >= 3 ? [candidate.instanceKey] : [...prev, candidate.instanceKey],
        );
      }
    },
    [interactionMode, resolveCandidateAtomId, atomByKey, setEditor],
  );

  const handleViewportPick = useCallback(
    (candidates: readonly HitCandidate[], point: PickScreenPoint) => {
      const isToggleMode =
        editor.multiSelectMode || point.shiftKey || point.ctrlKey || point.metaKey;

      if (candidates.length === 0) {
        setDisambiguation(null);
        // Empty click clears selection in inspect mode (unless in multi-select toggle);
        // preserves measurement points in measure mode.
        if (interactionMode === 'inspect' && !isToggleMode) {
          setEditor((prev) => clearSelection(prev));
          setLastPickedAtom(null);
        }
        return;
      }

      if (candidates.length === 1) {
        setDisambiguation(null);
        commitAtomPick(candidates[0]!, isToggleMode);
        return;
      }

      // Multiple overlapping hits along ray: do NOT pre-mutate selection.
      // Store isToggleMode captured at click time so releasing Shift before menu click keeps intent.
      setDisambiguation({
        candidates,
        x: point.clientX,
        y: point.clientY,
        isToggleMode,
      });
    },
    [editor.multiSelectMode, interactionMode, commitAtomPick, setEditor],
  );

  const handleDisambiguationSelect = useCallback(
    (candidate: HitCandidate) => {
      const isToggleMode = disambiguation?.isToggleMode ?? false;
      commitAtomPick(candidate, isToggleMode);
      setDisambiguation(null);
    },
    [disambiguation, commitAtomPick],
  );

  const handleUpdateSettings = useCallback((patch: Partial<ViewerSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleSetCustomCutoff = useCallback((pairKey: string, value: number | undefined) => {
    setSettings((prev) => {
      const nextCutoffs: Record<string, number> = { ...prev.customCutoffs };
      if (value === undefined) {
        delete nextCutoffs[pairKey];
      } else {
        nextCutoffs[pairKey] = value;
      }
      return { ...prev, customCutoffs: nextCutoffs };
    });
  }, []);

  const handleClearCustomCutoffs = useCallback(() => {
    setSettings((prev) => ({ ...prev, customCutoffs: {} }));
  }, []);

  const handleAxisClick = useCallback(
    (axis: BaseAxis) => {
      const posPreset = `+${axis}` as AxisPreset;
      const negPreset = `-${axis}` as AxisPreset;
      const nextPreset = activeAxisPreset === posPreset ? negPreset : posPreset;
      setActiveAxisPreset(nextPreset);
      viewportRef.current?.alignToAxis(nextPreset);
    },
    [activeAxisPreset, viewportRef],
  );

  const handleResetView = useCallback(() => {
    setActiveAxisPreset(null);
    viewportRef.current?.resetView();
  }, [viewportRef]);

  const hydrateViewportSession = useCallback((snapshot: HydrateViewportSessionInput) => {
    skipPruneForStructureRef.current = snapshot.structure;
    setSettings(snapshot.settings);
    setVectorField(snapshot.vectorField);
    setInteractionMode(snapshot.interactionMode);
    setMeasurementKeys(snapshot.measurementKeys);
    setActiveAxisPreset(snapshot.activeAxisPreset);
    setLastPickedAtom(null);
    setDisambiguation(null);
  }, []);

  const handleToggleMode = useCallback((mode: InteractionMode) => {
    setInteractionMode(mode);
    setDisambiguation(null);
  }, []);

  return {
    settings,
    setSettings,
    vectorField,
    setVectorField,
    interactionMode,
    setInteractionMode,
    lastPickedAtom,
    setLastPickedAtom,
    measurementKeys,
    setMeasurementKeys,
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
    hydrateViewportSession,
    handleUpdateSettings,
    handleSetCustomCutoff,
    handleClearCustomCutoffs,
    handleViewportPick,
    handleDisambiguationSelect,
    handleAxisClick,
    handleResetView,
    handleToggleMode,
  };
}
