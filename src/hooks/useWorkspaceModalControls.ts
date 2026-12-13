import { useCallback, useMemo, useState } from 'react';
import type { Vec3 } from '../core';
import type { ProjectFileEntry } from '../project';
import type { PendingRemoveProjectInfo } from './project/projectWorkspaceSessions';
import type { ImportTarget } from './useWorkspaceTabs';

export type WorkspaceBatchAnalysisSource = 'open-tabs' | 'project-nodes';

export function useWorkspaceModalControls() {
  const [importOpen, setImportOpen] = useState<boolean>(false);
  const [importTarget, setImportTarget] = useState<ImportTarget>('replace');
  const [batchSelectOpen, setBatchSelectOpen] = useState<boolean>(false);
  const [addAtomOpen, setAddAtomOpen] = useState<boolean>(false);
  const [addAtomInitialFrac, setAddAtomInitialFrac] = useState<Vec3 | null>(null);
  const [supercellOpen, setSupercellOpen] = useState<boolean>(false);
  const [slabOpen, setSlabOpen] = useState<boolean>(false);
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [snapshotOpen, setSnapshotOpen] = useState<boolean>(false);
  const [electronicExportOpen, setElectronicExportOpen] = useState<boolean>(false);
  const [batchAnalysisOpen, setBatchAnalysisOpen] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const [fileViewerTarget, setFileViewerTarget] = useState<ProjectFileEntry | null>(null);
  const [batchAnalysisSource, setBatchAnalysisSource] =
    useState<WorkspaceBatchAnalysisSource>('open-tabs');
  const [pendingUpdateConfirm, setPendingUpdateConfirm] = useState<boolean>(false);
  const [pendingRemoveProject, setPendingRemoveProject] =
    useState<PendingRemoveProjectInfo | null>(null);

  const openImportReplace = useCallback(() => {
    setImportTarget('replace');
    setImportOpen(true);
  }, []);

  const openImportWithTarget = useCallback((target: ImportTarget) => {
    setImportTarget(target);
    setImportOpen(true);
  }, []);

  const closeImport = useCallback(() => setImportOpen(false), []);

  const openBatchSelect = useCallback(() => setBatchSelectOpen(true), []);
  const closeBatchSelect = useCallback(() => setBatchSelectOpen(false), []);

  const openAddAtom = useCallback(() => {
    setAddAtomInitialFrac(null);
    setAddAtomOpen(true);
  }, []);

  const openAddAtomWithFrac = useCallback((initialFrac: Vec3 | null) => {
    setAddAtomInitialFrac(initialFrac);
    setAddAtomOpen(true);
  }, []);

  const closeAddAtom = useCallback(() => {
    setAddAtomOpen(false);
    setAddAtomInitialFrac(null);
  }, []);

  const openSupercell = useCallback(() => setSupercellOpen(true), []);
  const closeSupercell = useCallback(() => setSupercellOpen(false), []);

  const openSlab = useCallback(() => setSlabOpen(true), []);
  const closeSlab = useCallback(() => setSlabOpen(false), []);

  const openExport = useCallback(() => setExportOpen(true), []);
  const closeExport = useCallback(() => setExportOpen(false), []);

  const openSnapshot = useCallback(() => setSnapshotOpen(true), []);
  const closeSnapshot = useCallback(() => setSnapshotOpen(false), []);

  const openElectronicExport = useCallback(() => setElectronicExportOpen(true), []);
  const closeElectronicExport = useCallback(() => setElectronicExportOpen(false), []);

  const openBatchAnalysis = useCallback((source: WorkspaceBatchAnalysisSource) => {
    setBatchAnalysisSource(source);
    setBatchAnalysisOpen(true);
  }, []);
  const closeBatchAnalysis = useCallback(() => setBatchAnalysisOpen(false), []);

  const openShortcuts = useCallback(() => setShortcutsOpen(true), []);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);

  const openFileViewer = useCallback((fileEntry: ProjectFileEntry) => {
    setFileViewerTarget(fileEntry);
  }, []);
  const closeFileViewer = useCallback(() => setFileViewerTarget(null), []);

  const openPendingUpdateConfirm = useCallback(() => setPendingUpdateConfirm(true), []);
  const closePendingUpdateConfirm = useCallback(() => setPendingUpdateConfirm(false), []);

  const openPendingRemoveProject = useCallback((info: PendingRemoveProjectInfo) => {
    setPendingRemoveProject(info);
  }, []);
  const closePendingRemoveProject = useCallback(() => {
    setPendingRemoveProject(null);
  }, []);

  const hasAnyPrimaryModalOpen =
    importOpen ||
    batchSelectOpen ||
    addAtomOpen ||
    supercellOpen ||
    slabOpen ||
    exportOpen ||
    snapshotOpen ||
    electronicExportOpen ||
    batchAnalysisOpen ||
    shortcutsOpen ||
    fileViewerTarget !== null;

  return useMemo(
    () => ({
      importOpen,
      importTarget,
      setImportTarget,
      batchSelectOpen,
      addAtomOpen,
      addAtomInitialFrac,
      supercellOpen,
      slabOpen,
      exportOpen,
      snapshotOpen,
      electronicExportOpen,
      batchAnalysisOpen,
      batchAnalysisSource,
      shortcutsOpen,
      fileViewerTarget,
      pendingUpdateConfirm,
      pendingRemoveProject,
      hasAnyPrimaryModalOpen,
      openImportReplace,
      openImportWithTarget,
      closeImport,
      openBatchSelect,
      closeBatchSelect,
      openAddAtom,
      openAddAtomWithFrac,
      closeAddAtom,
      openSupercell,
      closeSupercell,
      openSlab,
      closeSlab,
      openExport,
      closeExport,
      openSnapshot,
      closeSnapshot,
      openElectronicExport,
      closeElectronicExport,
      openBatchAnalysis,
      closeBatchAnalysis,
      openShortcuts,
      closeShortcuts,
      openFileViewer,
      closeFileViewer,
      openPendingUpdateConfirm,
      closePendingUpdateConfirm,
      openPendingRemoveProject,
      closePendingRemoveProject,
    }),
    [
      importOpen,
      importTarget,
      batchSelectOpen,
      addAtomOpen,
      addAtomInitialFrac,
      supercellOpen,
      slabOpen,
      exportOpen,
      snapshotOpen,
      electronicExportOpen,
      batchAnalysisOpen,
      batchAnalysisSource,
      shortcutsOpen,
      fileViewerTarget,
      pendingUpdateConfirm,
      pendingRemoveProject,
      hasAnyPrimaryModalOpen,
      openImportReplace,
      openImportWithTarget,
      closeImport,
      openBatchSelect,
      closeBatchSelect,
      openAddAtom,
      openAddAtomWithFrac,
      closeAddAtom,
      openSupercell,
      closeSupercell,
      openSlab,
      closeSlab,
      openExport,
      closeExport,
      openSnapshot,
      closeSnapshot,
      openElectronicExport,
      closeElectronicExport,
      openBatchAnalysis,
      closeBatchAnalysis,
      openShortcuts,
      closeShortcuts,
      openFileViewer,
      closeFileViewer,
      openPendingUpdateConfirm,
      closePendingUpdateConfirm,
      openPendingRemoveProject,
      closePendingRemoveProject,
    ],
  );
}

export type WorkspaceModalControls = ReturnType<typeof useWorkspaceModalControls>;
