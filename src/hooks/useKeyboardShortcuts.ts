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
  readonly anyModalOpen: boolean;
  readonly interactionMode: InteractionMode;
  readonly selectedCount: number;
  readonly hasDisambiguation: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onDeleteSelected: () => void;
  readonly onDismissDisambiguation: () => void;
  readonly onClearSelection: () => void;
}

export function useKeyboardShortcuts({
  anyModalOpen,
  interactionMode,
  selectedCount,
  hasDisambiguation,
  onUndo,
  onRedo,
  onDeleteSelected,
  onDismissDisambiguation,
  onClearSelection,
}: UseKeyboardShortcutsParams): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (anyModalOpen || isEditableElement(event.target)) return;

      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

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
        return;
      }

      if (event.key === 'Escape') {
        if (hasDisambiguation) {
          onDismissDisambiguation();
        } else if (selectedCount > 0) {
          onClearSelection();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    anyModalOpen,
    interactionMode,
    selectedCount,
    hasDisambiguation,
    onUndo,
    onRedo,
    onDeleteSelected,
    onDismissDisambiguation,
    onClearSelection,
  ]);
}
