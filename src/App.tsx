import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  FolderOpen,
  Moon,
  MousePointerClick,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  Ruler,
  Sun,
  Upload,
} from 'lucide-react';
import {
  PoscarParseError,
  StructureOperationError,
  addAtom,
  deleteAtoms,
  makeSupercell,
  parsePoscar,
  setAtomPosition,
  setSelectiveDynamics,
  substituteAtoms,
  wrapCoordinates,
  type Mat3,
  type SelectiveDynamicsFlags,
  type StructureState,
  type Vec3,
} from './core';
import {
  applyEdit,
  batchShiftAtoms,
  clearSelection,
  computeSelectionCentroid,
  createEditorState,
  idsToIndices,
  markClean,
  redo,
  resetToBase,
  setMultiSelectMode,
  setSelectedAtomIds,
  toggleAtomSelection,
  undo,
  type EditorState,
  type InteractionMode,
  type SlabBuildParams,
  type SlabBuildResult,
} from './editor';
import {
  DEFAULT_SAMPLE_ID,
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  DEFAULT_VIEWER_SETTINGS,
  buildLatticePlanes,
  buildRenderScene,
  buildVectorField,
  getSampleById,
  loadSampleStructure,
  type AxisPreset,
  type HitCandidate,
  type LatticePlaneRule,
  type RenderAtomInstance,
  type VectorFieldData,
  type ViewerSettings,
} from './viewer';
import {
  DEFAULT_SYMPREC,
  buildStandardizedStructure,
  moyoSymmetryEngine,
  selectEquivalentSites,
  type SymmetryAnalysisResult,
  type WyckoffOrbit,
} from './symmetry';
import {
  IoParseError,
  deserializeProjectArchive,
  detectImportFormat,
  parseCif,
  parseXyz,
  type CameraSnapshotState,
  type IoWarning,
  type ProjectArchiveV1,
} from './io';
import type { PickScreenPoint, SnapshotOptions } from './renderer';
import {
  AddAtomModal,
  BatchSelectModal,
  EditorToolbar,
  ExportModal,
  HitDisambiguationMenu,
  ImportModal,
  InspectorPanel,
  SYMMETRY_AUTO_ATOM_LIMIT,
  SlabBuilderModal,
  SnapshotModal,
  SupercellModal,
  ViewportEditorBars,
  WarningBanner,
  type ParseErrorState,
  type ViewportCanvasHandle,
} from './components';

const ViewportCanvas = lazy(() =>
  import('./components/ViewportCanvas').then((m) => ({ default: m.ViewportCanvas })),
);

type BaseAxis = 'a' | 'b' | 'c' | 'a*' | 'b*' | 'c*';

const AXIS_BUTTONS: readonly BaseAxis[] = ['a', 'b', 'c', 'a*', 'b*', 'c*'];
const SUBSCRIPT_DIGITS = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'] as const;
const LARGE_STRUCTURE_ATOM_THRESHOLD = 2000;
const EMPTY_LATTICE_PLANES: readonly LatticePlaneRule[] = [];

function toSubscript(n: number): string {
  return String(n)
    .split('')
    .map((ch) => SUBSCRIPT_DIGITS[Number(ch)] ?? ch)
    .join('');
}

function formatChemicalFormula(state: StructureState): string {
  const counts = new Map<string, number>();
  for (const atom of state.atoms) {
    counts.set(atom.element, (counts.get(atom.element) ?? 0) + 1);
  }
  if (counts.size === 0) return 'Empty Cell';
  return Array.from(counts.entries())
    .map(([el, count]) => (count === 1 ? el : `${el}${toSubscript(count)}`))
    .join('');
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

interface DisambiguationState {
  readonly candidates: readonly HitCandidate[];
  readonly x: number;
  readonly y: number;
  readonly isToggleMode: boolean;
}

type PendingLoadAction =
  | {
      readonly kind: 'structure';
      readonly structure: StructureState;
      readonly label: string;
      readonly sampleId: string | null;
      readonly ioWarnings: readonly IoWarning[];
    }
  | {
      readonly kind: 'project';
      readonly archive: ProjectArchiveV1;
      readonly label: string;
      readonly ioWarnings: readonly IoWarning[];
    };

export function App() {
  const [editor, setEditor] = useState<EditorState>(() =>
    createEditorState(loadSampleStructure(DEFAULT_SAMPLE_ID)),
  );
  const [structureKey, setStructureKey] = useState<number>(1);
  const [cameraResetKey, setCameraResetKey] = useState<number>(1);
  const [activeSampleId, setActiveSampleId] = useState<string | null>(DEFAULT_SAMPLE_ID);
  const [sourceLabel, setSourceLabel] = useState<string>(
    () => getSampleById(DEFAULT_SAMPLE_ID).name,
  );
  const [settings, setSettings] = useState<ViewerSettings>(DEFAULT_VIEWER_SETTINGS);

  const [interactionMode, setInteractionMode] = useState<InteractionMode>('inspect');
  const [lastPickedAtom, setLastPickedAtom] = useState<RenderAtomInstance | null>(null);
  const [measurementKeys, setMeasurementKeys] = useState<readonly string[]>([]);
  const [disambiguation, setDisambiguation] = useState<DisambiguationState | null>(null);

  const [activeAxisPreset, setActiveAxisPreset] = useState<AxisPreset | null>(null);
  const [desktopInspectorOpen, setDesktopInspectorOpen] = useState<boolean>(true);
  const [ioWarnings, setIoWarnings] = useState<readonly IoWarning[]>([]);
  const [xyzVacuumPadding, setXyzVacuumPadding] = useState<number>(5.0);
  const [parseError, setParseError] = useState<ParseErrorState | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [windowDragActive, setWindowDragActive] = useState<boolean>(false);

  // M6 Vector Field Overlay state (bound to physical AtomSite.id)
  const [vectorField, setVectorField] = useState<VectorFieldData | null>(null);

  // Modals
  const [importOpen, setImportOpen] = useState<boolean>(false);
  const [batchSelectOpen, setBatchSelectOpen] = useState<boolean>(false);
  const [addAtomOpen, setAddAtomOpen] = useState<boolean>(false);
  const [addAtomInitialFrac, setAddAtomInitialFrac] = useState<Vec3 | null>(null);
  const [supercellOpen, setSupercellOpen] = useState<boolean>(false);
  const [slabOpen, setSlabOpen] = useState<boolean>(false);
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [snapshotOpen, setSnapshotOpen] = useState<boolean>(false);
  const [pendingLoad, setPendingLoad] = useState<PendingLoadAction | null>(null);

  // Symmetry engine state & dual-key (structureRef, symprec) cache
  const [symprec, setSymprec] = useState<number>(DEFAULT_SYMPREC);
  const [symmetryTabActive, setSymmetryTabActive] = useState<boolean>(false);
  const [symmetryAnalysis, setSymmetryAnalysis] = useState<SymmetryAnalysisResult | null>(null);
  const [symmetryResultKey, setSymmetryResultKey] = useState<{
    readonly structure: StructureState;
    readonly symprec: number;
  } | null>(null);
  const [isSymmetryAnalyzing, setIsSymmetryAnalyzing] = useState<boolean>(false);
  const [isSelectingEquivalent, setIsSelectingEquivalent] = useState<boolean>(false);
  const [isStandardizing, setIsStandardizing] = useState<boolean>(false);
  const [symmetryError, setSymmetryError] = useState<string | null>(null);

  const viewportRef = useRef<ViewportCanvasHandle | null>(null);
  const dragCounterRef = useRef<number>(0);
  const pendingCameraStateRef = useRef<CameraSnapshotState | null>(null);
  const xyzVacuumPaddingRef = useRef<number>(xyzVacuumPadding);
  xyzVacuumPaddingRef.current = xyzVacuumPadding;
  const editorRef = useRef<EditorState>(editor);
  editorRef.current = editor;
  const symprecRef = useRef<number>(symprec);
  symprecRef.current = symprec;
  const symmetryCacheRef = useRef<{
    readonly structure: StructureState;
    readonly symprec: number;
    readonly result: SymmetryAnalysisResult;
  } | null>(null);

  const structure = editor.current;
  const anyModalOpen =
    importOpen ||
    batchSelectOpen ||
    addAtomOpen ||
    supercellOpen ||
    slabOpen ||
    exportOpen ||
    snapshotOpen ||
    pendingLoad !== null;

  // Sync Tailwind v4 `.dark` class and PWA theme-color meta tag with ViewerSettings.theme
  useEffect(() => {
    const isDark = settings.theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) {
      meta.content = isDark ? '#0f172a' : '#f8fafc';
    }
  }, [settings.theme]);

  // Warn before leaving page ONLY when editor.isDirty === true
  useEffect(() => {
    if (!editor.isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [editor.isDirty]);

  // Isolate geometry/topology-affecting settings so changing pure style fields,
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

  // Dedicated Miller-index lattice planes memo: keyed on geometry signature only so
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

  // Dedicated 3D vector overlay memo (never triggers atoms/bonds/polyhedra rebuilds)
  const vectorOverlaySettings = settings.vectorOverlay ?? DEFAULT_VECTOR_OVERLAY_SETTINGS;
  const vectorFieldRenderData = useMemo(
    () => buildVectorField(sceneData.atoms, vectorField, vectorOverlaySettings),
    [sceneData.atoms, vectorField, vectorOverlaySettings],
  );

  // Prune or clear vectorField when atoms are deleted or replaced (e.g. supercell, slab, standardize)
  useEffect(() => {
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
        setInfoNotice((curr) => curr ?? 'Vector overlay cleared because atom sites were replaced.');
        return null;
      }
      return {
        ...prev,
        vectorsByAtomId: surviving,
      };
    });
  }, [structure]);

  const formula = useMemo(() => formatChemicalFormula(structure), [structure]);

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

  const consumePendingCameraState = useCallback((): CameraSnapshotState | null => {
    const next = pendingCameraStateRef.current;
    pendingCameraStateRef.current = null;
    return next;
  }, []);

  const combinedWarnings = useMemo(
    () => [...structure.warnings, ...ioWarnings],
    [structure.warnings, ioWarnings],
  );

  const commitNewStructure = useCallback(
    (
      next: StructureState,
      label: string,
      sampleId: string | null,
      nextIoWarnings: readonly IoWarning[] = [],
    ) => {
      pendingCameraStateRef.current = null;
      const nextEditor = createEditorState(next);
      editorRef.current = nextEditor;
      setEditor(nextEditor);
      setStructureKey((k) => k + 1);
      setSourceLabel(label);
      setActiveSampleId(sampleId);
      setIoWarnings(nextIoWarnings);
      setLastPickedAtom(null);
      setMeasurementKeys([]);
      setDisambiguation(null);
      setActiveAxisPreset(null);
      setParseError(null);
      setOperationError(null);
      symmetryCacheRef.current = null;
      setSymmetryAnalysis(null);
      setSymmetryResultKey(null);
      setSymmetryError(null);

      const isLarge = next.atoms.length > LARGE_STRUCTURE_ATOM_THRESHOLD;
      setVectorField(null);
      setSettings((prev) => ({
        ...prev,
        showBonds: !isLarge,
        showPolyhedra: false,
        polyhedronRules: [],
        latticePlanes: [],
        vectorOverlay: DEFAULT_VECTOR_OVERLAY_SETTINGS,
        customCutoffs: {},
      }));
      setInfoNotice(
        isLarge
          ? `Large structure (${next.atoms.length} atoms): bonds and polyhedra disabled automatically for smooth rendering. You can re-enable them in the Display tab.`
          : null,
      );
    },
    [],
  );

  const commitProjectArchive = useCallback(
    (
      archive: ProjectArchiveV1,
      fallbackLabel: string,
      nextIoWarnings: readonly IoWarning[] = [],
    ) => {
      const restoredEditor: EditorState = {
        baseState: archive.structure.base,
        cleanState: archive.structure.current,
        current: archive.structure.current,
        past: [],
        future: [],
        isDirty: false,
        selectedAtomIds: new Set<string>(),
        multiSelectMode: false,
      };
      pendingCameraStateRef.current = archive.cameraState;
      editorRef.current = restoredEditor;
      setEditor(restoredEditor);
      setStructureKey((k) => k + 1);
      setSourceLabel(archive.sourceLabel || fallbackLabel);
      setActiveSampleId(null);
      setIoWarnings(nextIoWarnings);
      setLastPickedAtom(null);
      setMeasurementKeys([]);
      setDisambiguation(null);
      setActiveAxisPreset(null);
      setParseError(null);
      setOperationError(null);
      symmetryCacheRef.current = null;
      setSymmetryAnalysis(null);
      setSymmetryResultKey(null);
      setSymmetryError(null);
      symprecRef.current = archive.symmetry.symprec;
      setSymprec(archive.symmetry.symprec);

      const restoredProjection =
        archive.cameraState?.projection ?? archive.viewerSettings.projection;
      setVectorField(archive.vectorField ?? null);
      setSettings({
        ...archive.viewerSettings,
        projection: restoredProjection,
      });
      setInfoNotice(
        `Restored CellStudio project "${archive.sourceLabel || fallbackLabel}"${
          archive.cameraState ? ' with saved 3D camera pose.' : '.'
        }`,
      );
    },
    [],
  );

  const executePendingLoad = useCallback(
    (action: PendingLoadAction) => {
      if (action.kind === 'project') {
        commitProjectArchive(action.archive, action.label, action.ioWarnings);
      } else {
        commitNewStructure(action.structure, action.label, action.sampleId, action.ioWarnings);
      }
    },
    [commitNewStructure, commitProjectArchive],
  );

  const requestLoadAction = useCallback(
    (action: PendingLoadAction) => {
      if (editorRef.current.isDirty) {
        setPendingLoad(action);
        return;
      }
      executePendingLoad(action);
    },
    [executePendingLoad],
  );

  const handleLoadText = useCallback(
    (content: string, label: string): boolean => {
      const filenameHint = label === 'Pasted Input' ? undefined : label;
      const format = detectImportFormat(content, filenameHint);

      try {
        if (format === 'project') {
          const { archive, warnings } = deserializeProjectArchive(content);
          setParseError(null);
          requestLoadAction({
            kind: 'project',
            archive,
            label: archive.sourceLabel || label,
            ioWarnings: warnings,
          });
          return true;
        }

        if (format === 'cif') {
          const result = parseCif(content);
          setParseError(null);
          requestLoadAction({
            kind: 'structure',
            structure: result.structure,
            label:
              label === 'Pasted Input' && result.metadata?.dataBlockName
                ? `${result.metadata.dataBlockName}.cif`
                : label,
            sampleId: null,
            ioWarnings: result.warnings,
          });
          return true;
        }

        if (format === 'xyz') {
          const result = parseXyz(content, { vacuumPadding: xyzVacuumPaddingRef.current });
          setParseError(null);
          requestLoadAction({
            kind: 'structure',
            structure: result.structure,
            label: label === 'Pasted Input' ? 'Pasted XYZ' : label,
            sampleId: null,
            ioWarnings: result.warnings,
          });
          return true;
        }

        const parsed = parsePoscar(content);
        setParseError(null);
        requestLoadAction({
          kind: 'structure',
          structure: parsed,
          label: label === 'Pasted Input' ? 'Pasted POSCAR' : label,
          sampleId: null,
          ioWarnings: [],
        });
        return true;
      } catch (err) {
        if (err instanceof IoParseError) {
          setParseError({
            message: err.message,
            lineNumber: err.lineNumber,
            format: err.format,
          });
        } else if (err instanceof PoscarParseError) {
          setParseError({
            message: err.message,
            lineNumber: err.lineNumber,
            format: 'poscar',
          });
        } else {
          setParseError({
            message: err instanceof Error ? err.message : 'Unable to parse structure file.',
            format,
          });
        }
        return false;
      }
    },
    [requestLoadAction],
  );

  const handleSelectSample = useCallback(
    (sampleId: string) => {
      const sample = getSampleById(sampleId);
      const parsed = loadSampleStructure(sample.id);
      requestLoadAction({
        kind: 'structure',
        structure: parsed,
        label: sample.name,
        sampleId: sample.id,
        ioWarnings: [],
      });
    },
    [requestLoadAction],
  );

  // Unified guarded edit executor: catches StructureOperationError synchronously and clears measurementKeys on structure change
  const runEdit = useCallback(
    (actionLabel: string, transform: (s: StructureState) => StructureState): boolean => {
      try {
        const prev = editorRef.current;
        const next = applyEdit(prev, actionLabel, transform);
        setOperationError(null);
        if (next !== prev) {
          editorRef.current = next;
          setEditor(next);
          setMeasurementKeys([]);
          setDisambiguation(null);
          return true;
        }
        return false;
      } catch (err) {
        const message =
          err instanceof StructureOperationError || err instanceof Error
            ? err.message
            : 'Structure edit operation failed.';
        setOperationError(message);
        return false;
      }
    },
    [],
  );

  const handleUndo = useCallback(() => {
    const prev = editorRef.current;
    const next = undo(prev);
    if (next !== prev) {
      editorRef.current = next;
      setEditor(next);
      setMeasurementKeys([]);
      setLastPickedAtom(null);
      setDisambiguation(null);
      setOperationError(null);
    }
  }, []);

  const handleRedo = useCallback(() => {
    const prev = editorRef.current;
    const next = redo(prev);
    if (next !== prev) {
      editorRef.current = next;
      setEditor(next);
      setMeasurementKeys([]);
      setLastPickedAtom(null);
      setDisambiguation(null);
      setOperationError(null);
    }
  }, []);

  const handleResetToBase = useCallback(() => {
    const prev = editorRef.current;
    const next = resetToBase(prev);
    if (next !== prev) {
      editorRef.current = next;
      setEditor(next);
      setMeasurementKeys([]);
      setLastPickedAtom(null);
      setDisambiguation(null);
      setOperationError(null);
    }
  }, []);

  const handleSubstitute = useCallback(
    (indices: readonly number[], newElement: string) => {
      if (indices.length === 0) return;
      const label =
        indices.length === 1
          ? `Substitute #${indices[0]! + 1} → ${newElement}`
          : `Substitute ${indices.length} atoms → ${newElement}`;
      runEdit(label, (s) => substituteAtoms(s, indices, newElement));
    },
    [runEdit],
  );

  const handleQuickSubstitute = useCallback(
    (newElement: string) => {
      const indices = idsToIndices(editor.current, editor.selectedAtomIds);
      handleSubstitute(indices, newElement);
    },
    [editor.current, editor.selectedAtomIds, handleSubstitute],
  );

  const handleSetPosition = useCallback(
    (index: number, coord: Vec3, mode: 'Direct' | 'Cartesian') => {
      runEdit(`Move atom #${index + 1}`, (s) => setAtomPosition(s, index, coord, mode));
    },
    [runEdit],
  );

  const handleBatchShift = useCallback(
    (indices: readonly number[], delta: Vec3, mode: 'Direct' | 'Cartesian') => {
      if (indices.length === 0) return;
      runEdit(`Shift ${indices.length} atoms`, (s) => batchShiftAtoms(s, indices, delta, mode));
    },
    [runEdit],
  );

  const handleSetSelectiveDynamics = useCallback(
    (indices: readonly number[], flags: SelectiveDynamicsFlags) => {
      if (indices.length === 0) return;
      const code = `${flags.x ? 'T' : 'F'}${flags.y ? 'T' : 'F'}${flags.z ? 'T' : 'F'}`;
      runEdit(`Set SD [${code}] (${indices.length})`, (s) =>
        setSelectiveDynamics(s, indices, flags),
      );
    },
    [runEdit],
  );

  const handleDeleteSelected = useCallback(() => {
    const indices = idsToIndices(editor.current, editor.selectedAtomIds);
    if (indices.length === 0) return;
    if (indices.length >= editor.current.atoms.length) {
      setOperationError('Cannot delete all atoms: a VASP POSCAR requires at least 1 atom.');
      return;
    }
    const label =
      indices.length === 1
        ? `Delete atom #${indices[0]! + 1}`
        : `Delete ${indices.length} atoms`;
    const ok = runEdit(label, (s) => deleteAtoms(s, indices));
    if (ok) {
      setLastPickedAtom(null);
    }
  }, [editor.current, editor.selectedAtomIds, runEdit]);

  const handleWrapCoordinates = useCallback(() => {
    runEdit('Wrap coordinates [0, 1)', (s) => wrapCoordinates(s));
  }, [runEdit]);

  const handleOpenAddAtom = useCallback(() => {
    setAddAtomInitialFrac(null);
    setAddAtomOpen(true);
  }, []);

  const handleInsertMidpoint = useCallback(() => {
    const indices = idsToIndices(editor.current, editor.selectedAtomIds);
    const centroid = computeSelectionCentroid(editor.current, indices);
    setAddAtomInitialFrac(centroid ? centroid.frac : null);
    setAddAtomOpen(true);
  }, [editor.current, editor.selectedAtomIds]);

  const handleAddAtomConfirm = useCallback(
    (params: {
      readonly element: string;
      readonly frac: Vec3;
      readonly selectiveDynamics?: SelectiveDynamicsFlags;
    }) => {
      runEdit(`Add ${params.element} atom`, (s) => addAtom(s, params));
    },
    [runEdit],
  );

  const handleSupercellConfirm = useCallback(
    (matrix: Mat3, disableBonds: boolean) => {
      const ok = runEdit('Generate supercell', (s) => makeSupercell(s, matrix));
      if (ok) {
        setLastPickedAtom(null);
        setActiveAxisPreset(null);
        setCameraResetKey((k) => k + 1);
        const atomCount = editorRef.current.current.atoms.length;
        const exceedsLimit = atomCount > LARGE_STRUCTURE_ATOM_THRESHOLD;
        if (exceedsLimit) {
          // Preserve polyhedronRules while auto-disabling heavy overlays for >2000 atoms
          setSettings((prev) => ({ ...prev, showBonds: false, showPolyhedra: false }));
          setInfoNotice(
            `Large supercell (${atomCount} atoms): bonds and polyhedra disabled automatically for smooth rendering. You can re-enable them anytime in the Display tab.`,
          );
        } else if (disableBonds) {
          setSettings((prev) => ({ ...prev, showBonds: false }));
          setInfoNotice(
            'Bonds disabled for large supercell. You can re-enable Show Bonds anytime in the Display tab.',
          );
        }
      }
    },
    [runEdit],
  );

  const handleSlabConfirm = useCallback(
    (result: SlabBuildResult, params: SlabBuildParams, disableBonds: boolean) => {
      const [h, k, l] = params.hkl;
      const hklLabel =
        h >= 0 && k >= 0 && l >= 0 && h <= 9 && k <= 9 && l <= 9
          ? `(${h}${k}${l})`
          : `(${h},${k},${l})`;
      const ok = runEdit(`Build ${hklLabel} slab`, () => result.structure);
      if (ok) {
        setLastPickedAtom(null);
        setActiveAxisPreset(null);
        setCameraResetKey((k) => k + 1);
        const atomCount = editorRef.current.current.atoms.length;
        const exceedsLimit = atomCount > LARGE_STRUCTURE_ATOM_THRESHOLD;
        if (exceedsLimit) {
          setSettings((prev) => ({ ...prev, showBonds: false, showPolyhedra: false }));
          setInfoNotice(
            `Large slab (${atomCount} atoms): bonds and polyhedra disabled automatically for smooth rendering. You can re-enable them anytime in the Display tab.`,
          );
        } else if (disableBonds) {
          setSettings((prev) => ({ ...prev, showBonds: false }));
          setInfoNotice(
            'Bonds disabled for large slab. You can re-enable Show Bonds anytime in the Display tab.',
          );
        }
      }
    },
    [runEdit],
  );

  const handleExportSuccess = useCallback(() => {
    setEditor((prev) => markClean(prev));
  }, []);

  // Dual-key (structureRef, symprec) cached symmetry analysis with async race guard
  const ensureSymmetryAnalysis = useCallback(
    async (reqStructure: StructureState, reqSymprec: number): Promise<SymmetryAnalysisResult> => {
      const cached = symmetryCacheRef.current;
      if (cached && cached.structure === reqStructure && cached.symprec === reqSymprec) {
        if (editorRef.current.current === reqStructure && symprecRef.current === reqSymprec) {
          setSymmetryAnalysis(cached.result);
          setSymmetryResultKey({ structure: reqStructure, symprec: reqSymprec });
          setSymmetryError(null);
        }
        return cached.result;
      }

      const result = await moyoSymmetryEngine.analyze(reqStructure, reqSymprec);
      if (editorRef.current.current === reqStructure && symprecRef.current === reqSymprec) {
        symmetryCacheRef.current = { structure: reqStructure, symprec: reqSymprec, result };
        setSymmetryAnalysis(result);
        setSymmetryResultKey({ structure: reqStructure, symprec: reqSymprec });
        setSymmetryError(null);
      }
      return result;
    },
    [],
  );

  const runSymmetryAnalysis = useCallback(
    async (reqStructure: StructureState, reqSymprec: number) => {
      setIsSymmetryAnalyzing(true);
      setSymmetryError(null);
      try {
        await ensureSymmetryAnalysis(reqStructure, reqSymprec);
      } catch (err) {
        if (editorRef.current.current === reqStructure && symprecRef.current === reqSymprec) {
          setSymmetryError(
            err instanceof Error ? err.message : 'Space group analysis failed.',
          );
        }
      } finally {
        if (editorRef.current.current === reqStructure && symprecRef.current === reqSymprec) {
          setIsSymmetryAnalyzing(false);
        }
      }
    },
    [ensureSymmetryAnalysis],
  );

  const isSymmetryCacheFresh =
    symmetryAnalysis !== null &&
    symmetryResultKey !== null &&
    symmetryResultKey.structure === structure &&
    symmetryResultKey.symprec === symprec;

  // Debounced auto-analysis when Symmetry tab is open and atom count <= 500
  useEffect(() => {
    if (!symmetryTabActive || isSymmetryCacheFresh) return;
    if (structure.atoms.length > SYMMETRY_AUTO_ATOM_LIMIT) {
      return;
    }
    const reqStructure = structure;
    const reqSymprec = symprec;
    const timer = window.setTimeout(() => {
      void runSymmetryAnalysis(reqStructure, reqSymprec);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [symmetryTabActive, isSymmetryCacheFresh, structure, symprec, runSymmetryAnalysis]);

  const handleAnalyzeSymmetryManual = useCallback(() => {
    void runSymmetryAnalysis(editorRef.current.current, symprecRef.current);
  }, [runSymmetryAnalysis]);

  const handleSelectWyckoffOrbit = useCallback((orbit: WyckoffOrbit) => {
    setLastPickedAtom(null);
    setEditor((prev) => setSelectedAtomIds(prev, orbit.atomIds));
  }, []);

  const handleSelectEquivalent = useCallback(async () => {
    if (isSelectingEquivalent) return;
    const reqStructure = editorRef.current.current;
    const reqSymprec = symprecRef.current;
    const seedIds = new Set(editorRef.current.selectedAtomIds);
    if (seedIds.size === 0) return;

    setIsSelectingEquivalent(true);
    setOperationError(null);
    try {
      const analysis = await ensureSymmetryAnalysis(reqStructure, reqSymprec);
      // Discard stale async result if structure or tolerance changed in flight
      if (editorRef.current.current !== reqStructure || symprecRef.current !== reqSymprec) {
        return;
      }
      const eqIds = selectEquivalentSites(reqStructure, analysis, seedIds);
      setEditor((prev) =>
        prev.current === reqStructure ? setSelectedAtomIds(prev, eqIds) : prev,
      );
    } catch (err) {
      if (editorRef.current.current === reqStructure && symprecRef.current === reqSymprec) {
        setOperationError(
          err instanceof Error ? err.message : 'Unable to determine symmetry-equivalent sites.',
        );
      }
    } finally {
      setIsSelectingEquivalent(false);
    }
  }, [isSelectingEquivalent, ensureSymmetryAnalysis]);

  const handleStandardizeCell = useCallback(
    async (mode: 'conventional' | 'primitive') => {
      if (isStandardizing) return;
      const reqStructure = editorRef.current.current;
      const reqSymprec = symprecRef.current;

      setIsStandardizing(true);
      setSymmetryError(null);
      setOperationError(null);
      try {
        const std = await moyoSymmetryEngine.standardize(reqStructure, mode, reqSymprec);
        // Discard stale async result if structure or tolerance changed in flight
        if (editorRef.current.current !== reqStructure || symprecRef.current !== reqSymprec) {
          return;
        }
        const label =
          mode === 'conventional'
            ? 'Standardize to conventional cell'
            : 'Standardize to primitive cell';
        const ok = runEdit(label, (s) => buildStandardizedStructure(s, std, mode));
        if (ok) {
          setLastPickedAtom(null);
          setActiveAxisPreset(null);
          setCameraResetKey((k) => k + 1);
          const atomCount = editorRef.current.current.atoms.length;
          if (atomCount > LARGE_STRUCTURE_ATOM_THRESHOLD) {
            setSettings((prev) => ({ ...prev, showBonds: false, showPolyhedra: false }));
            setInfoNotice(
              `Standardized cell (${atomCount} atoms): bonds and polyhedra disabled automatically for smooth rendering. You can re-enable them in the Display tab.`,
            );
          }
        }
      } catch (err) {
        if (editorRef.current.current === reqStructure && symprecRef.current === reqSymprec) {
          setSymmetryError(
            err instanceof Error ? err.message : 'Cell standardization failed.',
          );
        }
      } finally {
        setIsStandardizing(false);
      }
    },
    [isStandardizing, runEdit],
  );

  const handleCaptureSnapshot = useCallback((options: SnapshotOptions): Promise<Blob> => {
    const handle = viewportRef.current;
    if (!handle) {
      return Promise.reject(new Error('3D viewport is not ready yet.'));
    }
    return handle.captureSnapshot(options);
  }, []);

  // Keyboard shortcuts (ignored when typing in inputs or when modal dialogs are open)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (anyModalOpen || isEditableElement(event.target)) return;

      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (mod && key === 'z' && !event.shiftKey) {
        event.preventDefault();
        handleUndo();
        return;
      }

      if (mod && (key === 'y' || (key === 'z' && event.shiftKey))) {
        event.preventDefault();
        handleRedo();
        return;
      }

      if (
        (event.key === 'Delete' || event.key === 'Backspace') &&
        interactionMode === 'inspect' &&
        editor.selectedAtomIds.size > 0
      ) {
        event.preventDefault();
        handleDeleteSelected();
        return;
      }

      if (event.key === 'Escape') {
        if (disambiguation) {
          setDisambiguation(null);
        } else if (editor.selectedAtomIds.size > 0) {
          setEditor((prev) => clearSelection(prev));
          setLastPickedAtom(null);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    anyModalOpen,
    interactionMode,
    editor.selectedAtomIds.size,
    disambiguation,
    handleUndo,
    handleRedo,
    handleDeleteSelected,
  ]);

  // Full-window Drag & Drop for instant POSCAR / CONTCAR loading
  useEffect(() => {
    const hasFiles = (e: DragEvent): boolean =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragCounterRef.current += 1;
      setWindowDragActive(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) {
        setWindowDragActive(false);
      }
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragCounterRef.current = 0;
      setWindowDragActive(false);
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      void file.text().then((text) => {
        const ok = handleLoadText(text, file.name || 'POSCAR');
        if (ok) setImportOpen(false);
      });
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleLoadText]);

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
    [interactionMode, resolveCandidateAtomId, atomByKey],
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
    [editor.multiSelectMode, interactionMode, commitAtomPick],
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
    [activeAxisPreset],
  );

  const handleResetView = useCallback(() => {
    setActiveAxisPreset(null);
    viewportRef.current?.resetView();
  }, []);

  const handleToggleMode = useCallback((mode: InteractionMode) => {
    setInteractionMode(mode);
    setDisambiguation(null);
  }, []);

  const lastUndoLabel =
    editor.past.length > 0 ? editor.past[editor.past.length - 1]!.actionLabel : null;
  const lastRedoLabel =
    editor.future.length > 0 ? editor.future[editor.future.length - 1]!.actionLabel : null;

  const toolbarSharedProps = {
    structure,
    canUndo: editor.past.length > 0,
    canRedo: editor.future.length > 0,
    canResetToBase: editor.current !== editor.baseState,
    pastCount: editor.past.length,
    futureCount: editor.future.length,
    lastUndoLabel,
    lastRedoLabel,
    isDirty: editor.isDirty,
    multiSelectMode: editor.multiSelectMode,
    onUndo: handleUndo,
    onRedo: handleRedo,
    onResetToBase: handleResetToBase,
    onToggleMultiSelect: () =>
      setEditor((prev) => setMultiSelectMode(prev, !prev.multiSelectMode)),
    onOpenBatchSelect: () => setBatchSelectOpen(true),
    onOpenSupercell: () => setSupercellOpen(true),
    onOpenSlab: () => setSlabOpen(true),
    onOpenAddAtom: handleOpenAddAtom,
    onWrapCoordinates: handleWrapCoordinates,
    onOpenSnapshot: () => setSnapshotOpen(true),
    onOpenExport: () => setExportOpen(true),
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-[#0f172a] dark:text-slate-100">
      {/* Top Toolbar */}
      <header className="z-20 flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-slate-200 bg-white px-2 sm:gap-3 sm:px-3 dark:border-slate-800 dark:bg-slate-900">
        {/* Brand + Active Structure + sourceLabel (diff_m2.md) + Modified badge */}
        <div className="flex min-w-0 items-center gap-2 sm:gap-2.5 shrink-0">
          <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            CellStudio
          </span>
          <span
            aria-hidden="true"
            className="hidden text-slate-300 sm:inline dark:text-slate-700"
          >
            /
          </span>
          <span className="hidden max-w-[140px] truncate font-mono text-xs text-slate-600 sm:inline dark:text-slate-300">
            {formula}
          </span>
          <span
            title={sourceLabel}
            className="hidden max-w-[160px] truncate rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 md:inline dark:bg-slate-800 dark:text-slate-300"
          >
            {sourceLabel}
          </span>
          {editor.isDirty && (
            <span
              data-testid="modified-badge"
              className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300 whitespace-nowrap"
            >
              Modified
            </span>
          )}
        </div>

        {/* Center/Right Compact Controls */}
        <div className="flex items-center gap-1 overflow-x-auto py-1 sm:gap-1.5">
          {/* Import Structure */}
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex h-8 items-center gap-1 rounded-md bg-sky-600 px-2 text-xs font-medium text-white transition-colors hover:bg-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:gap-1.5 sm:px-2.5 whitespace-nowrap shrink-0"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import</span>
          </button>

          {/* Interaction Mode: Inspect / Measure */}
          <div
            role="group"
            aria-label="Interaction mode"
            className="flex items-center rounded-md bg-slate-100 p-0.5 dark:bg-slate-950 shrink-0"
          >
            <button
              type="button"
              aria-pressed={interactionMode === 'inspect'}
              onClick={() => handleToggleMode('inspect')}
              className={`inline-flex h-7 items-center gap-1 rounded px-1.5 text-xs font-medium transition-colors sm:px-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                interactionMode === 'inspect'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <MousePointerClick className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Inspect</span>
            </button>
            <button
              type="button"
              aria-pressed={interactionMode === 'measure'}
              onClick={() => handleToggleMode('measure')}
              className={`inline-flex h-7 items-center gap-1 rounded px-1.5 text-xs font-medium transition-colors sm:px-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                interactionMode === 'measure'
                  ? 'bg-amber-500 text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Ruler className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Measure</span>
            </button>
          </div>

          {/* Projection Toggle: Ortho / Persp */}
          <button
            type="button"
            onClick={() =>
              handleUpdateSettings({
                projection:
                  settings.projection === 'orthographic' ? 'perspective' : 'orthographic',
              })
            }
            aria-label={`Switch projection mode (currently ${settings.projection})`}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:px-2 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <Box className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{settings.projection === 'orthographic' ? 'Ortho' : 'Persp'}</span>
          </button>

          {/* Crystallographic Axis Alignment Presets */}
          <div
            role="group"
            aria-label="Crystallographic axis views"
            className="hidden items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 lg:flex dark:border-slate-800 dark:bg-slate-950 shrink-0"
          >
            {AXIS_BUTTONS.map((axis) => {
              const isPos = activeAxisPreset === `+${axis}`;
              const isNeg = activeAxisPreset === `-${axis}`;
              const isActive = isPos || isNeg;
              const label = isNeg ? `-${axis}` : axis;
              return (
                <button
                  key={axis}
                  type="button"
                  onClick={() => handleAxisClick(axis)}
                  aria-label={`Align view along ${axis} axis`}
                  title={`Align along +${axis} (click again for -${axis})`}
                  className={`h-7 min-w-[28px] rounded px-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                    isActive
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-700 hover:bg-slate-200/80 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* Reset Camera */}
          <button
            type="button"
            onClick={handleResetView}
            aria-label="Reset camera view"
            title="Reset View"
            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden xl:inline">Reset</span>
          </button>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={() =>
              handleUpdateSettings({
                theme: settings.theme === 'dark' ? 'light' : 'dark',
              })
            }
            aria-label={`Switch to ${settings.theme === 'dark' ? 'light' : 'dark'} theme`}
            title={settings.theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {settings.theme === 'dark' ? (
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          {/* Desktop Inspector Toggle */}
          <button
            type="button"
            onClick={() => setDesktopInspectorOpen((prev) => !prev)}
            aria-label={desktopInspectorOpen ? 'Collapse inspector panel' : 'Expand inspector panel'}
            title={desktopInspectorOpen ? 'Hide Inspector' : 'Show Inspector'}
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 md:flex dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {desktopInspectorOpen ? (
              <PanelRightClose className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {/* Desktop Second-Row Editor Toolbar */}
      <EditorToolbar {...toolbarSharedProps} />

      {/* Main Split Workspace */}
      <main className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* 3D Viewport Stage */}
        <div className="relative min-w-0 flex-1">
          <Suspense fallback={<div className="h-full w-full" />}>
            <ViewportCanvas
              ref={viewportRef}
              sceneData={sceneData}
              lattice={structure.lattice}
              structureKey={structureKey}
              cameraResetKey={cameraResetKey}
              theme={settings.theme}
              projection={settings.projection}
              showUnitCell={settings.showUnitCell}
              showSelectiveDynamics={settings.showSelectiveDynamics}
              showPolyhedra={settings.showPolyhedra ?? false}
              polyhedronOpacity={settings.polyhedronOpacity ?? 0.42}
              showPolyhedronEdges={settings.showPolyhedronEdges ?? true}
              latticePlanesData={latticePlanesData}
              latticePlaneRules={latticePlaneRules}
              vectorFieldData={vectorFieldRenderData}
              vectorOverlaySettings={vectorOverlaySettings}
              measurementAtoms={measurementAtoms}
              interactionMode={interactionMode}
              onPick={handleViewportPick}
              consumePendingCameraState={consumePendingCameraState}
            />
          </Suspense>

          {/* Compact Axis Preset Strip for tablet/mobile screens (< lg) */}
          <div
            role="group"
            aria-label="Axis alignment presets"
            className="absolute left-3 top-2.5 z-10 flex items-center gap-0.5 rounded-md border border-slate-300/80 bg-white/92 p-0.5 shadow-sm lg:hidden dark:border-slate-700/90 dark:bg-slate-900/92"
          >
            {AXIS_BUTTONS.map((axis) => {
              const isPos = activeAxisPreset === `+${axis}`;
              const isNeg = activeAxisPreset === `-${axis}`;
              const isActive = isPos || isNeg;
              return (
                <button
                  key={axis}
                  type="button"
                  onClick={() => handleAxisClick(axis)}
                  aria-label={`Align view along ${axis} axis`}
                  className={`h-7 min-w-[28px] rounded px-1.5 font-mono text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-700 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {isNeg ? `-${axis}` : axis}
                </button>
              );
            })}
          </div>

          {/* Parser Warnings, Operation Errors & Info Notices Overlay */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 max-w-xl lg:top-0">
            <div className="mt-11 lg:mt-0">
              <WarningBanner
                warnings={combinedWarnings}
                parseError={parseError}
                onDismissError={() => setParseError(null)}
                operationError={operationError}
                onDismissOperationError={() => setOperationError(null)}
                infoNotice={infoNotice}
                onDismissInfoNotice={() => setInfoNotice(null)}
              />
            </div>
          </div>

          {/* Desktop Floating Selection Bar + Mobile Context-Switched Bottom Editor Bar */}
          <ViewportEditorBars
            {...toolbarSharedProps}
            interactionMode={interactionMode}
            selectedAtomIds={editor.selectedAtomIds}
            isSelectingEquivalent={isSelectingEquivalent}
            onSelectEquivalent={() => void handleSelectEquivalent()}
            onQuickSubstitute={handleQuickSubstitute}
            onInsertMidpoint={handleInsertMidpoint}
            onDeleteSelected={handleDeleteSelected}
            onClearSelection={() => {
              setEditor((prev) => clearSelection(prev));
              setLastPickedAtom(null);
            }}
          />
        </div>

        {/* Responsive Inspector & Display Panel */}
        <InspectorPanel
          structure={structure}
          formula={formula}
          sourceLabel={sourceLabel}
          sceneData={sceneData}
          settings={settings}
          interactionMode={interactionMode}
          selectedAtomIds={editor.selectedAtomIds}
          lastPickedAtom={lastPickedAtom}
          measurementAtoms={measurementAtoms}
          desktopOpen={desktopInspectorOpen}
          symprec={symprec}
          symmetryAnalysis={symmetryAnalysis}
          isSymmetryAnalyzing={isSymmetryAnalyzing}
          isSymmetryOutdated={!isSymmetryCacheFresh}
          isStandardizing={isStandardizing}
          symmetryError={symmetryError}
          vectorField={vectorField}
          renderedVectorCount={vectorFieldRenderData.vectors.length}
          maxVectorMagnitude={vectorFieldRenderData.maxMagnitude}
          xyzVacuumPadding={xyzVacuumPadding}
          onUpdateSettings={handleUpdateSettings}
          onChangeVectorField={setVectorField}
          onSetCustomCutoff={handleSetCustomCutoff}
          onClearCustomCutoffs={handleClearCustomCutoffs}
          onClearMeasurement={() => setMeasurementKeys([])}
          onSubstitute={handleSubstitute}
          onSetPosition={handleSetPosition}
          onBatchShift={handleBatchShift}
          onSetSelectiveDynamics={handleSetSelectiveDynamics}
          onClearSelection={() => {
            setEditor((prev) => clearSelection(prev));
            setLastPickedAtom(null);
          }}
          onChangeSymprec={setSymprec}
          onAnalyzeSymmetry={handleAnalyzeSymmetryManual}
          onSelectWyckoffOrbit={handleSelectWyckoffOrbit}
          onStandardizeCell={(mode) => void handleStandardizeCell(mode)}
          onSymmetryTabActiveChange={setSymmetryTabActive}
        />
      </main>

      {/* Overlapping Atom Raycast Disambiguation Menu */}
      {disambiguation && (
        <HitDisambiguationMenu
          candidates={disambiguation.candidates}
          anchorX={disambiguation.x}
          anchorY={disambiguation.y}
          onSelect={handleDisambiguationSelect}
          onClose={() => setDisambiguation(null)}
        />
      )}

      {/* Import Modal */}
      <ImportModal
        open={importOpen}
        activeSampleId={activeSampleId}
        parseError={parseError}
        xyzVacuumPadding={xyzVacuumPadding}
        onChangeXyzVacuumPadding={setXyzVacuumPadding}
        onClose={() => setImportOpen(false)}
        onLoadText={handleLoadText}
        onSelectSample={handleSelectSample}
      />

      {/* Batch Select Modal (conditionally mounted for clean state reset) */}
      {batchSelectOpen && (
        <BatchSelectModal
          structure={structure}
          currentSelectedIds={editor.selectedAtomIds}
          onApplySelection={(nextIds) => {
            setEditor((prev) => setSelectedAtomIds(prev, nextIds));
            setLastPickedAtom(null);
          }}
          onClose={() => setBatchSelectOpen(false)}
        />
      )}

      {/* Add Atom Modal (conditionally mounted for clean state reset) */}
      {addAtomOpen && (
        <AddAtomModal
          structure={structure}
          selectedAtomIds={editor.selectedAtomIds}
          initialFrac={addAtomInitialFrac}
          onConfirm={handleAddAtomConfirm}
          onClose={() => {
            setAddAtomOpen(false);
            setAddAtomInitialFrac(null);
          }}
        />
      )}

      {/* Supercell Modal (conditionally mounted for clean state reset) */}
      {supercellOpen && (
        <SupercellModal
          structure={structure}
          onConfirm={handleSupercellConfirm}
          onClose={() => setSupercellOpen(false)}
        />
      )}

      {/* Surface Slab Builder Modal (conditionally mounted for clean state reset) */}
      {slabOpen && (
        <SlabBuilderModal
          structure={structure}
          onConfirm={handleSlabConfirm}
          onClose={() => setSlabOpen(false)}
        />
      )}

      {/* Export Structure & Project Modal (conditionally mounted for clean state reset) */}
      {exportOpen && (
        <ExportModal
          structure={structure}
          baseStructure={editor.baseState}
          viewerSettings={settings}
          vectorField={vectorField}
          symprec={symprec}
          sourceLabel={sourceLabel}
          getCameraState={() => viewportRef.current?.getCameraState() ?? null}
          onExportSuccess={handleExportSuccess}
          onClose={() => setExportOpen(false)}
        />
      )}

      {/* Publication Snapshot PNG Export Modal */}
      {snapshotOpen && (
        <SnapshotModal
          sourceLabel={sourceLabel}
          viewportSize={
            viewportRef.current?.getViewportSize() ?? { width: 1280, height: 720 }
          }
          maxRenderSize={viewportRef.current?.getMaxSnapshotSize() ?? 4096}
          hasSelection={editor.selectedAtomIds.size > 0}
          hasMeasurements={measurementAtoms.length > 0}
          onCapture={handleCaptureSnapshot}
          onClose={() => setSnapshotOpen(false)}
        />
      )}

      {/* Unsaved Modifications Discard Confirmation Modal */}
      {pendingLoad && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="discard-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPendingLoad(null);
          }}
        >
          <div className="w-full max-w-md overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
            <div className="flex items-start gap-3 p-5">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-amber-500"
                aria-hidden="true"
              />
              <div className="space-y-1.5">
                <h2 id="discard-confirm-title" className="text-sm font-semibold">
                  Unsaved Modifications
                </h2>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  The current structure has unexported edits. Loading{' '}
                  <strong className="font-mono text-slate-900 dark:text-slate-100">
                    {pendingLoad.label}
                  </strong>{' '}
                  will discard your current edits and Undo history.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setPendingLoad(null)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const toLoad = pendingLoad;
                  setPendingLoad(null);
                  executePendingLoad(toLoad);
                }}
                className="rounded-md bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-500"
              >
                Discard &amp; Load
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Window Drag & Drop Overlay */}
      {windowDragActive && !importOpen && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-6"
        >
          <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-sky-400 bg-slate-900 px-10 py-8 text-center text-slate-100 shadow-2xl">
            <Upload className="h-8 w-8 text-sky-400" aria-hidden="true" />
            <p className="text-base font-semibold">
              Drop POSCAR, CONTCAR, CIF, XYZ, or .cellstudio.json
            </p>
            <p className="text-xs text-slate-300">
              Release to auto-detect and load the structure or project archive immediately
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
