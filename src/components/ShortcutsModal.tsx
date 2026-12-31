import { RefreshCw } from 'lucide-react';
import type { AppUpdateStatus } from '../hooks';
import { useI18n } from '../i18n';
import { Button, ModalShell } from './ui';

export interface ShortcutsModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly appVersion?: string;
  readonly updateStatus?: AppUpdateStatus;
  readonly isApplyingUpdate?: boolean;
  readonly onCheckForUpdates?: () => void;
  readonly onApplyUpdate?: () => void;
}

interface ShortcutRow {
  readonly label: string;
  readonly keyCap: string;
}

interface ShortcutGroup {
  readonly title: string;
  readonly rows: readonly ShortcutRow[];
}

export function ShortcutsModal({
  open,
  onClose,
  appVersion,
  updateStatus = 'idle',
  isApplyingUpdate = false,
  onCheckForUpdates,
  onApplyUpdate,
}: ShortcutsModalProps) {
  const { t } = useI18n();

  const groups: readonly ShortcutGroup[] = [
    {
      title: t('shortcutsModal.groupGlobal'),
      rows: [
        { label: t('shortcutsModal.zenMode'), keyCap: 'F' },
        { label: t('shortcutsModal.openShortcuts'), keyCap: '?' },
        { label: t('shortcutsModal.escapeAction'), keyCap: 'Esc' },
      ],
    },
    {
      title: t('shortcutsModal.groupEditing'),
      rows: [
        { label: t('shortcutsModal.cycleMeasureMode'), keyCap: 'M' },
        { label: t('shortcutsModal.toggleBoxSelect'), keyCap: 'B' },
        {
          label: t('shortcutsModal.quickBoxSelect'),
          keyCap: t('shortcutsModal.keyShiftDrag'),
        },
        {
          label: t('shortcutsModal.altPickOverlap'),
          keyCap: t('shortcutsModal.keyAltClick'),
        },
        { label: t('shortcutsModal.disambiguationQuickPick'), keyCap: '1-9' },
        { label: t('shortcutsModal.undo'), keyCap: 'Ctrl/⌘+Z' },
        { label: t('shortcutsModal.redo'), keyCap: 'Ctrl/⌘+⇧+Z' },
        { label: t('shortcutsModal.deleteSelected'), keyCap: 'Delete' },
        { label: t('shortcutsModal.hideSelected'), keyCap: 'H' },
        { label: t('shortcutsModal.showAllAtoms'), keyCap: 'Shift+H' },
        { label: t('shortcutsModal.snapshot3d'), keyCap: 'Shift+S' },
        {
          label: t('shortcutsModal.pinTab'),
          keyCap: t('shortcutsModal.keyDoubleClickTab'),
        },
      ],
    },
    {
      title: t('shortcutsModal.groupGestures'),
      rows: [
        {
          label: t('shortcutsModal.swipeDismissDrawer'),
          keyCap: t('shortcutsModal.keySwipeLeft'),
        },
        {
          label: t('shortcutsModal.dragBottomSheet'),
          keyCap: t('shortcutsModal.keyDragVertically'),
        },
        {
          label: t('shortcutsModal.pinProjectNode'),
          keyCap: t('shortcutsModal.keyDoubleClickNode'),
        },
      ],
    },
    {
      title: t('shortcutsModal.groupElectronic'),
      rows: [
        {
          label: t('shortcutsModal.crosshairReadout'),
          keyCap: t('shortcutsModal.keyHoverTouch'),
        },
        {
          label: t('shortcutsModal.vectorLoupe'),
          keyCap: t('shortcutsModal.keyShiftLongPress'),
        },
        {
          label: t('shortcutsModal.cycleGapMarkers'),
          keyCap: t('shortcutsModal.keyClickGapBtn'),
        },
      ],
    },
  ];

  const statusText =
    updateStatus === 'checking'
      ? t('appUpdate.statusChecking')
      : updateStatus === 'up-to-date'
        ? t('appUpdate.statusUpToDate')
        : updateStatus === 'update-available'
          ? t('appUpdate.statusUpdateAvailable')
          : updateStatus === 'offline'
            ? t('appUpdate.statusOffline')
            : updateStatus === 'error'
              ? t('appUpdate.statusError')
              : updateStatus === 'unsupported'
                ? t('appUpdate.statusUnsupported')
                : null;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={t('shortcutsModal.title')}
      subtitle={t('shortcutsModal.subtitle')}
      closeLabel={t('shortcutsModal.closeLabel')}
      size="md"
      primaryAction={
        <Button variant="secondary" size="sm" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <div
        data-testid="shortcuts-modal-grid"
        className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2"
      >
        {groups.map((group) => (
          <section key={group.title} className="min-w-0">
            <h3 className="border-b border-[var(--color-border)] pb-1.5 text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)]">
              {group.title}
            </h3>
            <ul className="divide-y divide-[var(--color-border)]/50">
              {group.rows.map((row) => (
                <li
                  key={row.label}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <span className="min-w-0 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                    {row.label}
                  </span>
                  <kbd className="shrink-0 rounded border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-1.5 py-0.5 font-mono text-[length:var(--text-sm)] font-medium leading-[1.3] text-[var(--color-text)] tabular-nums">
                    {row.keyCap}
                  </kbd>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {appVersion && (
        <section
          data-testid="shortcuts-modal-version-section"
          className="mt-5 border-t border-[var(--color-border)] pt-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text-muted)]">
                  {t('shortcutsModal.versionLabel')}
                </span>
                <span
                  data-testid="shortcuts-modal-version-value"
                  className="font-mono text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)] tabular-nums"
                >
                  v{appVersion}
                </span>
              </div>
              {statusText && (
                <p
                  role="status"
                  aria-live="polite"
                  data-testid="shortcuts-modal-update-status"
                  className={`mt-1 text-[length:var(--text-sm)] leading-[1.4] ${
                    updateStatus === 'update-available'
                      ? 'font-medium text-[var(--color-accent)]'
                      : updateStatus === 'offline'
                        ? 'text-[var(--color-warning)]'
                        : updateStatus === 'error'
                          ? 'text-[var(--color-danger)]'
                          : 'text-[var(--color-text-muted)]'
                  }`}
                >
                  {statusText}
                </p>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {updateStatus === 'update-available' && onApplyUpdate && (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isApplyingUpdate}
                  onClick={onApplyUpdate}
                  data-testid="shortcuts-modal-apply-update"
                >
                  {isApplyingUpdate ? t('appUpdate.updating') : t('appUpdate.updateNow')}
                </Button>
              )}
              {onCheckForUpdates && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={updateStatus === 'checking' || isApplyingUpdate}
                  onClick={onCheckForUpdates}
                  data-testid="shortcuts-modal-check-updates"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 shrink-0 ${
                      updateStatus === 'checking' ? 'animate-spin motion-reduce:animate-none' : ''
                    }`}
                    aria-hidden="true"
                  />
                  <span>
                    {updateStatus === 'checking'
                      ? t('appUpdate.checkingButton')
                      : t('appUpdate.checkButton')}
                  </span>
                </Button>
              )}
            </div>
          </div>
        </section>
      )}
    </ModalShell>
  );
}
