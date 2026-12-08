import { useI18n } from '../i18n';
import { Button, ModalShell } from './ui';

export interface ShortcutsModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

interface ShortcutRow {
  readonly label: string;
  readonly keyCap: string;
}

interface ShortcutGroup {
  readonly title: string;
  readonly rows: readonly ShortcutRow[];
}

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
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
        { label: t('shortcutsModal.undo'), keyCap: 'Ctrl/⌘+Z' },
        { label: t('shortcutsModal.redo'), keyCap: 'Ctrl/⌘+⇧+Z' },
        { label: t('shortcutsModal.deleteSelected'), keyCap: 'Delete' },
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
    </ModalShell>
  );
}
