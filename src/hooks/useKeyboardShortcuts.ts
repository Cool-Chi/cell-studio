import { useEffect } from 'react';
import type { InteractionMode } from '../editor';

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

export interface UseKeyboardShortcutsParams {
  readonly mainView: '3d' | 'electronic';
  readonly zenMode: boolean;
  readonly anyModalOpen: boolean;
  readonly interactionMode: InteractionMode;
  readonly boxSelectMode?: boolean;
  readonly selectedCount: number;
  readonly hiddenCount?: number;
  readonly hasDisambiguation: boolean;
  readonly hasGizmoPopover?: boolean;
  readonly hasPendingMeasurement?: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onDeleteSelected: () => void;
  readonly onHideSelected?: () => void;
  readonly onShowAllAtoms?: () => void;
  readonly onDismissDisambiguation: () => void;
  readonly onDismissGizmoPopover?: () => void;
  readonly onClearSelection: () => void;
  readonly onClearPendingMeasurement?: () => void;
  readonly onCycleMeasurementMode?: () => void;
  readonly onToggleBoxSelectMode?: () => void;
  readonly onExitBoxSelectMode?: () => void;
  readonly onExitZenMode: () => void;
  readonly onToggleZenMode: () => void;
  readonly onOpenShortcuts?: () => void;
  readonly onOpenSnapshot?: () => void;
}

export function useKeyboardShortcuts({
  mainView,
  zenMode,
  anyModalOpen,
  interactionMode,
  boxSelectMode = false,
  selectedCount,
  hiddenCount = 0,
  hasDisambiguation,
  hasGizmoPopover = false,
  hasPendingMeasurement = false,
  onUndo,
  onRedo,
  onDeleteSelected,
  onHideSelected,
  onShowAllAtoms,
  onDismissDisambiguation,
  onDismissGizmoPopover,
  onClearSelection,
  onClearPendingMeasurement,
  onCycleMeasurementMode,
  onToggleBoxSelectMode,
  onExitBoxSelectMode,
  onExitZenMode,
  onToggleZenMode,
  onOpenShortcuts,
  onOpenSnapshot,
}: UseKeyboardShortcutsParams): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (anyModalOpen || event.isComposing) return;

      if (
        event.key === 'Escape' &&
        mainView === '3d' &&
        hasGizmoPopover &&
        onDismissGizmoPopover
      ) {
        event.preventDefault();
        onDismissGizmoPopover();
        return;
      }

      if (isEditableElement(event.target)) return;

      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      // Cross-view safe shortcuts
      if (event.key === 'Escape') {
        if (zenMode) {
          event.preventDefault();
          onExitZenMode();
          return;
        }
        if (mainView === '3d') {
          if (hasDisambiguation) {
            onDismissDisambiguation();
          } else if (interactionMode === 'measure') {
            if (hasPendingMeasurement && onClearPendingMeasurement) {
              event.preventDefault();
              onClearPendingMeasurement();
            }
          } else if (boxSelectMode && onExitBoxSelectMode) {
            event.preventDefault();
            onExitBoxSelectMode();
          } else if (selectedCount > 0) {
            onClearSelection();
          }
        }
        return;
      }

      if (!mod && !event.altKey && !event.shiftKey && key === 'f') {
        event.preventDefault();
        onToggleZenMode();
        return;
      }

      if (!mod && !event.altKey && event.key === '?' && onOpenShortcuts) {
        event.preventDefault();
        onOpenShortcuts();
        return;
      }

      // 3D-only structure editing & viewport shortcuts (strictly isolated from Band & DOS view)
      if (mainView !== '3d') return;

      if (!mod && !event.altKey && !event.shiftKey && key === 'b' && onToggleBoxSelectMode) {
        event.preventDefault();
        onToggleBoxSelectMode();
        return;
      }

      if (!mod && !event.altKey && !event.shiftKey && key === 'm' && onCycleMeasurementMode) {
        event.preventDefault();
        onCycleMeasurementMode();
        return;
      }

      if (!mod && !event.altKey && !event.shiftKey && key === 'h' && selectedCount > 0 && onHideSelected) {
        event.preventDefault();
        onHideSelected();
        return;
      }

      if (!mod && !event.altKey && event.shiftKey && key === 'h' && hiddenCount > 0 && onShowAllAtoms) {
        event.preventDefault();
        onShowAllAtoms();
        return;
      }

      if (!mod && !event.altKey && event.shiftKey && key === 's' && onOpenSnapshot) {
        event.preventDefault();
        onOpenSnapshot();
        return;
      }

      if (mod && key === 'z' && !event.shiftKey) {
        event.preventDefault();
        onUndo();
        return;
      }

      if (mod && (key === 'y' || (key === 'z' && event.shiftKey))) {
        event.preventDefault();
        onRedo();
        return;
      }

      if (
        (event.key === 'Delete' || event.key === 'Backspace') &&
        interactionMode === 'inspect' &&
        selectedCount > 0
      ) {
        event.preventDefault();
        onDeleteSelected();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    mainView,
    zenMode,
    anyModalOpen,
    interactionMode,
    boxSelectMode,
    selectedCount,
    hiddenCount,
    hasDisambiguation,
    hasGizmoPopover,
    hasPendingMeasurement,
    onUndo,
    onRedo,
    onDeleteSelected,
    onHideSelected,
    onShowAllAtoms,
    onDismissDisambiguation,
    onDismissGizmoPopover,
    onClearSelection,
    onClearPendingMeasurement,
    onCycleMeasurementMode,
    onToggleBoxSelectMode,
    onExitBoxSelectMode,
    onExitZenMode,
    onToggleZenMode,
    onOpenShortcuts,
    onOpenSnapshot,
  ]);
}
