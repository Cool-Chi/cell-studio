import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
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
  type ParseWarning,
  type SelectiveDynamicsFlags,
  type StructureState,
  type Vec3,
} from '../core';
import {
  applyEdit,
  batchShiftAtoms,
  computeSelectionCentroid,
  createEditorState,
  idsToIndices,
  markClean,
  redo,
  resetToBase,
  undo,
  type EditorState,
  type SlabBuildParams,
  type SlabBuildResult,
} from '../editor';
import {
  IoParseError,
  deserializeProjectArchive,
  detectImportFormat,
  parseCif,
  parseXyz,
  type CameraSnapshotState,
  type IoWarning,
  type ProjectArchiveV1,
} from '../io';
import { DEFAULT_SAMPLE_ID, getSampleById, loadSampleStructure } from '../viewer';
import { isZipSignature, type FileSystemDirectoryHandleLike } from '../project';
import { useI18n } from '../i18n';
import {
  INITIAL_INFO_WARNINGS_GATE_STATE,
  reduceInfoWarningsGate,
  type InfoWarningsGateState,
  type ParseErrorState,
} from './warningBannerLogic';
import type { FileSystemEntryLike } from './useProjectWorkspace';

export const LARGE_STRUCTURE_ATOM_THRESHOLD = 2000;

const SUBSCRIPT_DIGITS = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'] as const;

function toSubscript(n: number): string {
  return String(n)
    .split('')
    .map((ch) => SUBSCRIPT_DIGITS[Number(ch)] ?? ch)
    .join('');
}

export function formatChemicalFormula(state: StructureState): string {
  const counts = new Map<string, number>();
  for (const atom of state.atoms) {
    counts.set(atom.element, (counts.get(atom.element) ?? 0) + 1);
  }
  if (counts.size === 0) return 'Empty Cell';
  return Array.from(counts.entries())
    .map(([el, count]) => (count === 1 ? el : `${el}${toSubscript(count)}`))
    .join('');
}

export type PendingLoadAction =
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

export interface UseEditorSessionParams {
  readonly initialEditor?: EditorState;
  readonly disableBeforeUnload?: boolean;
  readonly onWindowDropFile?: (content: string, filename: string) => void;
  readonly onWindowDropRawFiles?: (files: FileList | readonly File[]) => boolean;
  readonly onWindowDropProjectZip?: (file: File) => void;
  readonly onWindowDropDirectoryHandles?: (
    handles: readonly FileSystemDirectoryHandleLike[],
  ) => boolean | void;
  readonly onWindowDropProjectEntries?: (entries: readonly FileSystemEntryLike[]) => void;
  readonly onClearTransientViewport: (options?: {
    readonly resetAxisPreset?: boolean;
    readonly clearLastPicked?: boolean;
  }) => void;
  readonly onNewStructureViewportReset: (
    isLarge: boolean,
    nextStructure?: StructureState,
  ) => void;
  readonly onProjectArchiveViewportRestore: (archive: ProjectArchiveV1) => void;
  readonly onLargeEditViewportGuard: (options: {
    readonly exceedsLimit: boolean;
    readonly disableBonds: boolean;
  }) => void;
  readonly onResetSymmetryForLoad: (nextSymprec?: number) => void;
  readonly onCloseImportModal: () => void;
  readonly onOpenAddAtomWithFrac: (initialFrac: Vec3 | null) => void;
  readonly onParseError: Dispatch<SetStateAction<ParseErrorState | null>>;
  readonly onOperationError: Dispatch<SetStateAction<string | null>>;
  readonly onInfoNotice: Dispatch<SetStateAction<string | null>>;
}

export interface HydrateEditorSessionInput {
  readonly editor: EditorState;
  readonly sourceLabel: string;
  readonly activeSampleId: string | null;
  readonly ioWarnings: readonly IoWarning[];
  readonly cameraState: CameraSnapshotState | null;
  readonly isFreshLoad?: boolean;
}

export function parseImportContent(
  content: string,
  label: string,
  xyzVacuumPadding: number,
): PendingLoadAction {
  const filenameHint = label === 'Pasted Input' ? undefined : label;
  const format = detectImportFormat(content, filenameHint);

  if (format === 'project') {
    const { archive, warnings } = deserializeProjectArchive(content);
    return {
      kind: 'project',
      archive,
      label: archive.sourceLabel || label,
      ioWarnings: warnings,
    };
  }

  if (format === 'cif') {
    const result = parseCif(content);
    return {
      kind: 'structure',
      structure: result.structure,
      label:
        label === 'Pasted Input' && result.metadata?.dataBlockName
          ? `${result.metadata.dataBlockName}.cif`
          : label,
      sampleId: null,
      ioWarnings: result.warnings,
    };
  }

  if (format === 'xyz') {
    const result = parseXyz(content, { vacuumPadding: xyzVacuumPadding });
    return {
      kind: 'structure',
      structure: result.structure,
      label: label === 'Pasted Input' ? 'Pasted XYZ' : label,
      sampleId: null,
      ioWarnings: result.warnings,
    };
  }

  const parsed = parsePoscar(content);
  return {
    kind: 'structure',
    structure: parsed,
    label: label === 'Pasted Input' ? 'Pasted POSCAR' : label,
    sampleId: null,
    ioWarnings: [],
  };
}

export interface UseEditorSessionReturn {
  readonly editor: EditorState;
  readonly setEditor: Dispatch<SetStateAction<EditorState>>;
  readonly editorRef: MutableRefObject<EditorState>;
  readonly structure: StructureState;
  readonly formula: string;
  readonly structureKey: number;
  readonly loadNoticeKey: number;
  readonly infoWarningsEligible: boolean;
  readonly dismissInfoWarnings: () => void;
  readonly cameraResetKey: number;
  readonly bumpCameraResetKey: () => void;
  readonly activeSampleId: string | null;
  readonly sourceLabel: string;
  readonly ioWarnings: readonly IoWarning[];
  readonly combinedWarnings: readonly (ParseWarning | IoWarning)[];
  readonly xyzVacuumPadding: number;
  readonly setXyzVacuumPadding: Dispatch<SetStateAction<number>>;
  readonly pendingLoad: PendingLoadAction | null;
  readonly setPendingLoad: Dispatch<SetStateAction<PendingLoadAction | null>>;
  readonly windowDragActive: boolean;
  readonly resetWindowDragState: () => void;
  readonly lastUndoLabel: string | null;
  readonly lastRedoLabel: string | null;
  readonly consumePendingCameraState: () => CameraSnapshotState | null;
  readonly hydrateEditorSession: (snapshot: HydrateEditorSessionInput) => void;
  readonly parseTextToAction: (content: string, label: string) => PendingLoadAction | null;
  readonly requestLoadAction: (action: PendingLoadAction) => void;
  readonly executePendingLoad: (action: PendingLoadAction) => void;
  readonly handleLoadText: (content: string, label: string) => boolean;
  readonly handleSelectSample: (sampleId: string) => void;
  readonly runEdit: (
    actionLabel: string,
    transform: (s: StructureState) => StructureState,
  ) => boolean;
  readonly handleUndo: () => void;
  readonly handleRedo: () => void;
  readonly handleResetToBase: () => void;
  readonly handleSubstitute: (indices: readonly number[], newElement: string) => void;
  readonly handleQuickSubstitute: (newElement: string) => void;
  readonly handleSetPosition: (
    index: number,
    coord: Vec3,
    mode: 'Direct' | 'Cartesian',
  ) => void;
  readonly handleBatchShift: (
    indices: readonly number[],
    delta: Vec3,
    mode: 'Direct' | 'Cartesian',
  ) => void;
  readonly handleSetSelectiveDynamics: (
    indices: readonly number[],
    flags: SelectiveDynamicsFlags,
  ) => void;
  readonly handleDeleteSelected: () => void;
  readonly handleWrapCoordinates: () => void;
  readonly handleInsertMidpoint: () => void;
  readonly handleAddAtomConfirm: (params: {
    readonly element: string;
    readonly frac: Vec3;
    readonly selectiveDynamics?: SelectiveDynamicsFlags;
  }) => void;
  readonly handleSupercellConfirm: (matrix: Mat3, disableBonds: boolean) => void;
  readonly handleSlabConfirm: (
    result: SlabBuildResult,
    params: SlabBuildParams,
    disableBonds: boolean,
  ) => void;
  readonly handleExportSuccess: () => void;
}

export function useEditorSession({
  initialEditor,
  disableBeforeUnload = false,
  onWindowDropFile,
  onWindowDropRawFiles,
  onWindowDropProjectZip,
  onWindowDropDirectoryHandles,
  onWindowDropProjectEntries,
  onClearTransientViewport,
  onNewStructureViewportReset,
  onProjectArchiveViewportRestore,
  onLargeEditViewportGuard,
  onResetSymmetryForLoad,
  onCloseImportModal,
  onOpenAddAtomWithFrac,
  onParseError,
  onOperationError,
  onInfoNotice,
}: UseEditorSessionParams): UseEditorSessionReturn {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;

  const [editor, setEditor] = useState<EditorState>(
    () => initialEditor ?? createEditorState(loadSampleStructure(DEFAULT_SAMPLE_ID)),
  );
  const [structureKey, setStructureKey] = useState<number>(1);
  const [infoWarningsGate, setInfoWarningsGate] = useState<InfoWarningsGateState>(
    INITIAL_INFO_WARNINGS_GATE_STATE,
  );
  const [cameraResetKey, setCameraResetKey] = useState<number>(1);
  const [activeSampleId, setActiveSampleId] = useState<string | null>(DEFAULT_SAMPLE_ID);
  const [sourceLabel, setSourceLabel] = useState<string>(
    () => getSampleById(DEFAULT_SAMPLE_ID).name,
  );
  const [ioWarnings, setIoWarnings] = useState<readonly IoWarning[]>([]);
  const [xyzVacuumPadding, setXyzVacuumPadding] = useState<number>(5.0);
  const [pendingLoad, setPendingLoad] = useState<PendingLoadAction | null>(null);
  const [windowDragActive, setWindowDragActive] = useState<boolean>(false);

  const dragCounterRef = useRef<number>(0);
  const windowDropSeqRef = useRef<number>(0);
  const pendingCameraStateRef = useRef<CameraSnapshotState | null>(null);
  const xyzVacuumPaddingRef = useRef<number>(xyzVacuumPadding);
  xyzVacuumPaddingRef.current = xyzVacuumPadding;
  const editorRef = useRef<EditorState>(editor);
  editorRef.current = editor;
  const onOperationErrorRef = useRef(onOperationError);
  onOperationErrorRef.current = onOperationError;
  const onWindowDropFileRef = useRef(onWindowDropFile);
  onWindowDropFileRef.current = onWindowDropFile;
  const onWindowDropRawFilesRef = useRef(onWindowDropRawFiles);
  onWindowDropRawFilesRef.current = onWindowDropRawFiles;
  const onWindowDropProjectZipRef = useRef(onWindowDropProjectZip);
  onWindowDropProjectZipRef.current = onWindowDropProjectZip;
  const onWindowDropDirectoryHandlesRef = useRef(onWindowDropDirectoryHandles);
  onWindowDropDirectoryHandlesRef.current = onWindowDropDirectoryHandles;
  const onWindowDropProjectEntriesRef = useRef(onWindowDropProjectEntries);
  onWindowDropProjectEntriesRef.current = onWindowDropProjectEntries;

  const resetWindowDragState = useCallback(() => {
    dragCounterRef.current = 0;
    setWindowDragActive(false);
  }, []);

  const structure = editor.current;
  const formula = useMemo(() => formatChemicalFormula(structure), [structure]);

  const combinedWarnings = useMemo(
    () => [...structure.warnings, ...ioWarnings],
    [structure.warnings, ioWarnings],
  );

  // Warn before leaving page ONLY when editor.isDirty === true (unless workspace tabs own it)
  useEffect(() => {
    if (disableBeforeUnload || !editor.isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [disableBeforeUnload, editor.isDirty]);

  const consumePendingCameraState = useCallback((): CameraSnapshotState | null => {
    const next = pendingCameraStateRef.current;
    pendingCameraStateRef.current = null;
    return next;
  }, []);

  const bumpCameraResetKey = useCallback(() => {
    setCameraResetKey((k) => k + 1);
  }, []);

  const dismissInfoWarnings = useCallback(() => {
    setInfoWarningsGate((prev) => reduceInfoWarningsGate(prev, { type: 'dismiss' }));
  }, []);

  const hydrateEditorSession = useCallback(
    (snapshot: HydrateEditorSessionInput) => {
      windowDropSeqRef.current += 1;
      pendingCameraStateRef.current = snapshot.cameraState;
      editorRef.current = snapshot.editor;
      setEditor(snapshot.editor);
      setSourceLabel(snapshot.sourceLabel);
      setActiveSampleId(snapshot.activeSampleId);
      setIoWarnings(snapshot.ioWarnings);
      setStructureKey((k) => k + 1);
      setInfoWarningsGate((prev) =>
        reduceInfoWarningsGate(prev, {
          type: 'hydrate',
          isFreshLoad: snapshot.isFreshLoad,
        }),
      );
      onParseError(null);
      onOperationError(null);
    },
    [onParseError, onOperationError],
  );

  const commitNewStructure = useCallback(
    (
      next: StructureState,
      label: string,
      sampleId: string | null,
      nextIoWarnings: readonly IoWarning[] = [],
    ) => {
      windowDropSeqRef.current += 1;
      pendingCameraStateRef.current = null;
      const nextEditor = createEditorState(next);
      editorRef.current = nextEditor;
      setEditor(nextEditor);
      setStructureKey((k) => k + 1);
      setInfoWarningsGate((prev) => reduceInfoWarningsGate(prev, { type: 'fresh-load' }));
      setSourceLabel(label);
      setActiveSampleId(sampleId);
      setIoWarnings(nextIoWarnings);
      onClearTransientViewport({ resetAxisPreset: true, clearLastPicked: true });
      onParseError(null);
      onOperationError(null);
      onResetSymmetryForLoad();

      const isLarge = next.atoms.length > LARGE_STRUCTURE_ATOM_THRESHOLD;
      onNewStructureViewportReset(isLarge, next);
      onInfoNotice(
        isLarge
          ? tRef.current('runtime.largeStructureDisabled', { count: next.atoms.length })
          : null,
      );
    },
    [
      onClearTransientViewport,
      onParseError,
      onOperationError,
      onResetSymmetryForLoad,
      onNewStructureViewportReset,
      onInfoNotice,
    ],
  );

  const commitProjectArchive = useCallback(
    (
      archive: ProjectArchiveV1,
      fallbackLabel: string,
      nextIoWarnings: readonly IoWarning[] = [],
    ) => {
      windowDropSeqRef.current += 1;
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
      setInfoWarningsGate((prev) => reduceInfoWarningsGate(prev, { type: 'fresh-load' }));
      setSourceLabel(archive.sourceLabel || fallbackLabel);
      setActiveSampleId(null);
      setIoWarnings(nextIoWarnings);
      onClearTransientViewport({ resetAxisPreset: true, clearLastPicked: true });
      onParseError(null);
      onOperationError(null);
      onResetSymmetryForLoad(archive.symmetry.symprec);
      onProjectArchiveViewportRestore(archive);
      const projectLabel = archive.sourceLabel || fallbackLabel;
      onInfoNotice(
        archive.cameraState
          ? tRef.current('runtime.restoredProjectWithCamera', { name: projectLabel })
          : tRef.current('runtime.restoredProject', { name: projectLabel }),
      );
    },
    [
      onClearTransientViewport,
      onParseError,
      onOperationError,
      onResetSymmetryForLoad,
      onProjectArchiveViewportRestore,
      onInfoNotice,
    ],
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

  const parseTextToAction = useCallback(
    (content: string, label: string): PendingLoadAction | null => {
      const filenameHint = label === 'Pasted Input' ? undefined : label;
      const format = detectImportFormat(content, filenameHint);

      try {
        const action = parseImportContent(content, label, xyzVacuumPaddingRef.current);
        onParseError(null);
        return action;
      } catch (err) {
        if (err instanceof IoParseError) {
          onParseError({
            message: err.message,
            lineNumber: err.lineNumber,
            format: err.format,
          });
        } else if (err instanceof PoscarParseError) {
          onParseError({
            message: err.message,
            lineNumber: err.lineNumber,
            format: 'poscar',
          });
        } else {
          onParseError({
            message:
              err instanceof Error
                ? err.message
                : tRef.current('runtime.parseStructureFallback'),
            format,
          });
        }
        return null;
      }
    },
    [onParseError],
  );

  const handleLoadText = useCallback(
    (content: string, label: string): boolean => {
      const action = parseTextToAction(content, label);
      if (!action) return false;
      requestLoadAction(action);
      return true;
    },
    [parseTextToAction, requestLoadAction],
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
        onOperationError(null);
        if (next !== prev) {
          editorRef.current = next;
          setEditor(next);
          onClearTransientViewport();
          return true;
        }
        return false;
      } catch (err) {
        const message =
          err instanceof StructureOperationError || err instanceof Error
            ? err.message
            : tRef.current('runtime.editOperationFailed');
        onOperationError(message);
        return false;
      }
    },
    [onOperationError, onClearTransientViewport],
  );

  const handleUndo = useCallback(() => {
    const prev = editorRef.current;
    const next = undo(prev);
    if (next !== prev) {
      editorRef.current = next;
      setEditor(next);
      onClearTransientViewport({ clearLastPicked: true });
      onOperationError(null);
    }
  }, [onClearTransientViewport, onOperationError]);

  const handleRedo = useCallback(() => {
    const prev = editorRef.current;
    const next = redo(prev);
    if (next !== prev) {
      editorRef.current = next;
      setEditor(next);
      onClearTransientViewport({ clearLastPicked: true });
      onOperationError(null);
    }
  }, [onClearTransientViewport, onOperationError]);

  const handleResetToBase = useCallback(() => {
    const prev = editorRef.current;
    const next = resetToBase(prev);
    if (next !== prev) {
      editorRef.current = next;
      setEditor(next);
      onClearTransientViewport({ clearLastPicked: true });
      onOperationError(null);
    }
  }, [onClearTransientViewport, onOperationError]);

  const handleSubstitute = useCallback(
    (indices: readonly number[], newElement: string) => {
      if (indices.length === 0) return;
      const label =
        indices.length === 1
          ? tRef.current('history.substituteOne', {
              index: indices[0]! + 1,
              element: newElement,
            })
          : tRef.current('history.substituteMany', {
              count: indices.length,
              element: newElement,
            });
      runEdit(label, (s) => substituteAtoms(s, indices, newElement));
    },
    [runEdit],
  );

  const handleQuickSubstitute = useCallback(
    (newElement: string) => {
      const indices = idsToIndices(editorRef.current.current, editorRef.current.selectedAtomIds);
      handleSubstitute(indices, newElement);
    },
    [handleSubstitute],
  );

  const handleSetPosition = useCallback(
    (index: number, coord: Vec3, mode: 'Direct' | 'Cartesian') => {
      runEdit(tRef.current('history.moveAtom', { index: index + 1 }), (s) =>
        setAtomPosition(s, index, coord, mode),
      );
    },
    [runEdit],
  );

  const handleBatchShift = useCallback(
    (indices: readonly number[], delta: Vec3, mode: 'Direct' | 'Cartesian') => {
      if (indices.length === 0) return;
      runEdit(tRef.current('history.shiftAtoms', { count: indices.length }), (s) =>
        batchShiftAtoms(s, indices, delta, mode),
      );
    },
    [runEdit],
  );

  const handleSetSelectiveDynamics = useCallback(
    (indices: readonly number[], flags: SelectiveDynamicsFlags) => {
      if (indices.length === 0) return;
      const code = `${flags.x ? 'T' : 'F'}${flags.y ? 'T' : 'F'}${flags.z ? 'T' : 'F'}`;
      runEdit(
        tRef.current('history.setSelectiveDynamics', { code, count: indices.length }),
        (s) => setSelectiveDynamics(s, indices, flags),
      );
    },
    [runEdit],
  );

  const handleDeleteSelected = useCallback(() => {
    const current = editorRef.current.current;
    const indices = idsToIndices(current, editorRef.current.selectedAtomIds);
    if (indices.length === 0) return;
    if (indices.length >= current.atoms.length) {
      onOperationError(tRef.current('runtime.cannotDeleteAllAtoms'));
      return;
    }
    const label =
      indices.length === 1
        ? tRef.current('history.deleteOne', { index: indices[0]! + 1 })
        : tRef.current('history.deleteMany', { count: indices.length });
    const ok = runEdit(label, (s) => deleteAtoms(s, indices));
    if (ok) {
      onClearTransientViewport({ clearLastPicked: true });
    }
  }, [onOperationError, runEdit, onClearTransientViewport]);

  const handleWrapCoordinates = useCallback(() => {
    runEdit(tRef.current('history.wrapCoordinates'), (s) => wrapCoordinates(s));
  }, [runEdit]);

  const handleInsertMidpoint = useCallback(() => {
    const current = editorRef.current.current;
    const indices = idsToIndices(current, editorRef.current.selectedAtomIds);
    const centroid = computeSelectionCentroid(current, indices);
    onOpenAddAtomWithFrac(centroid ? centroid.frac : null);
  }, [onOpenAddAtomWithFrac]);

  const handleAddAtomConfirm = useCallback(
    (params: {
      readonly element: string;
      readonly frac: Vec3;
      readonly selectiveDynamics?: SelectiveDynamicsFlags;
    }) => {
      runEdit(tRef.current('history.addAtom', { element: params.element }), (s) =>
        addAtom(s, params),
      );
    },
    [runEdit],
  );

  const handleSupercellConfirm = useCallback(
    (matrix: Mat3, disableBonds: boolean) => {
      const ok = runEdit(tRef.current('history.generateSupercell'), (s) =>
        makeSupercell(s, matrix),
      );
      if (ok) {
        onClearTransientViewport({ resetAxisPreset: true, clearLastPicked: true });
        setCameraResetKey((k) => k + 1);
        const atomCount = editorRef.current.current.atoms.length;
        const exceedsLimit = atomCount > LARGE_STRUCTURE_ATOM_THRESHOLD;
        onLargeEditViewportGuard({ exceedsLimit, disableBonds });
        if (exceedsLimit) {
          onInfoNotice(tRef.current('runtime.largeSupercellDisabled', { count: atomCount }));
        } else if (disableBonds) {
          onInfoNotice(tRef.current('runtime.supercellBondsDisabled'));
        }
      }
    },
    [runEdit, onClearTransientViewport, onLargeEditViewportGuard, onInfoNotice],
  );

  const handleSlabConfirm = useCallback(
    (result: SlabBuildResult, params: SlabBuildParams, disableBonds: boolean) => {
      const [h, k, l] = params.hkl;
      const hklLabel =
        h >= 0 && k >= 0 && l >= 0 && h <= 9 && k <= 9 && l <= 9
          ? `(${h}${k}${l})`
          : `(${h},${k},${l})`;
      const ok = runEdit(tRef.current('history.buildSlab', { hkl: hklLabel }), () => result.structure);
      if (ok) {
        onClearTransientViewport({ resetAxisPreset: true, clearLastPicked: true });
        setCameraResetKey((k) => k + 1);
        const atomCount = editorRef.current.current.atoms.length;
        const exceedsLimit = atomCount > LARGE_STRUCTURE_ATOM_THRESHOLD;
        onLargeEditViewportGuard({ exceedsLimit, disableBonds });
        if (exceedsLimit) {
          onInfoNotice(tRef.current('runtime.largeSlabDisabled', { count: atomCount }));
        } else if (disableBonds) {
          onInfoNotice(tRef.current('runtime.slabBondsDisabled'));
        }
      }
    },
    [runEdit, onClearTransientViewport, onLargeEditViewportGuard, onInfoNotice],
  );

  const handleExportSuccess = useCallback(() => {
    const next = markClean(editorRef.current);
    editorRef.current = next;
    setEditor(next);
  }, []);

  // Full-window Drag & Drop for instant POSCAR / CONTCAR / CIF / XYZ / .cellstudio.json loading
  useEffect(() => {
    const hasFiles = (e: DragEvent): boolean =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const resetDrag = () => {
      dragCounterRef.current = 0;
      setWindowDragActive(false);
    };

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
      if (
        e.relatedTarget === null ||
        (e.clientX <= 0 && e.clientY <= 0) ||
        e.clientX >= window.innerWidth ||
        e.clientY >= window.innerHeight
      ) {
        resetDrag();
        return;
      }
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) {
        setWindowDragActive(false);
      }
    };
    // Capture-phase drop reset guarantees overlay clears even when a child dropzone calls stopPropagation()
    const onDropCapture = () => {
      resetDrag();
    };
    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        resetDrag();
      }
    };
    const onDrop = (e: DragEvent) => {
      resetDrag();
      if (e.defaultPrevented || !hasFiles(e)) return;
      e.preventDefault();

      // Synchronously snapshot DataTransfer items/files before the browser clears DataTransfer after this tick (ADR-043)
      const items = e.dataTransfer?.items;
      const handlePromises: Promise<unknown>[] = [];
      const entries: FileSystemEntryLike[] = [];
      if (items) {
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i] as DataTransferItem & {
            getAsFileSystemHandle?: () => Promise<unknown>;
            webkitGetAsEntry?: () => FileSystemEntryLike | null;
          };
          if (
            onWindowDropDirectoryHandlesRef.current &&
            typeof item?.getAsFileSystemHandle === 'function'
          ) {
            try {
              handlePromises.push(item.getAsFileSystemHandle().catch(() => null));
            } catch {
              // Ignore unsupported item handle extraction
            }
          }
          const entry =
            typeof item?.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
          if (entry) {
            entries.push(entry);
          }
        }
      }

      const filesSnapshot = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];

      if (handlePromises.length === 0) {
        if (onWindowDropProjectEntriesRef.current && entries.some((entry) => entry.isDirectory)) {
          windowDropSeqRef.current += 1;
          onWindowDropProjectEntriesRef.current(entries);
          return;
        }
        if (filesSnapshot.length === 0) return;
      }

      const dropSeq = ++windowDropSeqRef.current;

      void (async () => {
        try {
          if (handlePromises.length > 0 && onWindowDropDirectoryHandlesRef.current) {
            const resolvedHandles = await Promise.all(handlePromises);
            if (dropSeq !== windowDropSeqRef.current) return;
            const directoryHandles = resolvedHandles.filter(
              (h): h is FileSystemDirectoryHandleLike =>
                Boolean(
                  h &&
                    typeof h === 'object' &&
                    (h as { readonly kind?: unknown }).kind === 'directory',
                ),
            );
            if (directoryHandles.length > 0) {
              const handled = onWindowDropDirectoryHandlesRef.current(directoryHandles);
              if (handled !== false) {
                return;
              }
            }
          }

          if (
            onWindowDropProjectEntriesRef.current &&
            entries.some((entry) => entry.isDirectory)
          ) {
            onWindowDropProjectEntriesRef.current(entries);
            return;
          }

          const file = filesSnapshot[0];
          if (!file) return;

          const isZip =
            Boolean(onWindowDropProjectZipRef.current) &&
            (file.name.toLowerCase().endsWith('.zip') || (await isZipSignature(file)));
          if (dropSeq !== windowDropSeqRef.current) return;

          if (isZip && onWindowDropProjectZipRef.current) {
            onWindowDropProjectZipRef.current(file);
            return;
          }

          if (
            onWindowDropRawFilesRef.current &&
            onWindowDropRawFilesRef.current(filesSnapshot)
          ) {
            return;
          }

          const text = await file.text();
          if (dropSeq !== windowDropSeqRef.current) return;

          const filename = file.name || 'POSCAR';
          if (onWindowDropFileRef.current) {
            onWindowDropFileRef.current(text, filename);
            return;
          }
          const ok = handleLoadText(text, filename);
          if (ok) onCloseImportModal();
        } catch (err) {
          if (dropSeq !== windowDropSeqRef.current) return;
          const fallbackName = filesSnapshot[0]?.name || 'POSCAR';
          onOperationErrorRef.current(
            err instanceof Error && err.message
              ? err.message
              : tRef.current('runtime.projectReadFileFailed', { name: fallbackName }),
          );
        }
      })();
    };

    window.addEventListener('dragenter', onDragEnter, true);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave, true);
    window.addEventListener('drop', onDropCapture, true);
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragend', resetDrag, true);
    window.addEventListener('blur', resetDrag);
    window.addEventListener('keydown', onKeyDownCapture, true);
    return () => {
      windowDropSeqRef.current += 1;
      window.removeEventListener('dragenter', onDragEnter, true);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave, true);
      window.removeEventListener('drop', onDropCapture, true);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragend', resetDrag, true);
      window.removeEventListener('blur', resetDrag);
      window.removeEventListener('keydown', onKeyDownCapture, true);
    };
  }, [handleLoadText, onCloseImportModal]);

  const lastUndoLabel =
    editor.past.length > 0 ? editor.past[editor.past.length - 1]!.actionLabel : null;
  const lastRedoLabel =
    editor.future.length > 0 ? editor.future[editor.future.length - 1]!.actionLabel : null;

  return useMemo(
    () => ({
      editor,
      setEditor,
      editorRef,
      structure,
      formula,
      structureKey,
      loadNoticeKey: infoWarningsGate.loadNoticeKey,
      infoWarningsEligible: infoWarningsGate.eligible,
      dismissInfoWarnings,
      cameraResetKey,
      bumpCameraResetKey,
      activeSampleId,
      sourceLabel,
      ioWarnings,
      combinedWarnings,
      xyzVacuumPadding,
      setXyzVacuumPadding,
      pendingLoad,
      setPendingLoad,
      windowDragActive,
      resetWindowDragState,
      lastUndoLabel,
      lastRedoLabel,
      consumePendingCameraState,
      hydrateEditorSession,
      parseTextToAction,
      requestLoadAction,
      executePendingLoad,
      handleLoadText,
      handleSelectSample,
      runEdit,
      handleUndo,
      handleRedo,
      handleResetToBase,
      handleSubstitute,
      handleQuickSubstitute,
      handleSetPosition,
      handleBatchShift,
      handleSetSelectiveDynamics,
      handleDeleteSelected,
      handleWrapCoordinates,
      handleInsertMidpoint,
      handleAddAtomConfirm,
      handleSupercellConfirm,
      handleSlabConfirm,
      handleExportSuccess,
    }),
    [
      editor,
      structure,
      formula,
      structureKey,
      infoWarningsGate.loadNoticeKey,
      infoWarningsGate.eligible,
      dismissInfoWarnings,
      cameraResetKey,
      bumpCameraResetKey,
      activeSampleId,
      sourceLabel,
      ioWarnings,
      combinedWarnings,
      xyzVacuumPadding,
      pendingLoad,
      windowDragActive,
      resetWindowDragState,
      lastUndoLabel,
      lastRedoLabel,
      consumePendingCameraState,
      hydrateEditorSession,
      parseTextToAction,
      requestLoadAction,
      executePendingLoad,
      handleLoadText,
      handleSelectSample,
      runEdit,
      handleUndo,
      handleRedo,
      handleResetToBase,
      handleSubstitute,
      handleQuickSubstitute,
      handleSetPosition,
      handleBatchShift,
      handleSetSelectiveDynamics,
      handleDeleteSelected,
      handleWrapCoordinates,
      handleInsertMidpoint,
      handleAddAtomConfirm,
      handleSupercellConfirm,
      handleSlabConfirm,
      handleExportSuccess,
    ],
  );
}
