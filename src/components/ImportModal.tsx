import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Archive, FileText, FolderOpen, Upload } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  BUILT_IN_PROJECT_DEMOS,
  DEFAULT_BUILT_IN_PROJECT_DEMO_ID,
  getBuiltInDemoProjectId,
  type BuiltInDemoStatus,
  type BuiltInProjectDemoDescriptor,
  type BuiltInProjectDemoId,
  type FileSystemEntryLike,
  type FolderImportInput,
  type ImportTarget,
  type LoadBuiltInDemoOptions,
  type ProjectImportProgress,
} from '../hooks';
import {
  isZipSignature,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
} from '../project';
import { SAMPLE_STRUCTURES, type SampleStructure } from '../viewer';
import {
  Button,
  ModalShell,
  SectionHeader,
  SegmentedControl,
  type SegmentedControlOption,
} from './ui';
import type { ParseErrorState } from './WarningBanner';

export interface ImportModalProps {
  readonly open: boolean;
  readonly activeSampleId: string | null;
  readonly activeProjectId?: string | null;
  readonly builtInDemoStatus?: BuiltInDemoStatus;
  readonly parseError: ParseErrorState | null;
  readonly xyzVacuumPadding: number;
  readonly importTarget: ImportTarget;
  readonly canAddTab: boolean;
  readonly maxTabs: number;
  readonly projectImportProgress?: ProjectImportProgress;
  readonly supportsDirectoryHandle?: boolean;
  readonly supportsFileHandle?: boolean;
  readonly onChangeImportTarget: (target: ImportTarget) => void;
  readonly onChangeXyzVacuumPadding: (value: number) => void;
  readonly onClose: () => void;
  readonly onLoadText: (
    content: string,
    sourceLabel: string,
    target: ImportTarget,
  ) => boolean;
  readonly onSelectSample: (sampleId: string, target: ImportTarget) => boolean;
  readonly onImportProjectZip?: (file: File) => Promise<boolean>;
  readonly onImportProjectFolder?: (input: FolderImportInput) => Promise<boolean>;
  readonly onPickProjectDirectoryHandle?: () => Promise<boolean>;
  readonly onPickProjectZipHandle?: () => Promise<boolean>;
  readonly onImportProjectDirectoryHandle?: (
    dirHandle: FileSystemDirectoryHandleLike,
  ) => Promise<boolean>;
  readonly onImportProjectZipHandle?: (
    fileHandle: FileSystemFileHandleLike,
  ) => Promise<boolean>;
  readonly onLoadBuiltInProjectDemo?: (
    demoId?: BuiltInProjectDemoId | string,
    options?: LoadBuiltInDemoOptions,
  ) => Promise<boolean>;
}

type ImportModalMode = 'single' | 'project';
type LocalImportErrorKey =
  | 'importModal.errReadFile'
  | 'importModal.errEmptyPaste'
  | 'importModal.projectNoCalculations'
  | 'importModal.errLoadProjectDemo';

function detectWebkitDirectorySupport(): boolean {
  if (typeof document === 'undefined') return false;
  return 'webkitdirectory' in document.createElement('input');
}

type DroppedFileSystemHandleLike =
  | FileSystemDirectoryHandleLike
  | FileSystemFileHandleLike;

function extractDroppedHandlePromises(
  dataTransfer: DataTransfer,
): Promise<DroppedFileSystemHandleLike | null>[] {
  const promises: Promise<DroppedFileSystemHandleLike | null>[] = [];
  if (!dataTransfer.items) return promises;
  for (let i = 0; i < dataTransfer.items.length; i += 1) {
    const item = dataTransfer.items[i] as DataTransferItem & {
      getAsFileSystemHandle?: () => Promise<DroppedFileSystemHandleLike | null>;
    };
    if (typeof item?.getAsFileSystemHandle === 'function') {
      try {
        promises.push(item.getAsFileSystemHandle());
      } catch {
        // Ignore unavailable handle promises and rely on webkitGetAsEntry / files fallback
      }
    }
  }
  return promises;
}

function extractDroppedEntries(dataTransfer: DataTransfer): FileSystemEntryLike[] {
  const entries: FileSystemEntryLike[] = [];
  if (!dataTransfer.items) return entries;
  for (let i = 0; i < dataTransfer.items.length; i += 1) {
    const item = dataTransfer.items[i] as DataTransferItem & {
      webkitGetAsEntry?: () => FileSystemEntryLike | null;
    };
    const entry =
      typeof item?.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
    if (entry) {
      entries.push(entry);
    }
  }
  return entries;
}

export function ImportModal({
  open,
  activeSampleId,
  activeProjectId = null,
  builtInDemoStatus = 'idle',
  parseError,
  xyzVacuumPadding,
  importTarget,
  canAddTab,
  maxTabs,
  projectImportProgress,
  supportsDirectoryHandle = false,
  supportsFileHandle = false,
  onChangeImportTarget,
  onChangeXyzVacuumPadding,
  onClose,
  onLoadText,
  onSelectSample,
  onImportProjectZip,
  onImportProjectFolder,
  onPickProjectDirectoryHandle,
  onPickProjectZipHandle,
  onImportProjectDirectoryHandle,
  onImportProjectZipHandle,
  onLoadBuiltInProjectDemo,
}: ImportModalProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<ImportModalMode>('single');
  const [pastedText, setPastedText] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [localErrorKey, setLocalErrorKey] = useState<LocalImportErrorKey | null>(null);
  const [loadingDemoId, setLoadingDemoId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const projectZipInputRef = useRef<HTMLInputElement | null>(null);
  const projectFolderInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef<boolean>(true);
  const openRef = useRef<boolean>(open);
  openRef.current = open;
  const actionSeqRef = useRef<number>(0);
  const folderSupport = useMemo(() => detectWebkitDirectorySupport(), []);
  const canOpenFolder = supportsDirectoryHandle || folderSupport;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      actionSeqRef.current += 1;
    };
  }, []);

  // Configure non-standard webkitdirectory imperatively (no accept attribute)
  useEffect(() => {
    const input = projectFolderInputRef.current;
    if (!input || !folderSupport) return;
    input.setAttribute('webkitdirectory', '');
    input.setAttribute('directory', '');
  }, [folderSupport, mode, open]);

  const effectiveTarget: ImportTarget =
    importTarget === 'new-tab' && !canAddTab ? 'replace' : importTarget;

  const modeOptions: readonly SegmentedControlOption<ImportModalMode>[] = [
    { value: 'single', label: t('importModal.modeSingle') },
    { value: 'project', label: t('importModal.modeProject') },
  ];

  const targetOptions: readonly SegmentedControlOption<ImportTarget>[] = [
    {
      value: 'new-tab',
      label: t('importModal.targetNewTab'),
      disabled: !canAddTab,
      title: canAddTab
        ? t('importModal.targetNewTabTitle')
        : t('importModal.targetLimitHint', { max: maxTabs }),
    },
    {
      value: 'replace',
      label: t('importModal.targetReplace'),
      title: t('importModal.targetReplaceTitle'),
    },
  ];

  useEffect(() => {
    if (open) {
      setLocalErrorKey(null);
      setDragOver(false);
    } else {
      actionSeqRef.current += 1;
      setLoadingDemoId(null);
    }
  }, [open]);

  const localError = localErrorKey ? t(localErrorKey) : null;
  const isProjectImporting =
    projectImportProgress?.status === 'scanning' ||
    projectImportProgress?.status === 'caching';
  const isBuiltInDemoLoading =
    loadingDemoId !== null || builtInDemoStatus === 'loading';
  const isProjectBusy = isProjectImporting || isBuiltInDemoLoading;
  const projectError =
    mode === 'project' && projectImportProgress?.status === 'error'
      ? projectImportProgress.errorMessage
      : null;

  const getSampleCopy = (sample: SampleStructure) => {
    if (sample.id === 'cspbbr3') {
      return {
        name: t('importModal.sample.cspbbr3.name'),
        description: t('importModal.sample.cspbbr3.desc'),
      };
    }
    if (sample.id === 'mg-hcp') {
      return {
        name: t('importModal.sample.mghcp.name'),
        description: t('importModal.sample.mghcp.desc'),
      };
    }
    if (sample.id === 'catio3-triclinic') {
      return {
        name: t('importModal.sample.catio3.name'),
        description: t('importModal.sample.catio3.desc'),
      };
    }
    return { name: sample.name, description: sample.description };
  };

  const isActionCurrent = (seq: number): boolean =>
    mountedRef.current && openRef.current && actionSeqRef.current === seq;

  const triggerProjectZipImport = async (file: File, existingSeq?: number) => {
    if (!onImportProjectZip) return;
    const seq = existingSeq ?? ++actionSeqRef.current;
    setLocalErrorKey(null);
    setMode('project');
    try {
      const ok = await onImportProjectZip(file);
      if (ok && isActionCurrent(seq)) {
        onClose();
      }
    } catch {
      if (isActionCurrent(seq)) {
        setLocalErrorKey('importModal.errReadFile');
      }
    }
  };

  const triggerProjectFolderImport = async (
    input: FolderImportInput,
    existingSeq?: number,
  ) => {
    if (!onImportProjectFolder) return;
    const seq = existingSeq ?? ++actionSeqRef.current;
    setLocalErrorKey(null);
    setMode('project');
    try {
      const ok = await onImportProjectFolder(input);
      if (ok && isActionCurrent(seq)) {
        onClose();
      }
    } catch {
      if (isActionCurrent(seq)) {
        setLocalErrorKey('importModal.errReadFile');
      }
    }
  };

  const triggerProjectDirectoryHandleImport = async (
    dirHandle: FileSystemDirectoryHandleLike,
    existingSeq?: number,
  ) => {
    if (!onImportProjectDirectoryHandle) return;
    const seq = existingSeq ?? ++actionSeqRef.current;
    setLocalErrorKey(null);
    setMode('project');
    try {
      const ok = await onImportProjectDirectoryHandle(dirHandle);
      if (ok && isActionCurrent(seq)) {
        onClose();
      }
    } catch {
      if (isActionCurrent(seq)) {
        setLocalErrorKey('importModal.errReadFile');
      }
    }
  };

  const triggerProjectZipHandleImport = async (
    fileHandle: FileSystemFileHandleLike,
    existingSeq?: number,
  ) => {
    if (!onImportProjectZipHandle) return;
    const seq = existingSeq ?? ++actionSeqRef.current;
    setLocalErrorKey(null);
    setMode('project');
    try {
      const ok = await onImportProjectZipHandle(fileHandle);
      if (ok && isActionCurrent(seq)) {
        onClose();
      }
    } catch {
      if (isActionCurrent(seq)) {
        setLocalErrorKey('importModal.errReadFile');
      }
    }
  };

  const handleOpenProjectFolderButton = async () => {
    if (supportsDirectoryHandle && onPickProjectDirectoryHandle) {
      const seq = ++actionSeqRef.current;
      setLocalErrorKey(null);
      setMode('project');
      try {
        const ok = await onPickProjectDirectoryHandle();
        if (ok && isActionCurrent(seq)) onClose();
      } catch {
        if (isActionCurrent(seq)) {
          setLocalErrorKey('importModal.errReadFile');
        }
      }
      return;
    }
    projectFolderInputRef.current?.click();
  };

  const handleOpenProjectZipButton = async () => {
    if (supportsFileHandle && onPickProjectZipHandle) {
      const seq = ++actionSeqRef.current;
      setLocalErrorKey(null);
      setMode('project');
      try {
        const ok = await onPickProjectZipHandle();
        if (ok && isActionCurrent(seq)) onClose();
      } catch {
        if (isActionCurrent(seq)) {
          setLocalErrorKey('importModal.errReadFile');
        }
      }
      return;
    }
    projectZipInputRef.current?.click();
  };

  const readFileAndLoad = async (file: File, existingSeq?: number) => {
    const seq = existingSeq ?? ++actionSeqRef.current;
    setLocalErrorKey(null);
    try {
      // Auto-route ZIP archives by filename or Magic Bytes to project import
      const isZip =
        Boolean(onImportProjectZip) &&
        (file.name.toLowerCase().endsWith('.zip') || (await isZipSignature(file)));
      if (!isActionCurrent(seq)) return;

      if (isZip) {
        await triggerProjectZipImport(file, seq);
        return;
      }

      const content = await file.text();
      if (!isActionCurrent(seq)) return;

      const ok = onLoadText(content, file.name || 'POSCAR', effectiveTarget);
      if (ok && isActionCurrent(seq)) {
        setPastedText('');
        onClose();
      }
    } catch {
      if (isActionCurrent(seq)) {
        setLocalErrorKey('importModal.errReadFile');
      }
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      void readFileAndLoad(file);
    }
  };

  const handleProjectZipChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      void triggerProjectZipImport(file);
    }
  };

  const handleProjectFolderChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      void triggerProjectFolderImport(files);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);

    // Must kick off getAsFileSystemHandle() and webkitGetAsEntry() synchronously during drop tick
    const handlePromises = extractDroppedHandlePromises(e.dataTransfer);
    const droppedEntries = extractDroppedEntries(e.dataTransfer);
    const firstFile = e.dataTransfer.files?.[0] ?? null;
    const seq = ++actionSeqRef.current;

    if (
      handlePromises.length > 0 &&
      (onImportProjectDirectoryHandle || onImportProjectZipHandle)
    ) {
      void (async () => {
        const settled = await Promise.allSettled(handlePromises);
        if (!isActionCurrent(seq)) return;

        const handles: DroppedFileSystemHandleLike[] = [];
        for (const res of settled) {
          if (res.status === 'fulfilled' && res.value) {
            handles.push(res.value);
          }
        }

        const dirHandle = handles.find(
          (h): h is FileSystemDirectoryHandleLike => h.kind === 'directory',
        );
        if (dirHandle && onImportProjectDirectoryHandle) {
          await triggerProjectDirectoryHandleImport(dirHandle, seq);
          return;
        }

        const fileHandle = handles.find(
          (h): h is FileSystemFileHandleLike => h.kind === 'file',
        );
        if (fileHandle && onImportProjectZipHandle) {
          try {
            const candidateFile = await fileHandle.getFile();
            if (!isActionCurrent(seq)) return;
            const isZip =
              candidateFile.name.toLowerCase().endsWith('.zip') ||
              (await isZipSignature(candidateFile));
            if (!isActionCurrent(seq)) return;
            if (isZip) {
              await triggerProjectZipHandleImport(fileHandle, seq);
              return;
            }
          } catch {
            if (!isActionCurrent(seq)) return;
            // Fall through to standard file reader below
          }
        }

        if (
          onImportProjectFolder &&
          droppedEntries.some((entry) => entry.isDirectory)
        ) {
          await triggerProjectFolderImport(droppedEntries, seq);
          return;
        }

        if (firstFile) {
          await readFileAndLoad(firstFile, seq);
        }
      })();
      return;
    }

    if (
      onImportProjectFolder &&
      droppedEntries.some((entry) => entry.isDirectory)
    ) {
      void triggerProjectFolderImport(droppedEntries, seq);
      return;
    }

    if (firstFile) {
      void readFileAndLoad(firstFile, seq);
    }
  };

  const handlePasteSubmit = () => {
    setLocalErrorKey(null);
    if (!pastedText.trim()) {
      setLocalErrorKey('importModal.errEmptyPaste');
      return;
    }
    const ok = onLoadText(pastedText, 'Pasted Input', effectiveTarget);
    if (ok) {
      setPastedText('');
      onClose();
    }
  };

  const handleSampleClick = (sample: SampleStructure) => {
    setLocalErrorKey(null);
    const ok = onSelectSample(sample.id, effectiveTarget);
    if (ok) {
      onClose();
    }
  };

  const getProjectDemoCopy = (demo: BuiltInProjectDemoDescriptor) => {
    if (demo.id === 'cspbbr3-demo') {
      return {
        name: t('importModal.projectDemo.cspbbr3.name'),
        formula: 'CsPbBr3',
        description: t('importModal.projectDemo.cspbbr3.desc'),
      };
    }
    return {
      name: demo.fallbackName,
      formula: '',
      description: demo.fallbackDescription,
    };
  };

  const handleLoadBuiltInProjectDemo = async (demo: BuiltInProjectDemoDescriptor) => {
    if (!onLoadBuiltInProjectDemo || isProjectBusy) return;
    const seq = ++actionSeqRef.current;
    setLocalErrorKey(null);
    setLoadingDemoId(demo.id);
    setMode('project');
    try {
      const ok = await onLoadBuiltInProjectDemo(demo.id, { silent: false });
      if (!isActionCurrent(seq)) return;
      if (ok) {
        onClose();
      } else {
        setLocalErrorKey('importModal.errLoadProjectDemo');
      }
    } catch {
      if (isActionCurrent(seq)) {
        setLocalErrorKey('importModal.errLoadProjectDemo');
      }
    } finally {
      if (mountedRef.current && actionSeqRef.current === seq) {
        setLoadingDemoId(null);
      }
    }
  };

  const projectProgressRatio =
    projectImportProgress?.status === 'caching' && projectImportProgress.totalFiles > 0
      ? Math.min(
          100,
          Math.round(
            (projectImportProgress.processedFiles / projectImportProgress.totalFiles) * 100,
          ),
        )
      : projectImportProgress?.status === 'scanning'
        ? 25
        : 0;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={t('importModal.title')}
      size="lg"
      isTextInput={mode === 'single'}
      closeLabel={t('importModal.closeLabel')}
      secondaryActions={
        <Button variant="secondary" size="md" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
      primaryAction={
        mode === 'single' ? (
          <Button
            variant="primary"
            size="md"
            disabled={!pastedText.trim()}
            onClick={handlePasteSubmit}
          >
            {t('importModal.parseAndLoad')}
          </Button>
        ) : undefined
      }
      bodyClassName="space-y-5"
    >
      {/* Top-Level Mode Switcher: Single structure vs Project (Folder / ZIP) */}
      {(onImportProjectZip || onImportProjectFolder || onLoadBuiltInProjectDemo) && (
        <SegmentedControl
          options={modeOptions}
          value={mode}
          onChange={(nextMode) => {
            setMode(nextMode);
            setLocalErrorKey(null);
          }}
          ariaLabel={t('importModal.modeAria')}
          size="md"
          fullWidth
        />
      )}

      {/* Error feedback */}
      {(localError || projectError || (mode === 'single' && parseError)) && (
        <div
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-subtle)] px-3.5 py-2.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]"
        >
          <span className="font-semibold">
            {mode === 'single' && !localError && parseError?.lineNumber !== undefined
              ? t('importModal.parseErrorWithLine', { line: parseError.lineNumber })
              : t('importModal.importErrorPrefix')}
          </span>
          <span>{localError ?? projectError ?? parseError?.message}</span>
        </div>
      )}

      {mode === 'project' ? (
        <div className="space-y-4">
          {/* Project Drop Zone + ZIP / Folder Buttons (no accept attribute) */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center gap-3.5 rounded-lg border border-dashed px-4 py-6 text-center transition-[border-color,background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${
              dragOver
                ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)]'
                : 'border-[var(--color-border-strong)] bg-[var(--color-surface-subtle)]'
            }`}
          >
            <Archive className="h-6 w-6 text-[var(--color-text-muted)]" aria-hidden="true" />
            <div className="max-w-md space-y-1">
              <p className="text-[length:var(--text-body)] font-medium leading-[1.5] text-[var(--color-text)]">
                {t('importModal.projectDropTitle')}
              </p>
              <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                {t('importModal.projectDropDesc')}
              </p>
            </div>

            {/* Intentionally NO `accept` attribute across all file inputs */}
            <input
              ref={projectZipInputRef}
              type="file"
              aria-label={t('importModal.projectZipInputAria')}
              onChange={handleProjectZipChange}
              className="sr-only"
            />
            {folderSupport && (
              <input
                ref={projectFolderInputRef}
                type="file"
                multiple
                aria-label={t('importModal.projectFolderInputAria')}
                onChange={handleProjectFolderChange}
                className="sr-only"
              />
            )}

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {canOpenFolder && (onPickProjectDirectoryHandle || onImportProjectFolder) && (
                <Button
                  variant={supportsDirectoryHandle ? 'primary' : 'secondary'}
                  size="sm"
                  disabled={isProjectBusy}
                  onClick={handleOpenProjectFolderButton}
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('importModal.projectFolderButton')}</span>
                </Button>
              )}
              {(onPickProjectZipHandle || onImportProjectZip) && (
                <Button
                  variant={supportsDirectoryHandle ? 'secondary' : 'primary'}
                  size="sm"
                  disabled={isProjectBusy}
                  onClick={handleOpenProjectZipButton}
                >
                  <Archive className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('importModal.projectZipButton')}</span>
                </Button>
              )}
            </div>
          </div>

          {/* Non-blocking import progress */}
          {isProjectImporting && projectImportProgress && (
            <div
              aria-live="polite"
              className="space-y-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3.5 py-2.5"
            >
              <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] tabular-nums">
                {projectImportProgress.status === 'scanning'
                  ? t('projectTree.statusScanning')
                  : t('projectTree.statusCaching', {
                      done: projectImportProgress.processedFiles,
                      total: projectImportProgress.totalFiles,
                    })}
              </p>
              <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[var(--color-border)]">
                <div
                  className="h-full origin-left bg-[var(--color-accent)] transition-[transform] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)]"
                  style={{
                    transform: `scaleX(${Math.max(0.08, projectProgressRatio / 100)})`,
                  }}
                />
              </div>
            </div>
          )}

          <p className="text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text-muted)]">
            {supportsDirectoryHandle
              ? t('importModal.projectHandleHint')
              : t('importModal.projectHint')}
          </p>

          {/* Built-in VASP Project Templates (single-layer flat list, zero nested rounded cards or pills) */}
          {onLoadBuiltInProjectDemo && (
            <section className="space-y-2.5">
              <SectionHeader title={t('importModal.projectDemosTitle')} />
              <div className="divide-y divide-[var(--color-border)] border border-[var(--color-border)]">
                {BUILT_IN_PROJECT_DEMOS.map((demo) => {
                  const demoProjectId = getBuiltInDemoProjectId(demo.id);
                  const isActive = activeProjectId === demoProjectId;
                  const isThisDemoLoading =
                    loadingDemoId === demo.id ||
                    (loadingDemoId === null &&
                      builtInDemoStatus === 'loading' &&
                      demo.id === DEFAULT_BUILT_IN_PROJECT_DEMO_ID);
                  const copy = getProjectDemoCopy(demo);
                  const testId =
                    demo.id === DEFAULT_BUILT_IN_PROJECT_DEMO_ID
                      ? 'import-builtin-project-demo-btn'
                      : `import-builtin-project-demo-btn-${demo.id}`;

                  return (
                    <button
                      key={demo.id}
                      type="button"
                      data-testid={testId}
                      disabled={isProjectBusy}
                      aria-busy={isThisDemoLoading || undefined}
                      onClick={() => {
                        void handleLoadBuiltInProjectDemo(demo);
                      }}
                      className={`flex w-full flex-col items-start gap-0.5 px-3 py-2.5 text-left transition-[background-color,color,opacity] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] disabled:pointer-events-none disabled:opacity-55 ${
                        isActive
                          ? 'bg-[var(--color-accent-subtle)]'
                          : 'bg-transparent hover:bg-[var(--color-surface-hover)]'
                      }`}
                    >
                      <div className="flex w-full items-baseline justify-between gap-3">
                        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                            {copy.name}
                          </span>
                          {copy.formula && (
                            <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-accent)]">
                              {copy.formula}
                            </span>
                          )}
                        </div>
                        {isThisDemoLoading ? (
                          <span className="shrink-0 text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-accent)]">
                            {t('importModal.projectDemoLoading')}
                          </span>
                        ) : isActive ? (
                          <span className="shrink-0 text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-accent)]">
                            {t('importModal.projectDemoActive')}
                          </span>
                        ) : null}
                      </div>
                      <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                        {copy.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      ) : (
        <>
          {/* Open Target Selector: New tab vs Replace current */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                id="import-target-label"
                className="text-[length:var(--text-body)] font-medium leading-[1.5] text-[var(--color-text)]"
              >
                {t('importModal.targetLabel')}
              </span>
              <SegmentedControl
                options={targetOptions}
                value={effectiveTarget}
                onChange={onChangeImportTarget}
                ariaLabelledBy="import-target-label"
                size="sm"
              />
            </div>
            {!canAddTab && (
              <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-warning)]">
                {t('importModal.targetLimitHint', { max: maxTabs })}
              </p>
            )}
          </div>

          {/* File Picker (no accept restriction!) & Drag/Drop */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-4 py-5 text-center transition-[border-color,background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${
              dragOver
                ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)]'
                : 'border-[var(--color-border-strong)] bg-[var(--color-surface-subtle)]'
            }`}
          >
            <Upload className="h-5 w-5 text-[var(--color-text-muted)]" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-[length:var(--text-body)] font-medium leading-[1.5] text-[var(--color-text)]">
                {t('importModal.dropTitle')}
              </p>
              <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                {t('importModal.dropDesc')}
              </p>
            </div>
            {/* Intentionally NO `accept` attribute so extensionless POSCAR/CONTCAR files can be picked */}
            <input
              ref={fileInputRef}
              type="file"
              aria-label={t('importModal.fileInputAria')}
              onChange={handleFileChange}
              className="sr-only"
            />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('importModal.browseFile')}</span>
            </Button>
          </div>

          {/* Non-Periodic XYZ Bounding-Box Vacuum Option */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[var(--color-surface-subtle)] px-3.5 py-3">
            <div className="min-w-0 flex-1 space-y-0.5">
              <label
                htmlFor="xyz-vacuum-padding-input"
                className="block text-[length:var(--text-body)] font-medium leading-[1.5] text-[var(--color-text)]"
              >
                {t('importModal.xyzVacuumLabel')}
              </label>
              <p className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                {t('importModal.xyzVacuumDesc')}
              </p>
            </div>
            <input
              id="xyz-vacuum-padding-input"
              type="number"
              inputMode="decimal"
              min={0}
              max={50}
              step={0.5}
              value={xyzVacuumPadding}
              onChange={(e) => {
                const parsed = Number(e.target.value);
                if (Number.isFinite(parsed) && parsed >= 0) {
                  onChangeXyzVacuumPadding(Math.min(50, parsed));
                }
              }}
              className="h-8 w-24 shrink-0 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 text-right text-[length:var(--text-body)] tabular-nums text-[var(--color-text)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
          </div>

          {/* Built-in Demonstration Structures */}
          <section className="space-y-2.5">
            <SectionHeader title={t('importModal.samplesTitle')} />
            <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
              {SAMPLE_STRUCTURES.map((sample) => {
                const isActive = activeSampleId === sample.id;
                const copy = getSampleCopy(sample);
                return (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => handleSampleClick(sample)}
                    className={`flex w-full flex-col items-start gap-0.5 px-3 py-2.5 text-left transition-[background-color,color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)] ${
                      isActive
                        ? 'bg-[var(--color-accent-subtle)]'
                        : 'bg-transparent hover:bg-[var(--color-surface-hover)]'
                    }`}
                  >
                    <div className="flex w-full items-baseline justify-between gap-3">
                      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                          {copy.name}
                        </span>
                        <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-accent)]">
                          {sample.formula}
                        </span>
                      </div>
                      {isActive && (
                        <span className="shrink-0 text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-accent)]">
                          {t('importModal.sampleActive')}
                        </span>
                      )}
                    </div>
                    <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                      {copy.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Raw Text Paste */}
          <section className="space-y-2.5">
            <SectionHeader title={t('importModal.pasteTitle')} />
            <label
              htmlFor="poscar-paste-input"
              className="flex items-center gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
            >
              <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('importModal.pasteLabel')}</span>
            </label>
            <textarea
              id="poscar-paste-input"
              rows={6}
              value={pastedText}
              onChange={(e) => setPastedText(e.target.value)}
              placeholder={t('importModal.pastePlaceholder')}
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3 font-mono text-[length:var(--text-sm)] leading-[1.5] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
          </section>
        </>
      )}
    </ModalShell>
  );
}
