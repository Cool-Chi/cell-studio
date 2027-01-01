import { Suspense, lazy, memo, useCallback, useMemo, useRef, type RefObject } from 'react';
import { AlertTriangle } from 'lucide-react';
import { setSelectedAtomIds } from '../editor';
import type { SnapshotOptions } from '../renderer';
import { hasAnyHighlightAnnotations } from '../viewer';
import type {
  FileSystemDirectoryHandleLike,
  FileSystemFileHandleLike,
  ProjectFileEntry,
  ProjectTreeNode,
} from '../project';
import {
  MAX_WORKSPACE_TABS,
  type BuiltInProjectDemoId,
  type FolderImportInput,
  type LoadBuiltInDemoOptions,
  type PendingCloseTabInfo,
  type PendingLoadAction,
  type PendingRemoveProjectInfo,
  type UseAppVersionCheckResult,
  type UseEditorSessionReturn,
  type UseElectronicWorkspaceReturn,
  type UseProjectWorkspaceReturn,
  type UseStructureAnalysisReturn,
  type UseSymmetryStateReturn,
  type UseViewportSettingsReturn,
  type UseWorkspaceTabsReturn,
} from '../hooks';
import type { WorkspaceModalControls } from '../hooks/useWorkspaceModalControls';
import { useI18n } from '../i18n';
import { useExitPresence, useReducedMotion } from '../motion';
import { ErrorBoundary } from './ErrorBoundary';
import type { ViewportCanvasHandle } from './ViewportCanvas';
import type { ParseErrorState } from './WarningBanner';
import { Button, ModalShell } from './ui';

const ImportModal = lazy(() =>
  import('./ImportModal').then((m) => ({ default: m.ImportModal })),
);
const BatchSelectModal = lazy(() =>
  import('./BatchSelectModal').then((m) => ({ default: m.BatchSelectModal })),
);
const AddAtomModal = lazy(() =>
  import('./AddAtomModal').then((m) => ({ default: m.AddAtomModal })),
);
const SupercellModal = lazy(() =>
  import('./SupercellModal').then((m) => ({ default: m.SupercellModal })),
);
const SlabBuilderModal = lazy(() =>
  import('./SlabBuilderModal').then((m) => ({ default: m.SlabBuilderModal })),
);
const ExportModal = lazy(() =>
  import('./ExportModal').then((m) => ({ default: m.ExportModal })),
);
const SnapshotModal = lazy(() =>
  import('./SnapshotModal').then((m) => ({ default: m.SnapshotModal })),
);
const ElectronicExportModal = lazy(() =>
  import('./electronic/ElectronicExportModal').then((m) => ({
    default: m.ElectronicExportModal,
  })),
);
const BatchAnalysisModal = lazy(() =>
  import('./BatchAnalysisModal').then((m) => ({ default: m.BatchAnalysisModal })),
);
const ShortcutsModal = lazy(() =>
  import('./ShortcutsModal').then((m) => ({ default: m.ShortcutsModal })),
);
const ProjectFileViewerModal = lazy(() =>
  import('./ProjectFileViewerModal').then((m) => ({
    default: m.ProjectFileViewerModal,
  })),
);
const UnfoldingKpointsModal = lazy(() =>
  import('./UnfoldingKpointsModal').then((m) => ({
    default: m.UnfoldingKpointsModal,
  })),
);

export interface WorkspaceModalProjectHandlers {
  readonly handleImportProjectZip: (file: File) => Promise<boolean>;
  readonly handleImportProjectFolder: (input: FolderImportInput) => Promise<boolean>;
  readonly handlePickProjectDirectoryHandle: () => Promise<boolean>;
  readonly handlePickProjectZipHandle: () => Promise<boolean>;
  readonly handleImportProjectDirectoryHandle: (
    dirHandle: FileSystemDirectoryHandleLike,
  ) => Promise<boolean>;
  readonly handleImportProjectZipHandle: (
    fileHandle: FileSystemFileHandleLike,
  ) => Promise<boolean>;
  readonly handleOpenProjectNode: (
    node: ProjectTreeNode,
    overrideFilePath?: string,
  ) => Promise<void>;
  readonly handleReconnectHandle: () => Promise<boolean>;
  readonly handleOpenStructureFileEntry: (
    fileEntry: ProjectFileEntry,
  ) => Promise<boolean>;
  readonly handleConfirmRemoveProject: () => void;
  readonly handleCancelRemoveProject: () => void;
  readonly loadBuiltInProjectDemo: (
    demoId?: BuiltInProjectDemoId | string,
    options?: LoadBuiltInDemoOptions,
  ) => Promise<boolean>;
}

export interface WorkspaceModalsHostProps {
  readonly modals: WorkspaceModalControls;
  readonly onConfirmDiscardAndUpdate: () => void;
  readonly onRequestApplyUpdate: () => void;
  readonly parseError: ParseErrorState | null;
  readonly activeTreeNodeId: string | null;
  readonly viewportRef: RefObject<ViewportCanvasHandle | null>;
  readonly onCaptureSnapshot: (options: SnapshotOptions) => Promise<Blob>;
  readonly editorSession: UseEditorSessionReturn;
  readonly viewportState: UseViewportSettingsReturn;
  readonly symmetryState: UseSymmetryStateReturn;
  readonly analysisState: UseStructureAnalysisReturn;
  readonly workspaceTabs: UseWorkspaceTabsReturn;
  readonly projectWorkspace: UseProjectWorkspaceReturn;
  readonly electronicWorkspace: UseElectronicWorkspaceReturn;
  readonly appVersion: UseAppVersionCheckResult;
  readonly projectHandlers: WorkspaceModalProjectHandlers;
}

export const WorkspaceModalsHost = memo(function WorkspaceModalsHost({
  modals,
  onConfirmDiscardAndUpdate,
  onRequestApplyUpdate,
  parseError,
  activeTreeNodeId,
  viewportRef,
  onCaptureSnapshot,
  editorSession,
  viewportState,
  symmetryState,
  analysisState,
  workspaceTabs,
  projectWorkspace,
  electronicWorkspace,
  appVersion,
  projectHandlers,
}: WorkspaceModalsHostProps) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const exitDurationMs = reducedMotion ? 0 : 150;

  const {
    importOpen,
    importTarget,
    setImportTarget: onChangeImportTarget,
    closeImport: onCloseImport,
    batchSelectOpen,
    closeBatchSelect: onCloseBatchSelect,
    addAtomOpen,
    addAtomInitialFrac,
    closeAddAtom: onCloseAddAtom,
    supercellOpen,
    closeSupercell: onCloseSupercell,
    slabOpen,
    closeSlab: onCloseSlab,
    exportOpen,
    closeExport: onCloseExport,
    snapshotOpen,
    closeSnapshot: onCloseSnapshot,
    electronicExportOpen,
    closeElectronicExport: onCloseElectronicExport,
    batchAnalysisOpen,
    batchAnalysisSource,
    closeBatchAnalysis: onCloseBatchAnalysis,
    shortcutsOpen,
    closeShortcuts: onCloseShortcuts,
    fileViewerTarget,
    closeFileViewer: onCloseFileViewer,
    unfoldingKpointsModalOpen,
    unfoldingKpointsInitialMatrix,
    openUnfoldingKpointsModal,
    closeUnfoldingKpointsModal: onCloseUnfoldingKpointsModal,
    pendingUpdateConfirm,
    closePendingUpdateConfirm: onCancelPendingUpdate,
    pendingRemoveProject,
  } = modals;

  // Preserve lazily mounted modals for 150ms exit transitions while keeping closed chunks unloaded
  const importPresent = useExitPresence(importOpen, exitDurationMs);
  const batchSelectPresent = useExitPresence(batchSelectOpen, exitDurationMs);
  const addAtomPresent = useExitPresence(addAtomOpen, exitDurationMs);
  const supercellPresent = useExitPresence(supercellOpen, exitDurationMs);
  const slabPresent = useExitPresence(slabOpen, exitDurationMs);
  const exportPresent = useExitPresence(exportOpen, exitDurationMs);
  const snapshotPresent = useExitPresence(snapshotOpen, exitDurationMs);
  const electronicExportPresent = useExitPresence(electronicExportOpen, exitDurationMs);
  const unfoldingKpointsPresent = useExitPresence(unfoldingKpointsModalOpen, exitDurationMs);
  const batchAnalysisPresent = useExitPresence(batchAnalysisOpen, exitDurationMs);
  const shortcutsPresent = useExitPresence(shortcutsOpen, exitDurationMs);
  const fileViewerOpen = fileViewerTarget !== null;
  const fileViewerPresent = useExitPresence(fileViewerOpen, exitDurationMs);

  const { pendingLoad, setPendingLoad, executePendingLoad, setEditor } = editorSession;
  const { setLastPickedAtom } = viewportState;
  const { pendingCloseTab, handleCancelCloseTab, handleConfirmCloseTab } = workspaceTabs;
  const { handleOpenProjectNode } = projectHandlers;

  const lastFileViewerTargetRef = useRef<ProjectFileEntry | null>(fileViewerTarget);
  if (fileViewerTarget !== null) {
    lastFileViewerTargetRef.current = fileViewerTarget;
  }
  const displayedFileViewerTarget = fileViewerTarget ?? lastFileViewerTargetRef.current;

  const lastPendingLoadRef = useRef<PendingLoadAction | null>(pendingLoad);
  if (pendingLoad !== null) {
    lastPendingLoadRef.current = pendingLoad;
  }
  const displayedPendingLoad = pendingLoad ?? lastPendingLoadRef.current;

  const lastPendingCloseTabRef = useRef<PendingCloseTabInfo | null>(pendingCloseTab);
  if (pendingCloseTab !== null) {
    lastPendingCloseTabRef.current = pendingCloseTab;
  }
  const displayedPendingCloseTab = pendingCloseTab ?? lastPendingCloseTabRef.current;

  const lastPendingRemoveProjectRef = useRef<PendingRemoveProjectInfo | null>(
    pendingRemoveProject,
  );
  if (pendingRemoveProject !== null) {
    lastPendingRemoveProjectRef.current = pendingRemoveProject;
  }
  const displayedPendingRemoveProject =
    pendingRemoveProject ?? lastPendingRemoveProjectRef.current;

  const hiddenAtomIdSet = useMemo(
    () => new Set(viewportState.settings.hiddenAtomIds ?? []),
    [viewportState.settings.hiddenAtomIds],
  );

  const handleApplyBatchSelection = useCallback(
    (nextIds: ReadonlySet<string>) => {
      const visibleIds =
        hiddenAtomIdSet.size === 0
          ? nextIds
          : new Set(Array.from(nextIds).filter((id) => !hiddenAtomIdSet.has(id)));
      setEditor((prev) => setSelectedAtomIds(prev, visibleIds));
      setLastPickedAtom(null);
    },
    [hiddenAtomIdSet, setEditor, setLastPickedAtom],
  );

  const handleGetCameraState = useCallback(
    () => viewportRef.current?.getCameraState() ?? null,
    [viewportRef],
  );

  const handleOpenProjectNodeFromBatch = useCallback(
    (node: ProjectTreeNode) => {
      void handleOpenProjectNode(node);
    },
    [handleOpenProjectNode],
  );

  const { checkForUpdates } = appVersion;

  const handleCheckForUpdates = useCallback(() => {
    void checkForUpdates();
  }, [checkForUpdates]);

  const handleCancelPendingLoad = useCallback(() => {
    setPendingLoad(null);
  }, [setPendingLoad]);

  return (
    <>
      {importPresent && (
        <Suspense fallback={null}>
          <ImportModal
            open={importOpen}
            activeSampleId={editorSession.activeSampleId}
            activeProjectId={projectWorkspace.activeProjectId}
            builtInDemoStatus={projectWorkspace.builtInDemoStatus}
            parseError={parseError}
            xyzVacuumPadding={editorSession.xyzVacuumPadding}
            importTarget={importTarget}
            canAddTab={workspaceTabs.canAddTab}
            maxTabs={MAX_WORKSPACE_TABS}
            projectImportProgress={projectWorkspace.importProgress}
            supportsDirectoryHandle={projectWorkspace.supportsDirectoryHandle}
            supportsFileHandle={projectWorkspace.supportsFileHandle}
            onChangeImportTarget={onChangeImportTarget}
            onChangeXyzVacuumPadding={editorSession.setXyzVacuumPadding}
            onClose={onCloseImport}
            onLoadText={workspaceTabs.handleImportLoadText}
            onSelectSample={workspaceTabs.handleImportSelectSample}
            onImportProjectZip={projectHandlers.handleImportProjectZip}
            onImportProjectFolder={projectHandlers.handleImportProjectFolder}
            onPickProjectDirectoryHandle={projectHandlers.handlePickProjectDirectoryHandle}
            onPickProjectZipHandle={projectHandlers.handlePickProjectZipHandle}
            onImportProjectDirectoryHandle={projectHandlers.handleImportProjectDirectoryHandle}
            onImportProjectZipHandle={projectHandlers.handleImportProjectZipHandle}
            onLoadBuiltInProjectDemo={projectHandlers.loadBuiltInProjectDemo}
          />
        </Suspense>
      )}

      {batchSelectPresent && (
        <Suspense fallback={null}>
          <BatchSelectModal
            open={batchSelectOpen}
            structure={editorSession.structure}
            currentSelectedIds={editorSession.editor.selectedAtomIds}
            hiddenAtomIds={hiddenAtomIdSet}
            onApplySelection={handleApplyBatchSelection}
            onClose={onCloseBatchSelect}
            resolveElementColor={viewportState.resolveEffectiveElementColor}
          />
        </Suspense>
      )}

      {addAtomPresent && (
        <Suspense fallback={null}>
          <AddAtomModal
            open={addAtomOpen}
            structure={editorSession.structure}
            selectedAtomIds={editorSession.editor.selectedAtomIds}
            initialFrac={addAtomInitialFrac}
            onConfirm={editorSession.handleAddAtomConfirm}
            onClose={onCloseAddAtom}
            resolveElementColor={viewportState.resolveEffectiveElementColor}
          />
        </Suspense>
      )}

      {supercellPresent && (
        <Suspense fallback={null}>
          <SupercellModal
            open={supercellOpen}
            structure={editorSession.structure}
            onConfirm={editorSession.handleSupercellConfirm}
            onOpenUnfoldingKpoints={openUnfoldingKpointsModal}
            onClose={onCloseSupercell}
          />
        </Suspense>
      )}

      {slabPresent && (
        <Suspense fallback={null}>
          <SlabBuilderModal
            open={slabOpen}
            structure={editorSession.structure}
            onConfirm={editorSession.handleSlabConfirm}
            onClose={onCloseSlab}
          />
        </Suspense>
      )}

      {exportPresent && (
        <Suspense fallback={null}>
          <ExportModal
            open={exportOpen}
            structure={editorSession.structure}
            baseStructure={editorSession.editor.baseState}
            viewerSettings={viewportState.settings}
            vectorField={viewportState.vectorField}
            symprec={symmetryState.symprec}
            sourceLabel={editorSession.sourceLabel}
            getCameraState={handleGetCameraState}
            onExportSuccess={editorSession.handleExportSuccess}
            onClose={onCloseExport}
          />
        </Suspense>
      )}

      {snapshotPresent && (
        <Suspense fallback={null}>
          <SnapshotModal
            open={snapshotOpen}
            sourceLabel={editorSession.sourceLabel}
            viewportSize={
              viewportRef.current?.getViewportSize() ?? { width: 1280, height: 720 }
            }
            maxRenderSize={viewportRef.current?.getMaxSnapshotSize() ?? 4096}
            hasSelection={editorSession.editor.selectedAtomIds.size > 0}
            hasMeasurements={
              viewportState.resolvedMeasurements.length > 0 ||
              viewportState.pendingMeasurementAtoms.length > 0
            }
            hasHighlights={hasAnyHighlightAnnotations(viewportState.highlightAnnotations)}
            onCapture={onCaptureSnapshot}
            onClose={onCloseSnapshot}
          />
        </Suspense>
      )}

      {electronicExportPresent && (
        <Suspense fallback={null}>
          <ElectronicExportModal
            open={electronicExportOpen}
            workspace={electronicWorkspace}
            appTheme={viewportState.settings.theme}
            unfoldedBand={electronicWorkspace.unfoldedBand}
            showUnfolded={electronicWorkspace.plotSettings.showUnfolded}
            unfoldMinWeight={electronicWorkspace.plotSettings.unfoldMinWeight}
            unfoldPointScale={electronicWorkspace.plotSettings.unfoldPointScale}
            unfoldColorMode={electronicWorkspace.plotSettings.unfoldColorMode}
            onClose={onCloseElectronicExport}
          />
        </Suspense>
      )}

      {unfoldingKpointsPresent && (
        <Suspense fallback={null}>
          <UnfoldingKpointsModal
            open={unfoldingKpointsModalOpen}
            initialMatrix={unfoldingKpointsInitialMatrix}
            activeStructure={editorSession.structure}
            activeSourceLabel={editorSession.sourceLabel}
            symmetryAnalysis={symmetryState.symmetryAnalysis}
            projectIndex={projectWorkspace.projectIndex}
            loadNodeStructure={projectWorkspace.loadNodeStructure}
            readNodeFileText={projectWorkspace.readNodeFileText}
            onClose={onCloseUnfoldingKpointsModal}
          />
        </Suspense>
      )}

      {batchAnalysisPresent && (
        <Suspense fallback={null}>
          <BatchAnalysisModal
            open={batchAnalysisOpen}
            initialSource={batchAnalysisSource}
            analysisTabs={workspaceTabs.analysisTabs}
            activeTabId={workspaceTabs.activeTabId}
            maxTabs={MAX_WORKSPACE_TABS}
            referenceTabId={analysisState.referenceTabId}
            initialCutoffMode={
              analysisState.activeTabSettings.cutoffMode ??
              analysisState.report?.bonds.effectiveCutoffMode ??
              'halide-fixed'
            }
            sharedSettings={analysisState.sharedSettings}
            perTabSettingsByTabId={analysisState.perTabSettingsByTabId}
            projectIndex={projectWorkspace.projectIndex}
            selectedProjectNodeIds={projectWorkspace.selectedNodeIds}
            projectReferenceNodeId={projectWorkspace.projectReferenceNodeId}
            activeProjectNodeId={activeTreeNodeId}
            loadProjectNodeStructure={projectWorkspace.loadNodeStructure}
            onSetReferenceTabId={analysisState.setReferenceTabId}
            onSelectTab={workspaceTabs.handleSwitchTab}
            onOpenProjectNode={handleOpenProjectNodeFromBatch}
            onClose={onCloseBatchAnalysis}
          />
        </Suspense>
      )}

      {shortcutsPresent && (
        <Suspense fallback={null}>
          <ShortcutsModal
            open={shortcutsOpen}
            onClose={onCloseShortcuts}
            appVersion={appVersion.version}
            updateStatus={appVersion.status}
            isApplyingUpdate={appVersion.isApplyingUpdate}
            onCheckForUpdates={handleCheckForUpdates}
            onApplyUpdate={onRequestApplyUpdate}
          />
        </Suspense>
      )}

      {fileViewerPresent && (
        <ErrorBoundary
          scopeLabel={t('errorBoundary.scopeFileViewer')}
          resetKey={displayedFileViewerTarget?.relativePath ?? 'file-viewer'}
        >
          <Suspense fallback={null}>
            <ProjectFileViewerModal
              open={fileViewerOpen}
              fileEntry={displayedFileViewerTarget}
              readProjectFilePreview={projectWorkspace.readProjectFilePreview}
              onReconnectHandle={projectHandlers.handleReconnectHandle}
              onOpenStructureFileEntry={projectHandlers.handleOpenStructureFileEntry}
              onClose={onCloseFileViewer}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Unsaved Modifications Discard Confirmation Modal */}
      <ModalShell
        open={pendingLoad !== null}
        onClose={handleCancelPendingLoad}
        title={t('unsavedModal.title')}
        size="sm"
        secondaryActions={
          <Button variant="secondary" size="sm" onClick={handleCancelPendingLoad}>
            {t('common.cancel')}
          </Button>
        }
        primaryAction={
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              if (!pendingLoad) return;
              const toLoad = pendingLoad;
              setPendingLoad(null);
              executePendingLoad(toLoad);
            }}
          >
            {t('unsavedModal.discardAndLoad')}
          </Button>
        }
      >
        {displayedPendingLoad && (
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-warning)]"
              aria-hidden="true"
            />
            <p className="text-[length:var(--text-body)] leading-[1.5] text-[var(--color-text-muted)]">
              {t('unsavedModal.bodyPrefix')}
              <strong className="font-semibold text-[var(--color-text)]">
                {displayedPendingLoad.label}
              </strong>
              {t('unsavedModal.bodySuffix')}
            </p>
          </div>
        )}
      </ModalShell>

      {/* Close Dirty Tab Confirmation Modal */}
      <ModalShell
        open={pendingCloseTab !== null}
        onClose={handleCancelCloseTab}
        title={t('closeTabModal.title')}
        size="sm"
        secondaryActions={
          <Button variant="secondary" size="sm" onClick={handleCancelCloseTab}>
            {t('common.cancel')}
          </Button>
        }
        primaryAction={
          <Button variant="danger" size="sm" onClick={handleConfirmCloseTab}>
            {t('closeTabModal.confirmClose')}
          </Button>
        }
      >
        {displayedPendingCloseTab && (
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-warning)]"
              aria-hidden="true"
            />
            <p className="text-[length:var(--text-body)] leading-[1.5] text-[var(--color-text-muted)]">
              {t('closeTabModal.bodyPrefix')}
              <strong className="font-semibold text-[var(--color-text)]">
                {displayedPendingCloseTab.sourceLabel &&
                displayedPendingCloseTab.sourceLabel !== displayedPendingCloseTab.formula
                  ? `${displayedPendingCloseTab.sourceLabel} (${displayedPendingCloseTab.formula})`
                  : displayedPendingCloseTab.formula}
              </strong>
              {t('closeTabModal.bodySuffix')}
            </p>
          </div>
        )}
      </ModalShell>

      {/* Unsaved Modifications Before PWA Update Confirmation Modal */}
      <ModalShell
        open={pendingUpdateConfirm}
        onClose={onCancelPendingUpdate}
        title={t('appUpdate.unsavedConfirmTitle')}
        size="sm"
        secondaryActions={
          <Button variant="secondary" size="sm" onClick={onCancelPendingUpdate}>
            {t('common.cancel')}
          </Button>
        }
        primaryAction={
          <Button variant="danger" size="sm" onClick={onConfirmDiscardAndUpdate}>
            {t('appUpdate.discardAndUpdate')}
          </Button>
        }
      >
        <div className="flex items-start gap-3">
          <AlertTriangle
            className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-warning)]"
            aria-hidden="true"
          />
          <p className="text-[length:var(--text-body)] leading-[1.5] text-[var(--color-text-muted)]">
            {t('appUpdate.unsavedConfirmBody')}
          </p>
        </div>
      </ModalShell>

      {/* Remove Project with Unsaved 3D Tabs Confirmation Modal (Q2) */}
      <ModalShell
        open={pendingRemoveProject !== null}
        onClose={projectHandlers.handleCancelRemoveProject}
        title={t('projectTree.removeDirtyProjectTitle')}
        size="sm"
        secondaryActions={
          <Button
            variant="secondary"
            size="sm"
            onClick={projectHandlers.handleCancelRemoveProject}
          >
            {t('common.cancel')}
          </Button>
        }
        primaryAction={
          <Button
            variant="danger"
            size="sm"
            onClick={projectHandlers.handleConfirmRemoveProject}
          >
            {t('projectTree.discardAndRemove')}
          </Button>
        }
      >
        {displayedPendingRemoveProject && (
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-warning)]"
              aria-hidden="true"
            />
            <p className="text-[length:var(--text-body)] leading-[1.5] text-[var(--color-text-muted)]">
              {t('projectTree.removeDirtyProjectBody', {
                name: displayedPendingRemoveProject.projectName,
                count: displayedPendingRemoveProject.dirtyTabCount,
              })}
            </p>
          </div>
        )}
      </ModalShell>
    </>
  );
});
