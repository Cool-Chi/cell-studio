import { memo, useCallback, useEffect, useState } from 'react';
import type {
  ProjectFilePreviewRequestMode,
  ProjectFilePreviewResult,
  ReadProjectFilePreviewOptions,
} from '../hooks';
import { useI18n } from '../i18n';
import type { ProjectFileEntry } from '../project';
import { ProjectFileViewerContent } from './project/ProjectFileViewerContent';
import { ModalShell } from './ui';

export interface ProjectFileViewerModalProps {
  readonly open: boolean;
  readonly fileEntry: ProjectFileEntry | null;
  readonly readProjectFilePreview: (
    fileEntry: ProjectFileEntry,
    options?: ReadProjectFilePreviewOptions,
  ) => Promise<ProjectFilePreviewResult>;
  readonly onReconnectHandle: () => Promise<boolean>;
  readonly onOpenStructureFileEntry: (
    fileEntry: ProjectFileEntry,
  ) => Promise<boolean>;
  readonly onClose: () => void;
}

/**
 * Layer 3 lazy-loaded ModalShell host for the read-only project file viewer.
 * Drives `AbortController` request cancellation, Head/Tail slice switching,
 * post-reconnect automatic reload, and one-click "Open in 3D" navigation.
 */
export const ProjectFileViewerModal = memo(function ProjectFileViewerModal({
  open,
  fileEntry,
  readProjectFilePreview,
  onReconnectHandle,
  onOpenStructureFileEntry,
  onClose,
}: ProjectFileViewerModalProps) {
  const { t } = useI18n();
  const [requestedMode, setRequestedMode] =
    useState<ProjectFilePreviewRequestMode>('auto');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [preview, setPreview] = useState<ProjectFilePreviewResult | null>(null);

  // Reset slice mode whenever target file changes
  useEffect(() => {
    setRequestedMode('auto');
    setPreview(null);
  }, [fileEntry?.relativePath]);

  useEffect(() => {
    if (!open || !fileEntry) {
      return;
    }

    const controller = new AbortController();
    setIsLoading(true);

    void readProjectFilePreview(fileEntry, {
      mode: requestedMode,
      signal: controller.signal,
    })
      .then((result) => {
        if (controller.signal.aborted || result.status === 'aborted') {
          return;
        }
        setPreview(result);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        const message =
          err instanceof Error && err.message.trim().length > 0
            ? err.message
            : t('runtime.fileViewerReadFailed', { name: fileEntry.name });
        setPreview({
          status: 'error',
          code: 'read-failed',
          message,
        });
        setIsLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [open, fileEntry, requestedMode, reloadNonce, readProjectFilePreview, t]);

  const handleChangeSliceMode = useCallback((nextMode: 'head' | 'tail') => {
    setRequestedMode(nextMode);
  }, []);

  const handleReconnect = useCallback(() => {
    setIsReconnecting(true);
    void onReconnectHandle()
      .then((ok) => {
        if (ok) {
          setReloadNonce((prev) => prev + 1);
        }
      })
      .finally(() => {
        setIsReconnecting(false);
      });
  }, [onReconnectHandle]);

  const handleOpenIn3d = useCallback(
    (entry: ProjectFileEntry) => {
      void onOpenStructureFileEntry(entry).then((opened) => {
        if (opened) {
          onClose();
        }
      });
    },
    [onOpenStructureFileEntry, onClose],
  );

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={fileEntry?.name ?? t('fileViewer.titleFallback')}
      size="xl"
      isTextInput
      bodyClassName="flex flex-col overflow-hidden p-0!"
    >
      {fileEntry && (
        <div className="flex h-[min(74dvh,680px)] min-h-[300px] flex-col">
          <ProjectFileViewerContent
            fileEntry={fileEntry}
            preview={preview}
            isLoading={isLoading}
            isReconnecting={isReconnecting}
            isActive={open}
            onChangeSliceMode={handleChangeSliceMode}
            onReconnectHandle={handleReconnect}
            onOpenIn3d={
              fileEntry.role === 'structure' ? handleOpenIn3d : undefined
            }
          />
        </div>
      )}
    </ModalShell>
  );
});
